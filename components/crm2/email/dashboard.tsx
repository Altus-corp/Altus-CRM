"use client";
// Email Marketing dashboard — real numbers from this module's records for a date range: emails sent, replies, bounces,
// opt-outs; per campaign, per mailbox, per day; and the latest replies with what they said. Test-mode sends are not
// counted. Opens / clicks are not tracked, so they are not shown.
import { useEffect, useState, type ReactNode } from "react";
import type { Dashboard, DashCampaign, DashMailbox, DashReply } from "@/app/lib/email/dashboard";
import { DataTable, type Col } from "../DataTable";
import { Icon, Pill, fdate, fdt } from "../ui";
import { emApi } from "./api";
import { STATUS_LABEL } from "./campaigns";
import type { EmailScreenProps } from "./EmailApp";

const RANGES = [7, 30, 90, 365];
const pct = (n: number, of: number) => (of ? `${((n / of) * 100).toFixed(1)}%` : "—");
const CLASS: Record<string, { l: string; tone: "mint" | "rose" | "lav" | "sky" | "slate" | "butter" }> = {
  interested: { l: "Interested", tone: "mint" }, question: { l: "Question", tone: "sky" }, not_interested: { l: "Not interested", tone: "butter" },
  opt_out: { l: "Opt-out", tone: "rose" }, out_of_office: { l: "Out of office", tone: "slate" }, auto_reply: { l: "Auto-reply", tone: "slate" }, other: { l: "Reply", tone: "lav" },
};

