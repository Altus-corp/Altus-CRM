
"use client";
import { mmHref } from "@mm/lib/base";

import { useEffect, useState, type ReactNode } from "react";
import { accountKeys, accounts, gateLabel, stepName, type AccountKey } from "@mm/lib/legacy";
import { formatIst, istDay } from "@mm/lib/time";
import type { ReportEntry } from "@mm/lib/feed-schema";
import { openPopup } from "@mm/components/popup";
import type { BatchRow, EmailRow, PageResult, SuppressionListRow, TrackerData } from "@mm/lib/tracker-types";
import { sources } from "@mm/components/overview";
import { AccountName, Badge, dayText, Empty, Icon, number, Pager, SectionTitle, Source } from "@mm/components/ui";
import { useDebounced, useJson } from "@mm/components/use-json";
import { DrillNum } from "@mm/components/drill";
const DN = ({ m, k, d, v, t }: { m: "sent" | "bounce" | "reply" | "opt_out"; k: string; d: string; v: number | null | undefined; t: string }) => v == null ? <>{number(v)}</> : <DrillNum spec={{ metric: m, unit: "events", account: k, date: d }} opts={{ title: k + " · " + t + " · " + d, expected: v, sub: "Kartik’s report figure vs records in the database" }}>{number(v)}</DrillNum>;

const categories: Record<string, string> = {
  hard_bounce: "Hard bounce", soft_bounce_final: "Final soft bounce", opt_out: "Opt-out",
  not_interested: "Not interested", manual: "Manual", complaint: "Complaint", crm_dnd: "DND in the CRM",
};
const suppressionSource = "data/suppression/suppression.csv, merged with box_suppression.csv. Existing entries with blank remarks are marked.";
const additionalSource = "daily_report.json → suppression.today_additions and opt_outs_found_by_sync_today, plus suppress_sync_last.json.";

function AccountFilter({ value, onChange, label = "Account" }: {
  value: string; onChange: (value: string) => void; label?: string;
}) {
  return <label className="filter-label">{label}
    <select value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">All accounts</option>
      {accountKeys.map((key) => <option key={key} value={key}>{accounts[key].label}</option>)}
    </select>
  </label>;
}

function Search({ label, value, onChange, placeholder }: {
  label: string; value: string; onChange: (value: string) => void; placeholder: string;
}) {
  return <label className="filter-label search-filter">{label}
    <span className="search-input"><Icon name="search" size={17} />
      <input type="search" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />
    </span>
  </label>;
}

function LoadingRows({ loading, error, children }: { loading: boolean; error?: string; children: ReactNode }) {
  return <>
    {error && <div className="inline-error" role="status"><Icon name="warning" size={17} />{error}</div>}
    {loading ? <Empty>Loading records…</Empty> : children}
  </>;
}

