import "server-only";
import { sql, type RawBuilder } from "kysely";
import { z } from "zod";
import type { Actor } from "@lms/lib/server/auth";
import { hasRole } from "@lms/lib/server/auth";
import { withSystem, type Tx } from "@lms/lib/server/db";
import { whatsappApiConfigured } from "@lms/lib/server/integrations/status";
import { readSettings } from "@lms/lib/server/settings";
import { addDays, dateKey, isDateKey, type DateKey } from "@lms/lib/shared/dates";
import { NotFoundError } from "@lms/lib/shared/errors";
import {
  pct,
  periodBounds,
  rankLeaders,
  resolvePeriod,
  weeksIn,
  weekStart,
  type Period,
} from "../domain/period";
import { builtDays } from "./rollup";
import { seScope, senderScope } from "./scope";

/**
 * M2 · Demo video analytics (08 §3). Scope: Admin all, Manager team, SE own Ambassadors
 * (AMB-18). Every number is a SQL aggregate over share links sent in the period; the browser
 * never receives raw rows to add up.
 */

const n = (v: unknown) => Number(v ?? 0);
const uuid = z.uuid();

export const MATRIX_MODES = ["video_customer", "ambassador_video", "video_week"] as const;
export type MatrixMode = (typeof MATRIX_MODES)[number];
export const DRILL_STATUSES = [
  "sent",
  "opened",
  "watched90",
  "feedback",
  "meeting",
  "won",
  "unopened48",
] as const;
export type DrillStatus = (typeof DRILL_STATUSES)[number];

/** The query string shared by the page, the JSON API and exports. */
export const analyticsQuery = z.object({
  period: z.enum(["week", "month", "quarter", "custom"]).optional(),
  from: z.string().refine(isDateKey).optional(),
  to: z.string().refine(isDateKey).optional(),
  ambassador: uuid.optional(),
  se: uuid.optional(),
  product: uuid.optional(),
  city: z.string().trim().min(1).max(80).optional(),
  matrix: z.enum(MATRIX_MODES).optional(),
  dvideo: uuid.optional(),
  dlead: uuid.optional(),
  dsender: uuid.optional(),
  dweek: z.string().refine(isDateKey).optional(),
  dstatus: z.enum(DRILL_STATUSES).optional(),
});
export type AnalyticsQuery = z.infer<typeof analyticsQuery>;

/** Lenient parse for pages: unknown or invalid values are dropped, never an error page. */
export function parseAnalyticsQuery(raw: Record<string, string | string[] | undefined>) {
  const out: Record<string, string> = {};
  for (const key of Object.keys(analyticsQuery.shape)) {
    const v = raw[key];
    if (typeof v !== "string" || v === "") continue;
    const one = analyticsQuery.shape[key as keyof typeof analyticsQuery.shape].safeParse(v);
    if (one.success && one.data !== undefined) out[key] = String(one.data);
  }
  return out as AnalyticsQuery;
}

export type DemoFilters = {
  period: Period;
  ambassador?: string | undefined;
  se?: string | undefined;
  product?: string | undefined;
  city?: string | undefined;
};

export type DrillSpec = {
  video?: string | undefined;
  lead?: string | undefined;
  sender?: string | undefined;
  week?: DateKey | undefined;
  status?: DrillStatus | undefined;
};

type Ctx = {
  tx: Tx;
  tz: string;
  now: Date;
  start: Date;
  end: Date;
  senders: string[] | null;
  f: DemoFilters;
};

/** Only staff open M2 (04 §4); an Ambassador gets a 404, not an empty page. */
function assertStaff(actor: Actor) {
  if (!hasRole(actor, "sales_executive", "sales_manager", "admin")) throw new NotFoundError();
}

/** The scope's senders, narrowed by the Ambassador and SE filters (never widened). */
async function resolveSenders(tx: Tx, actor: Actor, f: DemoFilters): Promise<string[] | null> {
  let senders = await senderScope(tx, actor);
  const narrow = (ids: string[]) => {
    senders = senders === null ? ids : senders.filter((s) => ids.includes(s));
  };
  if (f.se) {
    const r = await sql<{ id: string }>`
      select user_id as id from lms.ambassador_profiles where sales_executive_id = ${f.se}`.execute(
      tx,
    );
    narrow([f.se, ...r.rows.map((x) => x.id)]);
  }
  if (f.ambassador) narrow([f.ambassador]);
  return senders;
}

