import { execFile } from "child_process";
import os from "os";
import path from "path";
import { promisify } from "util";

const execFileAsync = promisify(execFile);

export type HostPoint = {
  t: string;
  cpu: number | null;
  ram: number | null;
  gpu: number | null;
};

export type GpuLoad = {
  name: string;
  load: number | null;
  memoryUsedMb: number | null;
  memoryTotalMb: number | null;
};

export type HostSnapshot = {
  hostname: string;
  os: string;
  uptimeSec: number;
  cpuPercent: number | null;
  ramPercent: number;
  ramUsedGb: number;
  ramTotalGb: number;
  diskUsedGb: number | null;
  diskTotalGb: number | null;
  gpus: GpuLoad[];
  history: HostPoint[];
  sampledAt: string;
};

type ProbeGpu = {
  name?: string;
  load?: number | null;
  memoryUsedMb?: number | null;
  memoryTotalMb?: number | null;
};

type Probe = {
  caption?: string;
  diskUsed?: number;
  diskFree?: number;
  gpus?: ProbeGpu | ProbeGpu[];
};

const history: HostPoint[] = [];
let lastCpu: { idle: number; total: number } | null = null;
let cached: { at: number; data: HostSnapshot } | null = null;
let inflight: Promise<HostSnapshot> | null = null;

function cpuPercent() {
  let idle = 0;
  let total = 0;
  for (const cpu of os.cpus()) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  const previous = lastCpu;
  lastCpu = { idle, total };
  if (!previous || total <= previous.total) return null;
  const used = 1 - (idle - previous.idle) / (total - previous.total);
  return Math.max(0, Math.min(100, used * 100));
}

function gb(bytes: number) {
  return Math.round((bytes / 1024 ** 3) * 10) / 10;
}

function shortOs(caption: string | undefined) {
  if (!caption) return "Windows";
  return caption.replace(/^Майкрософт\s+/i, "").replace(/^Microsoft\s+/i, "");
}

function asList<T>(value: T | T[] | undefined): T[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function asGpus(value: Probe["gpus"]): GpuLoad[] {
  return asList(value)
    .filter((item) => item?.name)
    .map((item) => ({
      name: item.name as string,
      load: typeof item.load === "number" && Number.isFinite(item.load) ? item.load : null,
      memoryUsedMb: typeof item.memoryUsedMb === "number" ? item.memoryUsedMb : null,
      memoryTotalMb: typeof item.memoryTotalMb === "number" ? item.memoryTotalMb : null,
    }));
}

function chartGpu(gpus: GpuLoad[]) {
  const discrete = gpus.find((gpu) => gpu.memoryTotalMb != null && gpu.load != null);
  if (discrete?.load != null) return discrete.load;
  const loads = gpus.map((gpu) => gpu.load).filter((load): load is number => load != null);
  return loads.length ? Math.max(...loads) : null;
}

async function probe(): Promise<Probe> {
  const script = path.join(process.cwd(), "scripts", "host-probe.ps1");
  const { stdout } = await execFileAsync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-File", script],
    { timeout: 12000, windowsHide: true, maxBuffer: 1024 * 1024, encoding: "utf8" },
  );
  return JSON.parse(stdout.replace(/^\uFEFF/, "").trim()) as Probe;
}

async function collect(): Promise<HostSnapshot> {
  const cpu = cpuPercent();
  const total = os.totalmem();
  const used = total - os.freemem();
  const ramPercent = total > 0 ? (used / total) * 100 : 0;
  let extra: Probe = {};
  try {
    extra = await probe();
  } catch {
    extra = {};
  }
  const diskUsed = typeof extra.diskUsed === "number" ? extra.diskUsed : null;
  const diskFree = typeof extra.diskFree === "number" ? extra.diskFree : null;
  const diskTotal = diskUsed != null && diskFree != null ? diskUsed + diskFree : null;
  const gpus = asGpus(extra.gpus);
  const point: HostPoint = {
    t: new Date().toISOString(),
    cpu,
    ram: ramPercent,
    gpu: chartGpu(gpus),
  };
  history.push(point);
  if (history.length > 400) history.splice(0, history.length - 400);
  const snapshot: HostSnapshot = {
    hostname: os.hostname(),
    os: shortOs(extra.caption),
    uptimeSec: os.uptime(),
    cpuPercent: cpu,
    ramPercent,
    ramUsedGb: gb(used),
    ramTotalGb: gb(total),
    diskUsedGb: diskUsed == null ? null : gb(diskUsed),
    diskTotalGb: diskTotal == null ? null : gb(diskTotal),
    gpus,
    history: history.slice(-180),
    sampledAt: point.t,
  };
  cached = { at: Date.now(), data: snapshot };
  return snapshot;
}

export function readHost() {
  if (cached && Date.now() - cached.at < 3500) return Promise.resolve(cached.data);
  if (!inflight) {
    inflight = collect().finally(() => {
      inflight = null;
    });
  }
  return inflight;
}
