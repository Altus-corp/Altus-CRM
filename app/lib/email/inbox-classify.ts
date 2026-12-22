// Classifies one inbox message as a reply / opt-out / bounce / auto-reply to an email this module sent — ported from
// Marketing-Manager lib/inbox-check.ts classifyMessage(). Pure (no network, no database), so it can be tested alone.
import {
  bounceRemark, header, isAutoReply, isBounceSender, messageTime, newText, normalizeMsgid, optoutRemark, parseAddr,
  parseBounceNotice, parseMime, parseOptoutHit, targetsForReply, textOf, type Own,
} from "./inbox-parse";
import { classify } from "./reply-keywords";

export type Detection = {
  kind: "reply" | "opt_out" | "bounce" | "auto_reply" | "bounce_delay" | "unresolved_bounce";
  target: string | null; from: string; matchedBy: string | null; mid: string | null; inReplyTo: string | null; threadMid: string | null;
  uid: number; received: Date | null; subject: string; snippet: string; intents: string[]; reason: string; remarks: string; finalAfterDelay?: boolean;
};

/** Pure classification of one fetched message. */
export function classifyMessage(raw: Buffer, user: string, idx: { mailOf: Map<string, string>; eligible: Set<string> }, own: Own, uid = 0): Detection[] {
  const msg = parseMime(raw);
  const fromHdr = header(msg, "From"); const from = parseAddr(fromHdr);
  const me = user.toLowerCase();
  if (!from || from === me || own.has(from)) return [];
  const subject = header(msg, "Subject").slice(0, 300);
  const mid = normalizeMsgid((msg.headers.get("message-id")?.[0] ?? "").match(/<[^<>\s]+>/)?.[0] ?? "") || null;
  const inReplyTo = normalizeMsgid((msg.headers.get("in-reply-to")?.[0] ?? "").match(/<[^<>\s]+>/)?.[0] ?? "") || null;
  const received = messageTime(msg);
  const base = { from, mid, inReplyTo, uid, received, subject };
  const out: Detection[] = [];
  if (isBounceSender(fromHdr)) {
    const d = parseBounceNotice(raw, own, msg);
    const reason = d.finalAfterDelay ? "bounce_final_after_delay" : "bounce_dsn_5xx";
    const hardOk = d.hard.filter((e) => idx.eligible.has(e) && e !== me);
    for (const e of hardOk) out.push({ ...base, kind: "bounce", target: e, matchedBy: "dsn", threadMid: null, snippet: "", intents: [], reason, remarks: bounceRemark(user, d.at ?? received, d.finalAfterDelay), finalAfterDelay: d.finalAfterDelay });
    for (const e of d.delay.filter((x) => idx.eligible.has(x))) out.push({ ...base, kind: "bounce_delay", target: e, matchedBy: "dsn", threadMid: null, snippet: "", intents: [], reason: "delay_4xx", remarks: "Delivery delayed (4.x.x) — not a bounce yet." });
    if (d.unresolved || (d.hard.length && !hardOk.length)) out.push({ ...base, kind: "unresolved_bounce", target: null, matchedBy: null, threadMid: null, snippet: d.hard.join(", ").slice(0, 300), intents: [], reason: "dsn_not_attributable", remarks: "Bounce notice not matched to an email this module sent" + (d.hard.length ? ": " + d.hard.join(", ") : "") });
    return out;
  }
  const t = targetsForReply(msg, from, idx.eligible, idx.mailOf, own);
  const targets = t.emails.filter((e) => e !== me);
  if (!targets.length) return [];
  const fresh = newText(textOf(msg));
  const snippet = fresh.replace(/\s+/g, " ").trim().slice(0, 500);
  const intents = classify(fresh || subject);
  if (isAutoReply(msg)) {
    for (const e of targets) out.push({ ...base, kind: "auto_reply", target: e, matchedBy: t.by, threadMid: t.mid, snippet, intents, reason: "auto_reply_or_out_of_office", remarks: "Auto-reply / out-of-office." });
    return out;
  }
  for (const e of targets) out.push({ ...base, kind: "reply", target: e, matchedBy: t.by, threadMid: t.mid, snippet, intents, reason: "reply", remarks: "Replied on " + user + (t.by === "thread" && e !== from ? " from " + from + " (matched by thread)" : "") });
  const hit = parseOptoutHit(msg, user, own);
  if (hit) for (const e of targets) out.push({ ...base, kind: "opt_out", target: e, matchedBy: t.by, threadMid: t.mid, snippet, intents, reason: "opt_out_reply", remarks: optoutRemark(hit.quote, user, hit.at ?? received) });
  return out;
}