async function context(tx: Tx, actor: Actor, f: DemoFilters, now: Date, tz: string): Promise<Ctx> {
  const { start, end } = periodBounds(f.period, tz);
  const c: Ctx = { tx, tz, now, start, end, senders: await resolveSenders(tx, actor, f), f };
  await materialize(c);
  return c;
}

/** Share links sent in the period, in scope and matching the filters (one row per link). */
function scoped(c: Ctx, extra: RawBuilder<unknown>[] = []) {
  const conds: RawBuilder<unknown>[] = [
    sql`t.source = 'share'`,
    sql`t.created_at >= ${c.start}`,
    sql`t.created_at < ${c.end}`,
    ...extra,
  ];
  if (c.senders) conds.push(sql`b.sender_id = any(${c.senders}::uuid[])`);
  if (c.f.product) conds.push(sql`d.product_id = ${c.f.product}`);
  if (c.f.city) conds.push(sql`lower(ld.city) = lower(${c.f.city})`);
  return sql`
    select t.id, t.lead_id, t.demo_video_id, t.created_at, t.first_opened_at, t.watch_percent,
           b.sender_id
    from lms.tracked_links t
    join lms.share_batches b on b.id = t.share_batch_id
    join lms.leads ld on ld.id = t.lead_id
    join lms.demo_videos d on d.id = t.demo_video_id
    where ${sql.join(conds, sql` and `)}`;
}

/**
 * A lead "reached a meeting" when its stage is a meeting or won stage, or a Meet was booked
 * (08 §3, AMB-11). Won = the lead has a won date.
 */
const REACHED = (lead: string, stage: string) =>
  sql.raw(`(${stage}.kind in ('meeting', 'won') or exists (
    select 1 from lms.meetings m where m.lead_id = ${lead}.id and m.status <> 'cancelled'))`);

/**
 * Each link in scope with its feedback count and its lead's outcome, built once per request
 * into a temporary table (dropped at commit): every panel reads it instead of re-joining the
 * same rows, which keeps the Admin's all-company view fast.
 */
async function materialize(c: Ctx) {
  await sql`drop table if exists pg_temp.m2_facts`.execute(c.tx);
  await sql`
    create temp table m2_facts on commit drop as
    with scoped as (${scoped(c)})
    select s.*, coalesce(fb.n, 0)::int as fb, l.won_at is not null as won, l.order_value,
           ${REACHED("l", "st")} as reached
    from scoped s
    join lms.leads l on l.id = s.lead_id
    join lms.lead_stages st on st.id = l.stage_id
    left join (
      select link_id, count(*) as n from lms.feedback_responses
      where link_id in (select id from scoped) group by link_id
    ) fb on fb.link_id = s.id`.execute(c.tx);
  await sql`analyze pg_temp.m2_facts`.execute(c.tx);
}

/** `facts` (and its alias `scoped`) over the request's links, optionally narrowed. */
function withFacts(extra: RawBuilder<unknown>[] = []) {
  const where = extra.length ? sql`where ${sql.join(extra, sql` and `)}` : sql``;
  return sql`with facts as (select * from pg_temp.m2_facts ${where}), scoped as (select * from facts)`;
}

