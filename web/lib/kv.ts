import { promises as fs } from "fs";
import path from "path";

// Невелике сховище «ключ → JSON»: Upstash Redis (на Vercel), інакше файл у web/data (локально), інакше пам'ять.
const REDIS_URL = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
const memory = globalThis as typeof globalThis & { __kv?: Map<string, string> };
const mem = () => (memory.__kv ??= new Map());

async function redis(command: unknown[]) {
  const response = await fetch(REDIS_URL as string, {
    method: "POST",
    headers: { Authorization: `Bearer ${REDIS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Upstash ${response.status}`);
  return (await response.json()) as { result?: string | null };
}

function fileFor(key: string) {
  return path.join(process.cwd(), "data", `${key.replace(/[^a-z0-9_-]/gi, "_")}.json`);
}

export async function kvGet<T>(key: string): Promise<T | null> {
  try {
    if (REDIS_URL && REDIS_TOKEN) {
      const { result } = await redis(["GET", key]);
      return result ? (JSON.parse(result) as T) : null;
    }
    if (!process.env.VERCEL) {
      return JSON.parse(await fs.readFile(fileFor(key), "utf8")) as T;
    }
  } catch {
    // немає значення або сховище недоступне — нижче пам'ять
  }
  const raw = mem().get(key);
  return raw ? (JSON.parse(raw) as T) : null;
}

export async function kvSet(key: string, value: unknown) {
  const raw = JSON.stringify(value);
  mem().set(key, raw);
  if (REDIS_URL && REDIS_TOKEN) {
    await redis(["SET", key, raw]);
    return;
  }
  if (!process.env.VERCEL) {
    await fs.mkdir(path.dirname(fileFor(key)), { recursive: true });
    await fs.writeFile(fileFor(key), raw);
  }
}
