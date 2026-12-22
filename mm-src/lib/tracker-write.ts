
import { bulk, type Sql } from "@mm/lib/db";
import type { BotCounts, Controller, DailyReport, Feed, ReportEntry, Watchdog, WatchdogRow } from "@mm/lib/feed-schema";
import { accountKeys, accountOf, reportText, safeKeys, type AccountKey } from "@mm/lib/legacy";
import { authError, type SenderError } from "@mm/lib/snapshot";
import { asUtc, formatIst, istDay } from "@mm/lib/time";

export interface AlertInput {
  key: string; kind: string; severity: "info" | "warn" | "critical"; account: AccountKey | null;
  message: string; at: string; detail: object;
}

export async function writeAlerts(db: Sql, rows: AlertInput[]) {
  await bulk(db, rows, `
    insert into alerts (external_key, kind, severity, sender_account_id, message, detail, opened_at)
    select r.key,r.kind,r.severity,a.id,r.message,r.detail,r.at
    from jsonb_to_recordset($1::jsonb) r(key text,kind text,severity text,account text,message text,detail jsonb,at timestamptz)
    left join sender_accounts a on a.key=r.account
    on conflict (external_key) do update set severity=excluded.severity,message=excluded.message,
      detail=excluded.detail,resolved_at=null
  `, (row) => row);
}

export function historicalErrors(errors: SenderError[]): AlertInput[] {
  const output = new Map<string, AlertInput & { detail: { count: number; sample: string } }>();
  for (const row of errors) {
    const key = `errors:${row.account}:${row.day}:${row.auth ? "auth" : "smtp"}`;
    let current = output.get(key);
    if (!current) {
      current = {
        key, kind: row.auth ? "auth_failure" : "error", severity: row.auth ? "critical" : "warn",
        account: row.account, message: row.auth ? "Mail sign-in failed" : "Email sending errors",
        at: row.at, detail: { count: 0, sample: "" },
      };
      output.set(key, current);
    }
    current.detail.count++;
    if (row.at >= current.at) {
      current.at = row.at;
      current.detail.sample = row.reason;
    }
  }
  return [...output.values()];
}

export async function writeReport(db: Sql, report: DailyReport) {
  const accounts = Object.fromEntries(Object.entries(report.accounts).map(([key, value]) => [key, {
    ...value,
    flags: safeKeys(value?.flags ?? []),
    controller_gates: safeKeys(value?.controller_gates ?? []),
    warnings: value?.warnings?.map(reportText),
    recent_errors: value?.recent_errors?.map(reportText),
    last_stop_reason: value?.last_stop_reason && reportText(value.last_stop_reason),
    last_watchdog_action: value?.last_watchdog_action && reportText(value.last_watchdog_action),
  }]));
  const scrubEntries = (entries: ReportEntry[] | undefined) => entries?.map((entry) => ({
    ...entry, reason: reportText(entry.reason), remarks: entry.remarks && reportText(entry.remarks),
  }));
  const payload = {
    ...report,
    accounts,
    suppression: report.suppression && {
      ...report.suppression,
      note: report.suppression.note && reportText(report.suppression.note),
      today_additions: scrubEntries(report.suppression.today_additions),
      opt_outs_found_by_sync_today: scrubEntries(report.suppression.opt_outs_found_by_sync_today),
    },
  };
  const at = asUtc(report.generated_at_ist)!;
  await db.query(`
    insert into daily_reports(day,generated_at,is_final,payload) values($1,$2,$3,$4)
    on conflict (day,generated_at) do update set is_final=excluded.is_final,payload=excluded.payload
  `, [report.date, at, report.final ?? false, JSON.stringify(payload)]);
  await writeAlerts(db, (report.suppression?.sent_after_suppression ?? []).map((row) => ({
    key: `suppression:${accountOf(row.account)}:${row.email}:${asUtc(row.sent_at_ist)}`,
    kind: "sent_after_suppression", severity: "critical", account: accountOf(row.account),
    message: "Email sent after do-not-send entry", at: asUtc(row.sent_at_ist)!,
    detail: { email: row.email, reason: reportText(row.reason), suppressedOn: asUtc(row.suppressed_on) },
  })));
}