async function kpis(c: Ctx) {
  const r = await sql<{
    links: string;
    prospects: string;
    opened: string;
    avg_watch: string | null;
    feedback: string;
    feedback_leads: string;
    watchers: string;
    meetings: string;
    won: string;
    won_value: string | null;
  }>`
    ${withFacts()}
    select count(*) as links, count(distinct lead_id) as prospects,
      count(distinct lead_id) filter (where first_opened_at is not null) as opened,
      avg(watch_percent) filter (where first_opened_at is not null) as avg_watch,
      coalesce(sum(fb), 0) as feedback,
      count(distinct lead_id) filter (where fb > 0) as feedback_leads,
      count(distinct lead_id) filter (where watch_percent >= 1) as watchers,
      count(distinct lead_id) filter (where reached) as meetings,
      count(distinct lead_id) filter (where won) as won,
      (select sum(v) from (select distinct lead_id, order_value as v from facts where won) w) as won_value
    from facts`.execute(c.tx);
  const x = r.rows[0]!;
  const prospects = n(x.prospects);
  return {
    videosSent: n(x.links),
    prospects,
    opened: n(x.opened),
    openedPercent: pct(n(x.opened), prospects),
    avgWatch: x.avg_watch === null ? null : Math.floor(Number(x.avg_watch)),
    feedback: n(x.feedback),
    feedbackLeads: n(x.feedback_leads),
    watchers: n(x.watchers),
    feedbackOfWatchers: pct(n(x.feedback_leads), n(x.watchers)),
    meetings: n(x.meetings),
    meetingPercent: pct(n(x.meetings), prospects),
    won: n(x.won),
    wonValue: x.won_value === null ? 0 : Number(x.won_value),
  };
}

/**
 * Funnel (08 §3): the cohort is prospects first sent a demo in the period, so every stage
 * counts the same people. Stages look at any of the prospect's share links.
 */
async function funnel(c: Ctx) {
  const r = await sql<
    Record<"sent" | "opened" | "watched" | "feedback" | "meeting" | "won", string>
  >`
    ${withFacts()},
    cohort as (
      select distinct s.lead_id from scoped s
      where not exists (select 1 from lms.tracked_links o
        where o.lead_id = s.lead_id and o.source = 'share' and o.created_at < ${c.start})
    )
    select count(*) as sent,
      count(*) filter (where exists (select 1 from lms.tracked_links o where o.lead_id = l.id
        and o.source = 'share' and o.first_opened_at is not null)) as opened,
      count(*) filter (where exists (select 1 from lms.tracked_links o where o.lead_id = l.id
        and o.source = 'share' and o.watch_percent >= 90)) as watched,
      count(*) filter (where exists (select 1 from lms.feedback_responses f where f.lead_id = l.id)) as feedback,
      count(*) filter (where ${REACHED("l", "st")}) as meeting,
      count(*) filter (where l.won_at is not null) as won
    from cohort c join lms.leads l on l.id = c.lead_id join lms.lead_stages st on st.id = l.stage_id`.execute(
    c.tx,
  );
  const x = r.rows[0]!;
  const sent = n(x.sent);
  const stages = [
    { id: "sent", label: "Sent", value: sent },
    { id: "opened", label: "Opened", value: n(x.opened) },
    { id: "watched90", label: "Watched 90%", value: n(x.watched) },
    { id: "feedback", label: "Feedback", value: n(x.feedback) },
    { id: "meeting", label: "Meeting", value: n(x.meeting) },
    { id: "won", label: "Won", value: n(x.won) },
  ] as const;
  return stages.map((s) => ({ ...s, percent: pct(s.value, sent) }));
}

async function byVideo(c: Ctx) {
  const r = await sql<{
    id: string;
    code: string;
    title: string;
    links: string;
    prospects: string;
    opened: string;
    avg_watch: string | null;
    feedback: string;
    meetings: string;
    won: string;
  }>`
    ${withFacts()}
    select d.id, d.code, d.title, count(*) as links, count(distinct f.lead_id) as prospects,
      count(distinct f.lead_id) filter (where f.first_opened_at is not null) as opened,
      avg(f.watch_percent) filter (where f.first_opened_at is not null) as avg_watch,
      coalesce(sum(f.fb), 0) as feedback,
      count(distinct f.lead_id) filter (where f.reached) as meetings,
      count(distinct f.lead_id) filter (where f.won) as won
    from facts f join lms.demo_videos d on d.id = f.demo_video_id
    group by d.id, d.code, d.title
    order by count(*) desc, d.code`.execute(c.tx);
  return r.rows.map((x) => ({
    id: x.id,
    code: x.code,
    title: x.title,
    sent: n(x.links),
    prospects: n(x.prospects),
    opened: n(x.opened),
    openedPercent: pct(n(x.opened), n(x.prospects)),
    avgWatch: x.avg_watch === null ? null : Math.floor(Number(x.avg_watch)),
    feedback: n(x.feedback),
    meetings: n(x.meetings),
    won: n(x.won),
  }));
}

