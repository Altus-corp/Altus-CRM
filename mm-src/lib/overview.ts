import type { Sql } from "@mm/lib/db";

/** One-shot data for the Home "Overview" board. Real data only: every number comes from messages/events.
 *  The window is pinned to exact timestamps (range.from/range.to) so a drill-down on any number returns exactly the same set. */
const IST = "Asia/Kolkata";
export type OverviewData = {
  days: number; range: { from: string; to: string; prevFrom: string; prevTo: string };
  funnel: { label: string; value: number }[];
  sent: { value: number; prev: number };
  byAccount: { label: string; key: string; value: number; opened: number; replied: number; bounced: number }[];
  opens: { weekday: number[]; total: number; prev: number };
  replies: { weekday: number[]; total: number; prev: number };
  bounces: { value: number; prev: number };
  weekly: { weeks: string[]; sent: number[]; opens: number[]; replies: number[] };
};

export async function overview(db: Sql, rawDays: number): Promise<OverviewData> {
  const days = Math.max(1, Math.min(365, Math.round(rawDays || 30)));
  const [t] = await db.query<{ now: string }>("select to_char(date_trunc('second', now()) at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') now");
  const to = new Date(t.now).toISOString(); const ms = 86400000;
  const from = new Date(Date.parse(to) - days * ms).toISOString(), prevFrom = new Date(Date.parse(to) - 2 * days * ms).toISOString();
  const one = async (sql: string, v: unknown[]) => Number((await db.query<{ v: number }>(sql, v))[0]?.v ?? 0);
  // $1 = window start, $2 = window end (exclusive)
  const win = (col: string) => col + " >= $1::timestamptz and " + col + " < $2::timestamptz";
  const cur = [from, to], prev = [prevFrom, from];
  const msg = "m.status='sent' and not m.is_dry_run and m.contact_id is not null and " + win("m.sent_at");
  const ev = (type: string) => "e.type='" + type + "' and e.contact_id is not null and not coalesce(e.likely_bot,false) and " + win("e.occurred_at");

  const sentContacts = await one("select count(distinct m.contact_id)::int v from messages m where " + msg, cur);
  const delivered = await one("select count(distinct m.contact_id)::int v from messages m where " + msg + " and not exists (select 1 from events b where b.type='bounce' and b.contact_id=m.contact_id and " + win("b.occurred_at") + ")", cur);
  const opened = await one("select count(distinct e.contact_id)::int v from events e where " + ev("open"), cur);
  const clicked = await one("select count(distinct e.contact_id)::int v from events e where " + ev("click"), cur);
  const replied = await one("select count(distinct e.contact_id)::int v from events e where " + ev("reply"), cur);

  const sentQ = "select count(*)::int v from messages m where " + msg;
  const sent = await one(sentQ, cur), sentPrev = await one(sentQ, prev);
  const byAccount = await db.query<OverviewData["byAccount"][number]>("select coalesce(a.display_name,a.key) label, a.key, count(*)::int value," +
    " (select count(distinct e.contact_id)::int from events e where (e.sender_account_id=a.id or (e.sender_account_id is null and e.contact_id in (select mm.contact_id from messages mm where mm.status='sent' and mm.sender_account_id=a.id))) and " + ev("open") + ") opened," +
    " (select count(distinct e.contact_id)::int from events e where (e.sender_account_id=a.id or (e.sender_account_id is null and e.contact_id in (select mm.contact_id from messages mm where mm.status='sent' and mm.sender_account_id=a.id))) and " + ev("reply") + ") replied," +
    " (select count(distinct e.contact_id)::int from events e where (e.sender_account_id=a.id or (e.sender_account_id is null and e.contact_id in (select mm.contact_id from messages mm where mm.status='sent' and mm.sender_account_id=a.id))) and " + ev("bounce") + ") bounced" +
    " from messages m join sender_accounts a on a.id=m.sender_account_id where " + msg + " group by a.id, 1, 2 order by 3 desc", cur);

  const weekday = async (type: string) => {
    const rows = await db.query<{ dow: number; n: number }>("select extract(isodow from e.occurred_at at time zone '" + IST + "')::int dow, count(*)::int n from events e where " + ev(type) + " group by 1", cur);
    const out = [0, 0, 0, 0, 0, 0, 0]; for (const r of rows) out[r.dow - 1] = r.n; return out;
  };
  const evCount = (type: string, v: string[]) => one("select count(*)::int v from events e where " + ev(type), v);
  const opensWd = await weekday("open"); const repliesWd = await weekday("reply");

  const wk = await db.query<{ w: string; sent: number; opens: number; replies: number }>("with weeks as (" +
    " select generate_series(date_trunc('week', ($2::timestamptz at time zone '" + IST + "')) - interval '11 weeks', date_trunc('week', ($2::timestamptz at time zone '" + IST + "')), interval '1 week') w)" +
    " select to_char(w,'YYYY-MM-DD') w," +
    " (select count(*)::int from messages m where m.status='sent' and not m.is_dry_run and m.contact_id is not null and m.sent_at >= (w at time zone '" + IST + "') and m.sent_at < ((w + interval '7 days') at time zone '" + IST + "') and m.sent_at < $2::timestamptz) sent," +
    " (select count(*)::int from events e where e.type='open' and e.contact_id is not null and not coalesce(e.likely_bot,false) and e.occurred_at >= (w at time zone '" + IST + "') and e.occurred_at < ((w + interval '7 days') at time zone '" + IST + "') and e.occurred_at < $2::timestamptz) opens," +
    " (select count(*)::int from events e where e.type='reply' and e.contact_id is not null and not coalesce(e.likely_bot,false) and e.occurred_at >= (w at time zone '" + IST + "') and e.occurred_at < ((w + interval '7 days') at time zone '" + IST + "') and e.occurred_at < $2::timestamptz) replies" +
    " from weeks where $1::timestamptz is not null order by w", cur);

  return {
    days,
    range: { from, to, prevFrom, prevTo: from },
    funnel: [
      { label: "Sent", value: sentContacts },
      { label: "Delivered", value: delivered },
      { label: "Opened", value: opened },
      { label: "Clicked", value: clicked },
      { label: "Replied", value: replied },
    ],
    sent: { value: sent, prev: sentPrev },
    byAccount,
    opens: { weekday: opensWd, total: opensWd.reduce((a, b) => a + b, 0), prev: await evCount("open", prev) },
    replies: { weekday: repliesWd, total: repliesWd.reduce((a, b) => a + b, 0), prev: await evCount("reply", prev) },
    bounces: { value: await evCount("bounce", cur), prev: await evCount("bounce", prev) },
    weekly: { weeks: wk.map((r) => r.w), sent: wk.map((r) => r.sent), opens: wk.map((r) => r.opens), replies: wk.map((r) => r.replies) },
  };
}
