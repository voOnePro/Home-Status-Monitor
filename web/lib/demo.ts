import type { StationSample } from "./types";

const AC_REASON =
  "Демонстрація в браузері. На станцію команда не йде, доки ESP32 не почне слати живі дані.";
const LIMIT_REASON = "Демонстрація змінює лише локальний ліміт. Діапазон 60–100, як у ESP-FBot на платі.";
const SOURCE_REASON =
  "Джерело зарядки не підтримане. У ESP-FBot немає такої команди ні для F2400, ні для P210.";

function wave(now: number, period: number, phase: number) {
  return Math.sin((now / period + phase) * Math.PI * 2);
}

export function demoStation(stationId: string, now = Date.now()): StationSample {
  const aferiy = stationId === "aferiy";
  const t = now / 1000;
  const charging = wave(t, aferiy ? 280 : 360, aferiy ? 0.2 : 0) > 0;
  const soc = aferiy ? 42 + (wave(t, 900, 0.4) + 1) * 18 : 62 + (wave(t, 1100, 0.1) + 1) * 14;
  const input = charging ? (aferiy ? 260 : 480) + Math.round(wave(t, 40, 0) * 20) : 0;
  const output = Math.max(40, Math.round((aferiy ? 110 : 190) + wave(t, 25, 0.3) * 35));
  return {
    stationId,
    name: aferiy ? "Aferiy P210" : "Fossibot F2400",
    model: aferiy ? "P210" : "F2400",
    protocol: "demo",
    source: "demo",
    link: "simulated",
    socPercent: Math.round(soc * 10) / 10,
    inputWatts: input,
    outputWatts: output,
    libraryTotalWatts: null,
    voltage: aferiy ? 230.1 : 229.4,
    current: null,
    remainingMinutes: charging ? (aferiy ? 150 : 96) : aferiy ? 260 : 340,
    temperatureC: null,
    acOutput: true,
    usbOutput: false,
    dcOutput: false,
    lightOutput: false,
    chargeState: charging ? "charging" : "discharging",
    chargeLimitPercent: aferiy ? 90 : 100,
    acInHz: null,
    grid: 2,
    timestamp: new Date(now).toISOString(),
    capabilities: {
      acOutput: { supported: true, reason: AC_REASON },
      chargeLimit: { supported: true, reason: LIMIT_REASON },
      chargeSource: { supported: false, reason: SOURCE_REASON },
    },
  };
}

export function demoHistory(stationId: string, now = Date.now()) {
  const points = [];
  for (let i = 48; i >= 0; i--) {
    const t = now - i * 15 * 60 * 1000;
    const sample = demoStation(stationId, t);
    points.push({
      stationId,
      t: new Date(t).toISOString(),
      soc: sample.socPercent,
      inputWatts: sample.inputWatts,
      outputWatts: sample.outputWatts,
    });
  }
  return points;
}
