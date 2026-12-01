"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

type Day = { d: number; m: number; known: boolean; off: string; ranges: string };
type Station = { id: string; model: string; name?: string; link: boolean; soc: number | null; grid: number; socHist: number[]; gridHist: string };
type Payload = {
  now: number;
  place: string;
  queue: string;
  planFresh: boolean;
  today: Day;
  tomorrow: Day;
  step: number;
  end: number;
  stations: Station[];
};

const MONTHS = ["січня", "лютого", "березня", "квітня", "травня", "червня", "липня", "серпня", "вересня", "жовтня", "листопада", "грудня"];
const STATION_COLORS = ["var(--orange)", "var(--blue)"];
const W = 720;
const X0 = 44;
const HOUR = (W - X0 - 8) / 24;

// Початок сьогоднішньої доби за київським часом (у секундах epoch)
function kyivMidnight(nowSec: number) {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Kyiv", hour: "numeric", minute: "numeric", second: "numeric", hourCycle: "h23" });
  const [h, m, s] = f.format(new Date(nowSec * 1000)).split(":").map(Number);
  return nowSec - (h * 3600 + m * 60 + s);
}

function duration(min: number) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h && m ? `${h} год ${m} хв` : h ? `${h} год` : `${m} хв`;
}

// Стан мережі у півгодинному слоті за всіма станціями: 0 / 1 / 2 (невідомо)
function factSlot(p: Payload, startSec: number) {
  let on = false;
  for (let b = Math.floor(startSec / p.step); b < Math.floor((startSec + 1800) / p.step) && b <= p.end; b++) {
    const k = 287 - (p.end - b);
    if (k < 0) continue;
    for (const st of p.stations) {
      if (st.gridHist[k] === "0") return 0;
      if (st.gridHist[k] === "1") on = true;
    }
  }
  return on ? 1 : 2;
}

function Row({ y, label, cells }: { y: number; label: string; cells: ("on" | "plan-off" | "fact-off" | "none")[] }) {
  return (
    <g>
      <text x={0} y={y + 13} className="sv-label">
        {label}
      </text>
      {cells.map((c, i) =>
        c === "none" ? null : (
          <rect
            key={i}
            x={X0 + (i * HOUR) / 2 + 1}
            y={y}
            width={HOUR / 2 - 2}
            height={18}
            rx={2}
            className={`sv-cell sv-${c}`}
          />
        ),
      )}
    </g>
  );
}

function Hours({ y }: { y: number }) {
  return (
    <g>
      {Array.from({ length: 9 }, (_, i) => i * 3).map((h) => (
        <text key={h} x={X0 + h * HOUR} y={y} textAnchor="middle" className="sv-hour">
          {String(h).padStart(2, "0")}
        </text>
      ))}
    </g>
  );
}