export function DashboardScreen({ state, go }: EmailScreenProps) {
  const [days, setDays] = useState(30);
  const [d, setD] = useState<Dashboard | null>(null);
  const [error, setError] = useState("");
  const [gen, setGen] = useState(0);
  useEffect(() => {
    let live = true;
    emApi<{ dashboard: Dashboard }>(`dashboard?days=${days}`).then((r) => { if (live) { setD(r.dashboard); setError(""); } })
      .catch((e) => live && setError(e instanceof Error ? e.message : "Could not load the dashboard."));
    return () => { live = false; };
  }, [days, gen]);
  const code = (id: string | null) => state.products.find((p) => p.id === id)?.code ?? "—";

  const campCols: Col<DashCampaign>[] = [
    { k: "name", label: "Campaign", group: false, render: (c) => <b>{c.name}</b> },
    { k: "product", label: "Product", val: (c) => code(c.productId) },
    { k: "status", label: "Status", val: (c) => STATUS_LABEL[c.status as keyof typeof STATUS_LABEL] ?? c.status },
    { k: "enrolled", label: "Leads", num: true },
    { k: "active", label: "In progress", num: true },
    { k: "sent", label: "Sent", num: true },
    { k: "replies", label: "Replies", num: true },
    { k: "replyRate", label: "Reply rate", val: (c) => pct(c.replies, c.sent) },
    { k: "bounces", label: "Bounces", num: true },
    { k: "optOuts", label: "Opt-outs", num: true },
  ];
  const boxCols: Col<DashMailbox>[] = [
    { k: "email", label: "Mailbox", group: false, render: (m) => <b>{m.email}</b> },
    { k: "status", label: "Status" },
    { k: "today", label: "Sent today", val: (m) => `${m.sentToday} / ${m.dailyCap}` },
    { k: "sent", label: "Sent (range)", num: true },
    { k: "replies", label: "Replies", num: true },
    { k: "bounces", label: "Bounces", num: true },
    { k: "bounceRate", label: "Bounce rate", val: (m) => pct(m.bounces, m.sent) },
    { k: "inbox", label: "Inbox checked", group: false, render: (m) => m.inboxStatus === "failed" ? <span style={{ color: "#B42318" }} title={m.inboxError ?? ""}>✗ failed</span> : m.inboxCheckedAt ? fdt(m.inboxCheckedAt) : <span style={{ color: "var(--faint)" }}>never</span> },
  ];
  const replyCols: Col<DashReply>[] = [
    { k: "receivedAt", label: "Received", render: (r) => (r.receivedAt ? fdt(r.receivedAt) : "—") },
    { k: "leadName", label: "Lead", val: (r) => r.leadName ?? r.from },
    { k: "from", label: "From" },
    { k: "classification", label: "Type", groupVal: (r) => CLASS[r.classification ?? "other"]?.l ?? "Reply", render: (r) => { const c = CLASS[r.classification ?? "other"] ?? CLASS.other; return <Pill tone={c.tone}>{c.l}</Pill>; } },
    { k: "snippet", label: "What they said", group: false, render: (r) => <span title={r.snippet ?? ""} style={{ whiteSpace: "normal", fontSize: 11.5 }}>{r.snippet || r.subject || "—"}</span> },
    { k: "campaign", label: "Campaign", val: (r) => r.campaign ?? "—" },
    { k: "mailbox", label: "Mailbox", val: (r) => r.mailbox ?? "—" },
  ];

  return <>
    <div className="bar" style={{ flex: "none" }}>
      {RANGES.map((n) => <button key={n} type="button" className={`fchip ${days === n ? "on" : ""}`} onClick={() => setDays(n)}>{n === 365 ? "1 year" : `${n} days`}</button>)}
      <span style={{ flex: 1 }} />
      <span className="sample">Real emails only (test runs are not counted). Opens and clicks are not tracked.</span>
      <button type="button" className="btn sm" onClick={() => setGen((g) => g + 1)}><Icon n="refresh" s="s" /> Refresh</button>
    </div>
    {error && <div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{error}</div>}
    {!d ? (!error && <div className="empty">Loading dashboard…</div>) : <div style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 0, overflow: "auto" }}>
      <div className="em-kpis">
        <div><b>{d.totals.sent}</b><span>emails sent</span></div>
        <div><b>{d.totals.replies}</b><span>replies · {pct(d.totals.replies, d.totals.sent)}</span></div>
        <div><b>{d.totals.bounces}</b><span>bounces · {pct(d.totals.bounces, d.totals.sent)}</span></div>
        <div><b>{d.totals.optOuts}</b><span>opt-outs · {pct(d.totals.optOuts, d.totals.sent)}</span></div>
        <div><b>{d.totals.autoReplies}</b><span>auto-replies</span></div>
        <div><b>{d.totals.failed}</b><span>failed sends</span></div>
      </div>
      {d.totals.sent > 0 && d.totals.bounces / d.totals.sent > 0.03 && <div className="sample" style={{ whiteSpace: "normal", display: "block" }}>
        Bounce rate is above 3% — check the audience for old or mistyped addresses before sending more.</div>}

      <Section title="Campaigns">{d.campaigns.length ? <DataTable<DashCampaign> id="em-dash-campaigns" rows={d.campaigns} minHeight={Math.min(420, 150 + d.campaigns.length * 40)} cols={campCols} frozen={1} exportName="Email campaign results" />
        : <div className="empty">No campaign has started yet. <button type="button" className="btn sm" onClick={() => go("campaigns")}>Open Campaigns</button></div>}</Section>

      <Section title="Latest replies">{d.replies.length ? <DataTable<DashReply> id="em-dash-replies" rows={d.replies} minHeight={Math.min(420, 150 + d.replies.length * 40)} cols={replyCols} exportName="Email replies" />
        : <div className="empty">No replies in this period. Inboxes are read every 10 minutes (or “Check inbox” in Email Accounts).</div>}</Section>

      <Section title="Mailboxes">{d.mailboxes.length ? <DataTable<DashMailbox> id="em-dash-mailboxes" rows={d.mailboxes} minHeight={Math.min(420, 150 + d.mailboxes.length * 40)} cols={boxCols} frozen={1} exportName="Email mailboxes" />
        : <div className="empty">No mailbox yet.</div>}
        <span className="em-tip" style={{ display: "block", marginTop: 6 }}>Spam-complaint rate is not visible to any app: Gmail shows it only in Google Postmaster Tools (postmaster.google.com) for a domain you verify there.</span></Section>

      <Section title="By day">
        <div className="em-list em-list-d">
          <div className="em-list-h"><span>Day</span><span>Sent</span><span>Replies</span><span>Bounces</span><span>Opt-outs</span></div>
          {d.daily.filter((x) => x.sent || x.replies || x.bounces || x.optOuts).map((x) => <div key={x.day} className="em-list-r"><span>{fdate(x.day)}</span><span>{x.sent}</span><span>{x.replies}</span><span>{x.bounces}</span><span>{x.optOuts}</span></div>)}
          {!d.daily.some((x) => x.sent || x.replies || x.bounces || x.optOuts) && <div className="em-tip" style={{ padding: 8 }}>Nothing in this period yet.</div>}
        </div>
      </Section>
    </div>}
  </>;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return <div style={{ display: "flex", flexDirection: "column", gap: 6, minHeight: 0, flex: "none" }}><b style={{ fontSize: 12.5 }}>{title}</b>{children}</div>;
}
