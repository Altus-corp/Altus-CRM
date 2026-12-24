"use client";
import { MM_BASE, mmHref } from "./base";
// Browser side of Marketing Manager's sign-in. It uses the CRM's session, so there is nothing to refresh here:
// a 401 from Marketing Manager's API means the CRM session ended, and the browser goes to the CRM sign-in page.
export async function authPost<T = unknown>(path: string, body: unknown = {}, method = "POST"): Promise<T> {
  const r = await fetch(mmHref("/api/auth/" + path), { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body), cache: "no-store" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error((j as { error?: string }).error ?? "Request failed (" + r.status + ")") as Error & { status?: number; data?: unknown }; e.status = r.status; e.data = j; throw e; }
  return j as T;
}
// The top-level folders of Marketing Manager's API (app/marketing-manager/api). None of them is a CRM API folder.
const MM_API = /^\/api\/(agent|auth|crm-import|health|ingest|internal|legacy-import|media|track|tracker|v1)(\/|$)/;
export function installAuthFetch() {
  const w = window as Window & { __mmAuthFetch?: boolean };
  if (w.__mmAuthFetch) return; w.__mmAuthFetch = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(url, location.href);
    const same = u.origin === location.origin;
    // Marketing Manager's code calls its API at /api/...; inside the CRM it lives under /marketing-manager/api/...
    // Only its own API is moved: the CRM's parts shown here (the lead screen, the leads table) call the CRM's API
    // (/api/leads/..., /api/lead-attachments/... and so on), which must reach the CRM as it is.
    if (same && location.pathname.startsWith(MM_BASE) && MM_API.test(u.pathname)) {
      u.pathname = mmHref(u.pathname);
      input = input instanceof Request ? new Request(u.href, input) : u.href;
    }
    const res = await original(input, init);
    if (res.status === 401 && same && u.pathname.startsWith(MM_BASE + "/api/") && !location.pathname.startsWith("/login")) location.assign("/login");
    return res;
  };
}
if (typeof window !== "undefined") installAuthFetch();
