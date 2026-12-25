// Online inbox checking (stage 1, shadow mode): reads each campaign inbox over IMAP (read-only, EXAMINE + BODY.PEEK),
// finds replies, "no" opt-outs and bounces with the same rules as Kartik's AltusCampaign inbox_suppress_sync.py /
// reply_parser.py, and records them in inbox_detections (source 'online'). It never sends mail, never marks
// anything read, and in shadow mode never touches the DND list or Kartik.
import type { Database, Sql } from "@mm/lib/db";
import { decrypt, getSetting } from "@mm/lib/app";
import { classify, KEYWORD_SEED, type Intent } from "@mm/lib/reply-keywords";
import {
  bounceRemark, header, isAutoReply, isBounceSender, newText, normalizeMsgid, optoutRemark, OWN, parseAddr,
  parseBounceNotice, parseMime, parseOptoutHit, targetsForReply, textOf, messageTime,
} from "@mm/lib/inbox-parse";

export const INBOX_ACCOUNTS = ["altus", "unleashed", "ps", "bss", "mananvasa"] as const;
const HEADER_FIELDS = ["from", "date", "subject", "message-id", "in-reply-to", "references", "auto-submitted", "x-autoreply", "x-autorespond", "x-auto-reply", "x-autoresponse", "precedence"];
const SOURCE_LIMIT = 1_500_000;
const clean = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/(pass(word)?|token|key|secret)\S*[=:]\s*\S+/gi, "$1=[hidden]").replace(/postgres(ql)?:\/\/\S+/g, "<db>").slice(0, 300);

type Index = { byMid: Map<string, string>; idByMid: Map<string, number>; eligible: Set<string> };
async function sentIndex(db: Sql): Promise<Index> {
  // Same as Kartik's sent_message_index(): only status=sent rows that carry a Message-ID; eligible = their recipients.
  const rows = await db.query<{ id: string; mid: string; email: string }>("select id::text id, rfc_message_id mid, lower(recipient_email::text) email from messages where status='sent' and rfc_message_id is not null and recipient_email is not null");
  const byMid = new Map<string, string>(); const idByMid = new Map<string, number>(); const eligible = new Set<string>();
  for (const r of rows) { const n = normalizeMsgid(r.mid); if (!n) continue; byMid.set(n, r.email); idByMid.set(n, Number(r.id)); eligible.add(r.email); }
  return { byMid, idByMid, eligible };
}
async function keywordLib(db: Sql): Promise<Intent[]> {
  const cur = await getSetting<{ intents?: Intent[] } | null>(db, "reply_keywords", null);
  return cur && Array.isArray(cur.intents) ? cur.intents : KEYWORD_SEED;
}

export interface Detection {
  kind: "reply" | "opt_out" | "bounce" | "auto_reply" | "bounce_delay" | "unresolved_bounce";
  target: string | null; from: string; matchedBy: string | null; mid: string | null; inReplyTo: string | null; threadMid: string | null;
  uid: number; received: Date | null; subject: string; snippet: string; intents: string[]; reason: string; remarks: string;
}

