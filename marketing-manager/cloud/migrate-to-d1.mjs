// One-time copy of Marketing Manager data (from a COPY of the local PGlite DB) into the hosted D1 via the Worker API.
// Usage: node cloud/migrate-to-d1.mjs <path-to-copied-tracker-db>   (reads the token from .local/cloud-secrets.json; prints no secrets)
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { readFileSync, existsSync } from "node:fs";
const BASE = "https://marketing-manager.billowing-sun-8e37.workers.dev";
const TOKEN = JSON.parse(readFileSync(".local/cloud-secrets.json", "utf8").replace(/^\uFEFF/, "")).INGEST_TOKEN;
const db = new PGlite(process.argv[2], { extensions: { citext } });
const rows = async (sql) => (await db.query(sql)).rows.map((r) => r.j);
const iso = (v) => (v ? new Date(v).toISOString() : null);
async function push(table, list) {
  let written = 0;
  for (let i = 0; i < list.length; i += 400) {
    const res = await fetch(`${BASE}/api/ingest/${table}`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify({ rows: list.slice(i, i + 400) }) });
    const j = await res.json(); if (!res.ok) throw new Error(`${table} batch ${i}: HTTP ${res.status} ${JSON.stringify(j).slice(0, 200)}`); written += j.written;
  }
  console.log(`${table}: ${list.length} rows sent, ${written} rows written`);
}
const only = process.argv[3] ? process.argv[3].split(",") : null;
const want = (t) => !only || only.includes(t);
const companies = new Map((await rows("select to_jsonb(c) j from companies c")).map((c) => [c.id, c.name ?? c.display_name ?? null]));
if (want("sender_accounts")) await push("sender_accounts", (await rows("select to_jsonb(a) j from sender_accounts a")).map((a) => ({ id: a.id, key: a.key, name: a.display_name ?? a.name ?? a.key, email: a.email, status: a.status, daily_cap: a.daily_cap ?? null })));
if (want("campaigns")) await push("campaigns", (await rows("select to_jsonb(c) j from campaigns c")).map((c) => ({ id: c.id, name: c.name, offer: c.offer, status: c.status, source: c.legacy_source ?? "app", created_at: iso(c.created_at) })));
if (want("contacts")) await push("contacts", (await rows("select to_jsonb(c) j from contacts c")).map((c) => ({ id: c.id, email: String(c.email).toLowerCase(), full_name: c.full_name ?? ([c.first_name, c.last_name].filter(Boolean).join(" ") || null), company: companies.get(c.company_id) ?? null, job_title: c.job_title, city: c.city, industry: c.industry, source: c.source, lifecycle_stage: c.lifecycle_stage, lead_score: c.lead_score, created_at: iso(c.created_at) })));
const enr = new Map((await rows("select to_jsonb(e) j from enrollments e")).map((e) => [e.id, e.campaign_id]));
if (want("messages")) await push("messages", (await rows("select to_jsonb(m) - 'body_html' - 'body_text' j from messages m")).map((m) => ({ id: Number(m.id), external_key: m.external_key ?? `pg:${m.id}`, contact_id: m.contact_id, sender_account_id: m.sender_account_id, campaign_id: enr.get(m.enrollment_id) ?? null, batch_key: m.batch_key, step_no: m.step_no, subject: m.subject, status: m.status, recipient_email: m.recipient_email, sent_at: iso(m.sent_at) })));
const clickUrl = new Map((await rows("select to_jsonb(l) j from link_clicks l")).map((l) => [String(l.event_id), l.url]));
if (want("events")) await push("events", (await rows("select to_jsonb(e) j from events e where e.type <> 'sent'")).map((e) => ({ id: Number(e.id), external_key: e.external_key ?? `pg:${e.id}`, type: e.type, message_id: e.message_id == null ? null : Number(e.message_id), contact_id: e.contact_id, sender_account_id: e.sender_account_id, occurred_at: iso(e.occurred_at), likely_bot: e.likely_bot ? 1 : 0, source: e.source, url: e.meta?.url ?? clickUrl.get(String(e.id)) ?? null, token: null, note: e.meta?.note ?? null })));
if (want("suppression")) await push("suppression", (await rows("select to_jsonb(s) j from suppression s")).map((s) => ({ email: String(s.email).toLowerCase(), reason: s.reason ?? null, category: s.category ?? s.kind ?? null, added_at: iso(s.added_at ?? s.created_at) })));
if (want("tokens")) {
  const f = ".local/tracker_sheet_export/Recipients.csv"; const list = [];
  if (existsSync(f)) for (const line of readFileSync(f, "utf8").split(/\r?\n/).slice(1)) { const c = line.split(","); if (c[0] && c[1] && /@/.test(c[1])) list.push({ token: c[0].trim().toLowerCase(), email: c[1].trim().toLowerCase(), offer: c[4] ?? null }); }
  await push("tokens", list);
}
if (want("settings")) { const cfg = (await db.query("select value from app_settings where key='config'")).rows[0]?.value ?? {}; await push("settings", [{ key: "config", value: JSON.stringify(cfg) }]); }
await db.close();