export async function writeDailyStats(db: Sql, feed: Feed) {
  const rows = new Map(feed.account_daily.map(([day, mailbox, sent, bounced, replied, cap]) => [
    `${day}:${accountOf(mailbox)}`, { day, account: accountOf(mailbox), sent, bounced, replied, cap },
  ]));
  await bulk(db, [...rows.values()], `
    insert into account_daily_stats (sender_account_id,day,cap,sent,bounced,replied)
    select a.id,r.day,r.cap,r.sent,r.bounced,r.replied
    from jsonb_to_recordset($1::jsonb) r(day date,account text,cap int,sent int,bounced int,replied int)
    join sender_accounts a on a.key=r.account
    on conflict (sender_account_id,day) do update set cap=excluded.cap,sent=excluded.sent,
      bounced=excluded.bounced,replied=excluded.replied
  `, (row) => row);
  const sendlog = new Map(feed.sendlog_rows.map(([day, mailbox, sent, bounced]) => [
    `${day}:${accountOf(mailbox)}`, { day, account: accountOf(mailbox), sent, bounced },
  ]));
  await bulk(db, [...sendlog.values()], `
    insert into tracker_sendlog (sender_account_id,day,sent,bounced)
    select a.id,r.day,r.sent,r.bounced
    from jsonb_to_recordset($1::jsonb) r(day date,account text,sent int,bounced int)
    join sender_accounts a on a.key=r.account
    on conflict (sender_account_id,day) do update set sent=excluded.sent,bounced=excluded.bounced
  `, (row) => row);
}

export async function writeWatchdog(db: Sql, rows: WatchdogRow[]) {
  const entries = new Map(rows.map((row) => [
    JSON.stringify([accountOf(row.account), asUtc(row.at_ist), row.action, row.reason ?? ""]),
    row,
  ]));
  await bulk(db, [...entries], `
    insert into watchdog_events (external_key,sender_account_id,at,dry_run,action,reason,detail,restarts_today)
    select r.key,a.id,r.at,r.dry,r.action,r.reason,r.detail,r.restarts
    from jsonb_to_recordset($1::jsonb) r(key text,account text,at timestamptz,dry boolean,
      action text,reason text,detail text,restarts int)
    join sender_accounts a on a.key=r.account
    on conflict (external_key) do update set detail=excluded.detail,restarts_today=excluded.restarts_today
  `, ([key, row]) => ({
    key, account: accountOf(row.account), at: asUtc(row.at_ist),
    dry: row.dry_run === true || /^(1|true|yes)$/i.test(String(row.dry_run)),
    action: row.action, reason: row.reason && reportText(row.reason), detail: row.detail && reportText(row.detail),
    restarts: row.restarts_today === null || row.restarts_today === undefined || row.restarts_today === "" ? null : Number(row.restarts_today),
  }));
}

