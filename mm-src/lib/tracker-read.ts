
import type { Sql } from "@mm/lib/db";
import type { DailyReport, ReportEntry } from "@mm/lib/feed-schema";
import { accountKeys, accounts, batchName, listIdentity, offerOf, reportText, type AccountKey } from "@mm/lib/legacy";
import { dateIsValid, istDay } from "@mm/lib/time";
import type {
  AlertRow, BatchRow, DailyStat, Preview, SenderCard, SendLogRow, TrackerData, WatchdogLog,
} from "@mm/lib/tracker-types";

const iso = (value: Date | string) => new Date(value).toISOString();

async function sourceState(db: Sql): Promise<{
  snapshot?: {
    key: "snapshot" | "feed"; at: string | Date; detail: { hasTracking?: boolean; unmatchedTracking?: number;
      syncAt?: string; syncCandidates?: ReportEntry[] };
  };
  capturedAt: string;
  day: string;
  source: "snapshot" | "feed" | "empty";
}> {
  const rows = await db.query<{
    key: "snapshot" | "feed"; at: string | Date; detail: { hasTracking?: boolean; unmatchedTracking?: number;
      syncAt?: string; syncCandidates?: ReportEntry[] };
  }>("select key,captured_at as at,detail from tracker_state where key in ('snapshot','feed') order by captured_at desc,key desc");
  const first = rows[0] as (typeof rows)[number] | undefined;
  const snapshot = rows.find((row) => row.key === "snapshot");
  const capturedAt = first ? iso(first.at) : new Date().toISOString();
  return { snapshot, capturedAt, day: istDay(capturedAt), source: first ? first.key : "empty" };
}

