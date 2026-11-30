import { enqueue } from "@/lib/store";
import { STATION_IDS } from "@/lib/types";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const body = (await request.json()) as {
    stationId?: string;
    command?: "acOutput" | "usbOutput" | "dcOutput" | "lightOutput" | "chargeLimit" | "chargeSource";
    value?: boolean | number | string;
  };
  if (!body.stationId || !STATION_IDS.includes(body.stationId as (typeof STATION_IDS)[number])) {
    return NextResponse.json({ ok: false, error: "station" }, { status: 400 });
  }
  if (
    body.command !== "acOutput" &&
    body.command !== "usbOutput" &&
    body.command !== "dcOutput" &&
    body.command !== "lightOutput" &&
    body.command !== "chargeLimit" &&
    body.command !== "chargeSource"
  ) {
    return NextResponse.json({ ok: false, error: "command" }, { status: 400 });
  }
  if (
    (body.command === "acOutput" ||
      body.command === "usbOutput" ||
      body.command === "dcOutput" ||
      body.command === "lightOutput") &&
    typeof body.value !== "boolean"
  ) {
    return NextResponse.json({ ok: false, error: "value" }, { status: 400 });
  }
  if (
    body.command === "chargeLimit" &&
    (typeof body.value !== "number" || !Number.isInteger(body.value) || body.value < 60 || body.value > 100)
  ) {
    return NextResponse.json({ ok: false, error: "value" }, { status: 400 });
  }
  if (body.command === "chargeSource") {
    return NextResponse.json(
      { ok: false, error: "unsupported", reason: "Джерело зарядки не підтримане для F2400 і P210" },
      { status: 400 },
    );
  }
  if (body.value === undefined) {
    return NextResponse.json({ ok: false, error: "value" }, { status: 400 });
  }
  const command = await enqueue({ stationId: body.stationId, command: body.command, value: body.value });
  return NextResponse.json({ ok: true, command });
}
