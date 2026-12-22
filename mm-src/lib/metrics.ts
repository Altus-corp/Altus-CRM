import type { Sql } from "@mm/lib/db";

export interface MetricFilter { account?: string | null; campaign?: string | null; days?: number | null }
export type MetricResult =
  | { kind: "number"; value: number; unit?: string }
  | { kind: "series"; points: { x: string; y: number }[] }
  | { kind: "categories"; items: { label: string; value: number }[] }
  | { kind: "progress"; items: { label: string; value: number; max: number }[] }
  | { kind: "funnel"; items: { label: string; value: number }[] }
  | { kind: "rows"; columns: string[]; rows: (string | number | null)[][] };

export const metricCatalog: { id: string; label: string; kinds: string[]; group: string }[] = [
  { id: "sent_total", label: "Emails sent", kinds: ["number"], group: "Email" },
  { id: "bounces_total", label: "Bounces", kinds: ["number"], group: "Email" },
  { id: "replies_total", label: "Replies (contacts)", kinds: ["number"], group: "Email" },
  { id: "opens_total", label: "Opens (excl. bots)", kinds: ["number"], group: "Email" },
  { id: "clicks_total", label: "Clicks (excl. bots)", kinds: ["number"], group: "Email" },
  { id: "bounce_rate", label: "Bounce rate %", kinds: ["number"], group: "Email" },
  { id: "reply_rate", label: "Reply rate %", kinds: ["number"], group: "Email" },
  { id: "sent_by_day", label: "Sent per day", kinds: ["series"], group: "Email" },
  { id: "bounces_by_day", label: "Bounces per day", kinds: ["series"], group: "Email" },
  { id: "replies_by_day", label: "Replies per day", kinds: ["series"], group: "Email" },
  { id: "sent_by_account", label: "Sent by account", kinds: ["categories"], group: "Email" },
  { id: "sent_by_step", label: "Sent by step", kinds: ["categories"], group: "Email" },
  { id: "funnel", label: "Sent → opened → clicked → replied", kinds: ["funnel"], group: "Email" },
  { id: "cap_today", label: "Daily cap used today", kinds: ["progress"], group: "Accounts" },
  { id: "suppression_total", label: "Do-not-send size", kinds: ["number"], group: "Do-not-send" },
  { id: "suppression_by_category", label: "Do-not-send by reason", kinds: ["categories"], group: "Do-not-send" },
  { id: "contacts_total", label: "Contacts", kinds: ["number"], group: "Contacts" },
  { id: "contacts_by_source", label: "Contacts by source", kinds: ["categories"], group: "Contacts" },
  { id: "campaigns_by_status", label: "Campaigns by status", kinds: ["categories"], group: "Campaigns" },
  { id: "campaign_table", label: "Campaign performance", kinds: ["rows"], group: "Campaigns" },
  { id: "recent_replies", label: "Recent replies", kinds: ["rows"], group: "Email" },
  { id: "recent_bounces", label: "Recent bounces", kinds: ["rows"], group: "Email" },
  { id: "social_by_status", label: "Social posts by status", kinds: ["categories"], group: "Social" },
];

const IST = "Asia/Kolkata";

function msgWhere(f: MetricFilter, values: unknown[], alias = "m", timeCol = "sent_at") {
  const parts = [`${alias}.status='sent'`, `not ${alias}.is_dry_run`];
  if (f.account) { values.push(f.account); parts.push(`${alias}.sender_account_id=(select id from sender_accounts where key=$${values.length})`); }
  if (f.campaign) { values.push(f.campaign); parts.push(`${alias}.enrollment_id in (select id from enrollments where campaign_id=$${values.length}::uuid)`); }
  if (f.days) { values.push(f.days); parts.push(`${alias}.${timeCol} >= now() - ($${values.length}::int * interval '1 day')`); }
  return parts.join(" and ");
}
function evWhere(f: MetricFilter, values: unknown[], types: string[]) {
  values.push(types);
  const parts = [`e.type = any($${values.length}::text[])`];
  if (f.account) { values.push(f.account); parts.push(`e.sender_account_id=(select id from sender_accounts where key=$${values.length})`); }
  if (f.campaign) { values.push(f.campaign); parts.push(`(e.message_id in (select m.id from messages m join enrollments en on en.id=m.enrollment_id where en.campaign_id=$${values.length}::uuid) or e.contact_id in (select contact_id from enrollments where campaign_id=$${values.length}::uuid))`); }
  if (f.days) { values.push(f.days); parts.push(`e.occurred_at >= now() - ($${values.length}::int * interval '1 day')`); }
  return parts.join(" and ");
}
const num = async (db: Sql, sql: string, values: unknown[]) => Number((await db.query<{ v: number }>(sql, values))[0]?.v ?? 0);

