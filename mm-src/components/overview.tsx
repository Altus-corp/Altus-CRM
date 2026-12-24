
"use client";
import { openPopup } from "@mm/components/popup";

import { useState } from "react";
import Link from "@mm/lib/nav-link";
import { accounts, gateLabel, stepName, type AccountKey } from "@mm/lib/legacy";
import { formatIst } from "@mm/lib/time";
import type { AlertRow, Preview, SenderCard, TrackerData } from "@mm/lib/tracker-types";
import { ActivityChart } from "@mm/components/tracker-chart";
import { AccountName, Badge, dayText, Empty, Icon, number, SectionTitle, Source, type IconName } from "@mm/components/ui";
import { DrillNum, type Spec } from "@mm/components/drill";

export const sources = {
  sent: "bot_counts.json → sent_today, remaining and last_sent_ist. Caps and windows come from sender_config.json.",
  gates: "bot_counts.json → gates, controller_last.json and status.json.",
  watchdog: "watchdog_state.json and watchdog_log.csv.",
  health: "daily_report.json → account health, warnings, 48-hour bounces, replies, opt-outs and list progress.",
  alerts: "Sent logs, daily_report.json, watchdog state and ambiguity_history.jsonl. Stall checks use the capture time and sending window.",
  report: "state/reports/daily_report_*.json. Earlier daily counts are rebuilt from the sent logs.",
  preview: "The newest state/preview_YYYY-MM-DD.json.",
  sendlog: "sheet_feed_payload.json → sendlog_rows.",
} as const;

function Metric({ label, value, note, icon, tone, source, drill }: {
  label: string; value: number; note: string; icon: IconName; tone: string; source: string; drill?: Spec;
}) {
  return <div className="metric">
    <div className="metric-top"><span>{label} <Source>{source}</Source></span><span className={"metric-icon tint-" + tone}><Icon name={icon} size={18} /></span></div>
    {drill ? <DrillNum spec={drill} opts={{ title: label, expected: value }}><strong>{number(value)}</strong></DrillNum> : <strong>{number(value)}</strong>}<small>{note}</small>
  </div>;
}

const initials: Record<AccountKey, string> = { altus: "A", unleashed: "U", ps: "P", bss: "B" };

function senderStatus(sender: SenderCard) {
  if (sender.mode === "unknown") return "No status reported";
  if (sender.mode === "sending") return "Sending";
  if (sender.gates.length) return gateLabel(sender.gates[0]);
  return gateLabel(sender.mode);
}

