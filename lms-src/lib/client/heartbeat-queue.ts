"use client";

/**
 * Offline heartbeat queue (MA rules, 02 §8). Beats that can't be sent are kept in
 * localStorage and flushed when the browser is back online. The server accepts late
 * beats under the same watch-time budget, so the queue can't inflate progress.
 */
const KEY = "altus-lms:heartbeats";
const MAX = 200;

type Queued = { url: string; body: string };

function read(): Queued[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as Queued[];
  } catch {
    return [];
  }
}

export function enqueueBeat(item: Queued): void {
  const items = [...read(), item].slice(-MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(items));
  } catch {
    // Storage full or blocked: the beat is lost, the next one carries the progress.
  }
}

export function pendingBeats(): number {
  return read().length;
}

export async function flushBeats(): Promise<void> {
  const items = read();
  if (!items.length) return;
  const left: Queued[] = [];
  for (const item of items) {
    try {
      const res = await fetch(item.url, {
        method: "POST",
        body: item.body,
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
      });
      if (res.status >= 500) left.push(item);
    } catch {
      left.push(item);
    }
  }
  localStorage.setItem(KEY, JSON.stringify(left));
}
