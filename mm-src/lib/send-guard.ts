// DND guard for every manual send path (one-off contact emails and test emails), online and on Kartik.
// Campaign / batch sending does NOT use this: the engine keeps skipping suppressed people with no override.
// A match blocks the send (HTTP 409 with the reasons) unless the caller passes an explicit override,
// which is logged in send_overrides and shown in the contact timeline. An override never removes anyone from DND.
import type { Sql } from "@mm/lib/db";
import { isMmHostedReadonly } from "@mm/lib/hosted";

export type GuardReason = { kind: "opt_out" | "not_interested" | "unsubscribe" | "bounce" | "complaint" | "manual" | "replied"; label: string; at: string | null; account: string | null; remark: string | null; source: string };
export class SendBlocked extends Error {
  status = 409; email: string; reasons: GuardReason[];
  constructor(email: string, reasons: GuardReason[]) { super("Blocked: " + email + " is on the DND list or has opted out (" + reasons.map((r) => r.label).join("; ") + "). Pass an override to send anyway."); this.email = email; this.reasons = reasons; }
}

const CAT: Record<string, [GuardReason["kind"], string]> = {
  opt_out: ["opt_out", "Opted out (replied “no” / asked to stop)"], not_interested: ["not_interested", "Said not interested"],
  hard_bounce: ["bounce", "Hard bounce (address doesn’t exist)"], soft_bounce_final: ["bounce", "Bounced repeatedly (final soft bounce)"],
  complaint: ["complaint", "Marked an email as spam"], manual: ["manual", "Added to DND by hand"],
  // Kept in step with the CRM: a lead whose resolution is DND in the CRM (see the 20261223 CRM DND migration).
  crm_dnd: ["manual", "Marked DND in the CRM"],
};
const UNSUB = /\b(unsubscribe|unsubscribed|remove me|take me off|stop (emailing|sending|mailing)|don'?t (email|contact|mail) me|no more emails?|opt(ed)?[- ]?out)\b/i;
const iso = (v: unknown) => (v == null ? null : v instanceof Date ? v.toISOString() : String(v));

/** Every reason this address should not get a manual email. Empty array = OK to send. */
export async function checkRecipient(db: Sql, email: string): Promise<GuardReason[]> {
  const to = email.trim().toLowerCase();
  const out: GuardReason[] = [];
  const sup = await db.query<{ category: string; remarks: string | null; reason_raw: string | null; added_at: unknown; added_by: string | null; account: string | null }>(
    "select s.category, s.remarks, s.reason_raw, s.added_at, s.added_by, a.email::text account from suppression s left join messages m on m.id=s.source_message_id left join sender_accounts a on a.id=m.sender_account_id where s.email=$1", [to]);
  for (const s of sup) {
    const [kind, label] = CAT[s.category] ?? ["manual", "On the DND list (" + s.category + ")"];
    const acct = s.account ?? (s.remarks?.match(/[\w.+-]+@[\w-]+\.[\w.]+/)?.[0] ?? null);
    out.push({ kind, label, at: iso(s.added_at), account: acct, remark: s.remarks || s.reason_raw, source: "DND list" + (s.added_by ? " · " + s.added_by : "") });
  }
  const ev = await db.query<{ type: string; occurred_at: unknown; account: string | null; meta: Record<string, unknown> | null; source: string | null }>(
    "select e.type, e.occurred_at, a.email::text account, e.meta, e.source from events e join contacts c on c.id=e.contact_id left join sender_accounts a on a.id=e.sender_account_id where c.email=$1 and e.type in ('unsubscribe','opt_out','bounce','reply') and not coalesce(e.likely_bot,false) order by e.occurred_at desc limit 50", [to]);
  const has = (k: GuardReason["kind"]) => out.some((r) => r.kind === k);
  const snip = (m: Record<string, unknown> | null) => String(m?.snippet ?? m?.reason ?? m?.diag ?? m?.url ?? "").slice(0, 240) || null;
  for (const e of ev) {
    if (e.type === "unsubscribe" && !has("unsubscribe")) out.push({ kind: "unsubscribe", label: "Clicked unsubscribe", at: iso(e.occurred_at), account: e.account, remark: snip(e.meta), source: "Event · " + (e.source ?? "") });
    else if (e.type === "opt_out" && !has("opt_out")) out.push({ kind: "opt_out", label: "Opted out (replied “no” / asked to stop)", at: iso(e.occurred_at), account: e.account, remark: snip(e.meta), source: "Event · " + (e.source ?? "") });
    else if (e.type === "bounce" && !has("bounce")) out.push({ kind: "bounce", label: "Email bounced", at: iso(e.occurred_at), account: e.account, remark: snip(e.meta), source: "Event · " + (e.source ?? "") });
    else if (e.type === "reply") {
      const text = snip(e.meta) ?? "";
      if (UNSUB.test(text) && !has("unsubscribe")) out.push({ kind: "unsubscribe", label: "Asked to unsubscribe in a reply", at: iso(e.occurred_at), account: e.account, remark: text, source: "Reply" });
      else if (!has("replied") && !has("opt_out")) out.push({ kind: "replied", label: "Has replied (answer from your inbox instead)", at: iso(e.occurred_at), account: e.account, remark: text || null, source: "Reply" });
    }
  }
  return out;
}

// The table comes from migration 0008; this also creates it on databases that haven't run 0008 yet (Kartik's local copy).
const ensured = new WeakSet<object>();
async function ensureOverrides(db: Sql) {
  if (ensured.has(db)) return;
  await db.query("create table if not exists send_overrides (id bigserial primary key, occurred_at timestamptz not null default now(), actor text not null, recipient_email citext not null, contact_id uuid, sender_account_id uuid, message_id bigint, test boolean not null default false, reasons jsonb not null, outcome text not null check (outcome in ('sent','failed')), origin text not null default 'kartik')");
  await db.query("create index if not exists send_overrides_email on send_overrides (recipient_email, occurred_at desc)");
  ensured.add(db);
}

export type OverrideLog = { actor: string; email: string; contactId: string | null; accountId: string; messageId: number | null; test: boolean; reasons: GuardReason[]; outcome: "sent" | "failed" };
export async function logOverride(db: Sql, o: OverrideLog) {
  await ensureOverrides(db);
  await db.query("insert into send_overrides(actor,recipient_email,contact_id,sender_account_id,message_id,test,reasons,outcome,origin) values ($1,$2,(select id from contacts where email=$2 limit 1),$3,$4,$5,$6::jsonb,$7,$8)",
    [o.actor.slice(0, 120), o.email, o.accountId, o.messageId, o.test, JSON.stringify(o.reasons), o.outcome, isMmHostedReadonly() ? "online" : "crm"]);
}

/** Overrides as timeline rows, shaped like events (type 'send_override'). */
export async function overrideTimeline(db: Sql, email: string) {
  await ensureOverrides(db).catch(() => undefined);
  const rows = await db.query<{ id: number; occurred_at: unknown; actor: string; test: boolean; reasons: GuardReason[]; outcome: string; origin: string; account: string | null }>(
    "select o.id::int, o.occurred_at, o.actor, o.test, o.reasons, o.outcome, o.origin, a.email::text account from send_overrides o left join sender_accounts a on a.id=o.sender_account_id where o.recipient_email=$1 order by o.occurred_at desc limit 50", [email]).catch(() => []);
  return rows.map((r) => ({ id: -r.id, type: "send_override", occurred_at: iso(r.occurred_at), at: iso(r.occurred_at), likely_bot: false, bot: false, account: r.account, source: r.origin,
    detail: (r.test ? "Test email " : "Email ") + (r.outcome === "sent" ? "sent" : "failed") + " despite DND, by " + r.actor + " — " + (r.reasons ?? []).map((x) => x.label).join("; "),
    meta: { reason: (r.test ? "Test email " : "Email ") + (r.outcome === "sent" ? "sent" : "failed") + " despite DND, by " + r.actor + " — " + (r.reasons ?? []).map((x) => x.label).join("; ") }, subject: null, message_id: null }));
}
