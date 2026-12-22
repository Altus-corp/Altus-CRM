import { overrideTimeline } from "@mm/lib/send-guard";
import type { Sql } from "@mm/lib/db";

/**
 * Drill-down: "who is behind this number". STRICTLY READ-ONLY.
 * A drill spec is a small whitelisted object (metric, time window, account, campaign, filters). The server turns it into
 * fixed, parameterised SELECTs — no SQL ever comes from the browser or from the AI model.
 */
export const METRICS = ["sent", "delivered", "open", "click", "reply", "bounce", "opt_out", "enrolled", "dns"] as const;
export type Metric = (typeof METRICS)[number];
export const DNS_CATEGORIES = ["hard_bounce", "soft_bounce_final", "opt_out", "not_interested", "complaint", "manual"] as const;
const SORTS = ["at", "name", "email", "company", "campaign", "account", "n"] as const;

export type DrillSpec = {
  metric: Metric;
  unit: "people" | "events";     // people = one row per contact (distinct count); events = one row per email/event
  from?: string; to?: string;    // ISO timestamps, [from, to)
  date?: string;                 // one IST day YYYY-MM-DD
  week?: string;                 // IST week starting YYYY-MM-DD (7 days)
  dow?: number;                  // IST ISO weekday 1=Mon..7=Sun
  account?: string;              // sender_accounts.key
  campaign?: string;             // campaigns.id
  step?: number;                 // 1 = first email, 2 = follow-up 1, 3 = follow-up 2
  sentFrom?: string; sentTo?: string; // only events answering emails SENT in [sentFrom, sentTo)
  minCount?: number;             // people with at least N matching events
  category?: string;             // do-not-send category
  bots?: boolean;                // include likely scanner opens/clicks
  q?: string; sort?: string; dir?: "asc" | "desc"; page?: number; size?: number;
};

export type DrillRow = { contact_id: string | null; name: string | null; email: string; company: string | null; campaign: string | null; campaign_id: string | null;
  account: string | null; account_key: string | null; at: string | null; first_at: string | null; n: number; subject: string | null; reason: string | null; step: number | null; dns: string | null };
export type DrillResult = { spec: DrillSpec; title: string; total: number; matched: number; page: number; size: number; rows: DrillRow[] };

export class DrillError extends Error { constructor(message: string) { super(message); } }

const ISO = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const istStart = (d: string) => new Date(d + "T00:00:00+05:30").toISOString();
const addDays = (iso: string, n: number) => new Date(new Date(iso).getTime() + n * 86400000).toISOString();

/** Validate anything (query string, JSON body or AI output) into a safe spec. Unknown keys are dropped; bad values throw. */
export function parseSpec(input: Record<string, unknown>): DrillSpec {
  const g = (k: string) => { const v = input[k]; return v === undefined || v === null || v === "" ? undefined : String(v); };
  const metric = g("metric") as Metric; if (!METRICS.includes(metric)) throw new DrillError("Unknown metric");
  const unitRaw = g("unit"); const unit = unitRaw === "events" ? "events" : unitRaw === "people" || !unitRaw ? "people" : null; if (!unit) throw new DrillError("Bad unit");
  const s: DrillSpec = { metric, unit: metric === "dns" ? "events" : metric === "delivered" || metric === "enrolled" ? "people" : unit };
  for (const k of ["from", "to", "sentFrom", "sentTo"] as const) { const v = g(k); if (v) { if (!ISO.test(v) || isNaN(Date.parse(v))) throw new DrillError("Bad " + k); s[k] = new Date(v).toISOString(); } }
  for (const k of ["date", "week"] as const) { const v = g(k); if (v) { if (!DAY.test(v)) throw new DrillError("Bad " + k); s[k] = v; } }
  const int = (k: string, lo: number, hi: number) => { const v = g(k); if (v === undefined) return undefined; const n = Number(v); if (!Number.isInteger(n) || n < lo || n > hi) throw new DrillError("Bad " + k); return n; };
  s.dow = int("dow", 1, 7); s.step = int("step", 1, 9); s.minCount = int("minCount", 1, 100000); s.page = int("page", 1, 100000) ?? 1; s.size = int("size", 1, 5000) ?? 25;
  const acc = g("account"); if (acc) { if (!/^[a-z0-9_-]{1,60}$/i.test(acc)) throw new DrillError("Bad account"); s.account = acc.toLowerCase(); }
  const camp = g("campaign"); if (camp) { if (!UUID.test(camp)) throw new DrillError("Bad campaign"); s.campaign = camp.toLowerCase(); }
  const cat = g("category"); if (cat) { if (!(DNS_CATEGORIES as readonly string[]).includes(cat)) throw new DrillError("Bad category"); s.category = cat; }
  if (g("bots") === "1" || input.bots === true) s.bots = true;
  const q = g("q"); if (q) s.q = q.slice(0, 120);
  const sort = g("sort"); if (sort) { if (!(SORTS as readonly string[]).includes(sort)) throw new DrillError("Bad sort"); s.sort = sort; }
  const dir = g("dir"); if (dir) s.dir = dir === "asc" ? "asc" : "desc";
  if (s.minCount && s.unit !== "people") s.unit = "people";
  for (const k of Object.keys(s) as (keyof DrillSpec)[]) if (s[k] === undefined) delete s[k];
  return s;
}