/** Top Ambassadors (A10 / M2 leaderboard order, 08 §5). */
async function topAmbassadors(c: Ctx) {
  const r = await sql<{
    id: string;
    name: string;
    links: string;
    prospects: string;
    opened: string;
    feedback: string;
    meetings: string;
    won: string;
  }>`
    ${withFacts()}
    select u.id, u.full_name as name, count(*) as links, count(distinct f.lead_id) as prospects,
      count(distinct f.lead_id) filter (where f.first_opened_at is not null) as opened,
      count(distinct f.lead_id) filter (where f.fb > 0) as feedback,
      count(distinct f.lead_id) filter (where f.reached) as meetings,
      count(distinct f.lead_id) filter (where f.won) as won
    from facts f join lms.users u on u.id = f.sender_id
    where exists (select 1 from lms.ambassador_profiles p where p.user_id = f.sender_id)
    group by u.id, u.full_name`.execute(c.tx);
  return rankLeaders(
    r.rows.map((x) => ({
      id: x.id,
      name: x.name,
      sent: n(x.links),
      prospects: n(x.prospects),
      opened: n(x.opened),
      feedback: n(x.feedback),
      meetings: n(x.meetings),
      won: n(x.won),
    })),
  ).slice(0, 10);
}

/** Prospects whose every link was still unopened 48 h after it was sent (08 §3). */
const UNOPENED_48 = (c: Ctx) => sql`
  select lead_id from scoped group by lead_id
  having max(created_at) <= ${c.now}::timestamptz - interval '48 hours'
     and bool_and(first_opened_at is null or first_opened_at > created_at + interval '48 hours')`;

async function notOpened(c: Ctx) {
  const r = await sql<{ prospects: string; nudges: string }>`
    ${withFacts()}, late as (${UNOPENED_48(c)})
    select (select count(*) from late) as prospects,
      (select count(*) from lms.share_nudges x where x.lead_id in (select lead_id from late)
        and x.at >= ${c.start} and x.at < ${c.end}) as nudges`.execute(c.tx);
  const list = await sql<{
    lead_id: string;
    name: string;
    sender: string;
    videos: string;
    sent_at: Date;
  }>`
    ${withFacts()}, late as (${UNOPENED_48(c)})
    select l.id as lead_id, l.full_name as name, u.full_name as sender,
      count(*) as videos, max(s.created_at) as sent_at
    from late join scoped s on s.lead_id = late.lead_id
    join lms.leads l on l.id = late.lead_id join lms.users u on u.id = s.sender_id
    group by l.id, l.full_name, u.full_name order by max(s.created_at) limit 8`.execute(c.tx);
  return {
    prospects: n(r.rows[0]?.prospects),
    nudges: n(r.rows[0]?.nudges),
    list: list.rows.map((x) => ({
      leadId: x.lead_id,
      name: x.name,
      sender: x.sender,
      videos: n(x.videos),
      sentAt: new Date(x.sent_at).toISOString(),
    })),
  };
}

/** Nurture runs started in the period on leads in scope (08 §3). */
async function nurtureSummary(c: Ctx) {
  const conds: RawBuilder<unknown>[] = [
    sql`r.started_at >= ${c.start}`,
    sql`r.started_at < ${c.end}`,
  ];
  if (c.senders) {
    conds.push(
      sql`(l.introducer_id = any(${c.senders}::uuid[]) or l.owner_id = any(${c.senders}::uuid[]))`,
    );
  }
  if (c.f.city) conds.push(sql`lower(l.city) = lower(${c.f.city})`);
  const r = await sql<Record<string, string>>`
    select count(*) as total,
      count(*) filter (where r.status = 'running') as running,
      count(*) filter (where r.status = 'paused') as paused,
      count(*) filter (where r.status = 'ended') as ended,
      count(*) filter (where r.status = 'stopped' and r.stop_reason = 'manual') as stopped_manual,
      count(*) filter (where r.status = 'stopped' and r.stop_reason <> 'manual') as stopped_rule,
      count(*) filter (where r.stop_reason = 'opted_out') as opted_out,
      count(*) filter (where exists (select 1 from lms.nurture_sends s where s.run_id = r.id)) as with_sends,
      count(*) filter (where exists (select 1 from lms.nurture_sends s where s.run_id = r.id)
        and exists (select 1 from lms.inbound_messages i where i.kind = 'reply'
          and r.lead_id = any(i.lead_ids) and i.received_at >= r.started_at)) as replied
    from lms.nurture_runs r join lms.leads l on l.id = r.lead_id
    where ${sql.join(conds, sql` and `)}`.execute(c.tx);
  const x = r.rows[0] ?? {};
  return {
    total: n(x.total),
    running: n(x.running),
    paused: n(x.paused),
    ended: n(x.ended),
    stoppedManual: n(x.stopped_manual),
    stoppedByRule: n(x.stopped_rule),
    optedOut: n(x.opted_out),
    // Replies arrive only through the WhatsApp Business API webhook.
    replyRate: whatsappApiConfigured() ? pct(n(x.replied), n(x.with_sends)) : null,
  };
}