async function count(db: Sql, f: MetricFilter, what: string): Promise<number> {
  const v: unknown[] = [];
  switch (what) {
    case "sent": return num(db, `select count(*)::int v from messages m where ${msgWhere(f, v)}`, v);
    case "bounce": return num(db, `select count(*)::int v from events e where ${evWhere(f, v, ["bounce"])}`, v);
    case "reply": return num(db, `select count(distinct e.contact_id)::int v from events e where ${evWhere(f, v, ["reply"])}`, v);
    case "open": return num(db, `select count(distinct e.contact_id)::int v from events e where ${evWhere(f, v, ["open"])} and not coalesce(e.likely_bot,false)`, v);
    case "click": return num(db, `select count(distinct e.contact_id)::int v from events e where ${evWhere(f, v, ["click"])} and not coalesce(e.likely_bot,false)`, v);
    case "sent_contacts": return num(db, `select count(distinct m.contact_id)::int v from messages m where ${msgWhere(f, v)}`, v);
  }
  return 0;
}

async function seriesEvents(db: Sql, f: MetricFilter, type: string) {
  const v: unknown[] = [];
  const rows = await db.query<{ x: string; y: number }>(`select to_char((e.occurred_at at time zone '${IST}')::date,'YYYY-MM-DD') x, count(*)::int y
    from events e where ${evWhere({ ...f, days: f.days ?? 30 }, v, [type])} group by 1 order by 1`, v);
  return rows;
}

