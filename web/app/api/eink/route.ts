import { safeEqual } from "@/lib/auth";
import { einkPayload } from "@/lib/store";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/eink?key=<EINK_TOKEN> — компактні дані для Zectrix Note 4C
export async function GET(request: Request) {
  const expected = process.env.EINK_TOKEN ?? "";
  const given = new URL(request.url).searchParams.get("key") ?? "";
  if (!expected || !safeEqual(given, expected)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await einkPayload());
}
