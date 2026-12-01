import { kvGet, kvSet } from "./kv";
import { DEFAULT_SETTINGS, REFRESH_OPTIONS, type DeviceStatus, type Settings } from "./settings-shared";

export * from "./settings-shared";

const KEY = "hs:settings";

export async function loadSettings(): Promise<Settings> {
  const stored = await kvGet<Partial<Settings>>(KEY);
  if (!stored) return DEFAULT_SETTINGS;
  // Нові поля з'являються з типовими значеннями
  return {
    ...DEFAULT_SETTINGS,
    ...stored,
    weather: { ...DEFAULT_SETTINGS.weather, ...stored.weather },
    outage: { ...DEFAULT_SETTINGS.outage, ...stored.outage },
    device: { ...DEFAULT_SETTINGS.device, ...stored.device },
    stations: {
      ...DEFAULT_SETTINGS.stations,
      ...stored.stations,
      names: { ...DEFAULT_SETTINGS.stations.names, ...stored.stations?.names },
    },
    ui: { ...DEFAULT_SETTINGS.ui, ...stored.ui },
    currencies: stored.currencies ?? DEFAULT_SETTINGS.currencies,
  };
}

type Errors = Record<string, string>;

function text(v: unknown, max: number) {
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

function hour(v: unknown) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 0 && n <= 23 ? n : null;
}

/** Перевіряє дані з форми; повертає або нові налаштування, або помилки по полях */
export function validate(input: unknown, current: Settings): { settings?: Settings; errors?: Errors } {
  const raw = (input ?? {}) as Record<string, Record<string, unknown> | unknown[]>;
  const w = (raw.weather ?? {}) as Record<string, unknown>;
  const o = (raw.outage ?? {}) as Record<string, unknown>;
  const d = (raw.device ?? {}) as Record<string, unknown>;
  const s = (raw.stations ?? {}) as Record<string, unknown>;
  const u = (raw.ui ?? {}) as Record<string, unknown>;
  const c = Array.isArray(raw.currencies) ? raw.currencies : [];
  const errors: Errors = {};

  const city = text(w.city, 31);
  const lat = Number(w.lat);
  const lon = Number(w.lon);
  if (!city) errors["weather.city"] = "Вкажіть місто";
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) errors["weather.lat"] = "Широта від -90 до 90";
  if (!Number.isFinite(lon) || lon < -180 || lon > 180) errors["weather.lon"] = "Довгота від -180 до 180";

  const channel = text(o.channel, 40).replace(/^@|^https?:\/\/t\.me\/(s\/)?/i, "");
  const queue = text(o.queue, 7);
  const place = text(o.place, 23);
  if (!/^[A-Za-z0-9_]{5,32}$/.test(channel)) errors["outage.channel"] = "Ім'я каналу: 5–32 латинські літери, цифри або _";
  if (!/^\d{1,2}\.\d{1,2}$/.test(queue)) errors["outage.queue"] = "Черга у форматі 3.1";
  if (!place) errors["outage.place"] = "Вкажіть підпис";

  const cur = [text(c[0], 3).toUpperCase(), text(c[1], 3).toUpperCase()] as [string, string];
  if (!/^[A-Z]{3}$/.test(cur[0])) errors["currencies.0"] = "Код валюти з 3 літер";
  if (!/^[A-Z]{3}$/.test(cur[1])) errors["currencies.1"] = "Код валюти з 3 літер";

  const refresh = Number(d.refreshMinutes);
  if (!REFRESH_OPTIONS.includes(refresh)) errors["device.refreshMinutes"] = "Оберіть інтервал зі списку";
  const quietFrom = hour(d.quietFrom);
  const quietTo = hour(d.quietTo);
  const quietEnabled = d.quietEnabled === true;
  if (quietEnabled && (quietFrom == null || quietTo == null || quietFrom === quietTo)) {
    errors["device.quiet"] = "Початок і кінець нічної паузи мають відрізнятися";
  }
  const startScreen = d.startScreen === "outage" ? "outage" : "dashboard";
  const outageTheme = d.outageTheme === "dark" ? "dark" : "light";
  const theme = u.theme === "dark" || u.theme === "auto" ? u.theme : "light";

  const localUrl = text(s.localUrl, 95);
  const rawNames = (s.names ?? {}) as Record<string, unknown>;
  const names: Record<string, string> = {};
  for (const id of Object.keys(DEFAULT_SETTINGS.stations.names)) {
    names[id] = text(rawNames[id], 16);
    if (!names[id]) errors[`stations.names.${id}`] = "Вкажіть назву (до 16 символів)";
  }
  if (localUrl && !/^http:\/\/[\w.-]+(:\d+)?\/\S*$/.test(localUrl)) {
    errors["stations.localUrl"] = "Адреса виду http://192.168.0.150/status.json";
  }

  if (Object.keys(errors).length) return { errors };
  return {
    settings: {
      version: current.version + 1,
      updatedAt: new Date().toISOString(),
      weather: { city, lat: Math.round(lat * 10000) / 10000, lon: Math.round(lon * 10000) / 10000 },
      outage: { channel, queue, place },
      currencies: cur,
      device: {
        refreshMinutes: refresh,
        quietEnabled,
        quietFrom: quietFrom ?? 0,
        quietTo: quietTo ?? 6,
        startScreen,
        outageTheme,
      },
      stations: { localUrl, names },
      ui: { theme },
    },
  };
}

export async function saveSettings(settings: Settings) {
  await kvSet(KEY, settings);
}

/** Компактний вигляд для Note 4C (усе, що прошивка застосовує сама) */
export function deviceSettings(s: Settings) {
  return {
    v: s.version,
    city: s.weather.city,
    lat: s.weather.lat,
    lon: s.weather.lon,
    cur1: s.currencies[0],
    cur2: s.currencies[1],
    refresh: s.device.refreshMinutes,
    quiet: s.device.quietEnabled,
    quietFrom: s.device.quietFrom,
    quietTo: s.device.quietTo,
    start: s.device.startScreen,
    theme: s.device.outageTheme,
    channel: s.outage.channel,
    queue: s.outage.queue,
    place: s.outage.place,
    localUrl: s.stations.localUrl,
  };
}

export async function saveDeviceStatus(status: DeviceStatus) {
  await kvSet("hs:device", status);
}

export async function loadDeviceStatus() {
  return kvGet<DeviceStatus>("hs:device");
}
