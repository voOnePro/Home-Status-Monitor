import type { Buckets, HistoryPoint } from "./types";

export const BUCKET_STEP = 300; // 5 хв
export const BUCKET_LEN = 576; // 48 год

type Sample = { stationId: string; soc: number | null; grid: 0 | 1 | 2; inW: number | null; outW: number | null };

function emptyStation() {
  return {
    soc: Array<number | null>(BUCKET_LEN).fill(null),
    grid: "-".repeat(BUCKET_LEN),
    inW: Array<number | null>(BUCKET_LEN).fill(null),
    outW: Array<number | null>(BUCKET_LEN).fill(null),
  };
}

/** Зсуває журнал до кошика `bucket` і записує свіжі заміри. «Без мережі» хоч раз у кошику — перемагає. */
export function addSamples(current: Buckets | undefined, samples: Sample[], nowMs: number): Buckets {
  const bucket = Math.floor(nowMs / 1000 / BUCKET_STEP);
  const b: Buckets = current && current.step === BUCKET_STEP ? current : { step: BUCKET_STEP, end: bucket, stations: {} };
  const shift = bucket - b.end;
  if (shift < 0) return b; // годинник пішов назад — ігноруємо
  for (const id of Object.keys(b.stations)) {
    const st = b.stations[id];
    if (shift >= BUCKET_LEN) {
      b.stations[id] = emptyStation();
    } else if (shift > 0) {
      st.soc = st.soc.slice(shift).concat(Array(shift).fill(null));
      st.inW = st.inW.slice(shift).concat(Array(shift).fill(null));
      st.outW = st.outW.slice(shift).concat(Array(shift).fill(null));
      st.grid = st.grid.slice(shift) + "-".repeat(shift);
    }
  }
  b.end = bucket;
  const last = BUCKET_LEN - 1;
  for (const s of samples) {
    const st = (b.stations[s.stationId] ??= emptyStation());
    if (s.soc != null) st.soc[last] = Math.round(s.soc);
    if (s.inW != null) st.inW[last] = Math.round(s.inW);
    if (s.outW != null) st.outW[last] = Math.round(s.outW);
    const prev = st.grid[last];
    const next = s.grid === 0 ? "0" : s.grid === 1 && prev === "-" ? "1" : prev;
    st.grid = st.grid.slice(0, last) + next;
  }
  return b;
}

/** Останні n кошиків станції (для Note 4C); якщо журнал відстає від «зараз» — доповнюємо невідомими. */
export function tail(b: Buckets | undefined, stationId: string, n: number, nowMs: number) {
  const nowBucket = Math.floor(nowMs / 1000 / BUCKET_STEP);
  const soc: number[] = [];
  let grid = "";
  for (let k = 0; k < n; k++) {
    const bucket = nowBucket - (n - 1) + k;
    const st = b?.stations[stationId];
    const i = b ? BUCKET_LEN - 1 - (b.end - bucket) : -1;
    if (!st || i < 0 || i >= BUCKET_LEN) {
      soc.push(-1);
      grid += "-";
    } else {
      soc.push(st.soc[i] ?? -1);
      grid += st.grid[i];
    }
  }
  return { end: nowBucket, soc, grid };
}

/** Точки для графіків панелі (кожен кошик з відомим зарядом). */
export function toHistory(b: Buckets | undefined, sinceMs: number): HistoryPoint[] {
  if (!b) return [];
  const out: HistoryPoint[] = [];
  for (const [id, st] of Object.entries(b.stations)) {
    for (let i = 0; i < BUCKET_LEN; i++) {
      const t = (b.end - (BUCKET_LEN - 1) + i) * BUCKET_STEP * 1000;
      if (t < sinceMs || st.soc[i] == null) continue;
      out.push({ stationId: id, t: new Date(t).toISOString(), soc: st.soc[i], inputWatts: st.inW[i], outputWatts: st.outW[i] });
    }
  }
  return out;
}

export type BoardHistory = {
  end: number;
  step: number;
  stations: Record<string, { soc: number[]; grid: string }>;
};

/** Дозаповнює журнал історією з плати: лише кошики, яких на сервері немає (прогалини, коли POST не доходив). */
export function mergeBoardHistory(current: Buckets | undefined, board: BoardHistory | undefined): Buckets | undefined {
  if (!current || !board || board.step !== current.step || !board.stations) return current;
  for (const [id, h] of Object.entries(board.stations)) {
    const st = current.stations[id];
    if (!st || !Array.isArray(h.soc) || typeof h.grid !== "string") continue;
    const n = h.soc.length;
    let grid = st.grid;
    for (let k = 0; k < n; k++) {
      const bucket = board.end - (n - 1) + k;
      const i = BUCKET_LEN - 1 - (current.end - bucket);
      if (i < 0 || i >= BUCKET_LEN) continue;
      const soc = h.soc[k];
      if (st.soc[i] == null && typeof soc === "number" && soc >= 0 && soc <= 100) st.soc[i] = soc;
      const g = h.grid[k];
      if (grid[i] === "-" && (g === "0" || g === "1")) grid = grid.slice(0, i) + g + grid.slice(i + 1);
    }
    st.grid = grid;
  }
  return current;
}
