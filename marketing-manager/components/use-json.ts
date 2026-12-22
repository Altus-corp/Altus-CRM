
"use client";

import { useEffect, useState } from "react";

export function useJson<T>(url: string, refresh: number) {
  const [result, setResult] = useState<{ url: string; value?: T; error?: string }>();
  useEffect(() => {
    const abort = new AbortController();
    let busy = false;
    async function update() {
      if (busy || abort.signal.aborted) return;
      busy = true;
      try {
        const response = await fetch(url, { cache: "no-store", signal: abort.signal });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error ?? "This view could not load.");
        if (!abort.signal.aborted) setResult({ url, value: payload as T });
      } catch (error) {
        if (!abort.signal.aborted) setResult((previous) => ({
          url, value: previous?.url === url ? previous.value : undefined,
          error: error instanceof Error && error.name !== "SyntaxError" ? error.message : "This view could not load.",
        }));
      } finally {
        busy = false;
      }
    }
    void update();
    const timer = window.setInterval(update, 15_000);
    return () => {
      window.clearInterval(timer);
      abort.abort();
    };
  }, [url, refresh]);
  if (result?.url !== url) return { loading: true, previous: result?.value } as const;
  return { data: result.value, error: result.error, loading: false } as const;
}

export function useDebounced(value: string) {
  const [current, setCurrent] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setCurrent(value), 180);
    return () => window.clearTimeout(timer);
  }, [value]);
  return current;
}