/** Pure classification of one fetched message (used by the runner and the tests). */
export function classifyMessage(raw: Buffer, user: string, idx: Pick<Index, "byMid" | "eligible">, lib: Intent[], uid = 0): Detection[] {
  const msg = parseMime(raw);
  const fromHdr = header(msg, "From"); const from = parseAddr(fromHdr);
  const me = user.toLowerCase();
  if (!from || from === me || OWN.has(from)) return [];
  const subject = header(msg, "Subject").slice(0, 300);
  const mid = normalizeMsgid((msg.headers.get("message-id")?.[0] ?? "").match(/<[^<>\s]+>/)?.[0] ?? "") || null;
  const inReplyTo = normalizeMsgid((msg.headers.get("in-reply-to")?.[0] ?? "").match(/<[^<>\s]+>/)?.[0] ?? "") || null;
  const received = messageTime(msg);
  const base = { from, mid, inReplyTo, uid, received, subject };
  const out: Detection[] = [];
  if (isBounceSender(fromHdr)) {
    const d = parseBounceNotice(raw, msg);
    const reason = d.finalAfterDelay ? "bounce_final_after_delay" : "bounce_dsn_5xx";
    const hardOk = d.hard.filter((e) => idx.eligible.has(e) && e !== me);
    for (const e of hardOk) out.push({ ...base, kind: "bounce", target: e, matchedBy: "dsn", threadMid: null, snippet: "", intents: [], reason, remarks: bounceRemark(user, d.at ?? received, d.finalAfterDelay) });
    for (const e of d.delay.filter((x) => idx.eligible.has(x))) out.push({ ...base, kind: "bounce_delay", target: e, matchedBy: "dsn", threadMid: null, snippet: "", intents: [], reason: "delay_4xx", remarks: "delivery delayed (4.x.x), not a bounce yet" });
    if (d.unresolved || (d.hard.length && !hardOk.length)) {
      // Kartik (14 Dec 2026 fix): *.local is a reserved, non-routable domain (Altus OS test users), never a campaign recipient.
      const internal = d.hard.length > 0 && d.hard.every((e) => e.endsWith(".local"));
      out.push({ ...base, kind: "unresolved_bounce", target: null, matchedBy: null, threadMid: null, snippet: d.hard.join(", ").slice(0, 300), intents: [],
        reason: internal ? "resolved_internal_non_routable" : "dsn_not_attributable",
        remarks: internal ? "Bounce for an internal test address (" + d.hard.join(", ") + "), not a campaign recipient. Ignored, as on Kartik." : "DSN not attributable to a sent recipient" + (d.hard.length ? ": " + d.hard.join(", ") : "") });
    }
    return out;
  }
  const t = targetsForReply(msg, from, idx.eligible, idx.byMid);
  const targets = t.emails.filter((e) => e !== me);
  if (!targets.length) return [];
  const fresh = newText(textOf(msg));
  const snippet = fresh.replace(/\s+/g, " ").trim().slice(0, 500);
  const intents = classify(fresh || subject, lib);
  if (isAutoReply(msg)) {
    for (const e of targets) out.push({ ...base, kind: "auto_reply", target: e, matchedBy: t.by, threadMid: t.mid, snippet, intents, reason: "auto_reply_or_out_of_office", remarks: "ignored: auto-reply / out-of-office" });
    return out;
  }
  for (const e of targets) out.push({ ...base, kind: "reply", target: e, matchedBy: t.by, threadMid: t.mid, snippet, intents, reason: "reply", remarks: "replied on " + user + (t.by === "thread" && e !== from ? " from " + from + " (matched by thread)" : "") });
  const hit = parseOptoutHit(msg, user);
  if (hit) for (const e of targets) out.push({ ...base, kind: "opt_out", target: e, matchedBy: t.by, threadMid: t.mid, snippet, intents, reason: "opt_out_reply", remarks: optoutRemark(hit.quote, user, hit.at ?? received) });
  return out;
}

async function saveDetections(db: Sql, accountId: string, key: string, uidvalidity: string, list: Detection[], idx: Index) {
  let added = 0;
  for (const d of list) {
    const ext = ["online", key, d.kind, d.target ?? "-", d.mid ?? ("uid:" + uidvalidity + ":" + d.uid)].join(":");
    const threadMsg = d.threadMid ? idx.idByMid.get(d.threadMid) ?? null : null;
    const r = await db.query<{ id: string }>(`
      insert into inbox_detections(external_key,source,sender_account_id,kind,target_email,from_email,contact_id,message_id,matched_by,
        rfc_message_id,in_reply_to,imap_uid,received_at,subject,snippet,intents,reason,remarks)
      select $1,'online',$2::uuid,$3,$4::citext,$5::citext,(select id from contacts where email=$4::citext),
        coalesce($6::bigint,(select m.id from messages m where m.sender_account_id=$2::uuid and m.recipient_email=$4::citext and m.status='sent'
          and m.sent_at <= coalesce($11::timestamptz, now()) order by m.sent_at desc, m.id desc limit 1),
          (select m.id from messages m where m.recipient_email=$4::citext and m.status='sent' order by m.sent_at desc, m.id desc limit 1)),
        $7,$8,$9,$10,$11,$12,$13,$14::text[],$15,$16
      on conflict (external_key) do nothing returning id`,
      [ext, accountId, d.kind, d.target, d.from, threadMsg, d.matchedBy, d.mid, d.inReplyTo, d.uid, d.received ? d.received.toISOString() : null,
        d.subject || null, d.snippet || null, d.intents, d.reason, d.remarks]);
    added += r.length;
  }
  return added;
}