type Axis = { id: string; label: string; sub?: string };
export type Matrix = {
  mode: MatrixMode;
  rows: Axis[];
  cols: Axis[];
  cells: Record<string, number>;
  more: { rows: number; cols: number };
};

const MAX_ROWS = 12;
const MAX_COLS = 16;

/** Keeps the busiest rows and columns so the matrix stays readable on a laptop. */
function shapeMatrix(
  mode: MatrixMode,
  data: { r: string; c: string; n: number }[],
  rowLabels: Map<string, Axis>,
  colLabels: Map<string, Axis>,
  fixedCols?: string[],
): Matrix {
  const rowTotals = new Map<string, number>();
  const colTotals = new Map<string, number>();
  for (const d of data) {
    rowTotals.set(d.r, (rowTotals.get(d.r) ?? 0) + d.n);
    colTotals.set(d.c, (colTotals.get(d.c) ?? 0) + d.n);
  }
  const top = (m: Map<string, number>, k: number) =>
    [...m.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, k)
      .map((e) => e[0]);
  const rows = top(rowTotals, MAX_ROWS);
  const cols = fixedCols ?? top(colTotals, MAX_COLS);
  const cells: Record<string, number> = {};
  for (const d of data) {
    if (rows.includes(d.r) && cols.includes(d.c)) cells[`${d.r}:${d.c}`] = d.n;
  }
  return {
    mode,
    rows: rows.map((id) => rowLabels.get(id) ?? { id, label: "—" }),
    cols: cols.map((id) => colLabels.get(id) ?? { id, label: id }),
    cells,
    more: {
      rows: Math.max(0, rowTotals.size - rows.length),
      cols: fixedCols ? 0 : Math.max(0, colTotals.size - cols.length),
    },
  };
}

async function videoLabels(tx: Tx, ids: string[]) {
  const r = await sql<{ id: string; code: string; title: string }>`
    select id, code, title from lms.demo_videos where id = any(${ids}::uuid[])`.execute(tx);
  return new Map(r.rows.map((x) => [x.id, { id: x.id, label: x.code, sub: x.title }]));
}

async function userLabels(tx: Tx, ids: string[], table: "users" | "leads") {
  const r =
    table === "users"
      ? await sql<{ id: string; name: string }>`
          select id, full_name as name from lms.users where id = any(${ids}::uuid[])`.execute(tx)
      : await sql<{ id: string; name: string }>`
          select id, full_name as name from lms.leads where id = any(${ids}::uuid[])`.execute(tx);
  return new Map(r.rows.map((x) => [x.id, { id: x.id, label: x.name }]));
}

/**
 * Video × customer matrix and its switches (M2). Cell = times sent. Video × week reads the
 * nightly rollup for days that have one and counts the rest live, so it always matches.
 */