export async function writeHeartbeat(db: Sql, options: {
  captured: string; feed: Feed; counts?: BotCounts; controller?: Controller; watchdog?: Watchdog;
  window?: readonly [string, string]; status?: Record<string, unknown>; report?: DailyReport;
}) {
  const { captured, feed, controller, watchdog, status, report } = options;
  const counts = options.counts ?? controller?.counts;
  const sourceDay = istDay(captured);
  const window = counts?.window_ist ?? (options.window && options.window.join("-")) ?? report?.window_ist;
  const daily = new Map(feed.account_daily.filter(([day]) => day === sourceDay).map((row) => [accountOf(row[1]), row]));
  const priorRows = await db.query<{
    account: AccountKey; patch_at: string; gates: string[] | null; mode: string | null; sent_today: number | null;
    remaining: number | null; last_sent_at: string | null; window: string | null; cap: number | null;
    restarts: number | null; attention: boolean | null; last_action: string | null;
  }>(`
    select distinct on(a.key) a.key account,h.at::text patch_at,h.gates,h.mode,
      h.sent_today,h.remaining,h.last_sent_at::text,
      h.detail->>'window' as window,(h.detail->>'cap')::int cap,
      (h.detail->>'watchdogRestarts')::int restarts,(h.detail->>'needsAttention')::boolean attention,
      h.detail->>'lastAction' last_action
    from worker_heartbeats h join sender_accounts a on a.id=h.sender_account_id
    where h.at <= $1
    order by a.key,h.at desc
  `, [captured]);
  const prior = new Map(priorRows.map((row) => [row.account, row]));
  const latest = new Map<AccountKey, string>();
  for (const [when, mailbox] of feed.email_log) {
    const account = accountOf(mailbox)!;
    const at = asUtc(when)!;
    if (at > (latest.get(account) ?? "")) latest.set(account, at);
  }

  const alerts: AlertInput[] = [];
  for (const account of accountKeys) {
    const metrics = counts?.accounts[account];
    const controllerAccount = controller?.accounts[account];
    const watchdogAccount = watchdog?.date === sourceDay ? watchdog.accounts[account] : undefined;
    const reportAccount = report?.date === sourceDay ? report.accounts[account] : undefined;
    const currentStatus = status?.account === account ? status : undefined;
    const previous = prior.get(account);
    const sameDay = previous && istDay(new Date(previous.patch_at)) === sourceDay;
    const stats = daily.get(account);
    const sent = metrics?.sent_today ?? stats?.[2] ?? reportAccount?.sent_today ?? (sameDay ? previous.sent_today : null) ?? 0;
    const cap = metrics?.daily_cap ?? stats?.[5] ?? reportAccount?.daily_cap ?? previous?.cap ?? null;
    const remaining = metrics?.remaining ?? (cap === null ? null : Math.max(0, cap - sent));
    const lastSent = asUtc(metrics?.last_sent_ist) ?? [latest.get(account), asUtc(reportAccount?.last_send_ist), previous?.last_sent_at && new Date(previous.last_sent_at).toISOString()]
      .filter((value): value is string => !!value).sort().at(-1) ?? null;
    const reportedGates = counts?.gates?.[account] ?? controllerAccount?.blockers ?? reportAccount?.controller_gates;
    const gates = safeKeys(reportedGates ?? (sameDay ? previous.gates : null) ?? []);
    const operationalWindow = window ?? previous?.window ?? null;
    const isWorking = gates.includes("worker_already_running") || controllerAccount?.launched;
    const mode = reportedGates && cap !== null && remaining === 0 ? "cap_reached"
      : typeof currentStatus?.mode === "string" && /^[a-z0-9_]+$/.test(currentStatus.mode) ? currentStatus.mode
      : isWorking ? "sending"
      : gates.length ? gates[0]
      : reportedGates ? "idle"
      : sameDay ? previous.mode ?? "unknown" : "unknown";
    const needsAttention = watchdogAccount?.needs_attention ?? (sameDay ? previous.attention : null);
    const detail = {
      cap, window: operationalWindow,
      watchdogRestarts: watchdogAccount?.restarts ?? reportAccount?.restarts_today ?? (sameDay ? previous.restarts : null),
      needsAttention,
      lastAction: reportText(watchdogAccount?.last_action ?? reportAccount?.last_watchdog_action ?? (sameDay ? previous.last_action : null) ?? ""),
    };
    await db.query(`
      insert into worker_heartbeats (sender_account_id,at,mode,gates,sent_today,remaining,last_sent_at,detail)
      select id,$2,$3,$4,$5,$6,$7,$8 from sender_accounts where key=$1
      on conflict (sender_account_id,at) do update set
        mode=excluded.mode,gates=excluded.gates,sent_today=excluded.sent_today,
        remaining=excluded.remaining,last_sent_at=excluded.last_sent_at,detail=excluded.detail
    `, [account, captured, mode, gates, sent, remaining, lastSent, JSON.stringify(detail)]);

    function push(kind: string, severity: AlertInput["severity"], message: string, detail: object = {}) {
      alerts.push({ key: `current:${kind}:${account}`, kind, severity, account, message, detail, at: captured });
    }
    const rate = reportAccount?.bounce_rate_48h?.pct;
    if (rate != null && rate >= 2) {
      push("bounce_spike", rate >= 3 ? "critical" : "warn", "Bounce rate above threshold", { rate });
    }
    const [start, end] = operationalWindow?.split("-") ?? [];
    const clock = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })
      .format(new Date(captured));
    const windowOpen = !!start && !!end && clock >= start && clock < end;
    const startAt = start ? asUtc(`${sourceDay}T${start}:00`) : null;
    const stallSince = [lastSent, startAt].filter((value): value is string => !!value).sort().at(-1);
    const stalled = windowOpen && (remaining ?? 0) > 0 && (reportAccount?.due_now ?? 0) > 0 &&
      !gates.some((gate) => ["cap_reached", "no_approved_list", "outside_window", "send_not_armed"].includes(gate)) &&
      stallSince && (+new Date(captured) - +new Date(stallSince)) >= 20 * 60_000;
    if (stalled || needsAttention) {
      push("stall", "warn", stalled ? "No send for at least 20 minutes" : "Watchdog needs attention", {
        lastSent: formatIst(lastSent), due: reportAccount?.due_now ?? null,
      });
    }
    if (gates.includes("auth_failure") || reportAccount?.flags?.includes("auth_failure") ||
        reportAccount?.recent_errors?.some(authError)) {
      push("auth_failure", "critical", "Mail sign-in failed");
    }
    if (reportAccount?.recent_errors?.length) {
      push("error", "warn", "Recent email sending errors", { count: reportAccount.recent_errors.length });
    }
  }
  await db.query(`
    update alerts set resolved_at=$1 where external_key like 'current:%' and resolved_at is null
      and not (external_key = any($2::text[]))
  `, [captured, alerts.map((alert) => alert.key)]);
  await writeAlerts(db, alerts);
}
