// Kartik -> hosted Marketing Manager feed. READ-ONLY on AltusCampaign: it reads the copy that the local MM
// re-import keeps in .local/live-snapshot, and pushes only NEW sends, replies and do-not-send rows.
// Usage: node cloud/push-to-cloud.mjs [--dry-run]   (prints counts only, never secrets)
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { loadSnapshot } from "../lib/snapshot.ts";
const BASE = "https://marketing-manager.billowing-sun-8e37.workers.dev";
const STATE = ".local/cloud-push-state.json";
const CUTOFF = "2026-12-14T08:57:00.000Z"; // data up to here was migrated in one go on 14 Dec 2026
const dry = process.argv.includes("--dry-run");
const TOKEN = JSON.parse(readFileSync(".local/cloud-secrets.json", "utf8").replace(/^\uFEFF/, "")).INGEST_TOKEN;
const st = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : null;
const snap = await loadSnapshot(".local/live-snapshot");
const pick = (o, ...k) => { for (const x of k) if (o?.[x] != null && o[x] !== "") return o[x]; return null; };
const sent = snap.messages.filter((m) => m.status === "sent" && m.sent);
const replies = (snap.replies || []).map((r) => ({ email: pick(r, "email"), at: pick(r, "date", "at", "added_at", "addedAt") })).filter((r) => r.email && r.at);
const supp = (snap.suppression || []).map((s) => ({ email: pick(s, "email"), category: pick(s, "category", "kind", "reason"), reason: pick(s, "reason", "note"), at: pick(s, "added", "date", "added_at", "addedAt", "at") })).filter((s) => s.email);
const state = st ?? { messages: sent.filter((m) => m.sent <= CUTOFF).map((m) => m.key), replies: replies.filter((r) => r.at <= CUTOFF).map((r) => `${r.email}|${r.at}`), suppression: supp.filter((s) => !s.at || s.at <= CUTOFF).map((s) => s.email) };
const seen = { m: new Set(state.messages), r: new Set(state.replies), s: new Set(state.suppression) };
const newM = sent.filter((m) => !seen.m.has(m.key)).map((m) => ({ key: m.key, email: m.email, account: m.account, batch: m.batch, step: m.step, subject: m.subject, status: "sent", sent: m.sent }));
const newR = replies.filter((r) => !seen.r.has(`${r.email}|${r.at}`));
const newS = supp.filter((s) => !seen.s.has(s.email));
console.log(`${new Date().toISOString()} new sends ${newM.length}, replies ${newR.length}, do-not-send ${newS.length}${dry ? " (dry run)" : ""}`);
if (!dry) {
  for (let i = 0; i < Math.max(newM.length, newR.length, newS.length); i += 500) {
    const body = { messages: newM.slice(i, i + 500), replies: newR.slice(i, i + 500), suppression: newS.slice(i, i + 500) };
    const res = await fetch(`${BASE}/api/feed`, { method: "POST", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json(); if (!res.ok) { console.error(`push failed: HTTP ${res.status} ${JSON.stringify(j).slice(0, 200)}`); process.exit(1); }
    console.log(`pushed batch ${i / 500 + 1}: ${j.statements} statements, ${j.written} rows written`);
  }
  newM.forEach((m) => seen.m.add(m.key)); newR.forEach((r) => seen.r.add(`${r.email}|${r.at}`)); newS.forEach((s) => seen.s.add(s.email));
  writeFileSync(STATE, JSON.stringify({ messages: [...seen.m], replies: [...seen.r], suppression: [...seen.s], at: new Date().toISOString() }));
}
