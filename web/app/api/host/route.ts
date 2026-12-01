import { readHost } from "@/lib/host";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  // Комп'ютер і побутова техніка доступні лише з домашньої мережі, не з Vercel
  if (process.env.VERCEL) return NextResponse.json({ ok: false, error: "local-only" }, { status: 501 });
  return NextResponse.json(await readHost());
}