async function matrix(c: Ctx, mode: MatrixMode): Promise<Matrix> {
  if (mode === "video_week") {
    const weeks = weeksIn(c.f.period);
    const yesterday = addDays(dateKey(c.now, c.tz), -1);
    const days = c.f.city
      ? []
      : await builtDays(
          c.tx,
          c.f.period.from,
          yesterday < c.f.period.to ? yesterday : c.f.period.to,
        );
    const data = new Map<string, number>();
    const add = (r: string, wk: string, v: number) =>
      data.set(`${r}|${wk}`, (data.get(`${r}|${wk}`) ?? 0) + v);
    if (days.length > 0) {
      const conds: RawBuilder<unknown>[] = [sql`m.day = any(${days}::date[])`];
      if (c.senders) conds.push(sql`m.sender_id = any(${c.senders}::uuid[])`);
      if (c.f.product) conds.push(sql`d.product_id = ${c.f.product}`);
      const rolled = await sql<{ video: string; day: DateKey; links: string }>`
        select m.demo_video_id as video, m.day::text as day, sum(m.links) as links
        from lms.daily_metrics_demo m join lms.demo_videos d on d.id = m.demo_video_id
        where ${sql.join(conds, sql` and `)}
        group by m.demo_video_id, m.day`.execute(c.tx);
      for (const x of rolled.rows) add(x.video, weekStart(x.day), n(x.links));
    }
    const live = await sql<{ video: string; day: DateKey; links: string }>`
      ${withFacts(days.length ? [sql`((created_at at time zone ${c.tz})::date <> all(${days}::date[]))`] : [])}
      select demo_video_id as video, ((created_at at time zone ${c.tz})::date)::text as day, count(*) as links
      from scoped group by 1, 2`.execute(c.tx);
    for (const x of live.rows) add(x.video, weekStart(x.day), n(x.links));
    const flat = [...data.entries()].map(([k, v]) => {
      const [r, wk] = k.split("|") as [string, string];
      return { r, c: wk, n: v };
    });
    const labels = await videoLabels(c.tx, [...new Set(flat.map((d) => d.r))]);
    const weekLabels = new Map(
      weeks.map((w) => {
        const [, m, d] = w.split("-");
        return [w, { id: w, label: `${Number(d)}/${Number(m)}` }];
      }),
    );
    return shapeMatrix(mode, flat, labels, weekLabels, weeks);
  }
  const [rowCol, colCol] =
    mode === "ambassador_video" ? ["sender_id", "demo_video_id"] : ["demo_video_id", "lead_id"];
  // The busiest rows and columns are picked in SQL, so only up to 12 × 16 cells travel.
  const r = await sql<{
    k: "r" | "c" | "x" | "nr" | "nc";
    r: string | null;
    c: string | null;
    n: string;
  }>`
    ${withFacts()},
    cells as (
      select ${sql.ref(rowCol)} as r, ${sql.ref(colCol)} as c, count(*) as n from facts group by 1, 2
    ),
    rws as (select r, sum(n) as t from cells group by r order by sum(n) desc, r::text limit ${MAX_ROWS}),
    cls as (select c, sum(n) as t from cells group by c order by sum(n) desc, c::text limit ${MAX_COLS})
    select 'r' as k, r::text as r, null::text as c, t as n from rws
    union all select 'c', null, c::text, t from cls
    union all select 'x', r::text, c::text, n from cells
      where r in (select r from rws) and c in (select c from cls)
    union all select 'nr', null, null, count(distinct r) from cells
    union all select 'nc', null, null, count(distinct c) from cells`.execute(c.tx);
  const ordered = (k: "r" | "c") =>
    r.rows
      .filter((x) => x.k === k)
      .map((x) => ({ id: (k === "r" ? x.r : x.c)!, t: n(x.n) }))
      .sort((a, b) => b.t - a.t || a.id.localeCompare(b.id))
      .map((x) => x.id);
  const rowIds = ordered("r");
  const colIds = ordered("c");
  const cells: Record<string, number> = {};
  for (const x of r.rows) if (x.k === "x") cells[`${x.r}:${x.c}`] = n(x.n);
  const total = (k: "nr" | "nc") => n(r.rows.find((x) => x.k === k)?.n);
  const [rowLabels, colLabels] =
    mode === "ambassador_video"
      ? [await userLabels(c.tx, rowIds, "users"), await videoLabels(c.tx, colIds)]
      : [await videoLabels(c.tx, rowIds), await userLabels(c.tx, colIds, "leads")];
  return {
    mode,
    rows: rowIds.map((id) => rowLabels.get(id) ?? { id, label: "—" }),
    cols: colIds.map((id) => colLabels.get(id) ?? { id, label: id }),
    cells,
    more: {
      rows: Math.max(0, total("nr") - rowIds.length),
      cols: Math.max(0, total("nc") - colIds.length),
    },
  };
}

