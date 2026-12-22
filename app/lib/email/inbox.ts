import "server-only";
// Inbox reader — ported from Marketing-Manager lib/inbox-check.ts, rewritten for Supabase + CRM leads, and LIVE (not
// shadow): what it finds is applied. Reads each sending mailbox over IMAP read-only (EXAMINE + BODY.PEEK: never marks
// anything read, never sends, never deletes), only messages since the last check (UID cursor per mailbox), and only
// cares about mail that answers an email this module actually sent (thread Message-ID or the recipient's address).
//   reply      → email_events 'reply' + email_replies; auto rules: stop follow-ups, log on the lead's activity
//   opt-out    → 'opt_out' event, do-not-email list, lead stopped
//   bounce     → 'bounce' event, do-not-email list (hard / final soft bounce), lead stopped
//   auto-reply → 'auto_reply' event only (default rule: keep going)
// Every detection is stored once (email_inbox_detections.external_key), so a re-read never applies anything twice.
import { EM } from "./config";
import { decryptSecret } from "./crypto";
import { emDb } from "./db";
import { classifyMessage, type Detection } from "./inbox-classify";
import { header, isBounceSender, normalizeMsgid, parseAddr, parseMime, targetsForReply, type Own } from "./inbox-parse";
import { replyClass } from "./reply-keywords";
import type { EmailRule, RuleEvent } from "./types";

const HEADER_FIELDS = ["from", "date", "subject", "message-id", "in-reply-to", "references", "auto-submitted", "x-autoreply", "x-autorespond", "x-auto-reply", "x-autoresponse", "precedence", "x-failed-recipients"];
const SOURCE_LIMIT = 1_500_000;
const BACKFILL_DAYS = 14;        // first check of a mailbox reads the last two weeks
const MAX_PER_RUN = 600;
const LEASE_MS = 3 * 60000;
const clean = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/(pass(word)?|token|key|secret)\S*[=:]\s*\S+/gi, "$1=[hidden]").replace(/[A-Za-z0-9+/=_-]{24,}/g, "***").slice(0, 300);

type Sent = { id: number; mid: string; email: string; lead_id: string | null; campaign_id: string | null; enrollment_id: string | null; account_id: string | null; sent_at: string | null };
type Index = { byMid: Map<string, Sent>; mailOf: Map<string, string>; latestByEmail: Map<string, Sent>; eligible: Set<string> };

/** Every real email this module sent that carries a Message-ID. */
async function sentIndex(): Promise<Index> {
  const db = emDb();
  const byMid = new Map<string, Sent>(); const mailOf = new Map<string, string>(); const latestByEmail = new Map<string, Sent>(); const eligible = new Set<string>();
  for (let from = 0; from < 200000; from += 1000) {
    const { data, error } = await db.from(EM.messages).select("id, rfc_message_id, to_email, lead_id, campaign_id, enrollment_id, account_id, sent_at")
      .eq("status", "sent").eq("is_dry_run", false).not("rfc_message_id", "is", null).order("id").range(from, from + 999);
    if (error) throw new Error("Reading sent emails failed.");
    for (const r of (data ?? []) as { id: number; rfc_message_id: string; to_email: string; lead_id: string | null; campaign_id: string | null; enrollment_id: string | null; account_id: string | null; sent_at: string | null }[]) {
      const mid = normalizeMsgid(r.rfc_message_id); const email = r.to_email.toLowerCase();
      if (!mid || !email) continue;
      const s: Sent = { id: r.id, mid, email, lead_id: r.lead_id, campaign_id: r.campaign_id, enrollment_id: r.enrollment_id, account_id: r.account_id, sent_at: r.sent_at };
      byMid.set(mid, s); mailOf.set(mid, email); eligible.add(email);
      const prev = latestByEmail.get(email);
      if (!prev || (s.sent_at ?? "") > (prev.sent_at ?? "")) latestByEmail.set(email, s);
    }
    if (!data || data.length < 1000) break;
  }
  return { byMid, mailOf, latestByEmail, eligible };
}