export function specToQuery(s: DrillSpec): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(s)) if (v !== undefined && v !== null && v !== "" && v !== false) p.set(k, v === true ? "1" : String(v));
  return p.toString();
}

const LABEL: Record<Metric, [string, string]> = { sent: ["emailed", "emails sent"], delivered: ["delivered", "delivered"], open: ["opened", "opens"], click: ["clicked", "clicks"],
  reply: ["replied", "replies"], bounce: ["bounced", "bounces"], opt_out: ["opted out", "opt-outs"], enrolled: ["in the campaign", "enrolled"], dns: ["on do-not-send", "do-not-send entries"] };
export function specTitle(s: DrillSpec) {
  const [ppl, ev] = LABEL[s.metric];
  return s.unit === "people" ? "People who " + (s.metric === "enrolled" || s.metric === "dns" ? "are " : s.metric === "sent" ? "were " : s.metric === "delivered" ? "were " : "") + ppl + (s.minCount && s.minCount > 1 ? " " + s.minCount + "+ times" : "") : ev[0].toUpperCase() + ev.slice(1);
}

type Built = { base: string; params: unknown[] };
/** Builds the base SELECT for a spec. Every value goes in as a $n parameter; only whitelisted fragments are concatenated. */
function build(s: DrillSpec): Built {
  const params: unknown[] = [];
  const P = (v: unknown) => { params.push(v); return "$" + params.length; };
  let from = s.from, to = s.to;
  if (s.date) { from = istStart(s.date); to = addDays(from, 1); }
  if (s.week) { from = istStart(s.week); to = addDays(from, 7); }
  const time = (col: string) => [from ? col + " >= " + P(from) + "::timestamptz" : "", to ? col + " < " + P(to) + "::timestamptz" : "",
    s.dow ? "extract(isodow from " + col + " at time zone 'Asia/Kolkata') = " + P(s.dow) : ""].filter(Boolean);
  const accId = () => "(select id from sender_accounts where key = " + P(s.account) + ")";
  const w: string[] = [];
  let base = "";
  if (s.metric === "sent" || s.metric === "delivered") {
    w.push("m.status = 'sent'", "not m.is_dry_run", "m.contact_id is not null", ...time("m.sent_at"));
    if (s.account) w.push("m.sender_account_id = " + accId());
    if (s.campaign) w.push("m.enrollment_id in (select id from enrollments where campaign_id = " + P(s.campaign) + "::uuid)");
    if (s.step) w.push("m.step_no = " + P(s.step));
    if (s.metric === "delivered") w.push("not exists (select 1 from events b where b.type = 'bounce' and b.contact_id = m.contact_id" + time("b.occurred_at").map((x) => " and " + x).join("") + ")");
    base = "select m.contact_id, null::text xemail, m.sent_at at, m.id message_id, m.sender_account_id acc_id, null::text reason, m.subject snippet from messages m where " + w.join(" and ");
  } else if (s.metric === "enrolled") {
    if (!s.campaign) throw new DrillError("enrolled needs a campaign");
    w.push("en.campaign_id = " + P(s.campaign) + "::uuid", ...time("en.enrolled_at"));
    if (s.account) w.push("en.sender_account_id = " + accId());
    base = "select en.contact_id, null::text xemail, coalesce((select max(m.sent_at) from messages m where m.enrollment_id = en.id and m.status = 'sent'), en.enrolled_at) at, (select max(m.id) from messages m where m.enrollment_id = en.id) message_id, en.sender_account_id acc_id, en.status reason, null::text snippet from enrollments en where " + w.join(" and ");
  } else if (s.metric === "dns") {
    w.push(...time("s.added_at")); if (s.category) w.push("s.category = " + P(s.category));
    base = "select c.id contact_id, s.email::text xemail, s.added_at at, s.source_message_id message_id, null::uuid acc_id, coalesce(nullif(s.remarks,''), s.reason_raw) reason, s.category snippet from suppression s left join contacts c on c.email = s.email" + (w.length ? " where " + w.join(" and ") : "");
  } else {
    w.push("e.type = " + P(s.metric), "e.contact_id is not null", ...time("e.occurred_at"));
    if (!s.bots) w.push("not coalesce(e.likely_bot, false)");
    // Some imported bounces/opt-outs have no account: attribute them to the account(s) that emailed that contact.
    if (s.account) { const acc = accId(); w.push("(e.sender_account_id = " + acc + " or (e.sender_account_id is null and e.contact_id in (select mm.contact_id from messages mm where mm.status = 'sent' and mm.sender_account_id = " + acc + ")))"); }
    if (s.campaign) { const c = P(s.campaign); w.push("(e.message_id in (select m.id from messages m join enrollments en on en.id = m.enrollment_id where en.campaign_id = " + c + "::uuid and m.status = 'sent' and not m.is_dry_run) or (e.message_id is null and e.contact_id in (select contact_id from enrollments where campaign_id = " + c + "::uuid)))"); }
    if (s.step) w.push("e.message_id in (select id from messages where step_no = " + P(s.step) + ")");
    if (s.sentFrom || s.sentTo) w.push("e.message_id in (select id from messages where status = 'sent'" + (s.sentFrom ? " and sent_at >= " + P(s.sentFrom) + "::timestamptz" : "") + (s.sentTo ? " and sent_at < " + P(s.sentTo) + "::timestamptz" : "") + ")");
    base = "select e.contact_id, null::text xemail, e.occurred_at at, e.message_id, e.sender_account_id acc_id, coalesce(e.meta->>'diag', e.meta->>'dsn_status', e.meta->>'reason') reason, coalesce(e.meta->>'subject', e.meta->>'snippet') snippet from events e where " + w.join(" and ");
  }
  return { base, params };
}