export async function getTracker(db: Sql, requestedDay?: string | null): Promise<TrackerData> {
  const state = await sourceState(db);
  const reportDay = requestedDay && dateIsValid(requestedDay) ? requestedDay : state.day;
  const [senderRows, totals, daily, saved, savedDates, alerts, watchdog, previews, sendlog] = await Promise.all([
    db.query<{
      key: AccountKey; cap: number; sent: number; remaining: number | null; last_sent: string | Date | null;
      mode: string | null; gates: string[] | null; window_start: string; window_end: string;
      detail: { cap?: number; window?: string; watchdogRestarts?: number; needsAttention?: boolean; lastAction?: string } | null;
    }>(`
      select a.key,a.daily_cap cap,coalesce(h.sent_today,s.sent,0) sent,h.remaining,h.last_sent_at last_sent,h.mode,h.gates,
        a.send_window_start::text window_start,a.send_window_end::text window_end,h.detail
      from sender_accounts a
      left join lateral (select * from worker_heartbeats where sender_account_id=a.id order by at desc limit 1) h on true
      left join account_daily_stats s on s.sender_account_id=a.id and s.day=$1
    `, [state.day]),
    db.query<{ sent: number; suppression: number; missing: number }>(`
      select (select count(*)::int from messages where status='sent') sent,
        (select count(*)::int from suppression) suppression,
        (select count(*)::int from suppression where remark_missing) missing
    `),
    db.query<DailyStat>(`
      select s.day::text as day,a.key account,coalesce(s.cap,a.daily_cap) cap,coalesce(s.sent,0) sent,
        coalesce(s.bounced,0) bounced,coalesce(s.replied,0) replied
      from account_daily_stats s join sender_accounts a on a.id=s.sender_account_id
      order by s.day,a.key
    `),
    db.query<{ day: string; at: Date | string; payload: DailyReport }>(`
      select distinct on(day) day::text as day,generated_at as at,payload from daily_reports
      where day=any($1::date[]) order by day,generated_at desc
    `, [[state.day, reportDay]]),
    db.query<{ day: string }>("select distinct day::text as day from daily_reports order by day desc"),
    db.query<Omit<AlertRow, "at"> & { at: Date | string }>(`
      select x.id::text,x.kind,x.severity,a.key account,x.message,x.opened_at as at,x.detail
      from alerts x left join sender_accounts a on a.id=x.sender_account_id
      where x.resolved_at is null
      order by x.opened_at desc,x.id desc limit 500
    `),
    db.query<Omit<WatchdogLog, "at"> & { at: Date | string }>(`
      select w.id::text,w.at,a.key account,w.action,w.reason,w.dry_run "dryRun",w.restarts_today restarts
      from watchdog_events w join sender_accounts a on a.id=w.sender_account_id
      order by w.at desc,w.id desc limit 100
    `),
    db.query<{ day: string; at: Date | string; payload: { accounts?: Record<string, PreviewAccount> } }>(`
      select day::text as day,captured_at as at,payload from tracker_previews order by day desc limit 1
    `),
    db.query<SendLogRow>(`
      select r.day::text as day,a.key account,r.sent,r.bounced from tracker_sendlog r
      join sender_accounts a on a.id=r.sender_account_id order by r.day desc,a.key
    `),
  ]);

  const current = saved.find((row) => row.day === state.day)?.payload;
  const currentSuppression = current?.suppression;
  const selected = saved.find((row) => row.day === reportDay);
  const report = selected ? { kind: "saved" as const, at: iso(selected.at), data: selected.payload, day: reportDay }
    : daily.some((row) => row.day === reportDay)
      ? { kind: "rebuilt" as const, at: null, data: null, day: reportDay } : null;
  const previousSync = state.snapshot?.detail;
  const optOuts = currentSuppression?.opt_outs_found_by_sync_today ??
    (previousSync?.syncAt && istDay(previousSync.syncAt) === state.day ? previousSync.syncCandidates ?? [] : []);
  const savedDays = savedDates.map((row) => row.day);
  const reportDays = [...new Set([...savedDays, ...daily.map((row) => row.day)])].sort().reverse();

  const senders = accountKeys.flatMap((key): SenderCard[] => {
    const row = senderRows.find((item) => item.key === key);
    if (!row) return [];
    const accountReport = current?.accounts[key];
    const cap = row.detail?.cap ?? row.cap;
    return [{
      key, cap, sent: row.sent, remaining: row.remaining ?? Math.max(0, cap - row.sent),
      lastSend: row.last_sent ? iso(row.last_sent) : null, mode: row.mode ?? "unknown", gates: row.gates ?? [],
      window: row.detail?.window ?? row.window_start.slice(0, 5) + "-" + row.window_end.slice(0, 5),
      restarts: row.detail?.watchdogRestarts ?? null, needsAttention: row.detail?.needsAttention ?? null,
      lastAction: row.detail?.lastAction ?? null,
      health: accountReport?.health === "BLOCKED" ? "FAIL" : accountReport?.health ?? null,
      warnings: accountReport?.warnings ?? [],
      bounceRate: accountReport?.bounce_rate_48h?.pct ?? null, optOuts: accountReport?.opt_outs?.today ?? null,
      replies: accountReport?.replies?.today ?? null, contactsLeft: accountReport?.contacts_left ?? null,
      dueNow: accountReport?.due_now ?? null, daysLeft: accountReport?.days_left_at_cap ?? null,
    }];
  });
  const preview = previews[0] ? readPreview(previews[0]) : null;
  for (const sender of senders) {
    if (!daily.some((row) => row.day === state.day && row.account === sender.key) && state.source !== "empty") {
      const bounces = current?.accounts[sender.key]?.bounces_today;
      daily.push({ day: state.day, account: sender.key, sent: sender.sent, cap: sender.cap,
        bounced: bounces ? bounces.hard + bounces.soft : 0, replied: sender.replies ?? 0 });
    }
  }
  return {
    capturedAt: state.capturedAt, day: state.day, source: state.source, senders,
    daily, sendlog, reportDays, savedDays, report, preview,
    alerts: alerts.map((row) => ({ ...row, at: iso(row.at) })),
    watchdog: watchdog.map((row) => ({ ...row, at: iso(row.at), reason: reportText(row.reason ?? "") })),
    suppression: {
      total: totals[0].suppression, missing: totals[0].missing,
      additions: currentSuppression?.today_additions ?? [], optOuts,
    },
    allTimeSent: totals[0].sent,
    tracking: { available: !!state.snapshot?.detail.hasTracking, unmatched: state.snapshot?.detail.unmatchedTracking ?? 0 },
  };
}

