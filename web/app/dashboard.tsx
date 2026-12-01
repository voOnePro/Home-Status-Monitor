"use client";

import { useEffect, useId, useState, type PointerEvent } from "react";
import type { AcMode, Appliances } from "@/lib/appliance-types";
import type { HostSnapshot } from "@/lib/host";
import type { HistoryPoint, StationSample } from "@/lib/types";

type Payload = {
  names?: Record<string, string>;
  demo: boolean;
  stations: StationSample[];
  history: HistoryPoint[];
  results: { stationId: string; command: string; status: string; reason: string }[];
};

const modeLabel: Record<AcMode, string> = {
  auto: "авто",
  cool: "холод",
  dry: "осушення",
  fan: "вентилятор",
  heat: "тепло",
};

const chargeLabel: Record<string, string> = {
  charging: "заряджається",
  discharging: "віддає енергію",
  idle: "спокій",
  unknown: "невідомо",
};

const linkLabel: Record<string, string> = {
  connected: "на зв'язку",
  stale: "дані застаріли",
  simulated: "симуляція",
  disconnected: "немає зв'язку",
};

const sourceLabel: Record<string, string> = {
  demo: "демонстрація",
  ble: "Bluetooth",
};

const placeLabel: Record<string, string> = {
  fossibot: "Тільки на комп'ютер",
  aferiy: "На квартиру",
};

const CHART_W = 280;
const CHART_H = 78;
const CHART_PAD = 6;
const CHART_WINDOW_MS = 30 * 60 * 1000;

function formatStamp(t: number, spanMs: number) {
  const date = new Date(t);
  const time = date.toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  if (spanMs < 6 * 60 * 60 * 1000) return time;
  return `${date.toLocaleDateString("uk-UA", { day: "2-digit", month: "2-digit" })} ${time}`;
}

function smoothLine(coords: { x: number; y: number }[]) {
  const n = (value: number) => value.toFixed(1);
  if (coords.length < 2) return "";
  let path = `M${n(coords[0].x)},${n(coords[0].y)}`;
  if (coords.length === 2) return `${path} L${n(coords[1].x)},${n(coords[1].y)}`;
  for (let index = 0; index < coords.length - 1; index += 1) {
    const prev = coords[Math.max(index - 1, 0)];
    const current = coords[index];
    const next = coords[index + 1];
    const after = coords[Math.min(index + 2, coords.length - 1)];
    const c1x = current.x + (next.x - prev.x) / 6;
    const c1y = current.y + (next.y - prev.y) / 6;
    const c2x = next.x - (after.x - current.x) / 6;
    const c2y = next.y - (after.y - current.y) / 6;
    path += ` C${n(c1x)},${n(c1y)} ${n(c2x)},${n(c2y)} ${n(next.x)},${n(next.y)}`;
  }
  return path;
}