const SORT_SQL: Record<string, string> = { at: "at", name: "lower(coalesce(name, email))", email: "email", company: "lower(company)", campaign: "lower(campaign)", account: "account", n: "n" };

export async function drill(db: Sql, s: DrillSpec): Promise<DrillResult> {
  const { base, params } = build(s);
  const people = s.unit === "people";
  const grouped = people
    ? "select contact_id, max(xemail) xemail, count(*)::int n, max(at) at, min(at) first_at, (array_agg(message_id order by at desc nulls last))[1] message_id, (array_agg(acc_id order by at desc nulls last))[1] acc_id, (array_agg(reason order by at desc nulls last))[1] reason, (array_agg(snippet order by at desc nulls last))[1] snippet from base group by contact_id" + (s.minCount ? " having count(*) >= " + Number(s.minCount) : "")
    : "select contact_id, xemail, 1 n, at, at first_at, message_id, acc_id, reason, snippet from base";
  const total = Number((await db.query<{ n: number }>("with base as (" + base + "), g as (" + grouped + ") select count(*)::int n from g", params))[0]?.n ?? 0);
  const size = s.size ?? 25, page = s.page ?? 1;
  const p2 = [...params]; let qWhere = "";
  if (s.q) { p2.push("%" + s.q.replace(/[\\%_]/g, (m) => "\\" + m) + "%"); const i = "$" + p2.length; qWhere = " where (email ilike " + i + " or name ilike " + i + " or company ilike " + i + " or campaign ilike " + i + " or coalesce(subject,'') ilike " + i + ")"; }
  const sort = SORT_SQL[s.sort ?? "at"] ?? "at"; const dir = s.dir === "asc" ? "asc" : "desc";
  p2.push(size, (page - 1) * size);
  const rows = await db.query<DrillRow & { matched: number }>("with base as (" + base + "), g as (" + grouped + "), r as (" +
    "select g.contact_id, coalesce(c.email::text, g.xemail, m.recipient_email) email, coalesce(nullif(c.full_name,''), nullif(trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')),'')) name," +
    " co.name company, ca.name campaign, ca.id campaign_id, coalesce(a.display_name, a.key) account, a.key account_key, g.at, g.first_at, g.n, coalesce(g.snippet, m.subject) subject," +
    " coalesce(g.reason, case when " + (s.metric === "bounce" ? "true" : "false") + " then (select coalesce(nullif(su.remarks,''), su.reason_raw) from suppression su where su.email = c.email) end) reason, m.step_no step," +
    " (select su.category from suppression su where su.email = coalesce(c.email, g.xemail::citext)) dns" +
    " from g left join contacts c on c.id = g.contact_id left join companies co on co.id = c.company_id left join messages m on m.id = g.message_id" +
    " left join enrollments en on en.id = m.enrollment_id left join campaigns ca on ca.id = en.campaign_id left join sender_accounts a on a.id = coalesce(g.acc_id, m.sender_account_id, (select lm.sender_account_id from messages lm where lm.contact_id = g.contact_id and lm.status = 'sent' order by lm.sent_at desc limit 1)))" +
    " select r.*, count(*) over()::int matched from r" + qWhere + " order by " + sort + " " + dir + " nulls last, email limit $" + (p2.length - 1) + " offset $" + p2.length, p2);
  return { spec: s, title: specTitle(s), total, matched: s.q ? Number(rows[0]?.matched ?? 0) : total, page, size, rows: rows.map(({ matched: _m, ...r }) => r) };
}

