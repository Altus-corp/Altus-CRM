// Kartik -> online Marketing Manager (Neon Postgres). READ-ONLY on AltusCampaign and on the local MM database.
// 1) Imports the copy of AltusCampaign data the local MM re-import keeps in .local/live-snapshot (same importer the app uses; idempotent).
// 2) Pulls new opens/clicks recorded by the Cloudflare tracker (D1) into the events table (external_key unique, so no duplicates).
// Usage (repo root): node .local/push-to-neon.mjs   Prints counts only, never secrets.
import { readFileSync, existsSync, writeFileSync, rmSync, statSync } from "node:fs";
import { cp, rm } from "node:fs/promises";
import { openDatabase } from "../lib/db.ts";
import { loadSnapshot } from "../lib/snapshot.ts";
import { importSnapshot } from "../lib/snapshot-write.ts";
import { ensureKartikAccounts, activity, setSetting, getSetting } from "../lib/app.ts";
const LOCK = ".local/neon-push.lock";
if (existsSync(LOCK) && Date.now() - statSync(LOCK).mtimeMs < 30 * 60000) { console.log(new Date().toISOString(), "previous push still running; skipped"); process.exit(0); }
writeFileSync(LOCK, String(process.pid));
const secrets = JSON.parse(readFileSync(".local/neon-secrets.json", "utf8").replace(/^\uFEFF/, ""));
const cf = JSON.parse(readFileSync(".local/cloud-secrets.json", "utf8").replace(/^\uFEFF/, ""));
const CF = "https://marketing-manager.billowing-sun-8e37.workers.dev";
const db = openDatabase({ url: secrets.direct });
const started = new Date().toISOString();
const counts = async () => new Map((await db.query("select a.key, (select count(*)::int from messages m where m.sender_account_id=a.id and m.status='sent') sent, (select count(*)::int from events e where e.sender_account_id=a.id and e.type='bounce') bounces, (select count(*)::int from events e where e.sender_account_id=a.id and e.type='reply') replies from sender_accounts a where a.managed_by_kartik")).map((r) => [r.key, r]));
let out = { snapshot: null, cf: null };
try {
  // --- 1. snapshot import (copy first so the local re-import can rewrite live-snapshot meanwhile) ---
  let snap = null;
  for (let attempt = 0; attempt < 3 && !snap; attempt++) {
    try {
      await rm(".local/neon-snapshot", { recursive: true, force: true });
      await cp(".local/live-snapshot", ".local/neon-snapshot", { recursive: true });
      if (!existsSync(".local/neon-snapshot/data/sender_config.json")) throw new Error("snapshot incomplete");
      snap = await loadSnapshot(".local/neon-snapshot");
    } catch (e) { if (attempt === 2) throw e; await new Promise((r) => setTimeout(r, 20000)); }
  }
  const before = await counts();
  try { await importSnapshot(db, snap); out.snapshot = "imported " + snap.captured; }
  catch (e) { if (e instanceof Error && /newer snapshot/i.test(e.message)) out.snapshot = "unchanged"; else throw e; }
  await ensureKartikAccounts(db);
  const after = await counts();
  for (const [key, a] of after) {
    const b = before.get(key); if (!b) continue;
    const dS = a.sent - b.sent, dB = a.bounces - b.bounces, dR = a.replies - b.replies;
    if (dS > 0) await activity(db, "send", dS + " new email" + (dS > 1 ? "s" : "") + " sent from " + key, { account: key, count: dS, total: a.sent }, { account: key, source: "kartik" });
    if (dB > 0) await activity(db, "bounce", dB + " new bounce" + (dB > 1 ? "s" : "") + " on " + key, { account: key, count: dB }, { account: key, source: "kartik" });
    if (dR > 0) await activity(db, "reply", dR + " new repl" + (dR > 1 ? "ies" : "y") + " on " + key, { account: key, count: dR }, { account: key, source: "kartik" });
  }
  // --- 2. Cloudflare tracker opens/clicks ---
  let cursor = Number((await getSetting(db, "cf_events_cursor", { after_id: 0 })).after_id) || 0, added = 0, seen = 0;
  for (let page = 0; page < 40; page++) {
    const res = await fetch(CF + "/api/events?after_id=" + cursor, { headers: { authorization: "Bearer " + cf.INGEST_TOKEN }, signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error("Cloudflare events HTTP " + res.status);
    const rows = (await res.json()).rows || []; if (!rows.length) break;
    for (const e of rows) {
      seen++;
      if (!["open", "click"].includes(e.type)) { cursor = Math.max(cursor, Number(e.id)); continue; }
      const r = await db.query("insert into events(external_key,type,message_id,contact_id,sender_account_id,occurred_at,likely_bot,meta,source) values ($1,$2,(select id from messages where id=$3 and ($4::uuid is null or contact_id=$4::uuid)),(select id from contacts where id=$4::uuid),(select id from sender_accounts where id=$5::uuid),$6,$7,$8::jsonb,'mm_cloud') on conflict (external_key) do nothing returning id",
        [e.external_key, e.type, e.message_id == null ? null : Number(e.message_id), e.contact_id || null, e.sender_account_id || null, e.occurred_at, !!e.likely_bot, JSON.stringify({ url: e.url || undefined, token: e.token || undefined, note: e.note || undefined })]);
      if (r.length) { added++; if (e.type === "click" && e.url && e.url !== "BLOCKED") await db.query("insert into link_clicks(event_id,url,via,clicked_at) values ($1,$2,'redirect',$3)", [r[0].id, e.url, e.occurred_at]); }
      cursor = Math.max(cursor, Number(e.id));
    }
    await setSetting(db, "cf_events_cursor", { after_id: cursor });
    if (rows.length < 500) break;
  }
  out.cf = { seen, added, cursor };
  await setSetting(db, "reimport", { ok: true, at: new Date().toISOString(), started, reason: "kartik push to online copy", captured: snap.captured, result: out });
  console.log(new Date().toISOString(), "ok", JSON.stringify(out));
} catch (e) {
  console.log(new Date().toISOString(), "FAILED", e instanceof Error ? e.message.replace(/postgres(ql)?:\/\/\S+/g, "<db>") : String(e));
  await setSetting(db, "reimport", { ok: false, at: new Date().toISOString(), started, reason: "kartik push to online copy", error: String(e instanceof Error ? e.message : e).replace(/postgres(ql)?:\/\/\S+/g, "<db>").slice(0, 300) }).catch(() => {});
  process.exitCode = 1;
} finally { await db.close().catch(() => {}); try { rmSync(LOCK); } catch {} }
