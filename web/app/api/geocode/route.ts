import { NextResponse } from "next/server";

export const runtime = "nodejs";

// Пошук міста для погоди (Open-Meteo Geocoding, без ключа)
export async function GET(request: Request) {
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 60);
  if (q.length < 2) return NextResponse.json({ results: [] });
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=uk&format=json`;
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
    const data = (await response.json()) as {
      results?: { name: string; admin1?: string; country?: string; latitude: number; longitude: number }[];
    };
    return NextResponse.json({
      results: (data.results ?? []).map((r) => ({
        name: r.name,
        region: [r.admin1, r.country].filter(Boolean).join(", "),
        lat: Math.round(r.latitude * 10000) / 10000,
        lon: Math.round(r.longitude * 10000) / 10000,
      })),
    });
  } catch {
    return NextResponse.json({ results: [], error: "unavailable" }, { status: 502 });
  }
}