export default function Svitlo() {
  const [data, setData] = useState<Payload | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    const load = () =>
      fetch("/api/outage", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
        .then((p: Payload) => {
          setData(p);
          setError("");
        })
        .catch(() => setError("Не вдалося отримати дані"));
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);

  if (!data) return <main className="deck">{error ? <p className="bad">{error}</p> : <p className="sub">Завантаження…</p>}</main>;

  const mid = kyivMidnight(data.now);
  const nowMin = Math.floor((data.now - mid) / 60);
  const plan = data.today.off.split("").map((c) => (c === "1" ? "plan-off" : "on")) as ("on" | "plan-off")[];
  const fact = Array.from({ length: 48 }, (_, i) => {
    if (mid + i * 1800 > data.now) return "none" as const;
    const g = factSlot(data, mid + i * 1800);
    return g === 0 ? ("fact-off" as const) : g === 1 ? ("on" as const) : ("none" as const);
  });
  const planMin = data.today.off.split("").filter((c) => c === "1").length * 30;
  let factMin = 0;
  let firstKnown = 0;
  for (let b = Math.floor(mid / data.step); b <= data.end; b++) {
    const k = 287 - (data.end - b);
    if (k < 0) continue;
    const states = data.stations.map((s) => s.gridHist[k]);
    if (states.some((c) => c !== "-") && !firstKnown) firstKnown = b * data.step;
    if (states.includes("0")) factMin += data.step / 60;
  }
  const gridNow = data.stations.some((s) => s.link && s.grid === 0) ? 0 : data.stations.some((s) => s.link && s.grid === 1) ? 1 : 2;
  const planOffNow = data.today.off[Math.floor(nowMin / 30)] === "1";
  const nowX = X0 + (nowMin / 60) * HOUR;
  const chartTop = 96;
  const chartH = 110;
  const socPath = (st: Station) => {
    let d = "";
    let pen = false;
    for (let b = Math.floor(mid / data.step); b <= data.end; b++) {
      const k = 287 - (data.end - b);
      const v = k >= 0 ? st.socHist[k] : -1;
      if (v < 0) {
        pen = false;
        continue;
      }
      const x = X0 + ((b * data.step - mid) / 3600) * HOUR;
      const y = chartTop + chartH - (v / 100) * chartH;
      d += `${pen ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  const tomorrowPlan = data.tomorrow.off.split("").map((c) => (c === "1" ? "plan-off" : "on")) as ("on" | "plan-off")[];

  return (
    <main className="deck">
      <header className="hud">
        <div>
          <p className="kicker">
            <Link href="/">← Панель</Link> · <Link href="/settings">Налаштування</Link>
          </p>
          <h1>
            Світло · {data.place} {data.queue}
          </h1>
          <p className="sub">
            {data.today.d} {MONTHS[data.today.m - 1]} · план з Telegram, факт — вхід AC станцій
          </p>
        </div>
        <div className="hud-side">
          <span className={gridNow === 0 ? "chip sim" : "chip live"}>
            {gridNow === 0 ? "Світла немає" : gridNow === 1 ? "Світло є" : "Невідомо"}
            {gridNow !== 2 && (gridNow === 0) !== planOffNow ? " · поза графіком" : ""}
          </span>
        </div>
      </header>
      {error && <p className="bad">{error}</p>}
      {!data.planFresh && <p className="banner">Telegram зараз недоступний — показую останній збережений графік.</p>}

      <section className="slab sv">
        <h2>Сьогодні</h2>
        <svg viewBox={`0 0 ${W} 240`} className="sv-chart" role="img" aria-label="План і факт відключень сьогодні">
          <Hours y={12} />
          {data.today.known ? (
            <Row y={22} label="план" cells={plan} />
          ) : (
            <text x={X0} y={36} className="sv-label">
              графік на сьогодні не знайдено
            </text>
          )}
          <Row y={46} label="факт" cells={fact} />
          <line x1={nowX} x2={nowX} y1={18} y2={70} className="sv-now" />
          <text x={0} y={chartTop + 4} className="sv-label">
            100%
          </text>
          <text x={0} y={chartTop + chartH} className="sv-label">
            0%
          </text>
          <line x1={X0} x2={W - 8} y1={chartTop + chartH} y2={chartTop + chartH} className="sv-axis" />
          <line x1={X0} x2={W - 8} y1={chartTop} y2={chartTop} className="sv-grid" />
          <line x1={X0} x2={W - 8} y1={chartTop + chartH / 2} y2={chartTop + chartH / 2} className="sv-grid" />
          {data.stations.map((st, i) => (
            <path key={st.id} d={socPath(st)} className="sv-soc" style={{ stroke: STATION_COLORS[i % 2] }} />
          ))}
          <Hours y={chartTop + chartH + 18} />
        </svg>
        <p className="sv-summary">
          Без світла сьогодні: план <b>{data.today.known ? duration(planMin) : "?"}</b>, факт{" "}
          <b className="sv-red">{duration(factMin)}</b>
          {firstKnown > mid + 1800 ? ` (журнал з ${new Date(firstKnown * 1000).toLocaleTimeString("uk-UA", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Kyiv" })})` : ""}
          {data.today.ranges ? ` · за графіком: ${data.today.ranges}` : ""}
        </p>
        <p className="sv-legend">
          {data.stations.map((st, i) => (
            <span key={st.id}>
              <i style={{ background: STATION_COLORS[i % 2] }} /> {st.name ?? st.model} {st.soc != null ? `${Math.round(st.soc)} %` : "—"}
              {!st.link ? " (немає зв'язку)" : ""}
            </span>
          ))}
          <span>
            <i className="sv-key-on" /> світло є
          </span>
          <span>
            <i className="sv-key-plan" /> відключення за графіком
          </span>
          <span>
            <i className="sv-key-fact" /> фактично не було
          </span>
        </p>
      </section>

      <section className="slab sv">
        <h2>
          Завтра, {data.tomorrow.d} {MONTHS[data.tomorrow.m - 1]}
        </h2>
        {data.tomorrow.known ? (
          <>
            <svg viewBox={`0 0 ${W} 48`} className="sv-chart" role="img" aria-label="План відключень на завтра">
              <Hours y={12} />
              <Row y={22} label="план" cells={tomorrowPlan} />
            </svg>
            <p className="sv-summary">{data.tomorrow.ranges ? `Без світла: ${data.tomorrow.ranges}` : "Відключень не заплановано"}</p>
          </>
        ) : (
          <p className="sv-summary">Графік ще не опубліковано.</p>
        )}
      </section>
    </main>
  );
}
