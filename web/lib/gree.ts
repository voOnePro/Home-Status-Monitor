import crypto from "node:crypto";
import dgram from "node:dgram";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AcMode } from "./appliance-types";

const genericV1 = Buffer.from("a3K8Bx%2r8Y7#xDh");
const genericV2 = Buffer.from("{yxAHAY_Lm6pbC/<");
const nonce = Buffer.from("5440784449675a516c5e6313", "hex");
const knownMac = "c03937b0c4ad";
const keyPath = path.join(process.cwd(), "data", "gree.json");

const modeToWire: Record<AcMode, number> = { auto: 0, cool: 1, dry: 2, fan: 3, heat: 4 };
const modeFromWire = ["auto", "cool", "dry", "fan", "heat"] as const;

type Saved = { host: string; mac: string; key: string };

export type GreeReading = {
  host: string;
  mac: string;
  power: boolean;
  mode: AcMode;
  targetC: number;
  roomC: number | null;
  fan: number;
};

function pad(text: string) {
  const size = Buffer.byteLength(text);
  const extra = 16 - (size % 16 || 16);
  return Buffer.concat([Buffer.from(text), Buffer.alloc(extra, extra)]);
}

function encryptV1(obj: unknown, key: Buffer) {
  const cipher = crypto.createCipheriv("aes-128-ecb", key, null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(pad(JSON.stringify(obj))), cipher.final()]).toString("base64");
}

function encryptV2(obj: unknown, key: Buffer) {
  const cipher = crypto.createCipheriv("aes-128-gcm", key, nonce);
  cipher.setAAD(Buffer.from("qualcomm-test"));
  const body = Buffer.concat([cipher.update(JSON.stringify(obj), "utf8"), cipher.final()]);
  return { pack: body.toString("base64"), tag: cipher.getAuthTag().toString("base64") };
}

function decryptV1(data: string, key: Buffer) {
  const decipher = crypto.createDecipheriv("aes-128-ecb", key, null);
  decipher.setAutoPadding(false);
  const raw = Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  return JSON.parse(raw.slice(0, raw.lastIndexOf("}") + 1)) as Record<string, unknown>;
}

