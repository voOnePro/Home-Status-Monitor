import { einkPayload } from "@/lib/store";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Ті самі дані, що й для Note 4C, але для сторінки «Світло» (доступ — після входу)
export async function GET() {
  return NextResponse.json(await einkPayload());
}