/** Full read-only timeline for the contact drawer. */
export async function contactTimeline(db: Sql, id: string) {
  if (!UUID.test(id)) throw new DrillError("Bad contact id");
  const [contact] = await db.query<Record<string, unknown>>("select c.id, c.email::text email, coalesce(nullif(c.full_name,''), nullif(trim(coalesce(c.first_name,'') || ' ' || coalesce(c.last_name,'')),'')) name, c.job_title, c.phone, c.city, c.industry, c.source, c.lifecycle_stage, c.created_at, co.name company, co.website from contacts c left join companies co on co.id = c.company_id where c.id = $1", [id]);
  if (!contact) throw new DrillError("Contact not found");
  const [tags, dns, campaigns, messages, events] = await Promise.all([
    db.query<{ name: string }>("select t.name from contact_tags ct join tags t on t.id = ct.tag_id where ct.contact_id = $1 order by 1", [id]),
    db.query("select category, coalesce(nullif(remarks,''), reason_raw) reason, added_at, added_by from suppression where email = $1", [contact.email]),
    db.query("select ca.id, ca.name, en.status, en.stopped_reason, en.enrolled_at, coalesce(a.display_name, a.key) account from enrollments en join campaigns ca on ca.id = en.campaign_id left join sender_accounts a on a.id = en.sender_account_id where en.contact_id = $1 order by en.enrolled_at desc", [id]),
    db.query("select m.id, m.subject, m.status, m.error, m.sent_at at, m.step_no step, ca.name campaign, coalesce(a.display_name, a.key) account, m.is_dry_run from messages m left join enrollments en on en.id = m.enrollment_id left join campaigns ca on ca.id = en.campaign_id left join sender_accounts a on a.id = m.sender_account_id where m.contact_id = $1 order by coalesce(m.sent_at, m.created_at) desc limit 300", [id]),
    db.query("select e.id, e.type, e.occurred_at at, coalesce(e.likely_bot,false) bot, e.source, e.message_id, m.subject, coalesce(a.display_name, a.key) account, coalesce(e.meta->>'url', e.meta->>'diag', e.meta->>'snippet') detail from events e left join messages m on m.id = e.message_id left join sender_accounts a on a.id = e.sender_account_id where e.contact_id = $1 and e.type <> 'sent' order by e.occurred_at desc limit 500", [id]),
  ]);
  const overrides = await overrideTimeline(db, String(contact.email));
  return { contact, tags: tags.map((t) => t.name), dns: dns[0] ?? null, campaigns, messages, events: [...overrides, ...events] };
}
