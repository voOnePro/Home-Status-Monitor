import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE, authToken, safeEqual } from "./lib/auth";

// Без пароля доступні лише вхід, прийом даних від плати (свій секрет) і дані для Note 4C (свій ключ)
const PUBLIC = new Set(["/login", "/api/login", "/api/ingest", "/api/eink"]);

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC.has(pathname)) return NextResponse.next();

  const password = process.env.DASHBOARD_PASSWORD;
  if (!password) {
    if (process.env.VERCEL) return new NextResponse("DASHBOARD_PASSWORD is not set", { status: 503 });
    return NextResponse.next(); // локальний запуск без пароля
  }
  const cookie = request.cookies.get(AUTH_COOKIE)?.value ?? "";
  if (safeEqual(cookie, await authToken(password))) return NextResponse.next();

  if (pathname.startsWith("/api/")) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
