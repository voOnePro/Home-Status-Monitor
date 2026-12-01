import { promises as fs } from "fs";
import path from "path";
import { addSamples, BUCKET_STEP, mergeBoardHistory, tail, type BoardHistory } from "./buckets";
import { demoHistory, demoStation } from "./demo";
import { fetchOutageSchedule, type OutageSchedule } from "./outage";
import { deviceSettings, loadSettings } from "./settings";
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

// Upstash Redis: власні змінні або ті, що створює інтеграція Vercel Marketplace (KV_*)
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;

async function upstash(command: unknown[]) {
  const url = REDIS_URL;
  const token = REDIS_TOKEN;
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
  if (REDIS_URL && REDIS_TOKEN) {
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
  if (REDIS_URL && REDIS_TOKEN) {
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
    usbOutput: overlay.usbOutput ?? sample.usbOutput,
    dcOutput: overlay.dcOutput ?? sample.dcOutput,
    lightOutput: overlay.lightOutput ?? sample.lightOutput,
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
      // Немає свіжих даних: показуємо останній замір, але явно позначаємо, що він застарів
      if (!demoOn) return { sample: stored ? { ...stored, link: "stale" } : null, demo: false };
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
    const names = (await loadSettings().catch(() => null))?.stations.names ?? {};
    return {
      names,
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

// Мережа на вході: плата шле grid (0/1/2); якщо ні — рахуємо з частоти/потужності входу AC
function gridOf(raw: Record<string, unknown>): 0 | 1 | 2 {
  if (raw.grid === 0 || raw.grid === 1 || raw.grid === 2) return raw.grid;
  if (raw.link !== "connected") return 2;
  const hz = asNumber(raw.acInHz);
  const w = asNumber(raw.acInW);
  if ((hz ?? 0) > 40 || (w ?? 0) > 5) return 1;
  return hz != null || w != null ? 0 : 2;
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
    usbOutput: asBool(raw.usbOutput),
    dcOutput: asBool(raw.dcOutput),
    lightOutput: asBool(raw.lightOutput),
    chargeState,
    chargeLimitPercent: asNumber(raw.chargeLimitPercent),
    acInHz: asNumber(raw.acInHz),
    grid: gridOf(raw),
    timestamp: typeof raw.timestamp === "string" && raw.timestamp ? raw.timestamp : receivedAt,
    capabilities: {
      acOutput: cap("acOutput", "Прошивка не повідомила підтримку"),
      chargeLimit: cap("chargeLimit", "Прошивка не повідомила підтримку"),
      chargeSource: cap("chargeSource", "Прошивка не повідомила підтримку"),
    },
  };
}

export async function ingest(body: {
  hist?: BoardHistory;
  stations?: Record<string, unknown>[];
  commandResults?: CommandResult[];
}) {
  return locked(async () => {
    const db = await load();
    const receivedAt = new Date().toISOString();
    const touched = new Set<string>();
    const samples: Parameters<typeof addSamples>[1] = [];
    for (const raw of body.stations ?? []) {
      const sample = normalize(raw, receivedAt);
      if (!sample) continue;
      db.stations[sample.stationId] = sample;
      touched.add(sample.stationId);
      samples.push({
        stationId: sample.stationId,
        soc: sample.socPercent,
        grid: sample.grid,
        inW: sample.inputWatts,
        outW: sample.outputWatts,
      });
      db.history.push({
        stationId: sample.stationId,
        t: sample.timestamp,
        soc: sample.socPercent,
        inputWatts: sample.inputWatts,
        outputWatts: sample.outputWatts,
      });
    }
    db.history = db.history.slice(-120); // ~30 хв для «живих» графіків; довша історія — у buckets
    if (samples.length) db.buckets = addSamples(db.buckets, samples, Date.now());
    db.buckets = mergeBoardHistory(db.buckets, body.hist);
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
      if (
        (input.command === "acOutput" ||
          input.command === "usbOutput" ||
          input.command === "dcOutput" ||
          input.command === "lightOutput") &&
        typeof input.value === "boolean"
      ) {
        overlay[input.command] = input.value;
      }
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

// ---------------------------------------------------------------- графік відключень + дані для Note 4C

type OutageEntry = { at: number; key: string; data: OutageSchedule };
const outageMemory = globalThis as typeof globalThis & { __outage?: OutageEntry };
const OUTAGE_TTL_S = 600;

/** Графік з Telegram, кешований на 10 хв (Upstash або пам'ять); кеш скидається при зміні каналу чи черги */
export async function outageCached(channel: string, queue: string, nowMs = Date.now()): Promise<OutageSchedule> {
  const key = `${channel}|${queue}`;
  const mem = outageMemory.__outage?.key === key ? outageMemory.__outage : undefined;
  const fresh = (at: number) => nowMs - at < OUTAGE_TTL_S * 1000;
  if (mem && fresh(mem.at)) return mem.data;
  if (REDIS_URL && REDIS_TOKEN) {
    const cached = await upstash(["GET", "hs:outage"]).catch(() => null);
    if (cached?.result) {
      const parsed = JSON.parse(cached.result) as OutageEntry;
      if (parsed.key === key && fresh(parsed.at)) {
        outageMemory.__outage = parsed;
        return parsed.data;
      }
    }
  }
  const data = await fetchOutageSchedule(channel, queue, nowMs);
  // Не вдалося прочитати Telegram — краще старий графік, ніж порожній
  if (!data.fetched && mem) return mem.data;
  const entry: OutageEntry = { at: nowMs, key, data };
  outageMemory.__outage = entry;
  if (REDIS_URL && REDIS_TOKEN) {
    await upstash(["SET", "hs:outage", JSON.stringify(entry), "EX", String(OUTAGE_TTL_S * 6)]).catch(() => null);
  }
  return data;
}

/** Компактний стан для e-paper: план на сьогодні/завтра + факт і заряд станцій за 24 год */
export async function einkPayload(nowMs = Date.now()) {
  const settings = await loadSettings();
  const [db, outage] = await Promise.all([
    locked(load),
    outageCached(settings.outage.channel, settings.outage.queue, nowMs),
  ]);
  const day = (d: OutageSchedule["today"]) => ({
    d: d.day,
    m: d.month,
    known: d.known,
    off: d.off.map((v) => (v ? "1" : "0")).join(""),
    ranges: d.ranges,
  });
  const stations = STATION_IDS.map((id) => {
    const s = db.stations[id];
    const live = fresh(s, nowMs);
    const t = tail(db.buckets, id, 288, nowMs);
    // Останній відомий заряд з журналу (коли плата тимчасово не на зв'язку)
    let lastIdx = -1;
    for (let k = t.soc.length - 1; k >= 0; k--) if (t.soc[k] >= 0) { lastIdx = k; break; }
    const lastSoc = lastIdx >= 0 ? t.soc[lastIdx] : null;
    const lastAgeMin = lastIdx >= 0 ? Math.round(((t.soc.length - 1 - lastIdx) * BUCKET_STEP) / 60) : null;
    return {
      id,
      model: s?.model || id,
      name: settings.stations.names[id] || s?.model || id,
      link: live && s?.link === "connected",
      soc: live ? s?.socPercent ?? null : null,
      lastSoc,
      lastAgeMin,
      grid: live ? s?.grid ?? 2 : 2,
      socHist: t.soc,
      gridHist: t.grid,
    };
  });
  return {
    now: Math.floor(nowMs / 1000),
    place: settings.outage.place,
    queue: settings.outage.queue,
    settings: deviceSettings(settings),
    planFresh: outage.fetched,
    today: day(outage.today),
    tomorrow: day(outage.tomorrow),
    step: BUCKET_STEP,
    end: Math.floor(nowMs / 1000 / BUCKET_STEP),
    stations,
  };
}