function SenderCardView({ sender, day }: { sender: SenderCard; day: string }) {
  const account = accounts[sender.key];
  const percentage = sender.cap > 0 ? Math.min(100, Math.round(sender.sent / sender.cap * 100)) : 0;
  const tone = sender.health === "OK" ? "good" : sender.health === "FAIL" ? "danger" : sender.health === "WARN" ? "warn" : "neutral";
  const statusTone = sender.mode === "sending" ? "good" : sender.mode === "cap_reached" ? "accent" : "neutral";
  return <article className={"sender-card accent-" + sender.key}>
    <div className="sender-card-head">
      <span className="sender-mark" aria-hidden="true">{initials[sender.key]}</span>
      <div className="sender-identity"><h3>{account.label}</h3><span title={account.email}>{account.email}</span></div>
      {sender.health && <span className="sender-health" title={sender.warnings.join(" · ") || "Sender health"}><Badge tone={tone}>{sender.health}</Badge></span>}
    </div>
    <div className="sender-cap">
      <div><DrillNum spec={{ metric: "sent", unit: "events", account: sender.key, date: day }} opts={{ title: account.label + " · sent", expected: sender.sent }}><strong>{number(sender.sent)}</strong></DrillNum><span> / {number(sender.cap)}</span></div>
      <span>{number(sender.remaining)} remaining</span>
    </div>
    <div className="progress" role="progressbar" aria-label={"Daily cap used by " + account.label} aria-valuenow={percentage}
      aria-valuemin={0} aria-valuemax={100}><span style={{ width: percentage + "%" }} /></div>
    <div className="sender-status">
      <Badge tone={statusTone}>{sender.mode === "sending" && <i className="tiny-dot" />}{senderStatus(sender)}</Badge>{sender.mode !== "unknown" && <Source>{sources.gates}</Source>}
    </div>
    <dl className="sender-details">
      <div><dt>Last send</dt><dd>{formatIst(sender.lastSend, true)}</dd></div>
      <div><dt>Send window</dt><dd>{sender.window.replace("-", "–")} IST</dd></div>
      <div><dt>Contacts left</dt><dd>{number(sender.contactsLeft)}</dd></div>
      <div><dt>Due now</dt><dd>{number(sender.dueNow)}</dd></div>
      <div><dt>Days left at cap</dt><dd>{number(sender.daysLeft)}</dd></div>
      <div><dt>48h bounce rate</dt><dd className={sender.bounceRate != null && sender.bounceRate >= 3 ? "text-danger" : ""}>{sender.bounceRate != null ? sender.bounceRate.toFixed(2) + "%" : "—"}</dd></div>
      <div><dt>Replies today</dt><dd><DrillNum spec={{ metric: "reply", unit: "events", account: sender.key, date: day }} opts={{ title: account.label + " · replies", expected: sender.replies ?? undefined }}>{number(sender.replies)}</DrillNum></dd></div>
      <div><dt>Opt-outs today</dt><dd><DrillNum spec={{ metric: "opt_out", unit: "events", account: sender.key, date: day }} opts={{ title: account.label + " · opt-outs", expected: sender.optOuts ?? undefined }}>{number(sender.optOuts)}</DrillNum></dd></div>
    </dl>
    <details className="sender-watch">
      <summary>Watchdog <Source>{sources.watchdog}</Source><span>{sender.needsAttention ? "Needs attention" :
        sender.restarts == null ? "—" : String(sender.restarts) + (sender.restarts === 1 ? " restart" : " restarts")}</span></summary>
      {sender.lastAction && <p>Last action · {gateLabel(sender.lastAction)}</p>}
      {!!sender.gates.length && <p>Gates · {sender.gates.map(gateLabel).join(", ")}</p>}
      {!!sender.warnings.length && <p>{sender.warnings.join(" · ")}</p>}
      {!sender.lastAction && !sender.gates.length && !sender.warnings.length && <p>No additional status details.</p>}
    </details>
  </article>;
}

function AlertItem({ entry, details }: { entry: AlertRow; details?: boolean }) {
  const context = [entry.account ? accounts[entry.account].label : "", formatIst(entry.at)].filter(Boolean).join(" · ");
  return <li className={"alert-item alert-" + entry.severity + " click"} onClick={() => openPopup("alert", String(entry.id))} title="Open the underlying records">
    <span className="alert-icon"><Icon name={entry.severity === "info" ? "info" : "warning"} size={16} /></span>
    <div><strong><Link href={"/alerts/" + entry.id} onClick={(e) => { e.preventDefault(); e.stopPropagation(); openPopup("alert", String(entry.id)); }}>{entry.message}</Link></strong><small>{context}</small>
      {details && entry.detail.email && <p>{entry.detail.email}{entry.detail.suppressedOn ? " · Added " + formatIst(entry.detail.suppressedOn) : ""}</p>}
      {details && entry.detail.count != null && <p>{number(entry.detail.count)} errors recorded</p>}
      {details && entry.detail.rate != null && <p>{entry.detail.rate.toFixed(2)}% over 48 hours</p>}
    </div>
    <Badge tone={entry.severity === "critical" ? "danger" : entry.severity === "warn" ? "warn" : "neutral"}>
      {entry.severity === "warn" ? "Warning" : entry.severity === "critical" ? "Critical" : "Info"}
    </Badge>
  </li>;
}

