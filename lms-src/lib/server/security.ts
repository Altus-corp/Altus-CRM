import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

/** Constant-time comparison of two secrets of any length. */
export function safeEqual(a: string, b: string): boolean {
  const da = createHash("sha256").update(a).digest();
  const db = createHash("sha256").update(b).digest();
  return timingSafeEqual(da, db);
}

/** Extracts a bearer token from an Authorization header, or null. */
export function bearerToken(header: string | null): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}

/**
 * CSRF defence for cookie-authenticated mutations (05 §9): the request must come
 * from our own origin. Accepts a matching Origin header, or Sec-Fetch-Site: same-origin
 * when the browser omits Origin.
 */
export function isSameOrigin(headers: Headers, appUrl: string, requestUrl?: string): boolean {
  const origin = headers.get("origin");
  if (origin) {
    if (origin === new URL(appUrl).origin) return true;
    // The browser sets Origin and Host itself, so a page on another site can never make
    // them agree: this accepts the same LMS opened as 127.0.0.1 instead of localhost.
    return requestUrl !== undefined && origin === new URL(requestUrl).origin;
  }
  return headers.get("sec-fetch-site") === "same-origin";
}

/** Client IP for rate limits (first X-Forwarded-For hop, set by the hosting proxy). */
export function clientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  return forwarded || headers.get("x-real-ip") || "unknown";
}

/** Only same-site relative paths are accepted as post-login destinations (no open redirect). */
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\"))
    return fallback;
  return next;
}
