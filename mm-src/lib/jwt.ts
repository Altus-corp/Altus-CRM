// Minimal HS256 JWT + cookie helpers (node:crypto only, so it runs in proxy.ts and route handlers).
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const COOKIE = { access: "mm_at", refresh: "mm_rt", step: "mm_step", csrf: "mm_csrf" } as const;
export const ACCESS_TTL = 15 * 60;            // 15 minutes
export const REFRESH_TTL = 7 * 24 * 3600;     // 7 days, rotated on every refresh
export const STEP_TTL = 5 * 60;               // pending 2FA / forced password change
export const EMAIL_STEP_TTL = 11 * 60;        // 2FA step when email codes are on (a code lives 10 minutes)

export type AccessClaims = { typ: "access"; sub: string; sid: string; role: string; name: string; iat: number; exp: number };
export type StepClaims = { typ: "mfa" | "pwchange"; sub: string; iat: number; exp: number };

const b64u = (b: Buffer | string) => Buffer.from(b).toString("base64url");
function secret(): Buffer {
  const s = process.env.MM_JWT_SECRET;
  if (!s || s.length < 32) throw new Error("MM_JWT_SECRET is not set");
  return Buffer.from(s, "utf8");
}
export function signJwt(claims: Record<string, unknown>, ttl: number): string {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const body = b64u(JSON.stringify({ ...claims, iat: now, exp: now + ttl }));
  const sig = createHmac("sha256", secret()).update(head + "." + body).digest("base64url");
  return head + "." + body + "." + sig;
}
export function verifyJwt<T extends { typ: string; exp: number }>(token: string | undefined | null, typ: T["typ"]): T | null {
  try {
    if (!token || token.length > 4096) return null;
    const [head, body, sig] = token.split(".");
    if (!head || !body || !sig) return null;
    if (JSON.parse(Buffer.from(head, "base64url").toString()).alg !== "HS256") return null;
    const want = createHmac("sha256", secret()).update(head + "." + body).digest();
    const got = Buffer.from(sig, "base64url");
    if (got.length !== want.length || !timingSafeEqual(got, want)) return null;
    const claims = JSON.parse(Buffer.from(body, "base64url").toString()) as T;
    if (claims.typ !== typ || typeof claims.exp !== "number" || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    return claims;
  } catch { return null; }
}
export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");

export function readCookie(header: string | null, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(";")) { const i = part.indexOf("="); if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim()); }
  return undefined;
}
export function cookie(name: string, value: string, maxAge: number, opts: { httpOnly?: boolean; path?: string } = {}): string {
  const secure = process.env.NODE_ENV === "production" || (process.env.MM_HOSTED ?? "1") === "1";
  return [name + "=" + encodeURIComponent(value), "Path=" + (opts.path ?? "/"), "Max-Age=" + Math.max(0, Math.floor(maxAge)), "SameSite=Lax", opts.httpOnly === false ? "" : "HttpOnly", secure ? "Secure" : ""].filter(Boolean).join("; ");
}
export const clearCookie = (name: string, opts: { httpOnly?: boolean; path?: string } = {}) => cookie(name, "", 0, opts);