export function Batches({ refresh, tracking, unmatched }: { refresh: number; tracking: boolean; unmatched: number }) {
  const [account, setAccount] = useState("");
  const [offer, setOffer] = useState("");
  const result = useJson<BatchRow[]>("/api/tracker/batches", refresh);
  const rows = result.data?.filter((row) => (!account || row.account === account) && (!offer || row.offer === offer));
  const offers = [...new Set(result.data?.map((row) => row.offer) ?? [])].sort();
  return <section className="panel wide-panel">
    <SectionTitle title="Campaigns and batches" source="data/lists, data/sent_logs and daily_report.json → list progress. Replies and bounces come from replied.csv and suppression.csv.">
      {rows && <Badge>{number(rows.length)} steps</Badge>}
    </SectionTitle>
    <div className="filter-bar">
      <AccountFilter value={account} onChange={setAccount} />
      <label className="filter-label">Offer
        <select value={offer} onChange={(event) => setOffer(event.target.value)}>
          <option value="">All offers</option>{offers.map((name) => <option key={name}>{name}</option>)}
        </select>
      </label>
    </div>
    <LoadingRows {...result}>
      {rows?.length ? <div className="table-scroll"><table className="batch-table">
        <thead><tr><th>Campaign / step</th><th>Account</th><th>Loaded</th><th>Sent</th><th>Left</th><th>Due now</th>
          <th>Next follow-up (IST) <Source>Earliest pending date. Follow-up 1 waits 7 days after the first email. Follow-up 2 waits 14 days after the first email and 7 days after follow-up 1.</Source></th>
          <th>Replied</th><th>Bounced</th><th>Suppressed</th>
          <th>Opens <Source>Tracker sheet Events.csv matched through body_tracking_index.csv.</Source></th>
          <th>Clicks <Source>Tracker sheet Events.csv matched using token and the step from the campaign tag.</Source></th><th>Progress</th></tr></thead>
        <tbody>{rows.map((row) => {
          const complete = row.loaded ? Math.min(100, Math.round(row.sent / row.loaded * 100)) : 0;
          return <tr key={row.key + ":" + row.step}>
            <td><strong>{row.name}</strong><small>{stepName(row.step)}</small></td>
            <td><AccountName account={row.account} /></td>
            <td>{number(row.loaded)}</td><td>{number(row.sent)}</td><td>{number(row.remaining)}</td>
            <td>{row.dueNow > 0 ? <Badge tone="accent">{number(row.dueNow)}</Badge> : "0"}</td>
            <td title={row.lastDue && row.lastDue !== row.nextDue ? "Latest pending date · " + formatIst(row.lastDue) : undefined}>{formatIst(row.nextDue)}</td>
            <td>{number(row.replied)}</td><td>{number(row.bounced)}</td><td>{number(row.suppressed)}</td>
            <td>{number(row.opens)}</td><td>{number(row.clicks)}</td>
            <td><div className="table-progress">
              <div className="progress" role="progressbar" aria-label="Percentage of loaded rows sent" aria-valuenow={complete}
                aria-valuemin={0} aria-valuemax={100}><span style={{ width: complete + "%" }} /></div>
              <span>{complete}%</span>
            </div></td>
          </tr>;
        })}</tbody>
      </table></div> : !result.error && <Empty>No campaigns match these filters.</Empty>}
    </LoadingRows>
    <div className="panel-footnote">{tracking
      ? unmatched ? `${number(unmatched)} tracking events could not be matched to an email.` : "Open and click tracking was imported."
      : "Open and click data is unavailable in this snapshot."}</div>
  </section>;
}

function toParams(values: Record<string, string | number>) {
  return new URLSearchParams(Object.entries(values).flatMap(([key, value]) => value === "" ? [] : [[key, String(value)]])).toString();
}

const statusLabels: Record<string, string> = {
  sent: "Sent", failed: "Failed", ambiguous: "Needs confirmation", suppressed: "Suppressed", skipped: "Skipped",
};

