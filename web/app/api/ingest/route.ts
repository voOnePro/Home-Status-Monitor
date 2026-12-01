import { ingest } from "@/lib/store";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(request: Request) {
  const configured = process.env.INGEST_SECRET;
  const expected = configured || (process.env.NODE_ENV === "production" ? "" : "dev-ingest-secret-change-me");
  if (!expected) return false;
  return request.headers.get("x-ingest-secret") === expected;
}

export async function POST(request: Request) {
  if (!authorized(request)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const body = (await request.json()) as {
    hist?: import("@/lib/buckets").BoardHistory;
    stations?: Record<string, unknown>[];
    commandResults?: { id: string; stationId: string; command: string; status: string; reason: string }[];
  };
  const result = await ingest(body);
  return NextResponse.json(result);
}
