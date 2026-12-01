import { fetchOutageSchedule } from "@/lib/outage";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Перевірка каналу і черги до збереження: що знайдеться на сьогодні й завтра
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const channel = (params.get("channel") ?? "").replace(/^@/, "");
  const queue = params.get("queue") ?? "";
  if (!/^[A-Za-z0-9_]{5,32}$/.test(channel) || !/^\d{1,2}\.\d{1,2}$/.test(queue)) {
    return NextResponse.json({ ok: false, error: "params" }, { status: 400 });
  }
  const schedule = await fetchOutageSchedule(channel, queue);
  return NextResponse.json({ ok: schedule.fetched, today: schedule.today, tomorrow: schedule.tomorrow });
}