// ---------------------------------------------------------------- applying a detection
type EnrRow = { id: string; status: string; lead_id: string; assignment_id: string | null; campaign: { id: string; name: string; rules: EmailRule[] | null; created_by: string | null } | null };
const STATUS_FOR: Partial<Record<RuleEvent, string>> = { reply: "replied", bounce: "bounced", opt_out: "suppressed", auto_reply: "stopped" };

async function bumpStats(accountId: string, field: "replied" | "bounced" | "opt_outs") {
  const db = emDb(); const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const { data } = await db.from(EM.dailyStats).select("replied, bounced, opt_outs").eq("account_id", accountId).eq("day", day).maybeSingle();
  const cur = (data ?? { replied: 0, bounced: 0, opt_outs: 0 }) as Record<string, number>;
  await db.from(EM.dailyStats).upsert({ account_id: accountId, day, [field]: (cur[field] ?? 0) + 1 }, { onConflict: "account_id,day" });
}

async function apply(d: Detection, key: string, accountId: string, inbox: string, idx: Index) {
  if (!d.target || !["reply", "opt_out", "bounce", "auto_reply"].includes(d.kind)) return;
  const db = emDb();
  const event = d.kind as RuleEvent;
  const sent = (d.threadMid ? idx.byMid.get(d.threadMid) : undefined) ?? idx.latestByEmail.get(d.target);
  const at = (d.received ?? new Date()).toISOString();
  const { data: enrRows } = await db.from(EM.enrollments).select("id, status, lead_id, assignment_id, campaign:email_campaigns(id, name, rules, created_by)").eq("email", d.target);
  const enrolments = (enrRows ?? []) as unknown as EnrRow[];
  const leadId = sent?.lead_id ?? enrolments[0]?.lead_id ?? null;

  await db.from(EM.events).upsert({
    type: event, message_id: sent?.id ?? null, campaign_id: sent?.campaign_id ?? null, lead_id: leadId, account_id: accountId, occurred_at: at,
    source: "imap_sync", external_key: "inbox:" + key, meta: { from: d.from, subject: d.subject, snippet: d.snippet.slice(0, 300), intents: d.intents, matched_by: d.matchedBy },
  }, { onConflict: "external_key", ignoreDuplicates: true });

  if (d.kind === "reply" || d.kind === "opt_out" || (d.kind === "auto_reply" && d.mid)) {
    const rfc = d.mid ?? `inbox:${key}`;
    if (d.kind !== "opt_out") await db.from(EM.replies).upsert({
      message_id: sent?.id ?? null, lead_id: leadId, account_id: accountId, from_email: d.from, received_at: at, subject: d.subject || null,
      snippet: d.snippet || null, rfc_message_id: rfc, in_reply_to: d.inReplyTo, classification: replyClass(d.intents, d.kind === "auto_reply" ? "auto_reply" : "reply"),
    }, { onConflict: "rfc_message_id", ignoreDuplicates: true });
    else await db.from(EM.replies).update({ classification: "opt_out" }).eq("rfc_message_id", rfc);
  }

  // Auto rules, per campaign the address is in. With no campaign rule at all, bounces and opt-outs still go on the list.
  const rulesFor = (e: EnrRow) => (Array.isArray(e.campaign?.rules) ? e.campaign!.rules! : []).filter((r) => r.enabled && r.event === event);
  const suppress = (d.kind === "bounce" || d.kind === "opt_out") && (enrolments.length === 0 || enrolments.some((e) => { const r = rulesFor(e); return r.length === 0 || r.some((x) => x.actions.includes("suppress")); }));
  if (suppress) {
    await db.from(EM.suppression).upsert({
      email: d.target, category: d.kind === "opt_out" ? "opt_out" : d.finalAfterDelay ? "soft_bounce_final" : "hard_bounce",
      reason_raw: d.reason, remarks: d.remarks || (d.kind === "opt_out" ? "Opt-out reply" : "Bounce"), lead_id: leadId, source_message_id: sent?.id ?? null, added_by: "auto_sync",
    }, { onConflict: "email", ignoreDuplicates: true });
  }
  const logged = new Set<string>();
  for (const e of enrolments) {
    const rules = rulesFor(e);
    const stop = rules.some((r) => r.actions.includes("stop_followups")) || (suppress && e.status === "active" && (d.kind === "bounce" || d.kind === "opt_out"));
    if (stop && e.status === "active") await db.from(EM.enrollments).update({ status: STATUS_FOR[event] ?? "stopped", stopped_reason: `${event.replace("_", " ")} detected in ${inbox}`, next_run_at: null }).eq("id", e.id).eq("status", "active");
    if (rules.some((r) => r.actions.includes("log_activity")) && !logged.has(e.lead_id) && e.campaign) {
      logged.add(e.lead_id);
      const what = d.kind === "reply" ? `replied${d.snippet ? `: “${d.snippet.slice(0, 160)}”` : ""}` : d.kind === "opt_out" ? "asked not to be emailed again (opt-out reply)" : d.kind === "bounce" ? `email bounced (${d.target})` : "sent an auto-reply / out-of-office";
      await db.from("lead_activities").insert({
        lead_id: e.lead_id, lead_product_assignment_id: e.assignment_id, activity_type: "email",
        note: `Email campaign “${e.campaign.name}”: lead ${what}`.slice(0, 1000),
        metadata: { source: "email_marketing", kind: d.kind, campaign_id: e.campaign.id, from: d.from, subject: d.subject },
        created_by: e.campaign.created_by,
      });
    }
  }
  if (d.kind === "reply") await bumpStats(accountId, "replied");
  if (d.kind === "bounce") await bumpStats(accountId, "bounced");
  if (d.kind === "opt_out") await bumpStats(accountId, "opt_outs");
}

