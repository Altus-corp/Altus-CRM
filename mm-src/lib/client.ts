"use client";
import { useCallback, useEffect, useRef, useState } from "react";

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch("/api/v1/" + path.replace(/^\//, ""), {
    method: init.method ?? (init.body ? "POST" : "GET"), cache: "no-store",
    headers: init.body ? { "Content-Type": "application/json" } : undefined,
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error((j as { error?: string }).error ?? `Request failed (${r.status})`), { status: r.status, data: j as Record<string, unknown> });
  return j as T;
}

/** Live by default: re-fetches every LIVE_MS while the tab is visible (pass pollMs=-1 to opt out). Unchanged data doesn't re-render. */
export const LIVE_MS = 5000;
export function useApi<T>(path: string | null, deps: unknown[] = [], pollMs = 0) {
  const [data, setDataRaw] = useState<T>();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(true);
  const last = useRef<string>("");
  const setData = useCallback((v: T | undefined) => { last.current = JSON.stringify(v ?? null); setDataRaw(v); }, []);
  const load = useCallback(async () => {
    if (!path) return;
    try { const v = await api<T>(path); const j = JSON.stringify(v ?? null); if (j !== last.current) { last.current = j; setDataRaw(v); } setError(undefined); } catch (e) { setError((e as Error).message); } finally { setLoading(false); }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  const every = pollMs < 0 ? 0 : pollMs || LIVE_MS;
  useEffect(() => { void load(); if (!every) return; const t = setInterval(() => { if (!document.hidden) void load(); }, every); return () => clearInterval(t); }, [load, every]);
  return { data, error, loading, reload: load, setData };
}

export const ist = (v?: string | null, withTime = true) => v ? new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", ...(withTime ? { hour: "numeric", minute: "2-digit" } : { year: "numeric" }),
}).format(new Date(v)) + (withTime ? " IST" : "") : "—";
export const fmt = (n?: number | null) => n == null ? "—" : new Intl.NumberFormat("en-IN").format(n);
export const uid = () => Math.random().toString(36).slice(2, 10);

import { configDefaults, type AppConfig } from "@mm/lib/config-defaults";
export function useConfig(): AppConfig {
  const { data } = useApi<{ values: AppConfig }>("settings/config");
  return data?.values ?? configDefaults;
}
