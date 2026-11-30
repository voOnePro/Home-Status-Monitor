import { safeEqual } from "@/lib/auth";
import { saveDeviceStatus } from "@/lib/settings";
import { einkPayload } from "@/lib/store";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/eink?key=<EINK_TOKEN> — компактні дані для Zectrix Note 4C
export async function GET(request: Request) {
  const expected = process.env.EINK_TOKEN ?? "";
  const params = new URL(request.url).searchParams;
  const given = params.get("key") ?? "";
  if (!expected || !safeEqual(given, expected)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  // Note 4C повідомляє, яку версію налаштувань застосувала, заряд і поточний екран
  const num = (v: string | null) => (v != null && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
  await saveDeviceStatus({
    at: new Date().toISOString(),
    version: num(params.get("v")),
    battery: num(params.get("bat")),
    screen: params.get("screen"),
  }).catch(() => undefined);
  return NextResponse.json(await einkPayload());
}
