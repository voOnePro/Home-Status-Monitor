import { promises as fs } from "fs";
import path from "path";
import { demoHistory, demoStation } from "./demo";
import type { CommandResult, Database, HistoryPoint, PendingCommand, StationSample } from "./types";
import { STATION_IDS } from "./types";

const EMPTY = (): Database => ({
  stations: {},
  history: [],
  pending: [],
  results: [],
  demoOverlay: {},
});

const memory = globalThis as typeof globalThis & { __homestatus?: Database };
let queue: Promise<unknown> = Promise.resolve();

function locked<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function filePath() {
  return process.env.DATA_FILE || path.join(process.cwd(), "data", "homestatus.json");
}

async function readFileDb(): Promise<Database | null> {
  try {
    const raw = await fs.readFile(filePath(), "utf8");
    return JSON.parse(raw) as Database;
  } catch {
    return null;
  }
}

async function writeFileDb(db: Database) {
  const target = filePath();
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, JSON.stringify(db));
}

async function upstash(command: unknown[]) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  const response = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Upstash ${response.status}`);
  return response.json() as Promise<{ result?: string | null }>;
}

async function load(): Promise<Database> {
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    const payload = await upstash(["GET", "homestatus"]);
    if (payload?.result) return JSON.parse(payload.result) as Database;
    return EMPTY();
  }
  if (process.env.VERCEL === "1") {
    return memory.__homestatus ?? EMPTY();
  }
  return (await readFileDb()) ?? memory.__homestatus ?? EMPTY();
}

async function save(db: Database) {
  memory.__homestatus = db;
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
    await upstash(["SET", "homestatus", JSON.stringify(db)]);
    return;
  }
  if (process.env.VERCEL === "1") return;
  try {
    await writeFileDb(db);
  } catch {
    memory.__homestatus = db;
  }
}

function fresh(sample: StationSample | undefined, now: number) {
  if (!sample) return false;
  const age = now - Date.parse(sample.timestamp);
  return Number.isFinite(age) && age >= -60_000 && age < 120_000;
}

function withOverlay(sample: StationSample, db: Database): StationSample {
  const overlay = db.demoOverlay[sample.stationId];
  if (!overlay || sample.source !== "demo") return sample;
  return {
    ...sample,
    acOutput: overlay.acOutput ?? sample.acOutput,
    chargeLimitPercent: overlay.chargeLimitPercent ?? sample.chargeLimitPercent,
  };
}

export async function viewStations(now = Date.now()) {
  return locked(async () => {
    const db = await load();
    const demoOn = process.env.DEMO !== "0";
    const stations = STATION_IDS.map((id) => {
      const stored = db.stations[id];
      if (fresh(stored, now)) return { sample: stored, demo: false };
      if (!demoOn) return { sample: stored ?? null, demo: false };
      return { sample: withOverlay(demoStation(id, now), db), demo: true };
    });
    const liveHistory = db.history;
    const history: HistoryPoint[] = [];
    for (const id of STATION_IDS) {
      const own = liveHistory.filter((point) => point.stationId === id);
      if (own.length > 0 && stations.find((s) => s.sample?.stationId === id && !s.demo)) {
        history.push(...own.slice(-200));
      } else if (demoOn) {
        history.push(...demoHistory(id, now));
      }
    }
    return {
      demo: stations.some((item) => item.demo),
      stations: stations.map((item) => item.sample).filter((item): item is StationSample => item !== null),
      history,
      results: db.results.slice(-12),
    };
  });
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return null;
}

function asBool(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

function normalize(raw: Record<string, unknown>, receivedAt: string): StationSample | null {
  const stationId = typeof raw.stationId === "string" ? raw.stationId : "";
  if (!STATION_IDS.includes(stationId as (typeof STATION_IDS)[number])) return null;
  const caps = (raw.capabilities ?? {}) as Record<string, { supported?: boolean; reason?: string }>;
  const cap = (key: string, fallback: string) => ({
    supported: Boolean(caps[key]?.supported),
    reason: typeof caps[key]?.reason === "string" ? caps[key].reason : fallback,
  });
  const charge = raw.chargeState;
  const chargeState =
    charge === "charging" || charge === "discharging" || charge === "idle" || charge === "unknown"
      ? charge
      : "unknown";
  return {
    stationId,
    name: typeof raw.name === "string" ? raw.name : stationId,
    model: typeof raw.model === "string" ? raw.model : "",
    protocol: typeof raw.protocol === "string" ? raw.protocol : "",
    source: typeof raw.source === "string" ? raw.source : "ble",
    link: typeof raw.link === "string" ? raw.link : "unknown",
    socPercent: asNumber(raw.socPercent),
    inputWatts: asNumber(raw.inputWatts),
    outputWatts: asNumber(raw.outputWatts),
    libraryTotalWatts: asNumber(raw.libraryTotalWatts),
    voltage: asNumber(raw.voltage),
    current: asNumber(raw.current),
    remainingMinutes: asNumber(raw.remainingMinutes),
    temperatureC: asNumber(raw.temperatureC),
    acOutput: asBool(raw.acOutput),
    chargeState,
    chargeLimitPercent: asNumber(raw.chargeLimitPercent),
    timestamp: typeof raw.timestamp === "string" && raw.timestamp ? raw.timestamp : receivedAt,
    capabilities: {
      acOutput: cap("acOutput", "Прошивка не повідомила підтримку"),
      chargeLimit: cap("chargeLimit", "Прошивка не повідомила підтримку"),
      chargeSource: cap("chargeSource", "Прошивка не повідомила підтримку"),
    },
  };
}

export async function ingest(body: {
  stations?: Record<string, unknown>[];
  commandResults?: CommandResult[];
}) {
  return locked(async () => {
    const db = await load();
    const receivedAt = new Date().toISOString();
    const touched = new Set<string>();
    for (const raw of body.stations ?? []) {
      const sample = normalize(raw, receivedAt);
      if (!sample) continue;
      db.stations[sample.stationId] = sample;
      touched.add(sample.stationId);
      db.history.push({
        stationId: sample.stationId,
        t: sample.timestamp,
        soc: sample.socPercent,
        inputWatts: sample.inputWatts,
        outputWatts: sample.outputWatts,
      });
    }
    db.history = db.history.slice(-1500);
    if (Array.isArray(body.commandResults)) {
      db.results.push(...body.commandResults.filter((item) => item && item.stationId && item.command));
      db.results = db.results.slice(-40);
    }
    const commands = db.pending.filter((command) => touched.has(command.stationId));
    db.pending = db.pending.filter((command) => !touched.has(command.stationId));
    await save(db);
    return { ok: true, commands };
  });
}

export async function enqueue(input: {
  stationId: string;
  command: PendingCommand["command"];
  value: boolean | number | string;
}) {
  return locked(async () => {
    const db = await load();
    const command: PendingCommand = {
      id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      stationId: input.stationId,
      command: input.command,
      value: input.value,
      createdAt: new Date().toISOString(),
    };
    const stored = db.stations[input.stationId];
    const hardwareFresh = fresh(stored, Date.now());
    if (!hardwareFresh && process.env.DEMO !== "0") {
      const overlay = db.demoOverlay[input.stationId] ?? {};
      if (input.command === "acOutput" && typeof input.value === "boolean") overlay.acOutput = input.value;
      if (input.command === "chargeLimit" && typeof input.value === "number") {
        overlay.chargeLimitPercent = input.value;
      }
      db.demoOverlay[input.stationId] = overlay;
      if (input.command === "chargeSource") {
        db.results.push({
          id: command.id,
          stationId: input.stationId,
          command: input.command,
          status: "unsupported",
          reason: demoStation(input.stationId).capabilities.chargeSource.reason,
        });
      }
    } else {
      db.pending.push(command);
    }
    await save(db);
    return command;
  });
}