export async function runMetric(db: Sql, id: string, f: MetricFilter): Promise<MetricResult> {
  switch (id) {
    case "sent_total": return { kind: "number", value: await count(db, f, "sent") };
    case "bounces_total": return { kind: "number", value: await count(db, f, "bounce") };
    case "replies_total": return { kind: "number", value: await count(db, f, "reply") };
    case "opens_total": return { kind: "number", value: await count(db, f, "open") };
    case "clicks_total": return { kind: "number", value: await count(db, f, "click") };
    case "bounce_rate": {
      const [s, b] = [await count(db, f, "sent"), await count(db, f, "bounce")];
      return { kind: "number", value: s ? Math.round((b / s) * 1000) / 10 : 0, unit: "%" };
    }
    case "reply_rate": {
      const [s, r] = [await count(db, f, "sent_contacts"), await count(db, f, "reply")];
      return { kind: "number", value: s ? Math.round((r / s) * 1000) / 10 : 0, unit: "%" };
    }
    case "sent_by_day": {
      const v: unknown[] = [];
      const points = await db.query<{ x: string; y: number }>(`select to_char((m.sent_at at time zone '${IST}')::date,'YYYY-MM-DD') x, count(*)::int y
        from messages m where ${msgWhere({ ...f, days: f.days ?? 30 }, v)} group by 1 order by 1`, v);
      return { kind: "series", points };
    }
    case "bounces_by_day": return { kind: "series", points: await seriesEvents(db, f, "bounce") };
    case "replies_by_day": return { kind: "series", points: await seriesEvents(db, f, "reply") };
    case "sent_by_account": {
      const v: unknown[] = [];
      const items = await db.query<{ label: string; value: number }>(`select coalesce(a.display_name,a.key) label, count(*)::int value
        from messages m join sender_accounts a on a.id=m.sender_account_id where ${msgWhere(f, v)} group by 1 order by 2 desc`, v);
      return { kind: "categories", items };
    }
    case "sent_by_step": {
      const v: unknown[] = [];
      const items = await db.query<{ label: string; value: number }>(`select case m.step_no when 1 then 'First email' when 2 then 'Follow-up 1' when 3 then 'Follow-up 2' else 'Other' end label,
        count(*)::int value from messages m where ${msgWhere(f, v)} group by 1 order by 1`, v);
      return { kind: "categories", items };
    }
    case "funnel": return { kind: "funnel", items: [
      { label: "Sent (contacts)", value: await count(db, f, "sent_contacts") },
      { label: "Opened", value: await count(db, f, "open") },
      { label: "Clicked", value: await count(db, f, "click") },
      { label: "Replied", value: await count(db, f, "reply") },
    ] };
    case "cap_today": {
      const items = await db.query<{ label: string; value: number; max: number }>(`select coalesce(a.display_name,a.key) label, a.daily_cap max,
        (select count(*)::int from messages m where m.sender_account_id=a.id and m.status='sent' and not m.is_dry_run
          and (m.sent_at at time zone '${IST}')::date = (now() at time zone '${IST}')::date) value
        from sender_accounts a where ($1::text is null or a.key=$1) and a.status<>'disabled' order by a.managed_by_kartik desc, a.key`, [f.account ?? null]);
      return { kind: "progress", items };
    }
    case "suppression_total": return { kind: "number", value: await num(db, "select count(*)::int v from suppression", []) };
    case "suppression_by_category": return { kind: "categories", items: await db.query(`select replace(category,'_',' ') label, count(*)::int value from suppression group by 1 order by 2 desc`) };
    case "contacts_total": return { kind: "number", value: await num(db, "select count(*)::int v from contacts", []) };
    case "contacts_by_source": return { kind: "categories", items: await db.query(`select coalesce(source,'unknown') label, count(*)::int value from contacts group by 1 order by 2 desc limit 12`) };
    case "campaigns_by_status": return { kind: "categories", items: await db.query(`select status label, count(*)::int value from campaigns group by 1 order by 2 desc`) };
    case "campaign_table": {
      const rows = await db.query<Record<string, unknown>>(`select c.name, count(m.id) filter (where m.status='sent' and not m.is_dry_run)::int sent,
          (select count(*)::int from events e join enrollments en2 on en2.contact_id=e.contact_id and en2.campaign_id=c.id where e.type='bounce') bounces,
          (select count(distinct e.contact_id)::int from events e join enrollments en3 on en3.contact_id=e.contact_id and en3.campaign_id=c.id where e.type='reply') replies,
          to_char(max(m.sent_at) at time zone '${IST}','DD Mon HH24:MI') last_sent
        from campaigns c left join enrollments en on en.campaign_id=c.id left join messages m on m.enrollment_id=en.id
        where ($1::uuid is null or c.id=$1::uuid) group by c.id order by max(m.sent_at) desc nulls last limit 25`, [f.campaign ?? null]);
      return { kind: "rows", columns: ["Campaign", "Sent", "Bounces", "Replies", "Last sent (IST)"], rows: rows.map((r) => [r.name as string, r.sent as number, r.bounces as number, r.replies as number, (r.last_sent as string) ?? "—"]) };
    }
    case "recent_replies":
    case "recent_bounces": {
      const v: unknown[] = [];
      const rows = await db.query<Record<string, unknown>>(`select c.email, coalesce(a.display_name,a.key,'—') account,
          to_char(e.occurred_at at time zone '${IST}','DD Mon HH24:MI') at
        from events e left join contacts c on c.id=e.contact_id left join sender_accounts a on a.id=e.sender_account_id
        where ${evWhere(f, v, [id === "recent_replies" ? "reply" : "bounce"])} order by e.occurred_at desc limit 15`, v);
      return { kind: "rows", columns: ["Contact", "Account", "When (IST)"], rows: rows.map((r) => [r.email as string, r.account as string, r.at as string]) };
    }
    case "social_by_status": return { kind: "categories", items: await db.query(`select status label, count(*)::int value from social_posts group by 1 order by 2 desc`) };
  }
  throw new Error("Unknown metric " + id);
}