// ---------------------------------------------------------------- one mailbox
type Acc = { id: string; key: string; email: string; imap_host: string; imap_port: number; username: string; secret_encrypted: string | null };
export type InboxResult = { accountId: string; email: string; ok: boolean; status: string; scanned: number; candidates: number; added: number; more: boolean; counts: Record<string, number>; error?: string };

async function checkAccount(a: Acc, idx: Index, own: Own, deadline: number, trigger: string): Promise<InboxResult> {
  const db = emDb();
  const res: InboxResult = { accountId: a.id, email: a.email, ok: false, status: "", scanned: 0, candidates: 0, added: 0, more: false, counts: {} };
  await db.from(EM.inboxCursors).upsert({ account_id: a.id, mailbox: "INBOX" }, { onConflict: "account_id,mailbox", ignoreDuplicates: true });
  // Lease: one reader per mailbox at a time; a lease older than 3 minutes belongs to a killed run.
  const { data: lease } = await db.from(EM.inboxCursors).update({ last_status: "running", last_run_at: new Date().toISOString() })
    .eq("account_id", a.id).eq("mailbox", "INBOX").or(`last_status.is.null,last_status.neq.running,last_run_at.lt.${new Date(Date.now() - LEASE_MS).toISOString()}`).select("uidvalidity, last_uid");
  if (!lease?.length) return { ...res, ok: true, status: "skipped: another check is running" };
  const cur = lease[0] as { uidvalidity: number | null; last_uid: number };
  const { data: run } = await db.from(EM.inboxRuns).insert({ account_id: a.id, trigger }).select("id").single();
  const runId = (run as { id: number } | null)?.id;
  const { ImapFlow } = await import("imapflow");
  let client: InstanceType<typeof ImapFlow> | null = null;
  let last = Number(cur.last_uid ?? 0);
  try {
    if (!a.secret_encrypted) throw new Error("No App Password stored for this mailbox.");
    let pass: string; try { pass = decryptSecret(a.secret_encrypted).replace(/\s+/g, ""); } catch { throw new Error("The stored App Password could not be read. Enter it again."); }
    client = new ImapFlow({ host: a.imap_host || "imap.gmail.com", port: a.imap_port || 993, secure: (a.imap_port || 993) === 993,
      auth: { user: a.username || a.email, pass }, logger: false, socketTimeout: 30000, connectionTimeout: 15000, greetingTimeout: 15000, disableAutoIdle: true });
    client.on("error", () => {});
    await client.connect();
    const mb = await client.mailboxOpen("INBOX", { readOnly: true });
    const uidvalidity = Number(mb.uidValidity);
    let uids: number[];
    if (!cur.uidvalidity || Number(cur.uidvalidity) !== uidvalidity) {
      const since = new Date(Date.now() - BACKFILL_DAYS * 86400000);
      uids = ((await client.search({ since }, { uid: true })) || []) as number[];
      last = 0;
      await db.from(EM.inboxCursors).update({ uidvalidity, last_uid: 0, backfill_since: since.toISOString(), first_run_at: new Date().toISOString() }).eq("account_id", a.id).eq("mailbox", "INBOX");
    } else {
      uids = ((await client.search({ uid: `${last + 1}:*` }, { uid: true })) || []) as number[];
    }
    uids = [...new Set(uids)].filter((u) => u > last).sort((x, y) => x - y);
    if (uids.length > MAX_PER_RUN) { res.more = true; uids = uids.slice(0, MAX_PER_RUN); }
    for (let i = 0; i < uids.length; i += 50) {
      if (Date.now() > deadline) { res.more = true; break; }
      const chunk = uids.slice(i, i + 50);
      const want: number[] = [];
      for await (const m of client.fetch(chunk.join(","), { uid: true, headers: HEADER_FIELDS }, { uid: true })) {
        res.scanned++;
        const hm = parseMime(Buffer.concat([m.headers ?? Buffer.alloc(0), Buffer.from("\r\n\r\n")]));
        const fromHdr = header(hm, "From"); const from = parseAddr(fromHdr);
        if (!from || from === a.email || own.has(from)) continue;
        if (isBounceSender(fromHdr) || targetsForReply(hm, from, idx.eligible, idx.mailOf, own).emails.length) want.push(m.uid);
      }
      let stoppedAt: number | null = null;
      for (const uid of want) {
        if (Date.now() > deadline) { res.more = true; stoppedAt = uid; break; }
        const m = await client.fetchOne(String(uid), { uid: true, source: { start: 0, maxLength: SOURCE_LIMIT } }, { uid: true });
        if (!m || !m.source) continue;
        res.candidates++;
        for (const d of classifyMessage(m.source, a.email, idx, own, uid)) {
          res.counts[d.kind] = (res.counts[d.kind] ?? 0) + 1;
          const key = [a.key, d.kind, d.target ?? "-", d.mid ?? `uid:${uidvalidity}:${uid}`].join(":");
          const { data: ins } = await db.from(EM.inboxDetections).upsert({
            external_key: key, source: "online", account_id: a.id, kind: d.kind, target_email: d.target, from_email: d.from,
            lead_id: (d.target && ((d.threadMid ? idx.byMid.get(d.threadMid) : undefined) ?? idx.latestByEmail.get(d.target))?.lead_id) || null,
            message_id: (d.target && ((d.threadMid ? idx.byMid.get(d.threadMid) : undefined) ?? idx.latestByEmail.get(d.target))?.id) || null,
            matched_by: d.matchedBy, rfc_message_id: d.mid, in_reply_to: d.inReplyTo, imap_uid: uid, received_at: d.received?.toISOString() ?? null,
            subject: d.subject || null, snippet: d.snippet || null, intents: d.intents, reason: d.reason, remarks: d.remarks,
          }, { onConflict: "external_key", ignoreDuplicates: true }).select("id");
          if (ins?.length) { res.added++; await apply(d, key, a.id, a.email, idx); await db.from(EM.inboxDetections).update({ pushed_at: new Date().toISOString() }).eq("external_key", key); }
        }
      }
      // Advance the cursor only past what was fully read.
      last = stoppedAt ? Math.max(last, ...chunk.filter((u) => u < stoppedAt)) : Math.max(last, ...chunk);
      await db.from(EM.inboxCursors).update({ last_uid: last }).eq("account_id", a.id).eq("mailbox", "INBOX");
      if (res.more) break;
    }
    const stats = { scanned: res.scanned, candidates: res.candidates, added: res.added, more: res.more, counts: res.counts, total_in_inbox: mb.exists };
    res.ok = true; res.status = res.more ? "ok (more to read)" : "ok";
    await db.from(EM.inboxCursors).update({ last_status: res.status, last_ok_at: new Date().toISOString(), last_error: null, last_stats: stats }).eq("account_id", a.id).eq("mailbox", "INBOX");
    if (runId) await db.from(EM.inboxRuns).update({ finished_at: new Date().toISOString(), ok: true, stats }).eq("id", runId);
    return res;
  } catch (e) {
    const msg = clean(e);
    await db.from(EM.inboxCursors).update({ last_status: "failed", last_error: msg, last_uid: last }).eq("account_id", a.id).eq("mailbox", "INBOX");
    if (runId) await db.from(EM.inboxRuns).update({ finished_at: new Date().toISOString(), ok: false, error: msg, stats: { scanned: res.scanned, candidates: res.candidates, added: res.added, counts: res.counts } }).eq("id", runId);
    return { ...res, ok: false, status: "failed", error: msg };
  } finally {
    if (client) { try { await client.logout(); } catch { try { client.close(); } catch { /* ignore */ } } }
  }
}