function decryptV2(data: string, tag: string, key: Buffer) {
  const decipher = crypto.createDecipheriv("aes-128-gcm", key, nonce);
  decipher.setAAD(Buffer.from("qualcomm-test"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  const raw = Buffer.concat([decipher.update(Buffer.from(data, "base64")), decipher.final()]).toString("utf8");
  return JSON.parse(raw.slice(0, raw.lastIndexOf("}") + 1)) as Record<string, unknown>;
}

function load(): Saved | null {
  try {
    const parsed = JSON.parse(readFileSync(keyPath, "utf8")) as Saved;
    if (!parsed.host || !parsed.mac || !parsed.key) return null;
    return parsed;
  } catch {
    return null;
  }
}

function save(value: Saved) {
  mkdirSync(path.dirname(keyPath), { recursive: true });
  writeFileSync(keyPath, JSON.stringify(value, null, 2));
}

function roomCelsius(sensor: number, unit: number) {
  if (!Number.isFinite(sensor)) return null;
  const celsius = unit === 1 || sensor > 45 ? ((sensor - 32) * 5) / 9 : sensor;
  if (celsius < 5 || celsius > 45) return null;
  return Math.round(celsius * 10) / 10;
}

class Session {
  private socket: dgram.Socket | null = null;
  private opening: Promise<dgram.Socket> | null = null;

  private open() {
    if (this.socket) return Promise.resolve(this.socket);
    if (this.opening) return this.opening;
    this.opening = new Promise((resolve, reject) => {
      const socket = dgram.createSocket("udp4");
      socket.once("error", reject);
      socket.bind(0, "192.168.0.179", () => {
        socket.setBroadcast(true);
        this.socket = socket;
        this.opening = null;
        resolve(socket);
      });
    });
    return this.opening;
  }

  async close() {
    const socket = this.socket;
    this.socket = null;
    this.opening = null;
    if (!socket) return;
    await new Promise<void>((resolve) => socket.close(() => resolve()));
  }

  private async once(match: (pack: Record<string, unknown>) => boolean, timeoutMs: number) {
    const socket = await this.open();
    return new Promise<{ pack: Record<string, unknown>; host: string }>((resolve, reject) => {
      const timer = setTimeout(() => {
        socket.off("message", onMessage);
        reject(new Error("Кондиціонер не відповів"));
      }, timeoutMs);
      const onMessage = (buf: Buffer, rinfo: dgram.RemoteInfo) => {
        let envelope: { pack?: string; tag?: string };
        try {
          envelope = JSON.parse(buf.toString("utf8")) as { pack?: string; tag?: string };
        } catch {
          return;
        }
        if (!envelope.pack) return;
        let pack: Record<string, unknown> | null = null;
        const keys = [genericV1, genericV2];
        const saved = load();
        if (saved?.key) keys.unshift(Buffer.from(saved.key));
        for (const key of keys) {
          try {
            pack = envelope.tag ? decryptV2(envelope.pack, envelope.tag, key) : decryptV1(envelope.pack, key);
            break;
          } catch {
            pack = null;
          }
        }
        if (!pack || !match(pack)) return;
        clearTimeout(timer);
        socket.off("message", onMessage);
        resolve({ pack, host: rinfo.address });
      };
      socket.on("message", onMessage);
    });
  }

  private async send(host: string, body: Buffer) {
    const socket = await this.open();
    await new Promise<void>((resolve, reject) => {
      socket.send(body, 7000, host, (error) => (error ? reject(error) : resolve()));
    });
  }

  async scan(host: string) {
    const waiting = this.once((pack) => pack.t === "dev" && pack.mac === knownMac, 2500);
    const packet = Buffer.from(JSON.stringify({ t: "scan" }));
    await this.send(host, packet);
    await this.send("255.255.255.255", packet).catch(() => undefined);
    const found = await waiting;
    return { host: found.host, mac: String(found.pack.mac) };
  }

  async bind(host: string, mac: string) {
    const coded = encryptV2({ t: "bind", mac, uid: 0 }, genericV2);
    const body = Buffer.from(
      JSON.stringify({ cid: "app", i: 1, t: "pack", uid: 0, tcid: mac, pack: coded.pack, tag: coded.tag }),
    );
    const waiting = this.once((pack) => pack.t === "bindok" && typeof pack.key === "string", 2500);
    await this.send(host, body);
    const found = await waiting;
    const pack = found.pack;
    const saved = { host: found.host, mac, key: String(pack.key) };
    save(saved);
    return saved;
  }

  async status(saved: Saved) {
    const cols = ["Pow", "Mod", "SetTem", "WdSpd", "TemUn", "TemSen"];
    const coded = encryptV2({ t: "status", mac: saved.mac, cols }, Buffer.from(saved.key));
    const body = Buffer.from(
      JSON.stringify({ cid: "app", i: 0, t: "pack", uid: 0, tcid: saved.mac, pack: coded.pack, tag: coded.tag }),
    );
    const waiting = this.once((pack) => pack.t === "dat" && Array.isArray(pack.cols), 2500);
    await this.send(saved.host, body);
    const found = await waiting;
    const pack = found.pack;
    const names = pack.cols as string[];
    const values = pack.dat as number[];
    const state = Object.fromEntries(names.map((name, index) => [name, values[index]]));
    const mode = modeFromWire[Number(state.Mod)] ?? "cool";
    return {
      host: saved.host,
      mac: saved.mac,
      power: Number(state.Pow) === 1,
      mode,
      targetC: Number(state.SetTem),
      roomC: roomCelsius(Number(state.TemSen), Number(state.TemUn)),
      fan: Number(state.WdSpd),
    } satisfies GreeReading;
  }

  async command(saved: Saved, fields: Record<string, number>) {
    const coded = encryptV2(
      { t: "cmd", mac: saved.mac, opt: Object.keys(fields), p: Object.values(fields) },
      Buffer.from(saved.key),
    );
    const body = Buffer.from(
      JSON.stringify({ cid: "app", i: 0, t: "pack", uid: 0, tcid: saved.mac, pack: coded.pack, tag: coded.tag }),
    );
    const waiting = this.once((pack) => pack.t === "res", 2500);
    await this.send(saved.host, body);
    await waiting;
  }
}

const session = new Session();
let queue: Promise<unknown> = Promise.resolve();

function exclusive<T>(job: () => Promise<T>) {
  const run = queue.then(job, job);
  queue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

async function ready() {
  const saved = load();
  const host = saved?.host ?? "192.168.0.145";
  try {
    const found = await session.scan(host);
    if (saved && saved.mac === found.mac) return { ...saved, host: found.host };
    return session.bind(found.host, found.mac);
  } catch (error) {
    await session.close();
    if (saved) return saved;
    throw error;
  }
}

export function readAirConditioner() {
  return exclusive(async () => {
    const saved = await ready();
    try {
      return await session.status(saved);
    } catch (error) {
      await session.close();
      const again = await ready();
      return session.status(again);
    }
  });
}

export function setAirConditioner(fields: Record<string, number>) {
  return exclusive(async () => {
    const saved = await ready();
    await session.command(saved, fields);
    return session.status(saved);
  });
}

export function wireFields(input: { power?: boolean; mode?: AcMode; targetC?: number; fan?: number }) {
  const fields: Record<string, number> = {};
  if (typeof input.power === "boolean") fields.Pow = input.power ? 1 : 0;
  if (input.mode) fields.Mod = modeToWire[input.mode];
  if (typeof input.targetC === "number") fields.SetTem = input.targetC;
  if (typeof input.fan === "number") fields.WdSpd = input.fan;
  return fields;
}