export interface RunResult { account: string; ok: boolean; status: string; scanned: number; candidates: number; added: number; more: boolean; ms: number; counts: Record<string, number>; error?: string }

export async function checkAccount(db: Database, key: string, opts: { deadline: number; trigger: string; backfillDays?: number; maxMessages?: number }): Promise<RunResult> {
  const t0 = Date.now();
  const [acct] = await db.query<{ id: string; email: string; imap_host: string | null; imap_port: number | null; username: string | null; secret_ciphertext: string | null }>(
    "select id,email::text email,imap_host,imap_port,username,secret_ciphertext from sender_accounts where key=$1", [key]);
  if (!acct) return { account: key, ok: false, status: "unknown account", scanned: 0, candidates: 0, added: 0, more: false, ms: 0, counts: {} };
  await db.query("insert into inbox_cursors(sender_account_id,mailbox) values ($1,'INBOX') on conflict do nothing", [acct.id]);
  // Lease: one checker per account at a time (a stuck lease expires after 3 minutes).
  const lease = await db.query(`update inbox_cursors set last_status='running', last_run_at=now()
    where sender_account_id=$1 and mailbox='INBOX' and (last_status is distinct from 'running' or last_run_at < now() - interval '3 minutes') returning 1`, [acct.id]);
  if (!lease.length) return { account: key, ok: true, status: "skipped: another check is running", scanned: 0, candidates: 0, added: 0, more: false, ms: Date.now() - t0, counts: {} };
  const [run] = await db.query<{ id: string }>("insert into inbox_runs(sender_account_id,trigger) values ($1,$2) returning id::text id", [acct.id, opts.trigger]);
  const counts: Record<string, number> = {}; let scanned = 0, candidates = 0, added = 0, more = false;
  let client: import("imapflow").ImapFlow | null = null;
  try {
    if (!acct.secret_ciphertext) throw new Error("No stored app password for this account");
    let pass: string; try { pass = decrypt(String(acct.secret_ciphertext)); } catch { throw new Error("Stored app password could not be decrypted"); }
    const [cur] = await db.query<{ uidvalidity: string | null; last_uid: string; backfill_since: string | null }>("select uidvalidity::text uidvalidity,last_uid::text last_uid,backfill_since from inbox_cursors where sender_account_id=$1 and mailbox='INBOX'", [acct.id]);
    const [idx, lib] = await Promise.all([sentIndex(db), keywordLib(db)]);
    const { ImapFlow } = await import("imapflow");
    client = new ImapFlow({ host: acct.imap_host || "imap.gmail.com", port: acct.imap_port || 993, secure: (acct.imap_port || 993) === 993,
      auth: { user: acct.username || acct.email, pass }, logger: false, socketTimeout: 30000, connectionTimeout: 15000, greetingTimeout: 15000, disableAutoIdle: true } as never);
    client.on("error", () => {});
    await client.connect();
    const mb = await client.mailboxOpen("INBOX", { readOnly: true });
    const uidvalidity = String(mb.uidValidity);
    let last = Number(cur?.last_uid ?? 0);
    let uids: number[];
    if (!cur?.uidvalidity || cur.uidvalidity !== uidvalidity) {
      const since = new Date(Date.now() - (opts.backfillDays ?? 14) * 86400000);
      uids = ((await client.search({ since }, { uid: true })) || []) as number[];
      last = 0;
      await db.query("update inbox_cursors set uidvalidity=$2, last_uid=0, backfill_since=$3, first_run_at=coalesce(first_run_at,now()) where sender_account_id=$1 and mailbox='INBOX'", [acct.id, uidvalidity, since.toISOString()]);
    } else {
      uids = ((await client.search({ uid: (last + 1) + ":*" }, { uid: true })) || []) as number[];
    }
    uids = [...new Set(uids)].filter((u) => u > last).sort((a, b) => a - b);
    const max = opts.maxMessages ?? 600;
    if (uids.length > max) { more = true; uids = uids.slice(0, max); }
    for (let i = 0; i < uids.length; i += 50) {
      if (Date.now() > opts.deadline) { more = true; break; }
      const chunk = uids.slice(i, i + 50);
      const heads: { uid: number; head: Buffer; size: number }[] = [];
      for await (const m of client.fetch(chunk.join(","), { uid: true, size: true, headers: HEADER_FIELDS }, { uid: true })) heads.push({ uid: m.uid, head: m.headers ?? Buffer.alloc(0), size: m.size ?? 0 });
      const want: number[] = [];
      for (const h of heads) {
        scanned++;
        const hm = parseMime(Buffer.concat([h.head, Buffer.from("\r\n\r\n")]));
        const fromHdr = header(hm, "From"); const from = parseAddr(fromHdr);
        if (!from || from === acct.email.toLowerCase() || OWN.has(from)) continue;
        if (isBounceSender(fromHdr) || targetsForReply(hm, from, idx.eligible, idx.byMid).emails.length) want.push(h.uid);
      }
      const found: Detection[] = [];
      for (const uid of want) {
        if (Date.now() > opts.deadline) { more = true; break; }
        const m = await client.fetchOne(String(uid), { uid: true, source: { start: 0, maxLength: SOURCE_LIMIT } } as never, { uid: true });
        if (!m || !m.source) continue;
        candidates++;
        for (const d of classifyMessage(m.source, acct.email, idx, lib, uid)) { found.push(d); counts[d.kind] = (counts[d.kind] ?? 0) + 1; }
        last = Math.max(last, uid);
      }
      added += await saveDetections(db, acct.id, key, uidvalidity, found, idx);
      if (more) break;
      last = Math.max(last, ...chunk);
      await db.query("update inbox_cursors set last_uid=greatest(last_uid,$2) where sender_account_id=$1 and mailbox='INBOX'", [acct.id, last]);
    }
    await db.query("update inbox_cursors set last_uid=greatest(last_uid,$2) where sender_account_id=$1 and mailbox='INBOX'", [acct.id, last]);
    const stats = { scanned, candidates, added, more, counts, ms: Date.now() - t0, total_in_inbox: mb.exists };
    await db.query("update inbox_cursors set last_status=$2, last_ok_at=now(), last_error=null, last_stats=$3::jsonb where sender_account_id=$1 and mailbox='INBOX'", [acct.id, more ? "ok (more to read)" : "ok", JSON.stringify(stats)]);
    await db.query("update inbox_runs set finished_at=now(), ok=true, stats=$2::jsonb where id=$1", [run.id, JSON.stringify(stats)]);
    return { account: key, ok: true, status: more ? "ok (more to read)" : "ok", scanned, candidates, added, more, ms: Date.now() - t0, counts };
  } catch (e) {
    const msg = clean(e);
    await db.query("update inbox_cursors set last_status='failed', last_error=$2 where sender_account_id=$1 and mailbox='INBOX'", [acct.id, msg]).catch(() => {});
    await db.query("update inbox_runs set finished_at=now(), ok=false, error=$2, stats=$3::jsonb where id=$1", [run.id, msg, JSON.stringify({ scanned, candidates, added, counts })]).catch(() => {});
    return { account: key, ok: false, status: "failed", scanned, candidates, added, more, ms: Date.now() - t0, counts, error: msg };
  } finally {
    if (client) { try { await client.logout(); } catch { try { client.close(); } catch { /* ignore */ } } }
  }
}