type PreviewAccount = {
  cap?: number; due_total?: number; would_send_total?: number;
  lists?: { list: string; rows: number; due: number; would_send: number; skipped?: Record<string, number> }[];
};

function readPreview(row: {
  day: string; at: Date | string; payload: { accounts?: Record<string, PreviewAccount> };
}): Preview {
  return {
    day: row.day,
    at: iso(row.at),
    accounts: accountKeys.flatMap((key) => {
      const value = row.payload.accounts?.[key];
      if (!value) return [];
      return [{
        key, cap: value.cap ?? accounts[key].cap, due: value.due_total ?? 0, planned: value.would_send_total ?? 0,
        lists: (value.lists ?? []).flatMap((entry) => {
          const identity = listIdentity(entry.list);
          if (!identity) return [];
          const skipped = Object.values(entry.skipped ?? {}).reduce((sum, count) => sum + (Number.isFinite(count) ? count : 0), 0);
          return [{
            name: batchName(identity.batch, offerOf(identity.batch.replace("mumbai_", "mumbai-"), key), key),
            step: identity.step, loaded: entry.rows, due: entry.due, planned: entry.would_send, skipped,
          }];
        }),
      }];
    }),
  };
}

export async function getBatches(db: Sql): Promise<BatchRow[]> {
  const { capturedAt, snapshot } = await sourceState(db);
  type BatchData = Omit<BatchRow, "remaining" | "nextDue" | "lastDue"> & {
    list: string; remaining: number; loaded: number; dueNow: number; nextDue: Date | string | null;
    lastDue: Date | string | null;
  };
  const [steps, current] = await Promise.all([
    db.query<BatchData>(`
      with enrolled_sends as (
        select enrollment_id,
          min(sent_at) filter(where step_no=1) first_at,
          max(sent_at) filter(where step_no=2) fu1_at
        from messages where status='sent' and enrollment_id is not null group by enrollment_id
      ), delivered as (
        select distinct legacy_list,legacy_id from messages where status='sent'
      ), sent_contacts as (
        select distinct contact_id from messages where status='sent' and contact_id is not null
      ), replies as (
        select distinct contact_id,sender_account_id from events where type='reply'
      ), members as (
        select l.step_id,l.legacy_id,
          (sup.email is not null) suppressed,
          (sup.category in ('hard_bounce','soft_bounce_final')) bounced,
          (r.contact_id is not null) replied,
          (d.legacy_id is null and sup.email is null and (
            (s.step_no=1 and sc.contact_id is null) or
            (s.step_no>1 and r.contact_id is null and es.first_at is not null)
          )) pending,
          case when s.step_no=1 then $1::timestamptz
            when s.step_no=2 then coalesce(parent.sent_at,es.first_at) + s.min_days_after_first * interval '1 day'
            when s.step_no=3 and es.fu1_at is not null then greatest(
              coalesce(parent.sent_at,es.first_at) + s.min_days_after_first * interval '1 day',
              es.fu1_at + s.min_days_after_prev * interval '1 day'
            ) end due_at
        from tracker_list_rows l
        join sequence_steps s on s.id=l.step_id
        join enrollments e on e.campaign_id=s.campaign_id and e.contact_id=l.contact_id
        join contacts p on p.id=l.contact_id
        left join suppression sup on sup.email=p.email
        left join enrolled_sends es on es.enrollment_id=e.id
        left join sent_contacts sc on sc.contact_id=l.contact_id
        left join delivered d on d.legacy_list=l.legacy_list and d.legacy_id=l.legacy_id
        left join replies r on r.contact_id=p.id and r.sender_account_id=e.sender_account_id
        left join lateral (
          select sent_at from messages m where m.enrollment_id=e.id and m.step_no=1
            and m.status='sent' and m.legacy_id=l.parent_legacy_id order by sent_at limit 1
        ) parent on l.parent_legacy_id is not null
      ), list_counts as (
        select step_id,count(*)::int loaded,count(*) filter(where pending)::int remaining,
          count(*) filter(where pending and due_at<=$1)::int due_now,
          min(due_at) filter(where pending) next_due,max(due_at) filter(where pending) last_due,
          count(*) filter(where replied)::int replied,count(*) filter(where bounced)::int bounced,
          count(*) filter(where suppressed)::int suppressed
        from members group by step_id
      ), send_counts as (
        select m.step_id,count(distinct m.legacy_id)::int sent,
          count(distinct m.contact_id) filter(where r.contact_id is not null)::int replied,
          count(distinct m.contact_id) filter(where sup.category in ('hard_bounce','soft_bounce_final'))::int bounced,
          count(distinct m.contact_id) filter(where sup.email is not null)::int suppressed
        from messages m left join replies r on r.contact_id=m.contact_id and r.sender_account_id=m.sender_account_id
        left join suppression sup on sup.email=m.recipient_email
        where m.step_id is not null and m.status='sent' group by m.step_id
      ), tracking as (
        select m.step_id,count(*) filter (where v.type='open')::int opens,
          count(*) filter (where v.type='click')::int clicks
        from events v join messages m on m.id=v.message_id where v.type in ('open','click') group by m.step_id
      )
      select c.legacy_key key,c.name,s.step_no step,s.legacy_list_name list,a.key account,c.offer,
        greatest(coalesce(l.loaded,0),coalesce(m.sent,0)) loaded,coalesce(m.sent,0) sent,
        coalesce(l.remaining,0) remaining,coalesce(l.due_now,0) "dueNow",
        l.next_due "nextDue",l.last_due "lastDue",coalesce(l.replied,m.replied,0) replied,
        coalesce(l.bounced,m.bounced,0) bounced,coalesce(l.suppressed,m.suppressed,0) suppressed,
        coalesce(t.opens,0) opens,coalesce(t.clicks,0) clicks
      from sequence_steps s join campaigns c on c.id=s.campaign_id
      join sender_accounts a on a.key=case
        when c.legacy_key like '%_unleashed' or c.legacy_key in ('unleashed_sent_log','batch4') then 'unleashed'
        when c.legacy_key like '%_ps' then 'ps' when c.legacy_key like '%_bss' then 'bss' else 'altus' end
      left join list_counts l on l.step_id=s.id left join send_counts m on m.step_id=s.id
      left join tracking t on t.step_id=s.id where c.legacy_source='kartik'
      order by a.key,c.name,s.step_no
    `, [capturedAt]),
    db.query<{ payload: DailyReport; generated_at: Date | string }>(
      "select payload,generated_at from daily_reports where day=$1 order by generated_at desc limit 1",
      [istDay(capturedAt)],
    ),
  ]);
  const listOverrides = new Map(Object.values(current[0]?.payload.accounts ?? {}).flatMap((account) =>
    (account?.lists ?? []).map((list) => [listIdentity(list.list)?.list, list] as const),
  ));
  return steps.map((row) => {
    const report = listOverrides.get(row.list);
    return {
      ...row, loaded: Math.max(row.loaded, report?.total ?? 0),
      remaining: report?.left ?? row.remaining, dueNow: report?.due_now ?? row.dueNow,
      nextDue: row.step !== 1 && row.nextDue ? iso(row.nextDue) : null,
      lastDue: row.step !== 1 && row.lastDue ? iso(row.lastDue) : null,
      opens: snapshot?.detail.hasTracking ? row.opens : null,
      clicks: snapshot?.detail.hasTracking ? row.clicks : null,
    };
  });
}