/**
 * Reads every mailbox that can be read (has a password and passed Test connection), oldest check first.
 * `minIntervalMs` skips mailboxes checked more recently than that (the cron calls this every tick).
 */
export async function checkInboxes(opts: { trigger: string; budgetMs?: number; accountIds?: string[]; minIntervalMs?: number }): Promise<InboxResult[]> {
  const db = emDb();
  const deadline = Date.now() + (opts.budgetMs ?? 40000);
  let q = db.from(EM.accounts).select("id, key, email, imap_host, imap_port, username, secret_encrypted").neq("status", "disabled").not("secret_encrypted", "is", null).not("verified_smtp_at", "is", null);
  if (opts.accountIds?.length) q = q.in("id", opts.accountIds);
  const { data: accRows } = await q;
  const accounts = (accRows ?? []) as Acc[];
  if (!accounts.length) return [];
  const { data: allAcc } = await db.from(EM.accounts).select("email");
  const own: Own = new Set(((allAcc ?? []) as { email: string }[]).map((x) => x.email.toLowerCase()));
  const { data: cursors } = await db.from(EM.inboxCursors).select("account_id, last_run_at").eq("mailbox", "INBOX").in("account_id", accounts.map((a) => a.id));
  const lastRun = new Map(((cursors ?? []) as { account_id: string; last_run_at: string | null }[]).map((c) => [c.account_id, c.last_run_at ? Date.parse(c.last_run_at) : 0]));
  const due = accounts.filter((a) => !opts.minIntervalMs || Date.now() - (lastRun.get(a.id) ?? 0) >= opts.minIntervalMs).sort((x, y) => (lastRun.get(x.id) ?? 0) - (lastRun.get(y.id) ?? 0));
  if (!due.length) return [];
  const idx = await sentIndex();
  if (!idx.eligible.size) return []; // nothing has been sent yet, so there is nothing to match a reply or bounce to
  const out: InboxResult[] = [];
  for (const a of due) {
    if (Date.now() > deadline - 5000) { out.push({ accountId: a.id, email: a.email, ok: true, status: "deferred (time limit)", scanned: 0, candidates: 0, added: 0, more: true, counts: {} }); continue; }
    out.push(await checkAccount(a, idx, own, deadline - 3000, opts.trigger));
  }
  await db.from(EM.inboxRuns).delete().lt("started_at", new Date(Date.now() - 30 * 86400000).toISOString());
  return out;
}
