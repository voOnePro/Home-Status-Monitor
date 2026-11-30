import dgram from "node:dgram";
import net from "node:net";
import type { AcMode, Appliances } from "./appliance-types";
import { readAirConditioner, setAirConditioner, wireFields } from "./gree";
import { readDishwasherCloud } from "./homeconnect";

const remembered = {
  host: "192.168.0.201",
  model: "SPV2XMX01E",
  mac: "48:EB:62:CA:F5:8F",
  serial: "400100522129002774",
  firmware: null as string | null,
};

let cache: Appliances = {
  ac: {
    id: "ac",
    name: "Cooper&Hunter",
    host: "192.168.0.145",
    online: false,
    power: null,
    mode: null,
    targetC: null,
    roomC: null,
    fan: null,
    updatedAt: null,
  },
  dishwasher: {
    id: "dishwasher",
    name: "Посудомийка",
    model: remembered.model,
    host: remembered.host,
    mac: remembered.mac,
    serial: remembered.serial,
    firmware: remembered.firmware,
    online: false,
    authorized: false,
    phase: null,
    program: null,
    remainingLabel: null,
    progress: null,
    door: null,
    updatedAt: null,
  },
};

function encode(name: string) {
  return Buffer.concat([
    ...name
      .split(".")
      .filter(Boolean)
      .map((part) => Buffer.concat([Buffer.from([Buffer.byteLength(part)]), Buffer.from(part)])),
    Buffer.from([0]),
  ]);
}

function askDishwasher() {
  return new Promise<Partial<typeof remembered> | null>((resolve) => {
    const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
    let found = false;
    const finish = (value: Partial<typeof remembered> | null) => {
      if (found) return;
      found = true;
      socket.close();
      resolve(value);
    };
    socket.on("message", (buf, rinfo) => {
      const text = buf.toString("latin1");
      if (!/type=Dishwasher/i.test(text) || !/brand=BOSCH/i.test(text)) return;
      const pick = (key: string) => text.match(new RegExp(`${key}=([A-Za-z0-9._:+-]{1,48})`))?.[1] ?? null;
      const mac = pick("mac");
      finish({
        host: rinfo.address,
        model: pick("vib") ?? remembered.model,
        mac: mac ? mac.replace(/(.{2})(?=.)/g, "$1:").toUpperCase() : remembered.mac,
        serial: pick("id") ?? remembered.serial,
        firmware: pick("vers"),
      });
    });
    socket.on("error", () => finish(null));
    socket.bind(0, () => {
      socket.setBroadcast(true);
      const header = Buffer.alloc(12);
      header.writeUInt16BE(1, 4);
      const tail = Buffer.alloc(4);
      tail.writeUInt16BE(12, 0);
      tail.writeUInt16BE(1, 2);
      const packet = Buffer.concat([header, encode("_homeconnect._tcp.local"), tail]);
      socket.send(packet, 5353, "224.0.0.251");
      socket.send(packet, 5353, "255.255.255.255");
      socket.send(packet, 5353, remembered.host);
    });
    setTimeout(() => finish(null), 1500);
  });
}

function portOpen(host: string, port: number) {
  return new Promise<boolean>((resolve) => {
    const socket = net.connect({ host, port, timeout: 800 });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.on("connect", () => done(true));
    socket.on("timeout", () => done(false));
    socket.on("error", () => done(false));
  });
}

async function refreshDishwasher() {
  try {
    const cloud = await readDishwasherCloud();
    if (cloud.authorized && cloud.found) {
      cache.dishwasher = {
        ...cache.dishwasher,
        model: cloud.model || cache.dishwasher.model,
        serial: cloud.serial,
        authorized: true,
        online: cloud.connected,
        phase: cloud.phase,
        program: cloud.program,
        remainingLabel: cloud.remainingLabel,
        progress: cloud.progress,
        door: cloud.door,
        updatedAt: new Date().toISOString(),
      };
      return;
    }
    if (cloud.authorized) cache.dishwasher = { ...cache.dishwasher, authorized: true };
  } catch {
    cache.dishwasher = { ...cache.dishwasher, authorized: true };
  }
  const announced = await askDishwasher();
  const host = announced?.host ?? remembered.host;
  const online = announced != null || (await portOpen(host, 443)) || (await portOpen(host, 80));
  if (announced) Object.assign(remembered, announced);
  cache.dishwasher = {
    ...cache.dishwasher,
    model: remembered.model,
    host,
    mac: remembered.mac,
    serial: remembered.serial,
    firmware: announced?.firmware ?? remembered.firmware,
    online,
    updatedAt: new Date().toISOString(),
  };
}

async function refreshAir() {
  try {
    const reading = await readAirConditioner();
    cache.ac = {
      ...cache.ac,
      host: reading.host,
      online: true,
      power: reading.power,
      mode: reading.mode,
      targetC: reading.targetC,
      roomC: reading.roomC,
      fan: reading.fan,
      updatedAt: new Date().toISOString(),
    };
  } catch {
    cache.ac = { ...cache.ac, online: false };
  }
}

let refreshing = false;

export async function refreshAppliances() {
  if (refreshing) return cache;
  refreshing = true;
  try {
    await Promise.all([refreshAir(), refreshDishwasher()]);
  } finally {
    refreshing = false;
  }
  return cache;
}

export function viewAppliances() {
  return cache;
}

export async function commandAir(input: { power?: boolean; mode?: AcMode; targetC?: number; fan?: number }) {
  const fields = wireFields(input);
  if (Object.keys(fields).length === 0) throw new Error("Порожня команда");
  const reading = await setAirConditioner(fields);
  cache.ac = {
    ...cache.ac,
    host: reading.host,
    online: true,
    power: reading.power,
    mode: reading.mode,
    targetC: reading.targetC,
    roomC: reading.roomC,
    fan: reading.fan,
    updatedAt: new Date().toISOString(),
  };
  return cache;
}

const timer = setInterval(() => {
  refreshAppliances().catch(() => undefined);
}, 8000);
timer.unref?.();
refreshAppliances().catch(() => undefined);
