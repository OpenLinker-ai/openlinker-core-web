import { loginInfo } from "./identity";

export function loginHeaders(jwt?: string): Record<string, string> {
  const url = process.env.NEXTAUTH_URL || process.env.AUTH_URL;
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (jwt) headers.Authorization = "Bearer " + jwt;
  if (url) {
    const parsed = new URL(url);
    if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) {
      throw new Error("Invalid sign-in origin");
    }
    headers.Origin = parsed.origin;
  }
  return headers;
}

export async function revokeServerLogin(url: string, jwt: unknown) {
  if (typeof jwt !== "string" || !loginInfo(jwt)) return;
  try {
    await fetch(url, {
      method: "POST", headers: loginHeaders(jwt), body: "{}", cache: "no-store", credentials: "omit",
      signal: AbortSignal.timeout(3500), redirect: "error", referrerPolicy: "no-referrer",
    });
  } catch {}
}