const DRILL_LIMIT = 200;

/** "Every number opens the shares behind it" (M2): the links behind a KPI, row or cell. */
async function drill(c: Ctx, d: DrillSpec) {
  const extra: RawBuilder<unknown>[] = [];
  if (d.video) extra.push(sql`demo_video_id = ${d.video}`);
  if (d.lead) extra.push(sql`lead_id = ${d.lead}`);
  if (d.sender) extra.push(sql`sender_id = ${d.sender}`);
  if (d.week) {
    extra.push(sql`(created_at at time zone ${c.tz})::date >= ${d.week}::date`);
    extra.push(sql`(created_at at time zone ${c.tz})::date < ${addDays(d.week, 7)}::date`);
  }
  const status = {
    sent: sql`true`,
    opened: sql`f.first_opened_at is not null`,
    watched90: sql`f.watch_percent >= 90`,
    feedback: sql`f.fb > 0`,
    meeting: sql`f.reached`,
    won: sql`f.won`,
    unopened48: sql`f.lead_id in (select lead_id from late)`,
  };
  const where = d.status ? status[d.status] : sql`true`;
  const r = await sql<{
    id: string;
    sent_at: Date;
    code: string;
    title: string;
    lead_id: string;
    lead: string;
    city: string | null;
    sender: string;
    opened_at: Date | null;
    watch: number;
    temperature: string | null;
    stage: string;
    total: string;
  }>`
    ${withFacts(extra)}, late as (${UNOPENED_48(c)})
    select f.id, f.created_at as sent_at, d.code, d.title, l.id as lead_id, l.full_name as lead, l.city,
      u.full_name as sender, f.first_opened_at as opened_at, f.watch_percent as watch,
      (select fr.temperature::text from lms.feedback_responses fr where fr.link_id = f.id
        order by fr.submitted_at desc limit 1) as temperature,
      st.label as stage, count(*) over () as total
    from facts f
    join lms.demo_videos d on d.id = f.demo_video_id
    join lms.leads l on l.id = f.lead_id
    join lms.lead_stages st on st.id = l.stage_id
    join lms.users u on u.id = f.sender_id
    where ${where}
    order by f.created_at desc limit ${DRILL_LIMIT}`.execute(c.tx);
  return {
    total: n(r.rows[0]?.total),
    limit: DRILL_LIMIT,
    rows: r.rows.map((x) => ({
      id: x.id,
      sentAt: new Date(x.sent_at).toISOString(),
      video: `${x.code} · ${x.title}`,
      leadId: x.lead_id,
      prospect: x.lead,
      city: x.city,
      sender: x.sender,
      openedAt: x.opened_at ? new Date(x.opened_at).toISOString() : null,
      watchPercent: x.watch,
      feedback: x.temperature,
      stage: x.stage,
    })),
  };
}

async function filterOptions(c: Ctx, actor: Actor) {
  const scope = await senderScope(c.tx, actor);
  const ambassadors = await sql<{ id: string; name: string }>`
    select u.id, u.full_name as name from lms.ambassador_profiles p join lms.users u on u.id = p.user_id
    where u.status <> 'suspended' and (${scope === null} or u.id = any(${scope ?? []}::uuid[]))
    order by u.full_name`.execute(c.tx);
  const seIds = await seScope(c.tx, actor);
  const ses = await sql<{ id: string; name: string }>`
    select id, full_name as name from lms.users where id = any(${seIds}::uuid[]) order by full_name`.execute(
    c.tx,
  );
  const products = await sql<{ id: string; name: string }>`
    select id, name from lms.products where active order by name`.execute(c.tx);
  // Cities of the prospects in scope (introduced by or owned by someone in scope).
  const cities =
    scope === null
      ? // Loose index scan over leads_city_norm_idx: one index probe per distinct city
        // instead of reading every lead (375 ms → 1 ms at 20k leads).
        await sql<{ city: string }>`
          with recursive c as (
            (select initcap(btrim(city)) as city from lms.leads
              where city is not null and btrim(city) <> '' order by 1 limit 1)
            union all
            select (select initcap(btrim(l.city)) from lms.leads l
                    where l.city is not null and btrim(l.city) <> '' and initcap(btrim(l.city)) > c.city
                    order by 1 limit 1)
            from c where c.city is not null)
          select city from c where city is not null limit 60`.execute(c.tx)
      : await sql<{ city: string }>`
          select distinct initcap(btrim(city)) as city from lms.leads
          where city is not null and btrim(city) <> ''
            and (introducer_id = any(${scope}::uuid[]) or owner_id = any(${scope}::uuid[]))
          order by 1 limit 60`.execute(c.tx);
  return {
    ambassadors: ambassadors.rows,
    ses: ses.rows,
    products: products.rows,
    cities: cities.rows.map((x) => x.city),
  };
}

