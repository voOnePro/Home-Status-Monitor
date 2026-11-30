import { commandAir, refreshAppliances, viewAppliances } from "@/lib/appliances";
import type { AcMode } from "@/lib/appliance-types";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const modes = new Set<AcMode>(["auto", "cool", "dry", "fan", "heat"]);

export async function GET() {
  // Комп'ютер і побутова техніка доступні лише з домашньої мережі, не з Vercel
  if (process.env.VERCEL) return NextResponse.json({ ok: false, error: "local-only" }, { status: 501 });
  if (!viewAppliances().ac.updatedAt && !viewAppliances().dishwasher.updatedAt) await refreshAppliances();
  return NextResponse.json(viewAppliances());
}

export async function POST(request: Request) {
  if (process.env.VERCEL) return NextResponse.json({ ok: false, error: "local-only" }, { status: 501 });
  const body = (await request.json()) as {
    device?: string;
    command?: "power" | "mode" | "targetC" | "fan";
    value?: boolean | number | string;
  };
  if (body.device !== "ac") return NextResponse.json({ ok: false, error: "device" }, { status: 400 });
  try {
    if (body.command === "power" && typeof body.value === "boolean") {
      return NextResponse.json(await commandAir({ power: body.value }));
    }
    if (body.command === "mode" && typeof body.value === "string" && modes.has(body.value as AcMode)) {
      return NextResponse.json(await commandAir({ mode: body.value as AcMode }));
    }
    if (
      body.command === "targetC" &&
      typeof body.value === "number" &&
      Number.isInteger(body.value) &&
      body.value >= 16 &&
      body.value <= 30
    ) {
      return NextResponse.json(await commandAir({ targetC: body.value }));
    }
    if (body.command === "fan" && typeof body.value === "number" && Number.isInteger(body.value) && body.value >= 0 && body.value <= 5) {
      return NextResponse.json(await commandAir({ fan: body.value }));
    }
  } catch {
    return NextResponse.json({ ok: false, error: "offline" }, { status: 502 });
  }
  return NextResponse.json({ ok: false, error: "command" }, { status: 400 });
}
