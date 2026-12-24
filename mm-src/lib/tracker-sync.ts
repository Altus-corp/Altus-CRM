// Pulls new open/click rows from the Campaign Tracker sheet's Apps Script web app (read-only, token protected)
// and appends them to the stored Events.csv that the re-import already reads. Append-only by row number,
// so re-running never duplicates; the last stored row is sent as an anchor so a re-ordered sheet is caught.
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Database } from "@mm/lib/db";
import { getSetting, setSetting } from "@mm/lib/app";
import { getConfig } from "@mm/lib/config";
import { getIntegration } from "@mm/lib/integrations";
import { csvRows } from "@mm/lib/csv";

const HEADER = "timestamp_ist,event,id,email,offer,variation,url,user_agent,likely_bot,note";
const PAGE = 1500;
const scope = globalThis as typeof globalThis & { mmTrackerSyncBusy?: boolean };

export type TrackerSyncStatus = {
  ok: boolean; at: string; added: number; stored_rows: number; sheet_rows?: number; latest_event?: string | null; skipped?: string; error?: string;
};

/** "2026-12-10 8:11:01" -> "2026-12-10 08:11:01" (the importer needs zero-padded hours). */
export function normTimestamp(value: string): string | null {
  const m = /^\s*(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/.exec(value);
  return m ? `${m[1]} ${m[2].padStart(2, "0")}:${m[3]}:${m[4] ?? "00"}` : null;
}
const q = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export async function trackerSyncStatus(db: Database) {
  return getSetting<TrackerSyncStatus | null>(db, "tracker_sync", null);
}

export async function syncTrackerEvents(db: Database): Promise<TrackerSyncStatus> {
  const at = new Date().toISOString();
  const done = async (s: Omit<TrackerSyncStatus, "at">) => { const full = { at, ...s }; await setSetting(db, "tracker_sync", full).catch(() => {}); return full; };
  if (scope.mmTrackerSyncBusy) return { ok: true, at, added: 0, stored_rows: 0, skipped: "busy" };
  scope.mmTrackerSyncBusy = true;
  try {
    const cfg = await getConfig(db);
    const url = String(cfg.tracker_sync_url ?? "").trim();
    const token = await getIntegration(db, "tracker_sync");
    if (!url || !token) return await done({ ok: true, added: 0, stored_rows: 0, skipped: "Not configured: set the tracker web-app URL (Settings → Data sync) and the tracker_sync token." });
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url)) return await done({ ok: false, added: 0, stored_rows: 0, error: "tracker_sync_url must be the Apps Script /exec URL." });

    const dir = resolve(cfg.tracker_export_dir); await mkdir(dir, { recursive: true });
    const file = resolve(dir, "Events.csv");
    if (!existsSync(file)) await writeFile(file, HEADER + "\n", "utf8");
    const text = await readFile(file, "utf8");
    const nl = text.includes("\r\n") ? "\r\n" : "\n";
    const rows = csvRows(text);
    let stored = rows.length, added = 0, total: number | undefined, latest: string | null = rows.at(-1)?.timestamp_ist ?? null;
    for (let page = 0; page < 20; page++) {
      const last = rows.length ? rows[rows.length - 1] : null;
      const u = new URL(url);
      u.searchParams.set("t", "x"); u.searchParams.set("token", token); u.searchParams.set("from", String(stored)); u.searchParams.set("limit", String(PAGE));
      if (last) { u.searchParams.set("a_event", last.event ?? ""); u.searchParams.set("a_id", last.id ?? ""); }
      const res = await fetch(u, { redirect: "follow", signal: AbortSignal.timeout(90_000) });
      const body = await res.text();
      let data: { ok?: boolean; error?: string; total?: number; anchor_ok?: boolean; rows?: string[][] };
      try { data = JSON.parse(body); } catch { return await done({ ok: false, added, stored_rows: stored, error: `Tracker web app returned HTTP ${res.status} and not JSON. Re-deploy the web app as a new version.` }); }
      if (!data.ok) return await done({ ok: false, added, stored_rows: stored, error: `Tracker web app: ${String(data.error ?? "refused").slice(0, 160)}` });
      if (data.anchor_ok === false) return await done({ ok: false, added, stored_rows: stored, sheet_rows: data.total, error: "The sheet's rows no longer line up with the stored Events.csv (rows deleted or re-sorted). Not appending; re-export the Events tab." });
      total = data.total;
      // Keep every sheet row (even odd ones) so the stored row count always equals the sheet's, which is the cursor.
      const fresh = (data.rows ?? []).map((r) => { const cells = Array.from({ length: 10 }, (_, i) => String(r[i] ?? "")); cells[0] = normTimestamp(cells[0]) ?? cells[0]; return cells; });
      if (!(data.rows ?? []).length) break;
      const lines = fresh.map((r) => r.map(q).join(","));
      if (lines.length) await appendFile(file, lines.join(nl) + nl, "utf8");
      stored += (data.rows ?? []).length; added += lines.length;
      if (fresh.length) { latest = fresh[fresh.length - 1][0]; rows.push({ event: fresh[fresh.length - 1][1], id: fresh[fresh.length - 1][2], timestamp_ist: latest } as never); }
      if ((data.rows ?? []).length < PAGE) break;
    }
    return await done({ ok: true, added, stored_rows: stored, sheet_rows: total, latest_event: latest });
  } catch (e) {
    return await done({ ok: false, added: 0, stored_rows: 0, error: `${e instanceof Error ? e.message : String(e)}`.slice(0, 220) });
  } finally { scope.mmTrackerSyncBusy = false; }
}