export function Overview({ data, openReport, openAlerts }: {
  data: TrackerData; openReport: (day: string) => void; openAlerts: () => void;
}) {
  const sent = data.senders.reduce((sum, sender) => sum + sender.sent, 0);
  const cap = data.senders.reduce((sum, sender) => sum + sender.cap, 0);
  const remaining = data.senders.reduce((sum, sender) => sum + sender.remaining, 0);
  const critical = data.alerts.filter((alert) => alert.severity === "critical").length;
  const recentAlerts = [...data.alerts].sort((left, right) => {
    const priority = { critical: 0, warn: 1, info: 2 };
    return priority[left.severity] - priority[right.severity] || right.at.localeCompare(left.at);
  }).slice(0, 4);
  return <>
    <div className="metrics-grid">
      <Metric drill={{ metric: "sent", unit: "events", date: data.day }} label="Sent today" value={sent} note={"of " + number(cap) + " daily limit"} icon="paperplane" tone="indigo" source={sources.sent} />
      <Metric label="Capacity left" value={remaining} note={number(data.senders.length) + " sender accounts"} icon="clock" tone="teal" source={sources.sent} />
      <Metric drill={{ metric: "sent", unit: "events" }} label="Total emails sent" value={data.allTimeSent} note="Across all recorded activity" icon="mail" tone="purple" source="data/sent_logs/*.csv and the sheet feed’s email_log." />
      <Metric label="Critical alerts" value={critical} note={critical ? "Review delivery and sending alerts" : "No critical alerts"} icon="warning" tone="red" source={sources.alerts} />
    </div>
    <section>
      <SectionTitle title="Sender accounts" source={sources.sent + " " + sources.health}>
        <Badge>{number(data.senders.length)} accounts</Badge>
      </SectionTitle>
      <div className="senders-grid">{data.senders.map((sender) => <SenderCardView key={sender.key} sender={sender} day={data.day} />)}</div>
    </section>
    <div className="overview-columns">
      <ActivityChart rows={data.daily} day={data.day} openReport={openReport} />
      <section className="panel alert-panel">
        <SectionTitle title="Recent alerts" source={sources.alerts}>
          <button type="button" className="link-button" onClick={openAlerts}>View all <Icon name="arrowRight" size={15} /></button>
        </SectionTitle>
        {recentAlerts.length ? <ul className="alert-list">{recentAlerts.map((entry) => <AlertItem key={entry.id} entry={entry} />)}</ul>
          : <Empty>No alerts have been recorded.</Empty>}
      </section>
    </div>
    <PreviewPanel preview={data.preview} capturedDay={data.day} />
  </>;
}

export function PreviewPanel({ preview, capturedDay }: { preview: Preview | null; capturedDay: string }) {
  return <section className="panel">
    <SectionTitle title={preview && preview.day > capturedDay ? "Tomorrow preview" : "Latest send preview"} source={sources.preview}>
      {preview && <Badge>{dayText(preview.day, true)} IST</Badge>}
    </SectionTitle>
    {preview ? <div className="preview-grid">
      {preview.accounts.map((entry) => <details key={entry.key} className="preview-account">
        <summary>
          <AccountName account={entry.key} />
          <strong>{number(entry.planned)} <span>planned</span></strong>
        </summary>
        <div className="preview-totals"><span>{number(entry.due)} due</span><span>{number(entry.cap)} daily cap</span></div>
        <ul>{entry.lists.map((row, index) => <li key={row.name + row.step + index}>
          <span>{row.name} · {stepName(row.step)}</span>
          <small>{number(row.loaded)} loaded · {number(row.due)} due · {number(row.planned)} planned · {number(row.skipped)} skipped</small>
        </li>)}</ul>
      </details>)}
    </div> : <Empty>No preview was included in the snapshot.</Empty>}
    {preview && <div className="panel-footnote">Generated {formatIst(preview.at)}</div>}
  </section>;
}

export function Alerts({ data }: { data: TrackerData }) {
  const [filter, setFilter] = useState("all");
  const rows = data.alerts.filter((row) => filter === "all" || row.severity === filter);
  return <>
    <section className="panel">
      <SectionTitle title="Delivery and sending alerts" source={sources.alerts}>
        <label className="filter-label">Severity
          <select value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">All alerts</option><option value="critical">Critical</option><option value="warn">Warning</option><option value="info">Info</option>
          </select>
        </label>
      </SectionTitle>
      {rows.length ? <ul className="alert-list detailed-alerts">{rows.map((entry) => <AlertItem entry={entry} details key={entry.id} />)}</ul>
        : <Empty>No alerts match this filter.</Empty>}
    </section>
    <section className="panel">
      <SectionTitle title="Watchdog activity" source={sources.watchdog} />
      {data.watchdog.length ? <div className="table-scroll"><table>
        <thead><tr><th>Time (IST)</th><th>Account</th><th>Action</th><th>Reason</th><th>Restarts</th></tr></thead>
        <tbody>{data.watchdog.map((entry) => <tr key={entry.id}>
          <td>{formatIst(entry.at)}</td><td><AccountName account={entry.account} /></td>
          <td>{gateLabel(entry.action)} {entry.dryRun && <Badge>Dry run</Badge>}</td>
          <td>{entry.reason ? gateLabel(entry.reason) : "—"}</td><td>{number(entry.restarts)}</td>
        </tr>)}</tbody>
      </table></div> : <Empty>No watchdog activity was imported.</Empty>}
    </section>
  </>;
}