export async function checkInboxes(db: Database, opts: { accounts?: string[]; budgetMs?: number; trigger: string; backfillDays?: number }) {
  const deadline = Date.now() + (opts.budgetMs ?? 45000);
  const list = (opts.accounts?.length ? opts.accounts : [...INBOX_ACCOUNTS]).filter((k) => (INBOX_ACCOUNTS as readonly string[]).includes(k));
  const results: RunResult[] = [];
  for (const key of list) {
    if (Date.now() > deadline - 5000) { results.push({ account: key, ok: true, status: "deferred (time budget)", scanned: 0, candidates: 0, added: 0, more: true, ms: 0, counts: {} }); continue; }
    results.push(await checkAccount(db, key, { deadline: deadline - 3000, trigger: opts.trigger, backfillDays: opts.backfillDays }));
  }
  await db.query("delete from inbox_runs where started_at < now() - interval '30 days'").catch(() => {});
  return { ok: results.every((r) => r.ok), mode: "shadow", results };
}

// ------------------------------------------------------------------ read side (UI) ------------------------------------------------------------------
const IST = "Asia/Kolkata";
export async function inboxStatus(db: Sql) {
  const accounts = await db.query(`
    select a.key, a.email::text email, (a.secret_ciphertext is not null) has_password,
      c.last_run_at, c.last_ok_at, c.last_status, c.last_error, c.last_stats, c.first_run_at, c.backfill_since, c.last_uid,
      (select count(*)::int from inbox_detections d where d.sender_account_id=a.id and d.kind='reply') replies,
      (select count(*)::int from inbox_detections d where d.sender_account_id=a.id and d.kind='opt_out') opt_outs,
      (select count(*)::int from inbox_detections d where d.sender_account_id=a.id and d.kind='bounce') bounces,
      (select count(*)::int from inbox_detections d where d.sender_account_id=a.id and d.kind='auto_reply') auto_replies,
      (select count(*)::int from inbox_detections d where d.sender_account_id=a.id and d.kind='unresolved_bounce' and d.reason='dsn_not_attributable') unresolved,
      (select coalesce(jsonb_agg(r order by r.started_at desc),'[]'::jsonb) from (select started_at,finished_at,ok,trigger,error,stats from inbox_runs r where r.sender_account_id=a.id order by started_at desc limit 6) r) runs
    from sender_accounts a left join inbox_cursors c on c.sender_account_id=a.id and c.mailbox='INBOX'
    where a.key = any($1) order by array_position($1::text[], a.key::text)`, [[...INBOX_ACCOUNTS]]);
  const recent = await db.query(`
    select d.id::text id, a.key account, d.kind, d.target_email::text email, d.from_email::text from_email, c.full_name name, d.contact_id, d.matched_by,
      d.received_at, d.detected_at, d.subject, left(d.snippet,200) snippet, d.intents, d.remarks, ca.name campaign
    from inbox_detections d left join sender_accounts a on a.id=d.sender_account_id left join contacts c on c.id=d.contact_id
    left join messages m on m.id=d.message_id left join campaigns ca on ca.legacy_key=m.batch_key
    order by coalesce(d.received_at,d.detected_at) desc limit 40`);
  const [kartik] = await db.query<{ snapshot_at: string | null; sync_at: string | null }>(`select (select captured_at from tracker_state where key='snapshot') snapshot_at, (select detail->>'syncAt' from tracker_state where key='snapshot') sync_at`);
  return { mode: "shadow", note: "Shadow mode: the online checker records what it finds here only. Kartik's DND list and follow-up stops are still driven by Kartik.", accounts, recent, kartik };
}

