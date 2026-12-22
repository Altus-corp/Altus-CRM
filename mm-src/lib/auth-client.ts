"use client";
import { MM_BASE, mmHref } from "./base";
// Browser side of the JWT session: adds the CSRF header to same-origin writes, and on a 401 from the API
// refreshes the session once (rotating refresh token) and retries; if that fails, goes to the sign-in page.
const csrf = () => document.cookie.split("; ").find((c) => c.startsWith("mm_csrf="))?.slice(8) ?? "";
let refreshing: Promise<boolean> | null = null;
export function refreshSession(): Promise<boolean> {
  refreshing ??= fetch(mmHref("/api/auth/refresh"), { method: "POST", headers: { "x-mm-csrf": decodeURIComponent(csrf()) }, cache: "no-store" })
    .then((r) => r.ok).catch(() => false).finally(() => { setTimeout(() => { refreshing = null; }, 1000); });
  return refreshing;
}
export async function authPost<T = unknown>(path: string, body: unknown = {}, method = "POST", retried = false): Promise<T> {
  const r = await fetch(mmHref("/api/auth/" + path), { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body), cache: "no-store" });
  if (r.status === 401 && !retried && !path.startsWith("login") && path !== "refresh" && path !== "logout" && await refreshSession()) return authPost<T>(path, body, method, true);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j as { error?: string }).error ?? "Request failed (" + r.status + ")") as Error & { status?: number; data?: unknown }; e.status = r.status; e.data = j; throw e; }
  return j as T;
}
export function installAuthFetch() {
  const w = window as Window & { __mmAuthFetch?: boolean };
  if (w.__mmAuthFetch) return; w.__mmAuthFetch = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(url, location.href);
    const same = u.origin === location.origin;
    const method = (init.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const withCsrf = (): RequestInit => {
      if (!same || ["GET", "HEAD", "OPTIONS"].includes(method)) return init;
      const h = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined)); h.set("x-mm-csrf", decodeURIComponent(csrf()));
      return { ...init, headers: h };
    };
    // Marketing Manager's code calls its API at /api/...; inside the CRM it lives under /marketing-manager/api/...
    if (same && location.pathname.startsWith(MM_BASE) && u.pathname.startsWith("/api/")) {
      u.pathname = mmHref(u.pathname);
      input = input instanceof Request ? new Request(u.href, input) : u.href;
    }
    let res = await original(input, withCsrf());
    if (res.status === 401 && same && u.pathname.startsWith(MM_BASE + "/api/") && !u.pathname.startsWith(MM_BASE + "/api/auth/")) {
      if (await refreshSession()) res = await original(input, withCsrf());
      else if (!location.pathname.startsWith("/login")) location.assign("/login");
    }
    return res;
  };
}
if (typeof window !== "undefined") installAuthFetch();