function TimeChart({
  points,
  color,
  nowMs,
  formatValue,
  range,
}: {
  points: { t: string; value: number | null }[];
  color: string;
  nowMs: number | null;
  formatValue: (value: number) => string;
  range?: { min: number; max: number };
}) {
  const [hover, setHover] = useState<number | null>(null);
  const gradId = `glow${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const series = points
    .map((point) => ({ t: Date.parse(point.t), value: point.value }))
    .filter((point) => Number.isFinite(point.t))
    .sort((a, b) => a.t - b.t);
  const known = series.filter((point): point is { t: number; value: number } => point.value != null);
  if (known.length < 2) return <p className="muted">Ще немає історії</p>;

  const end = nowMs ?? known[known.length - 1].t;
  const start = known[0].t > end - CHART_WINDOW_MS ? known[0].t : end - CHART_WINDOW_MS;
  const spanT = end - start || 1;
  const visible = known.filter((point) => point.t >= start && point.t <= end + 1000);
  const plotted = visible.length >= 2 ? visible : known.slice(-2);
  const min = Math.min(...plotted.map((point) => point.value));
  const max = Math.max(...plotted.map((point) => point.value));
  const span = (max - min || 1) * 1.18;
  const mid = (min + max) / 2;
  const yMin = range?.min ?? mid - span / 2;
  const yMax = range?.max ?? mid + span / 2;
  const spanY = yMax - yMin || 1;
  const yFor = (value: number) => CHART_H - CHART_PAD - ((value - yMin) / spanY) * (CHART_H - CHART_PAD * 2);
  const coords = plotted.map((point) => ({
    ...point,
    x: CHART_PAD + ((point.t - start) / spanT) * (CHART_W - CHART_PAD * 2),
    y: yFor(point.value),
  }));
  const line = smoothLine(coords);
  const area = `${line} L${coords[coords.length - 1].x.toFixed(1)},${CHART_H} L${coords[0].x.toFixed(1)},${CHART_H} Z`;
  const latest = coords[coords.length - 1];
  const active = hover != null ? coords[hover] : null;
  const tipLeft = active ? Math.min(86, Math.max(14, (active.x / CHART_W) * 100)) : 0;

  function onMove(event: PointerEvent<SVGSVGElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!rect.width) return;
    const x = ((event.clientX - rect.left) / rect.width) * CHART_W;
    let best = 0;
    let bestDist = Infinity;
    coords.forEach((point, index) => {
      const dist = Math.abs(point.x - x);
      if (dist < bestDist) {
        best = index;
        bestDist = dist;
      }
    });
    setHover(best);
  }

  return (
    <div className="chart">
      <svg
        className="spark"
        viewBox={`0 0 ${CHART_W} ${CHART_H}`}
        role="img"
        aria-label={active ? `${formatStamp(active.t, spanT)} ${formatValue(active.value)}` : formatValue(latest.value)}
        onPointerMove={onMove}
        onPointerLeave={() => setHover(null)}
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.42" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${gradId})`} stroke="none" />
        {range &&
          [range.min, (range.min + range.max) / 2, range.max].map((mark) => {
            const y = yFor(mark);
            return (
              <g key={mark}>
                <line x1={CHART_PAD} x2={CHART_W - 26} y1={y} y2={y} stroke="var(--separator)" strokeWidth="1" />
                <text x={CHART_W - 2} y={y + 3} textAnchor="end" fill="var(--tertiary)" fontSize="11">
                  {mark}
                </text>
              </g>
            );
          })}
        <path className="trace-line" d={line} fill="none" stroke={color} strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" pathLength={100} />
        <path className="trace-pulse" d={line} fill="none" stroke="#f4fff8" strokeWidth="2" strokeLinecap="round" pathLength={100} />
        {active && (
          <line x1={active.x} x2={active.x} y1="2" y2={CHART_H - 2} stroke={color} strokeOpacity="0.45" strokeWidth="1" />
        )}
        <circle cx={latest.x} cy={latest.y} r="2.8" fill={color} />
        {active && <circle cx={active.x} cy={active.y} r="3.4" fill="var(--card)" stroke={color} strokeWidth="2" />}
      </svg>
      {active && (
        <div className="tip" style={{ left: `${tipLeft}%` }}>
          <b>{formatStamp(active.t, spanT)}</b>
          <span>{formatValue(active.value)}</span>
        </div>
      )}
      <div className="axis">
        <span>{formatStamp(start, spanT)}</span>
        <span>зараз</span>
      </div>
    </div>
  );
}

function num(value: number | null, suffix: string) {
  return value == null ? "—" : `${Math.round(value)}${suffix}`;
}

function hours(seconds: number) {
  const whole = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (whole >= 48) return `${Math.floor(whole / 24)} д ${whole % 24} год`;
  return `${whole} год ${minutes} хв`;
}

function pct(value: number | null) {
  return value == null ? "—" : `${Math.round(value)} %`;
}

