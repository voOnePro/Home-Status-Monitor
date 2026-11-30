import { AUTH_COOKIE, authToken, safeEqual } from "@/lib/auth";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const form = await request.formData();
  const given = String(form.get("password") ?? "");
  const password = process.env.DASHBOARD_PASSWORD ?? "";
  const url = new URL(request.url);
  if (!password || !safeEqual(given, password)) {
    await new Promise((r) => setTimeout(r, 800)); // гальмуємо перебір
    return NextResponse.redirect(new URL("/login?error=1", url), 303);
  }
  const response = NextResponse.redirect(new URL("/", url), 303);
  response.cookies.set(AUTH_COOKIE, await authToken(password), {
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 90,
  });
  return response;
}
