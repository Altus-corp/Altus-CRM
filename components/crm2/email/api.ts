// Tiny client for /api/email/* — returns the JSON body or throws with the server's message.
export async function emApi<T = Record<string, unknown>>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T & { message?: string }> {
  const r = await fetch(`/api/email/${path.replace(/^\/+/, "")}`, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers: opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    cache: "no-store",
  });
  const j = await r.json().catch(() => ({})) as { ok?: boolean; error?: string } & T & { message?: string };
  if (!r.ok || !j.ok) throw new Error(j.error ?? "Email Marketing request failed.");
  return j;
}

export const uid = () => (typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));
