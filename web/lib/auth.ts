// Простий вхід за паролем: у cookie лежить SHA-256 від пароля (сам пароль не зберігається).
export const AUTH_COOKIE = "hs_auth";

export async function authToken(password: string) {
  const data = new TextEncoder().encode(`homestatus:${password}`);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