export type DemoAnalyticsOptions = {
  now?: Date;
  matrix?: MatrixMode;
  drill?: DrillSpec | null;
  /** Skip the filter lists (API, exports, reports). */
  withOptions?: boolean;
};

/** Builds the filters from a parsed query (period resolved in the org's time zone). */
export function demoFilters(q: AnalyticsQuery, today: DateKey): DemoFilters {
  return {
    period: resolvePeriod({ period: q.period, from: q.from, to: q.to }, today),
    ambassador: q.ambassador,
    se: q.se,
    product: q.product,
    city: q.city,
  };
}

export function drillFrom(q: AnalyticsQuery): DrillSpec | null {
  const d: DrillSpec = {
    video: q.dvideo,
    lead: q.dlead,
    sender: q.dsender,
    week: q.dweek,
    status: q.dstatus,
  };
  return Object.values(d).some(Boolean) ? d : null;
}

/** M2 in one call: KPIs, funnel, by video, matrix, top Ambassadors, unopened, nurture. */
export async function demoAnalytics(
  actor: Actor,
  q: AnalyticsQuery,
  opts: DemoAnalyticsOptions = {},
) {
  assertStaff(actor);
  const now = opts.now ?? new Date();
  return withSystem(async (tx) => {
    const settings = await readSettings(tx);
    const tz = settings["org.timezone"];
    const f = demoFilters(q, dateKey(now, tz));
    const c = await context(tx, actor, f, now, tz);
    const mode = opts.matrix ?? q.matrix ?? "video_customer";
    return {
      period: f.period,
      filters: { ambassador: f.ambassador, se: f.se, product: f.product, city: f.city },
      scope: hasRole(actor, "admin")
        ? ("all" as const)
        : hasRole(actor, "sales_manager")
          ? ("team" as const)
          : ("own" as const),
      kpis: await kpis(c),
      funnel: await funnel(c),
      byVideo: await byVideo(c),
      matrix: await matrix(c, mode),
      top: await topAmbassadors(c),
      notOpened: await notOpened(c),
      nurture: await nurtureSummary(c),
      drill: opts.drill ? await drill(c, opts.drill) : null,
      options: opts.withOptions === false ? null : await filterOptions(c, actor),
    };
  });
}

export type DemoAnalytics = Awaited<ReturnType<typeof demoAnalytics>>;

/** Only the matrix (GET /analytics/demos/matrix). */
export async function demoMatrix(actor: Actor, q: AnalyticsQuery, now = new Date()) {
  assertStaff(actor);
  return withSystem(async (tx) => {
    const tz = (await readSettings(tx))["org.timezone"];
    const c = await context(tx, actor, demoFilters(q, dateKey(now, tz)), now, tz);
    return matrix(c, q.matrix ?? "video_customer");
  });
}

/** Only the drill-down (GET /analytics/demos/drill). */
export async function demoDrill(actor: Actor, q: AnalyticsQuery, now = new Date()) {
  assertStaff(actor);
  return withSystem(async (tx) => {
    const tz = (await readSettings(tx))["org.timezone"];
    const c = await context(tx, actor, demoFilters(q, dateKey(now, tz)), now, tz);
    return drill(c, drillFrom(q) ?? {});
  });
}
