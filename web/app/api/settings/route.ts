import { loadDeviceStatus, loadSettings, saveSettings, validate } from "@/lib/settings";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const [settings, device] = await Promise.all([loadSettings(), loadDeviceStatus()]);
  return NextResponse.json({ settings, device });
}

export async function PUT(request: Request) {
  const current = await loadSettings();
  const body = await request.json().catch(() => null);
  const result = validate(body, current);
  if (!result.settings) return NextResponse.json({ ok: false, errors: result.errors }, { status: 400 });
  await saveSettings(result.settings);
  return NextResponse.json({ ok: true, settings: result.settings });
}
