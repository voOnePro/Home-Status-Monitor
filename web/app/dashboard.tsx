"use client";

import { useEffect, useState } from "react";
import type { HistoryPoint, StationSample } from "@/lib/types";

type Payload = {
  demo: boolean;
  stations: StationSample[];
  history: HistoryPoint[];
  results: { stationId: string; command: string; status: string; reason: string }[];
};

const chargeLabel: Record<string, string> = {
  charging: "заряджається",
  discharging: "віддає енергію",
  idle: "спокій",
  unknown: "невідомо",
};

function Spark({ points, field, color }: { points: HistoryPoint[]; field: "soc" | "inputWatts" | "outputWatts"; color: string }) {
  const values = points.map((point) => point[field]).filter((value): value is number => value != null);
  if (values.length < 2) return <p className="muted">Ще немає історії</p>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const d = values
    .map((value, index) => {
      const x = (index / (values.length - 1)) * 280;
      const y = 72 - ((value - min) / span) * 62;
      return `${index ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  return (
    <svg className="spark" viewBox="0 0 280 78" role="img">
      <path d={d} fill="none" stroke={color} strokeWidth="1.6" />
    </svg>
  );
}

function num(value: number | null, suffix: string) {
  return value == null ? "—" : `${Math.round(value)}${suffix}`;
}

export function Dashboard() {
  const [data, setData] = useState<Payload | null>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [error, setError] = useState("");

  async function reload() {
    const response = await fetch("/api/stations", { cache: "no-store" });
    if (!response.ok) {
      setError("Не вдалося прочитати стан");
      return;
    }
    const payload = (await response.json()) as Payload;
    setData(payload);
    setLimits((prev) => {
      const next = { ...prev };
      for (const station of payload.stations) {
        if (next[station.stationId] == null && station.chargeLimitPercent != null) {
          next[station.stationId] = station.chargeLimitPercent;
        }
      }
      return next;
    });
  }

  useEffect(() => {
    reload().catch(() => setError("Немає зв'язку з сервером"));
    const timer = setInterval(() => reload().catch(() => setError("Немає зв'язку з сервером")), 5000);
    return () => clearInterval(timer);
  }, []);

  async function send(stationId: string, command: "acOutput" | "chargeLimit" | "chargeSource", value: boolean | number | string) {
    setError("");
    const response = await fetch("/api/commands", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ stationId, command, value }),
    });
    if (!response.ok) setError("Команду відхилено");
    await reload();
  }

  return (
    <main className="shell">
      <header className="top">
        <div>
          <p className="mark">HOMESTATUS</p>
          <h1>Fossibot F2400 і Aferiy P210</h1>
        </div>
        <p className="muted">Радіозв'язок. Корпус станції не відкриваємо.</p>
      </header>
      {data?.demo && (
        <p className="banner">
          Зараз на екрані демонстрація без станцій. Живі цифри з'являться, коли ESP32 надішле телеметрію на /api/ingest.
        </p>
      )}
      {error && <p className="bad">{error}</p>}
      <section className="grid">
        {(data?.stations ?? []).map((station) => {
          const history = (data?.history ?? []).filter((point) => point.stationId === station.stationId);
          const ac = station.capabilities.acOutput;
          const limit = station.capabilities.chargeLimit;
          const source = station.capabilities.chargeSource;
          const limitValue = limits[station.stationId] ?? station.chargeLimitPercent ?? 80;
          return (
            <article className="panel" key={station.stationId}>
              <header>
                <h2>{station.name}</h2>
                <span className="protocol">{station.protocol}</span>
              </header>
              <p className="soc">
                {station.socPercent == null ? "—" : station.socPercent.toFixed(1)}
                <span> %</span>
              </p>
              <p className="muted">
                {chargeLabel[station.chargeState] ?? station.chargeState} · зв'язок {station.link} · {station.source}
              </p>
              <div className="metrics">
                <div>
                  <span>Вхід</span>
                  <b>{num(station.inputWatts, " Вт")}</b>
                </div>
                <div>
                  <span>Вихід</span>
                  <b>{num(station.outputWatts, " Вт")}</b>
                </div>
                <div>
                  <span>Напруга AC</span>
                  <b>{station.voltage == null ? "—" : `${station.voltage.toFixed(1)} В`}</b>
                </div>
                <div>
                  <span>Залишок</span>
                  <b>{num(station.remainingMinutes, " хв")}</b>
                </div>
                <div>
                  <span>Струм</span>
                  <b>— </b>
                  <span>немає в ESP-FBot</span>
                </div>
                <div>
                  <span>Температура</span>
                  <b>— </b>
                  <span>немає в ESP-FBot</span>
                </div>
              </div>
              <div className="charts">
                <div>
                  <p>Заряд, %</p>
                  <Spark points={history} field="soc" color="#3dfff3" />
                </div>
                <div>
                  <p>Потужність, Вт</p>
                  <Spark points={history} field="outputWatts" color="#ff2bd6" />
                </div>
              </div>
              <div className="controls">
                <div className="row">
                  <span>Вихід AC {station.acOutput ? "увімкнено" : station.acOutput == null ? "невідомо" : "вимкнено"}</span>
                  <button
                    disabled={!ac.supported || station.acOutput == null}
                    onClick={() => send(station.stationId, "acOutput", !station.acOutput)}
                  >
                    {station.acOutput ? "Вимкнути" : "Увімкнути"}
                  </button>
                </div>
                <p className="reason">{ac.reason}</p>
                <div className="row">
                  <span>Ліміт зарядки {Math.round(limitValue)}%</span>
                  <input
                    type="range"
                    min={60}
                    max={100}
                    step={1}
                    value={limitValue}
                    disabled={!limit.supported}
                    onChange={(event) =>
                      setLimits((prev) => ({ ...prev, [station.stationId]: Number(event.target.value) }))
                    }
                    onMouseUp={() => send(station.stationId, "chargeLimit", limitValue)}
                    onTouchEnd={() => send(station.stationId, "chargeLimit", limitValue)}
                  />
                </div>
                <p className="reason">{limit.reason}</p>
                <div className="row">
                  <span>Джерело зарядки</span>
                  <button disabled>Недоступно</button>
                </div>
                <p className="reason">{source.reason}</p>
              </div>
            </article>
          );
        })}
      </section>
    </main>
  );
}
