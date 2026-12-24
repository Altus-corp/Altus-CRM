import { getConfig } from "@mm/lib/config";
import { cp, mkdir, readdir, rm, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Database } from "@mm/lib/db";
import { activity, ensureKartikAccounts, setSetting } from "@mm/lib/app";
import { loadSnapshot } from "@mm/lib/snapshot";
import { importSnapshot } from "@mm/lib/snapshot-write";
import { syncTrackerEvents } from "@mm/lib/tracker-sync";

const scope = globalThis as typeof globalThis & { mmReimportBusy?: boolean; mmReimportTimer?: NodeJS.Timeout; mmVacuumAt?: number };
export const sourceDir = async (db: Database) => (await getConfig(db)).kartik_campaign_dir;

// Copy only what the importer reads. The live AltusCampaign folder is never modified.
async function copyReadOnly(src: string, dest: string, trackerDir?: string) {
  for (const sub of ["data/lists", "data/sent_logs", "data/suppression", "state", "tracker_sheet_export"]) {
    await rm(join(/*turbopackIgnore: true*/ dest, sub), { recursive: true, force: true });
  }
  await mkdir(join(dest, "data", "suppression"), { recursive: true });
  await mkdir(join(dest, "state", "reports"), { recursive: true });
  const copyFile = async (rel: string) => { if (existsSync(join(src, rel))) await cp(join(src, rel), join(dest, rel)); };
  await copyFile("data/sender_config.json");
  await copyFile("data/body_tracking_index.csv");
  for (const dir of ["data/lists", "data/sent_logs"]) await cp(join(/*turbopackIgnore: true*/ src, dir), join(/*turbopackIgnore: true*/ dest, dir), { recursive: true, filter: (p) => !p.endsWith(".lock") });
  // Copy data/bodies incrementally so both local reimport and NeonPush keep body_html/body_text for new sends.
  const srcBodies = join(src, "data/bodies");
  if (existsSync(srcBodies)) {
    const destBodies = join(dest, "data/bodies");
    await mkdir(destBodies, { recursive: true });
    const existing = new Set(await readdir(destBodies));
    for (const f of await readdir(srcBodies)) {
      if (!existing.has(f) && (f.endsWith(".html") || f.endsWith(".txt"))) await cp(join(srcBodies, f), join(destBodies, f));
    }
  }
  for (const f of await readdir(join(src, "data/suppression"))) if (f.endsWith(".csv")) await copyFile(`data/suppression/${f}`);
  for (const f of await readdir(join(src, "state"))) {
    if (f.endsWith(".json") || f === "watchdog_log.csv" || f === "ambiguity_history.jsonl") {
      if ((await stat(join(src, "state", f))).isFile()) await copyFile(`state/${f}`);
    }
  }
  // Campaign Tracker (Google Sheet) export: opens + clicks per recipient token.
  if (trackerDir && existsSync(resolve(trackerDir, "Events.csv"))) {
    await mkdir(join(dest, "tracker_sheet_export"), { recursive: true });
    for (const f of ["Events.csv", "Recipients.csv"]) if (existsSync(/*turbopackIgnore: true*/ resolve(trackerDir, f))) await cp(resolve(trackerDir, f), join(dest, "tracker_sheet_export", f));
  }
  if (existsSync(join(src, "state/reports"))) for (const f of await readdir(join(src, "state/reports"))) if (f.endsWith(".json")) await copyFile(`state/reports/${f}`);
}

async function counts(db: Database) {
  const rows = await db.query<{ key: string; sent: number; bounces: number; replies: number; last: string | null }>(`select a.key,
    (select count(*)::int from messages m where m.sender_account_id=a.id and m.status='sent') sent,
    (select count(*)::int from events e where e.sender_account_id=a.id and e.type='bounce') bounces,
    (select count(*)::int from events e where e.sender_account_id=a.id and e.type='reply') replies,
    (select max(sent_at)::text from messages m where m.sender_account_id=a.id) last
    from sender_accounts a where a.managed_by_kartik`);
  return new Map(rows.map((r) => [r.key, r]));
}

export async function reimport(db: Database, reason = "scheduled") {
  if (scope.mmReimportBusy) return { ok: false, skipped: "busy" };
  scope.mmReimportBusy = true;
  const started = new Date().toISOString();
  try {
    const src = await sourceDir(db);
    if (!existsSync(join(src, "data", "sender_config.json"))) throw new Error("Kartik campaign folder not found (Settings → Business settings → Kartik campaign folder)");
    // Pull new opens/clicks from the tracker sheet first (no-op until the web-app URL + token are set).
    const trackerSync = await syncTrackerEvents(db);
    const dest = resolve(".local/live-snapshot");
    await copyReadOnly(src, dest, (await getConfig(db)).tracker_export_dir);
    const before = await counts(db);
    const snapshot = await loadSnapshot(dest);
    let result: unknown;
    try { result = await importSnapshot(db, snapshot); }
    catch (e) { if (e instanceof Error && /newer snapshot/i.test(e.message)) result = { unchanged: true }; else throw e; }
    await ensureKartikAccounts(db);
    // Embedded PGlite has no autovacuum: reclaim dead rows about once an hour so the DB doesn't bloat.
    if (Date.now() - (scope.mmVacuumAt ?? 0) > 55 * 60000) {
      scope.mmVacuumAt = Date.now();
      for (const t of ["messages", "events", "tracker_list_rows", "contacts", "enrollments", "list_members", "account_daily_stats", "tracker_previews", "tracker_state", "app_settings", "activity_events"]) await db.query(`vacuum (analyze) ${t}`).catch(() => {});
    }
    const after = await counts(db);
    for (const [key, a] of after) {
      const b = before.get(key);
      const dSent = a.sent - (b?.sent ?? 0), dB = a.bounces - (b?.bounces ?? 0), dR = a.replies - (b?.replies ?? 0);
      if (b && dSent > 0) await activity(db, "send", `${dSent} new email${dSent > 1 ? "s" : ""} sent from ${key}`, { account: key, count: dSent, total: a.sent }, { account: key, source: "kartik" });
      if (b && dB > 0) await activity(db, "bounce", `${dB} new bounce${dB > 1 ? "s" : ""} on ${key}`, { account: key, count: dB }, { account: key, source: "kartik" });
      if (b && dR > 0) await activity(db, "reply", `${dR} new repl${dR > 1 ? "ies" : "y"} on ${key}`, { account: key, count: dR }, { account: key, source: "kartik" });
    }
    const status = { ok: true, at: new Date().toISOString(), started, reason, captured: snapshot.captured, trackerSync: { ok: trackerSync.ok, added: trackerSync.added, skipped: trackerSync.skipped ?? null, error: trackerSync.error ?? null }, result };
    await setSetting(db, "reimport", status);
    return status;
  } catch (e) {
    const status = { ok: false, at: new Date().toISOString(), started, reason, error: e instanceof Error ? e.message : String(e) };
    await setSetting(db, "reimport", status).catch(() => {});
    return status;
  } finally {
    scope.mmReimportBusy = false;
  }
}

export function startReimportTimer(getDb: () => Promise<Database>) {
  if (scope.mmReimportTimer) return;
  let last = 0;
  const tick = async () => {
    try {
      const db = await getDb();
      const minutes = Number((await getConfig(db)).reimport_minutes);
      if (minutes > 0 && Date.now() - last >= minutes * 60000) { last = Date.now(); await reimport(db); }
    } catch { /* status recorded */ }
  };
  scope.mmReimportTimer = setInterval(tick, 60000);
  setTimeout(tick, 20000);
}