type Item = { kind: "reply" | "opt_out" | "bounce"; email: string; account: string | null; at: string; day: string; detail: string };
const dayIst = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
const ACC_BY_EMAIL: Record<string, string> = { "manan@altuscorp.in": "altus", "mananvasa@unleashed.in": "unleashed", "manan@productivityshastra.com": "ps", "manan@businessscaleupshastra.com": "bss", "manan@mananvasa.com": "mananvasa" };

export async function compareInbox(db: Sql, days = 7) {
  days = Math.min(30, Math.max(1, days));
  const [{ since, today }] = await db.query<{ since: string; today: string }>(`select (((now() at time zone '${IST}')::date - ($1::int - 1)) at time zone '${IST}') since, (now() at time zone '${IST}')::date::text today`, [days]);
  const sinceIso = new Date(since).toISOString();
  const onlineRows = await db.query<{ kind: string; email: string; account: string; at: string; remarks: string; matched_by: string | null; from_email: string | null }>(`
    select d.kind, lower(d.target_email::text) email, a.key account, coalesce(d.received_at,d.detected_at) at, d.remarks, d.matched_by, d.from_email::text from_email
    from inbox_detections d join sender_accounts a on a.id=d.sender_account_id
    where d.kind in ('reply','opt_out','bounce','auto_reply') and d.target_email is not null`);
  const kReplies = await db.query<{ email: string; account: string; at: string }>(`
    select lower(c.email::text) email, a.key account, e.occurred_at at from events e join sender_accounts a on a.id=e.sender_account_id
    join contacts c on c.id=e.contact_id where e.type='reply' and e.source='kartik_reply_flag'`);
  const kSupp = await db.query<{ email: string; category: string; reason: string; remarks: string; at: string; added_by: string }>(`
    select lower(email::text) email, category, coalesce(reason_raw,'') reason, remarks, added_at at, coalesce(added_by,'') added_by from suppression`);
  const cursors = await db.query<{ account: string; first_run_at: string | null; backfill_since: string | null; last_ok_at: string | null }>(`
    select a.key account, c.first_run_at, c.backfill_since, c.last_ok_at from sender_accounts a left join inbox_cursors c on c.sender_account_id=a.id and c.mailbox='INBOX' where a.key = any($1)`, [[...INBOX_ACCOUNTS]]);
  const [snap] = await db.query<{ at: string | null }>("select captured_at at from tracker_state where key='snapshot'");
  const kartikFresh = snap?.at ? new Date(snap.at).toISOString() : null;
  const cov = new Map(cursors.map((c) => [c.account, c]));

  const online: Item[] = []; const autoSeen = new Map<string, string>();
  for (const r of onlineRows) {
    const at = new Date(r.at).toISOString();
    if (r.kind === "auto_reply") { autoSeen.set(r.email, at); continue; }
    if (at < sinceIso) continue;
    online.push({ kind: r.kind as Item["kind"], email: r.email, account: r.account, at, day: dayIst(at), detail: r.remarks });
  }
  const kartik: Item[] = []; const kartikBefore = new Map<string, string>();
  for (const r of kReplies) {
    const at = new Date(r.at).toISOString();
    if (at < sinceIso) { const k = "reply|" + r.email; if (!kartikBefore.has(k) || kartikBefore.get(k)! > at) kartikBefore.set(k, at); continue; }
    kartik.push({ kind: "reply", email: r.email, account: r.account, at, day: dayIst(at), detail: "replied.csv flag" });
  }
  for (const r of kSupp) {
    const kind = r.category === "opt_out" ? "opt_out" : (r.category === "hard_bounce" || r.category === "soft_bounce_final") ? "bounce" : null;
    if (!kind) continue;
    const at = new Date(r.at).toISOString();
    if (at < sinceIso) { kartikBefore.set(kind + "|" + r.email, at); continue; }
    const inbox = /\bon (\S+@\S+)/.exec(r.remarks)?.[1]?.toLowerCase() ?? null;
    kartik.push({ kind, email: r.email, account: inbox ? ACC_BY_EMAIL[inbox] ?? null : null, at, day: dayIst(at), detail: (/\(auto sync\)/.test(r.remarks) ? "" : "[manual entry] ") + r.remarks });
  }
  const key = (i: Item) => i.kind + "|" + i.email;
  const oMap = new Map<string, Item>(); for (const i of online) if (!oMap.has(key(i)) || oMap.get(key(i))!.at > i.at) oMap.set(key(i), i);
  const kMap = new Map<string, Item>(); for (const i of kartik) if (!kMap.has(key(i)) || kMap.get(key(i))!.at > i.at) kMap.set(key(i), i);
  const onlineAll = new Map<string, string>(); for (const r of onlineRows) { const k = r.kind + "|" + r.email; const at = new Date(r.at).toISOString(); if (!onlineAll.has(k) || onlineAll.get(k)! > at) onlineAll.set(k, at); }

  const matched: { kind: string; email: string; online: Item; kartik: Item; note: string }[] = [];
  const mismatches: { side: "online_only" | "kartik_only"; kind: string; email: string; account: string | null; at: string; day: string; detail: string; reason: string }[] = [];
  for (const [k, o] of oMap) {
    const kk = kMap.get(k);
    if (kk) {
      const notes: string[] = [];
      if (kk.account && kk.account !== o.account) notes.push(`Kartik filed it under ${kk.account}`);
      if (kk.kind === "reply" && kk.day !== o.day) notes.push(`message arrived ${o.day}, Kartik flagged it ${kk.day} (Kartik only checks on sending days)`);
      matched.push({ kind: o.kind, email: o.email, online: o, kartik: kk, note: notes.join("; ") }); continue;
    }
    let reason = "Kartik has no record of it. Kartik may have missed it.";
    const before = kartikBefore.get(k);
    if (before) reason = `Kartik already had this person from ${dayIst(before)} (it records each person once), so it added nothing new.`;
    else if (o.kind === "reply" && kartikBefore.get("opt_out|" + o.email)) reason = "Already on the DND list from earlier, so Kartik's reply list skipped it.";
    else if (kartikFresh && o.at > kartikFresh) reason = "Arrived after the newest Kartik data in the online copy (Kartik catches up on its next hourly check / 15-minute push).";
    else if (o.kind !== "reply" && kSupp.some((s) => s.email === o.email)) reason = "Already on Kartik's DND list under a different reason.";
    mismatches.push({ side: "online_only", kind: o.kind, email: o.email, account: o.account, at: o.at, day: o.day, detail: o.detail, reason });
  }
  for (const [k, kk] of kMap) {
    if (oMap.has(k)) continue;
    let reason = "Not found by the online checker in the inbox.";
    const c = kk.account ? cov.get(kk.account) : undefined;
    const startedAt = c?.backfill_since ? new Date(c.backfill_since).toISOString() : null;
    const anyOnline = onlineAll.get(k);
    if (kk.detail.startsWith("[manual entry]")) reason = "Added to the DND list by hand, not by the inbox check.";
    else if (anyOnline) reason = `Online saw it on ${dayIst(anyOnline)}, outside this window.`;
    else if (autoSeen.has(kk.email)) reason = "Online treated this message as an auto-reply / out-of-office (Kartik's reply list only looks at headers, so it counted it).";
    else if (!c?.first_run_at) reason = "The online checker has not read this inbox yet.";
    else if (startedAt && kk.at < startedAt) reason = "Before the online checker's start date for this inbox.";
    else if (kk.kind === "reply" && kSupp.some((s) => s.email === kk.email && s.category === "opt_out")) reason = "Kartik matched it, but the message is no longer in the inbox (archived, deleted or moved), so the online check could not read it.";
    else reason = "Not found in the inbox by the online checker (archived, deleted or moved before it was read, or the reply came from an address and thread it could not match).";
    mismatches.push({ side: "kartik_only", kind: kk.kind, email: kk.email, account: kk.account, at: kk.at, day: kk.day, detail: kk.detail, reason });
  }
  // per account / day table
  const dayList: string[] = []; for (let i = days - 1; i >= 0; i--) dayList.push(dayIst(new Date(new Date(today + "T12:00:00+05:30").getTime() - i * 86400000).toISOString()));
  const table = [] as { account: string; day: string; online: Record<string, number>; kartik: Record<string, number>; matched: Record<string, number> }[];
  for (const acc of INBOX_ACCOUNTS) for (const day of dayList) {
    const z = () => ({ reply: 0, opt_out: 0, bounce: 0 });
    const row = { account: acc, day, online: z(), kartik: z(), matched: z() };
    for (const o of oMap.values()) if (o.account === acc && o.day === day) { row.online[o.kind]++; if (kMap.has(key(o))) row.matched[o.kind]++; }
    for (const k of kMap.values()) if ((k.account ?? "?") === acc && k.day === day) row.kartik[k.kind]++;
    table.push(row);
  }
  const unassigned = [...kMap.values()].filter((k) => !k.account).length;
  const total = new Set([...oMap.keys(), ...kMap.keys()]).size;
  return { days, since: sinceIso, kartik_data_at: kartikFresh, total, matched: matched.length, match_rate: total ? Math.round((matched.length / total) * 1000) / 10 : null,
    online_only: mismatches.filter((m) => m.side === "online_only").length, kartik_only: mismatches.filter((m) => m.side === "kartik_only").length,
    kartik_without_account: unassigned, table, matches: matched.map((m) => ({ kind: m.kind, email: m.email, online_at: m.online.at, kartik_at: m.kartik.at, account: m.online.account, note: m.note })), mismatches: mismatches.sort((a, b) => b.at.localeCompare(a.at)) };
}