export function EmailLog({ refresh }: { refresh: number }) {
  const defaultFilters = { q: "", account: "", batch: "", step: "", status: "", from: "", to: "", page: 1 };
  const [filters, setFilters] = useState(defaultFilters);
  // Deep links from drill-downs, e.g. /email-log?account=altus&from=2026-11-14&to=2026-12-14&status=sent
  useEffect(() => { const p = new URLSearchParams(window.location.search); const init: Partial<typeof defaultFilters> = {};
    for (const k of ["q", "account", "batch", "step", "status", "from", "to"] as const) { const v = p.get(k); if (v) init[k] = v.slice(0, 120); }
    if (Object.keys(init).length) setFilters((f) => ({ ...f, ...init, page: 1 })); }, []);
  const { q, account, batch, step, status, from, to } = filters;
  const change = (key: keyof typeof defaultFilters, value: string | number) => {
    setFilters((previous) => ({ ...previous, ...(key !== "page" ? { page: 1 } : {}), [key]: value,
      ...(key === "account" ? { batch: "" } : {}) }));
  };
  const matrix = { ...filters, q: useDebounced(q) };
  const query = toParams(matrix);
  const result = useJson<PageResult<EmailRow> & { campaigns: { key: string; name: string; account: AccountKey }[] }>(
    "/api/tracker/email?" + query, refresh,
  );
  const choices = (result.data ?? result.previous)?.campaigns.filter((entry) => !account || entry.account === account) ?? [];
  const invalidRange = !!from && !!to && from > to;
  return <section className="panel wide-panel">
    <SectionTitle title="Email history" source="All data/sent_logs/*.csv, subjects from data/lists and the latest sheet feed email_log.">
      <a className="button button-accent" href={mmHref("/api/tracker/email/export?" + toParams(filters))} download><Icon name="download" size={17} />Export CSV</a>
    </SectionTitle>
    <div className="filter-bar email-filters">
      <Search label="Search" value={q} onChange={(value) => change("q", value)} placeholder="Email, subject or Message-ID" />
      <AccountFilter value={account} onChange={(value) => change("account", value)} />
      <label className="filter-label">Campaign<select value={batch} onChange={(event) => change("batch", event.target.value)}>
        <option value="">All campaigns</option>
        {choices.map((entry) => <option key={entry.key} value={entry.key}>{entry.name}{!account ? " · " + accounts[entry.account].label : ""}</option>)}
      </select></label>
      <label className="filter-label">Step<select value={step} onChange={(event) => change("step", event.target.value)}>
        <option value="">All steps</option>{[1, 2, 3].map((key) => <option key={key} value={key}>{stepName(key)}</option>)}
      </select></label>
      <label className="filter-label">Status<select value={status} onChange={(event) => change("status", event.target.value)}>
        <option value="">All statuses</option>{Object.entries(statusLabels).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      <label className="filter-label">From (IST)<input type="date" value={from} max={to || undefined} onChange={(event) => change("from", event.target.value)} /></label>
      <label className="filter-label">Through (IST)<input type="date" value={to} min={from || undefined} onChange={(event) => change("to", event.target.value)} /></label>
      {(q || account || batch || step || status || from || to) &&
        <button type="button" className="button" onClick={() => setFilters(defaultFilters)}><Icon name="x" size={16} />Clear filters</button>}
    </div>
    {invalidRange && <div className="inline-error" role="status">Choose an end date on or after the start date.</div>}
    <LoadingRows {...result}>
      {result.data && <>
        {result.data.rows.length ? <div className="table-scroll"><table className="email-table">
          <thead><tr><th>Timestamp (IST)</th><th>Email / subject</th><th>Account</th><th>Campaign / step</th><th>Status</th><th>Message-ID</th></tr></thead>
          <tbody>{result.data.rows.map((row) => <tr key={row.id} className="click" style={{ cursor: "pointer" }} title="Open the full email" onClick={() => openPopup("email", row.id)}>
            <td className="date-cell">{formatIst(row.at)}</td>
            <td><strong>{row.email}</strong><small>{row.subject || "—"}</small></td>
            <td><AccountName account={row.account} /></td>
            <td>{row.campaign}<small>{stepName(row.step)}</small></td>
            <td><Badge tone={row.status === "sent" ? "good" : row.status === "failed" ? "danger" : row.status === "ambiguous" ? "warn" : "neutral"}>
              {statusLabels[row.status] ?? row.status}
            </Badge>{row.error && <small title={row.error}>{row.error}</small>}</td>
            <td><code className="message-id" title={row.messageId || undefined}>{row.messageId || "—"}</code></td>
          </tr>)}</tbody>
        </table></div> : <Empty>No emails match these filters.</Empty>}
        <Pager {...result.data} onChange={(value) => change("page", value)} />
      </>}
    </LoadingRows>
  </section>;
}

function SuppressionActivity({ title, rows }: { title: string; rows: ReportEntry[] }) {
  return <section className="panel">
    <SectionTitle title={title} source={additionalSource}><Badge>{number(rows.length)}</Badge></SectionTitle>
    {rows.length ? <ul className="activity-list">{rows.map((row) =>
      <li key={row.email + row.date}><span><strong>{row.email}</strong><small>{row.remarks || gateLabel(row.reason)}</small></span>
        <Badge>{dayText(row.date.slice(0, 10))} IST</Badge></li>,
    )}</ul> : <Empty>No entries were reported for this day.</Empty>}
  </section>;
}

export function Suppression({ refresh, summary }: { refresh: number; summary?: TrackerData["suppression"] }) {
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [missing, setMissing] = useState(false);
  const [page, setPage] = useState(1);
  const result = useJson<PageResult<SuppressionListRow>>("/api/tracker/suppression?" + toParams({
    q: useDebounced(q), category, missing: missing ? "1" : "", page,
  }), refresh);
  return <>
    {summary && <div className="overview-columns equal-columns">
      <SuppressionActivity title="Today’s additions" rows={summary.additions} />
      <SuppressionActivity title="Opt-outs found today" rows={summary.optOuts} />
    </div>}
    <section className="panel wide-panel">
      <SectionTitle title="Suppressed addresses" source={suppressionSource}>
        {summary && <DrillNum spec={{ metric: "dns", unit: "events" }} opts={{ title: "DND list", expected: summary.total }}><Badge>{number(summary.total)} addresses</Badge></DrillNum>}
        {summary && <Badge tone={summary.missing ? "warn" : "neutral"}>{number(summary.missing)} missing an original remark</Badge>}
      </SectionTitle>
      <div className="filter-bar">
        <Search label="Search" value={q} onChange={(value) => { setQ(value); setPage(1); }} placeholder="Email, reason or remark" />
        <label className="filter-label">Category<select value={category} onChange={(event) => { setCategory(event.target.value); setPage(1); }}>
          <option value="">All categories</option>{Object.entries(categories).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select></label>
        <label className="checkbox-label"><input type="checkbox" checked={missing} onChange={(event) => { setMissing(event.target.checked); setPage(1); }} />Missing original remark</label>
      </div>
      <LoadingRows {...result}>
        {result.data && <>
          {result.data.rows.length ? <div className="table-scroll"><table className="suppression-table">
            <thead><tr><th>Email</th><th>Category</th><th>Original reason</th><th>Added (IST)</th><th>Remark</th></tr></thead>
            <tbody>{result.data.rows.map((row) => <tr className={(row.missing ? "missing-remark " : "") + "click"} style={{ cursor: "pointer" }} title="Open details" key={row.email} onClick={() => openPopup("dns", row.email)}>
              <td><strong>{row.email}</strong></td>
              <td><Badge tone={row.category.includes("bounce") ? "warn" : "neutral"}>{categories[row.category] ?? row.category}</Badge></td>
              <td>{row.reason || "—"}</td><td className="date-cell">{dayText(istDay(row.at), true)} IST</td>
              <td>{row.missing && <Badge tone="warn">Remark missing</Badge>}<span>{row.remarks}</span></td>
            </tr>)}</tbody>
          </table></div> : <Empty>No addresses match these filters.</Empty>}
          <Pager {...result.data} onChange={setPage} />
        </>}
      </LoadingRows>
    </section>
  </>;
}

export function Reports({ data, day, selectDay, pending }: {
  data: TrackerData; day: string; selectDay: (value: string) => void; pending: boolean;
}) {
  const selected = data.report?.day === day ? data.report : null;
  const accountReports = selected?.data?.accounts;
  const metrics = data.daily.filter((row) => row.day === day);
  const [account, setAccount] = useState("");
  const history = data.sendlog.filter((row) => !account || account === row.account);
  const maxDay = [data.day, ...data.reportDays].sort().at(-1);
  return <>
    <section className="panel">
      <SectionTitle title="Daily report history" source={sources.report}>
        <label className="filter-label report-date">Report date (IST)
          <input type="date" value={day} max={maxDay} onChange={(event) => {
            if (event.target.value) selectDay(event.target.value);
          }} />
        </label>
      </SectionTitle>
      {data.savedDays.length > 0 && <div className="saved-days"><span>Saved reports</span>
        {data.savedDays.map((date) => <button type="button" className={"button" + (date === day ? " button-accent" : "")}
          key={date} onClick={() => selectDay(date)}>{dayText(date)}</button>)}</div>}
      {selected ? <>
        <div className="report-label"><Badge tone={selected.kind === "saved" ? "accent" : "neutral"}>
          {selected.kind === "saved" ? selected.data?.final ? "Final report" : "Saved report" : "Rebuilt from activity"}
        </Badge><span>{selected.at ? "Generated " + formatIst(selected.at) : dayText(day, true) + " IST"}</span></div>
        <div className="table-scroll"><table><thead><tr><th>Account</th><th>Sent</th><th>Daily cap</th><th>Bounced</th>
          <th>Replied</th><th>Opt-outs</th><th>Health</th></tr></thead>
          <tbody>{accountKeys.flatMap((key) => {
            const a = accountReports?.[key];
            const stat = metrics.find((row) => row.account === key);
            if (!a && !stat) return [];
            return [<tr key={key}><td><AccountName account={key} /></td>
              <td><DN m="sent" k={key} d={day} v={a?.sent_today ?? stat?.sent} t="sent" /></td><td>{number(a?.daily_cap ?? stat?.cap)}</td>
              <td><DN m="bounce" k={key} d={day} v={a?.bounces_today ? a.bounces_today.hard + a.bounces_today.soft : stat?.bounced} t="bounces" /></td>
              <td><DN m="reply" k={key} d={day} v={a?.replies?.today ?? stat?.replied} t="replies" /></td><td><DN m="opt_out" k={key} d={day} v={a?.opt_outs?.today} t="opt-outs" /></td>
              <td>{a?.health ? <Badge tone={a.health === "OK" ? "good" : a.health === "WARN" ? "warn" : "danger"}>{a.health}</Badge> : "—"}</td>
            </tr>];
          })}</tbody>
        </table></div>
        {accountReports && <div className="report-details">
          {accountKeys.map((key) => {
            const entry = accountReports[key];
            if (!entry) return null;
            return <details key={key}><summary><AccountName account={key} /></summary>
              <dl>
                <div><dt>Last send</dt><dd>{formatIst(entry.last_send_ist)}</dd></div>
                <div><dt>Sent this week</dt><dd>{number(entry.sent_this_week)}</dd></div>
                <div><dt>Sent this month</dt><dd>{number(entry.sent_this_month)}</dd></div>
                <div><dt>Bounced this month</dt><dd>{number(entry.bounces_this_month)}</dd></div>
                <div><dt>Replied this month</dt><dd>{number(entry.replies?.this_month)}</dd></div>
                <div><dt>Opted out this month</dt><dd>{number(entry.opt_outs?.this_month)}</dd></div>
                <div><dt>Contacts left</dt><dd>{number(entry.contacts_left)}</dd></div>
                <div><dt>Due now</dt><dd>{number(entry.due_now)}</dd></div>
                <div><dt>Days left at cap</dt><dd>{number(entry.days_left_at_cap)}</dd></div>
                <div><dt>Watchdog restarts</dt><dd>{number(entry.restarts_today)}</dd></div>
                <div><dt>48h bounce rate</dt><dd>{entry.bounce_rate_48h?.pct != null ? entry.bounce_rate_48h.pct.toFixed(2) + "%" : "—"}</dd></div>
                <div><dt>Controller gates</dt><dd>{entry.controller_gates?.map(gateLabel).join(", ") || "—"}</dd></div>
              </dl>
              {!!entry.warnings?.length && <div className="report-warning">{entry.warnings.join(" · ")}</div>}
            </details>;
          })}
        </div>}
      </> : <Empty>{pending ? "Loading report…" : <>No report or daily counts are available for {dayText(day, true)} IST.</>}</Empty>}
    </section>
    <section className="panel">
      <SectionTitle title="SendLog" source={sources.sendlog}><AccountFilter value={account} onChange={setAccount} /></SectionTitle>
      {history.length ? <div className="table-scroll"><table><thead><tr><th>Day (IST)</th><th>Account</th><th>Sent</th><th>Bounced</th></tr></thead>
        <tbody>{history.map((row) => <tr key={row.day + row.account}>
          <td>{dayText(row.day, true)} IST</td><td><AccountName account={row.account} /></td>
          <td><DN m="sent" k={row.account} d={row.day} v={row.sent} t="sent" /></td><td><DN m="bounce" k={row.account} d={row.day} v={row.bounced} t="bounces" /></td>
        </tr>)}</tbody></table></div> : <Empty>No SendLog rows for this account.</Empty>}
    </section>
  </>;
}
