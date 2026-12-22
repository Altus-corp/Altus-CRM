
"use client";

import { useState } from "react";
import { accountKeys, accounts, type AccountKey } from "@mm/lib/legacy";
import type { DailyStat } from "@mm/lib/tracker-types";
import { Badge, dayText, Empty, number, SectionTitle } from "@mm/components/ui";

const add = (day: string, days: number) => {
  const at = new Date(day + "T00:00:00Z");
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};

export function ActivityChart({ rows, day, openReport }: {
  rows: DailyStat[]; day: string; openReport: (day: string) => void;
}) {
  const [account, setAccount] = useState<AccountKey | "all">("all");
  const [days, setDays] = useState(7);
  const [focused, setFocused] = useState<string | null>(null);
  const relevant = rows.filter((row) => account === "all" || row.account === account);
  const grouped = new Map<string, DailyStat>();
  for (const row of relevant) {
    const current = grouped.get(row.day);
    grouped.set(row.day, current ? {
      ...current,
      sent: current.sent + row.sent, bounced: current.bounced + row.bounced,
      replied: current.replied + row.replied, cap: current.cap + row.cap,
    } : row);
  }

  const range = Array.from({ length: days }, (_, index) => add(day, index - days + 1));
  const observed = range.map((date) => grouped.get(date));
  const high = Math.max(1, ...observed.flatMap((row) => row ? [row.cap, row.sent, row.bounced, row.replied] : []));
  const ceiling = Math.ceil(high / 50) * 50;
  const active = grouped.get(focused ?? "") ?? observed.findLast(Boolean);
  const height = (value: number) => `${(value / ceiling) * 100}%`;
  return <section className="panel chart-panel" aria-label="Daily activity">
    <SectionTitle title="Daily activity" source="sheet_feed_payload.json → account_daily. Missing days are rebuilt from sent logs and reply or bounce flags.">
      <div className="chart-controls">
        <label className="sr-only" htmlFor="chart-account">Chart account</label>
        <select id="chart-account" value={account} onChange={(event) => setAccount(event.target.value as AccountKey | "all")}>
          <option value="all">All accounts</option>
          {accountKeys.map((key) => <option key={key} value={key}>{accounts[key].label}</option>)}
        </select>
        <label className="sr-only" htmlFor="chart-range">Chart time range</label>
        <select id="chart-range" value={days} onChange={(event) => setDays(Number(event.target.value))}>
          <option value={7}>7 days</option><option value={14}>14 days</option><option value={30}>30 days</option>
        </select>
      </div>
    </SectionTitle>
    <div className="chart-summary">
      {active ? <><strong>{number(active.sent)}</strong><span>sent on {dayText(active.day)}</span></> : <span>No activity in this range</span>}
    </div>
    {observed.some(Boolean) ? <div className="chart-scroll">
      <div className="chart" style={{ minWidth: days > 14 ? days * 24 : days > 7 ? days * 34 : undefined }}>
        <div className="chart-scale" aria-hidden="true">{[1, .75, .5, .25, 0].map((fraction) => <span key={fraction}>{number(Math.round(ceiling * fraction))}</span>)}</div>
        <div className="chart-content">
          <div className="chart-grid" aria-hidden="true">{Array.from({ length: 5 }, (_, index) => <i key={index} />)}</div>
          <div className="chart-columns" style={{ gridTemplateColumns: `repeat(${days}, minmax(0, 1fr))` }}>
            {range.map((date, index) => {
              const row = observed[index];
              const label = row ? `${dayText(date)} IST, ${row.sent} sent, ${row.bounced} bounced, ${row.replied} replied, ${row.cap} cap`
                : `${dayText(date)} IST, no recorded activity`;
              const showTick = days <= 14 || index % 4 === 0 || index === days - 1;
              return <div className="chart-column" key={date}>
                <button className={"chart-bars" + (focused === date ? " chart-active" : "")}
                  type="button" title={label} aria-label={label + ". Open daily report."}
                  onMouseEnter={() => setFocused(date)} onMouseLeave={() => setFocused(null)}
                  onFocus={() => setFocused(date)} onBlur={() => setFocused(null)}
                  onClick={() => openReport(date)}>
                  {row && <>
                    <i className="bar-sent" style={{ height: height(row.sent) }} />
                    <i className="bar-bounced" style={{ height: height(row.bounced) }} />
                    <i className="bar-replied" style={{ height: height(row.replied) }} />
                    <i className="bar-cap" style={{ bottom: height(row.cap) }} />
                  </>}
                </button>
                <span className="chart-tick">{showTick ? dayText(date) : "\u00a0"}</span>
              </div>;
            })}
          </div>
        </div>
      </div>
    </div> : <Empty>Choose another account or date range to see activity.</Empty>}
    <div className="chart-footer">
      <div className="chart-legend">
        <span><i className="legend-sent" />Sent</span>
        <span><i className="legend-bounced" />Bounced</span>
        <span><i className="legend-replied" />Replied</span>
        <span><i className="legend-cap" />Daily cap</span>
      </div>
      <Badge>IST</Badge>
    </div>
  </section>;
}