export function Dashboard() {
  const [data, setData] = useState<Payload | null>(null);
  const [host, setHost] = useState<HostSnapshot | null>(null);
  const [home, setHome] = useState<Appliances | null>(null);
  const [targetDraft, setTargetDraft] = useState<number | null>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [now, setNow] = useState<Date | null>(null);

  async function reload() {
    const response = await fetch("/api/stations", { cache: "no-store" });
    if (!response.ok) {
      setError("Не вдалося прочитати стан");
      return;
    }
    const payload = (await response.json()) as Payload;
    setData(payload);
    setError("");
    setLimits((prev) => {
      const next = { ...prev };
      const active = document.activeElement?.id;
      for (const station of payload.stations) {
        if (station.chargeLimitPercent == null) continue;
        if (active === `limit-${station.stationId}`) continue;
        next[station.stationId] = station.chargeLimitPercent;
      }
      return next;
    });
  }

  async function reloadHome() {
    const response = await fetch("/api/appliances", { cache: "no-store" });
    if (!response.ok) return;
    const payload = (await response.json()) as Appliances;
    setHome(payload);
    if (document.activeElement?.id !== "ac-target" && payload.ac.targetC != null) setTargetDraft(payload.ac.targetC);
  }

  async function reloadHost() {
    const response = await fetch("/api/host", { cache: "no-store" });
    if (!response.ok) return;
    setHost((await response.json()) as HostSnapshot);
  }

  useEffect(() => {
    reload().catch(() => setError("Немає зв'язку з сервером"));
    reloadHost().catch(() => undefined);
    reloadHome().catch(() => undefined);
    const stationsTimer = setInterval(() => reload().catch(() => setError("Немає зв'язку з сервером")), 10000);
    const hostTimer = setInterval(() => reloadHost().catch(() => undefined), 4000);
    const homeTimer = setInterval(() => reloadHome().catch(() => undefined), 4000);
    return () => {
      clearInterval(stationsTimer);
      clearInterval(hostTimer);
      clearInterval(homeTimer);
    };
  }, []);

  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  async function sendHome(command: "power" | "mode" | "targetC" | "fan", value: boolean | number | string) {
    setError("");
    const response = await fetch("/api/appliances", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ device: "ac", command, value }),
    });
    if (!response.ok) setError("Кондиціонер не прийняв команду");
    else setHome((await response.json()) as Appliances);
  }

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

  const clock = now
    ? now.toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : "--:--:--";

  return (
    <main className="deck">
      <header className="hud">
        <div>
          <p className="kicker">Панель</p>
          <h1>Home Status</h1>
          <p className="sub">Тільки на комп'ютер · На квартиру · цей комп'ютер</p>
        </div>
        <div className="hud-side">
          <a className="chip live" href="/svitlo">Світло · графік</a>
          <a className="chip" href="/settings">Налаштування</a>
          <span className={data?.demo ? "chip sim" : "chip live"}>{data?.demo ? "Симуляція" : "Наживо"}</span>
          <time className="clock">{clock}</time>
        </div>
      </header>
      {data?.demo && (
        <p className="banner">
          Демонстрація без станцій. Живі цифри з'являться, коли ESP32 надішле телеметрію на /api/ingest.
        </p>
      )}
      {error && <p className="bad">{error}</p>}
      <section className="grid">
        {(data?.stations ?? []).map((station, index) => {
          const history = (data?.history ?? []).filter((point) => point.stationId === station.stationId);
          const ac = station.capabilities.acOutput;
          const limit = station.capabilities.chargeLimit;
          const source = station.capabilities.chargeSource;
          const limitValue = limits[station.stationId] ?? station.chargeLimitPercent ?? 80;
          const title = data?.names?.[station.stationId] ?? placeLabel[station.stationId] ?? station.name;
          const flow =
            station.chargeState === "charging" || station.chargeState === "discharging" ? station.chargeState : "idle";
          const flowWatts = flow === "charging" ? station.inputWatts : station.outputWatts;
          const fill = Math.max(0, Math.min(100, station.socPercent ?? 0));
          const remainLabel =
            station.chargeState === "charging"
              ? "До повного"
              : station.chargeState === "discharging"
                ? "До порожнього"
                : "Залишок";
          return (
            <article className={`slab ${station.stationId}`} key={station.stationId}>
              <header className="slab-head">
                <span className="index">0{index + 1}</span>
                <h2>{title}</h2>
                <span className={station.link === "connected" ? "led on" : "led"} title={station.link} />
              </header>
              <p className="protocol">{station.protocol}</p>
              <div className="readout">
                <div className={`gauge ${flow}`} style={{ ["--fill" as string]: fill }} aria-hidden>
                  <i />
                </div>
                <div>
                  <p className="soc">
                    {station.socPercent == null ? "—" : station.socPercent.toFixed(1)}
                    <small> %</small>
                  </p>
                  <p className="state">
                    {chargeLabel[station.chargeState] ?? station.chargeState} · {linkLabel[station.link] ?? station.link}
                    {station.link === "stale"
                      ? ` з ${new Date(station.timestamp).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit" })}`
                      : ""}{" "}
                    · {sourceLabel[station.source] ?? station.source}
                  </p>
                </div>
              </div>
              <div className={`lane ${flow}`} aria-hidden>
                <div className="lane-cell" style={{ ["--fill" as string]: fill }}>
                  <i />
                </div>
                <div className="lane-stream">
                  <span />
                  <span />
                  <span />
                  <span />
                  <span />
                </div>
                <p>
                  {chargeLabel[station.chargeState] ?? station.chargeState}
                  {flow !== "idle" && flowWatts != null ? ` · ${Math.round(flowWatts)} Вт` : ""}
                </p>
              </div>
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
                  <span>{remainLabel}</span>
                  <b>{num(station.remainingMinutes, " хв")}</b>
                </div>
                <div>
                  <span>Струм</span>
                  <b>—</b>
                  <em>немає в ESP-FBot</em>
                </div>
                <div>
                  <span>Температура</span>
                  <b>—</b>
                  <em>немає в ESP-FBot</em>
                </div>
              </div>
              <div className="charts">
                <div>
                  <p>Заряд, %</p>
                  <TimeChart
                    points={history.map((point) => ({ t: point.t, value: point.soc }))}
                    color="var(--blue)"
                    nowMs={now ? now.getTime() : null}
                    range={{ min: 0, max: 100 }}
                    formatValue={(value) => `${value.toFixed(1)} %`}
                  />
                </div>
                <div>
                  <p>Потужність, Вт</p>
                  <TimeChart
                    points={history.map((point) => ({ t: point.t, value: point.outputWatts }))}
                    color="var(--green)"
                    nowMs={now ? now.getTime() : null}
                    formatValue={(value) => `${Math.round(value)} Вт`}
                  />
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
                <div className="row">
                  <span>Ліміт зарядки {Math.round(limitValue)}%</span>
                  <input
                    id={`limit-${station.stationId}`}
                    type="range"
                    min={60}
                    max={100}
                    step={1}
                    value={limitValue}
                    disabled={!limit.supported}
                    aria-label={`Ліміт зарядки ${title}`}
                    onChange={(event) =>
                      setLimits((prev) => ({ ...prev, [station.stationId]: Number(event.target.value) }))
                    }
                    onPointerUp={(event) => send(station.stationId, "chargeLimit", Number(event.currentTarget.value))}
                    onKeyUp={(event) => {
                      if (event.key.startsWith("Arrow")) {
                        send(station.stationId, "chargeLimit", Number(event.currentTarget.value));
                      }
                    }}
                  />
                </div>
                <div className="row">
                  <span>Джерело зарядки</span>
                  <button disabled>Недоступно</button>
                </div>
                <details className="trace">
                  <summary>Протокол</summary>
                  <p>{ac.reason}</p>
                  <p>{limit.reason}</p>
                  <p>{source.reason}</p>
                </details>
              </div>
            </article>
          );
        })}
        <article className="slab host">
          <header className="slab-head">
            <span className="index">03</span>
            <h2>{host?.hostname ?? "Цей комп'ютер"}</h2>
            <span className={host ? "led on" : "led"} title={host ? "є вибірка" : "немає вибірки"} />
          </header>
          <p className="protocol">
            {host
              ? `${host.os} · ${hours(host.uptimeSec)}${
                  host.diskUsedGb != null && host.diskTotalGb != null
                    ? ` · диск ${host.diskUsedGb.toFixed(0)}/${host.diskTotalGb.toFixed(0)} ГБ`
                    : ""
                }`
              : "Зчитування Windows"}
          </p>
          {host ? (
            <div className="loads">
              <div>
                <p>ЦП</p>
                <b>{pct(host.cpuPercent)}</b>
                <TimeChart
                  points={host.history.map((point) => ({ t: point.t, value: point.cpu }))}
                  color="var(--indigo)"
                  nowMs={now ? now.getTime() : null}
                  range={{ min: 0, max: 100 }}
                  formatValue={(value) => `${value.toFixed(0)} %`}
                />
              </div>
              <div>
                <p>ОПЗ</p>
                <b>{pct(host.ramPercent)}</b>
                <span>
                  {host.ramUsedGb.toFixed(1)} / {host.ramTotalGb.toFixed(1)} ГБ
                </span>
                <TimeChart
                  points={host.history.map((point) => ({ t: point.t, value: point.ram }))}
                  color="var(--indigo)"
                  nowMs={now ? now.getTime() : null}
                  range={{ min: 0, max: 100 }}
                  formatValue={(value) => `${value.toFixed(0)} %`}
                />
              </div>
              <div>
                <p>Відеокарти</p>
                {host.gpus.length === 0 ? (
                  <span>немає даних</span>
                ) : (
                  host.gpus.map((gpu) => (
                    <div className="gpu" key={gpu.name}>
                      <b>{pct(gpu.load)}</b>
                      <span>{gpu.name}</span>
                      {gpu.memoryUsedMb != null && gpu.memoryTotalMb != null && (
                        <span>
                          {gpu.memoryUsedMb} / {gpu.memoryTotalMb} МБ
                        </span>
                      )}
                    </div>
                  ))
                )}
                <TimeChart
                  points={host.history.map((point) => ({ t: point.t, value: point.gpu }))}
                  color="var(--indigo)"
                  nowMs={now ? now.getTime() : null}
                  range={{ min: 0, max: 100 }}
                  formatValue={(value) => `${value.toFixed(0)} %`}
                />
              </div>
            </div>
          ) : (
            <p className="muted">Ще зчитую процесор, пам'ять і відеокарти…</p>
          )}
        </article>
      </section>
      <section className="grid home">
        <article className="slab dish">
          <header className="slab-head">
            <span className="index">04</span>
            <h2>Посудомийка</h2>
            <span className={home?.dishwasher.online ? "led on" : "led"} />
          </header>
          <p className="protocol">Bosch {home?.dishwasher.model ?? "SPV2XMX01E"} · Home Connect</p>
          <p className="presence">{home?.dishwasher.phase ?? (home?.dishwasher.online ? "на зв'язку" : "спить")}</p>
          <div className="metrics">
            <div>
              <span>Програма</span>
              <b>{home?.dishwasher.program ?? "—"}</b>
            </div>
            <div>
              <span>Залишок</span>
              <b>{home?.dishwasher.remainingLabel ?? "—"}</b>
            </div>
            <div>
              <span>Дверцята</span>
              <b>{home?.dishwasher.door ?? "—"}</b>
            </div>
            <div>
              <span>Хід</span>
              <b>{home?.dishwasher.progress == null ? "—" : `${home.dishwasher.progress} %`}</b>
            </div>
          </div>
          {!home?.dishwasher.authorized && (
            <p className="muted">Обліковий запис Home Connect ще не підтвердив доступ для цієї панелі.</p>
          )}
        </article>
        <article className="slab climate">
          <header className="slab-head">
            <span className="index">05</span>
            <h2>Cooper&Hunter</h2>
            <span className={home?.ac.online ? "led on" : "led"} />
          </header>
          <p className="protocol">Gree · {home?.ac.host ?? "—"}</p>
          <div className="readout">
            <p className="soc">
              {home?.ac.targetC ?? "—"}
              <small> °C</small>
            </p>
            <p className="state">
              {home?.ac.power ? "увімкнений" : "вимкнений"}
              {home?.ac.mode ? ` · ${modeLabel[home.ac.mode]}` : ""}
              {home?.ac.fan != null ? ` · вентилятор ${home.ac.fan === 0 ? "авто" : home.ac.fan}` : ""}
              {home?.ac.roomC != null ? ` · у кімнаті ${home.ac.roomC.toFixed(1)} °C` : ""}
            </p>
          </div>
          <div className="controls">
            <div className="row">
              <span>Живлення</span>
              <button
                type="button"
                disabled={!home?.ac.online || home.ac.power == null}
                onClick={() => sendHome("power", !home?.ac.power)}
              >
                {home?.ac.power ? "Вимкнути" : "Увімкнути"}
              </button>
            </div>
            <div className="row">
              <span>Ціль {targetDraft ?? home?.ac.targetC ?? "—"} °C</span>
              <input
                id="ac-target"
                type="range"
                min={16}
                max={30}
                step={1}
                value={targetDraft ?? home?.ac.targetC ?? 24}
                onChange={(event) => setTargetDraft(Number(event.target.value))}
                onMouseUp={(event) => sendHome("targetC", Number(event.currentTarget.value))}
                onTouchEnd={(event) => sendHome("targetC", Number(event.currentTarget.value))}
              />
            </div>
            <div className="modes">
              {(Object.keys(modeLabel) as AcMode[]).map((mode) => (
                <button
                  className={home?.ac.mode === mode ? "on" : ""}
                  key={mode}
                  type="button"
                  disabled={!home?.ac.online}
                  onClick={() => sendHome("mode", mode)}
                >
                  {modeLabel[mode]}
                </button>
              ))}
            </div>
          </div>
        </article>
      </section>
      <aside className="log">
        <h2>Журнал команд</h2>
        {(data?.results.length ?? 0) === 0 ? (
          <p>Команд ще не було.</p>
        ) : (
          <ul>
            {data?.results.slice(-4).map((item, index) => (
              <li key={`${item.stationId}-${item.command}-${index}`}>
                {item.stationId} · {item.command} · <b>{item.status}</b> · {item.reason}
              </li>
            ))}
          </ul>
        )}
      </aside>
    </main>
  );
}
