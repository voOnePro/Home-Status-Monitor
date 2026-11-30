// Графік погодинних відключень (ГПВ) з публічного Telegram-каналу обленерго (t.me/s/<канал>).
// З кожного допису з графіком береться рядок черги ("3.1 06:00 - 08:00, 11:00 - 14:00") і дата ("1 грудня").
// Кілька дописів на одну дату (оновлення графіка) — перемагає найновіший.

export const OUTAGE_CHANNEL = process.env.OUTAGE_CHANNEL || "pat_cherkasyoblenergo";
export const OUTAGE_QUEUE = process.env.OUTAGE_QUEUE || "3.1";
export const OUTAGE_PLACE = process.env.OUTAGE_PLACE || "Черкаси";
export const TZ = "Europe/Kyiv";

const MONTHS = [
  "січня", "лютого", "березня", "квітня", "травня", "червня",
  "липня", "серпня", "вересня", "жовтня", "листопада", "грудня",
];

export type OutageDay = {
  day: number;
  month: number; // 1..12
  known: boolean;
  /** 48 півгодинних слотів, true — світла немає */
  off: boolean[];
  ranges: string;
};

export type OutageSchedule = {
  fetched: boolean;
  fetchedAt: string;
  today: OutageDay;
  tomorrow: OutageDay;
};

/** День і місяць у Києві для моменту `ms` */
export function kyivDate(ms: number) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "numeric", day: "numeric" })
    .formatToParts(new Date(ms))
    .reduce<Record<string, string>>((acc, p) => ((acc[p.type] = p.value), acc), {});
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}

function decode(html: string) {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

type Post = { id: number; text: string };

function parsePosts(html: string): Post[] {
  const posts: Post[] = [];
  for (const chunk of html.split('<div class="tgme_widget_message_wrap').slice(1)) {
    const id = Number(/data-post="[^"/]+\/(\d+)"/.exec(chunk)?.[1] ?? 0);
    const body = /<div class="tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/.exec(chunk)?.[1];
    if (body) posts.push({ id, text: decode(body) });
  }
  return posts;
}

function findDate(text: string) {
  const re = new RegExp(`(\\d{1,2})\\s+(${MONTHS.join("|")})`);
  const m = re.exec(text);
  if (!m) return null;
  const day = Number(m[1]);
  if (day < 1 || day > 31) return null;
  return { day, month: MONTHS.indexOf(m[2]) + 1 };
}

function emptyDay(day: number, month: number): OutageDay {
  return { day, month, known: false, off: Array(48).fill(false), ranges: "" };
}

function parseSchedule(post: Post, queue: string): OutageDay | null {
  const t = post.text;
  if (!/ГПВ|відключень|відсутності/.test(t)) return null;
  const date = findDate(t);
  if (!date) return null;
  const d = emptyDay(date.day, date.month);
  const esc = queue.replace(/\./g, "\\.");
  const line = t.split("\n").find((l) => new RegExp(`^\\s*${esc}(?![\\d.])`).test(l));
  if (line) {
    const times = [...line.slice(line.indexOf(queue) + queue.length).matchAll(/(\d{1,2}):(\d{2})/g)].map(
      (m) => Number(m[1]) * 60 + Number(m[2]),
    );
    const ranges: string[] = [];
    for (let i = 0; i + 1 < times.length; i += 2) {
      const a = times[i];
      let b = times[i + 1];
      if (b <= a) b = 24 * 60; // "22:00 - 00:00"
      for (let s = 0; s < 48; s++) {
        const mid = s * 30 + 15;
        if (mid >= a && mid < b) d.off[s] = true;
      }
      const hm = (v: number) => `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
      ranges.push(`${hm(a)}-${hm(b)}`);
    }
    d.ranges = ranges.join(", ");
  } else if (!(/ГПВ|погодинних/.test(t) && /не застосов|скасов/.test(t))) {
    return null; // допис про ГПВ без нашої черги (напр. графік обмеження потужності)
  }
  d.known = true;
  return d;
}

async function fetchPage(url: string) {
  const response = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (HomeStatus)" },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Telegram ${response.status}`);
  return parsePosts(await response.text());
}

export async function fetchOutageSchedule(nowMs = Date.now()): Promise<OutageSchedule> {
  const t = kyivDate(nowMs);
  const n = kyivDate(nowMs + 24 * 3600 * 1000);
  const result: OutageSchedule = {
    fetched: false,
    fetchedAt: new Date(nowMs).toISOString(),
    today: emptyDay(t.day, t.month),
    tomorrow: emptyDay(n.day, n.month),
  };
  const base = `https://t.me/s/${OUTAGE_CHANNEL}`;
  const byDate = new Map<string, OutageDay>();
  const apply = (posts: Post[], keepExisting: boolean) => {
    for (const post of posts.sort((a, b) => a.id - b.id)) {
      const d = parseSchedule(post, OUTAGE_QUEUE);
      if (!d) continue;
      const key = `${d.day}.${d.month}`;
      if (keepExisting && byDate.has(key)) continue;
      byDate.set(key, d);
    }
  };
  try {
    const posts = await fetchPage(base);
    result.fetched = posts.length > 0;
    apply(posts, false);
    // Сьогоднішній графік міг випасти з останніх 20 дописів — дивимось сторінку раніше
    if (!byDate.has(`${t.day}.${t.month}`) && posts.length) {
      const minId = Math.min(...posts.map((p) => p.id));
      apply(await fetchPage(`${base}?before=${minId}`), true);
    }
  } catch {
    result.fetched = false;
  }
  result.today = byDate.get(`${t.day}.${t.month}`) ?? result.today;
  result.tomorrow = byDate.get(`${n.day}.${n.month}`) ?? result.tomorrow;
  return result;
}
