"use client";
// Whether the side menu is closed to icons, for the CRM (CrmApp.tsx) and Marketing Manager (mm-src/components/shell.tsx)
// alike: one choice per browser. "1" = closed to icons, "0" = open, unset = each screen's own default.
import { useSyncExternalStore } from "react";

const KEY = "altus.side.mini";
const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  listeners.add(cb); window.addEventListener("storage", cb);
  return () => { listeners.delete(cb); window.removeEventListener("storage", cb); };
}
function read(): string | null { try { return localStorage.getItem(KEY); } catch { return null; } }

/** Returns [closed, setClosed]; `fallback` is used until the person has chosen. */
export function useSideMini(fallback: boolean): [boolean, (closed: boolean) => void] {
  const v = useSyncExternalStore(subscribe, read, () => null);
  const closed = v === null ? fallback : v === "1";
  const set = (next: boolean) => { try { localStorage.setItem(KEY, next ? "1" : "0"); } catch { /* private mode */ } listeners.forEach((f) => f()); };
  return [closed, set];
}
