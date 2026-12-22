"use client";
// Settings → Inbox checking: the online (Vercel) reply / opt-out / bounce checker, in shadow mode next to Kartik.
import { Fragment, useState } from "react";
import { ist, useApi } from "@mm/lib/client";

type Acc = { key: string; email: string; has_password: boolean; last_run_at: string | null; last_ok_at: string | null; last_status: string | null; last_error: string | null;
  last_stats: { scanned?: number; candidates?: number; added?: number; ms?: number } | null; first_run_at: string | null; backfill_since: string | null;
  replies: number; opt_outs: number; bounces: number; auto_replies: number; unresolved: number;
  runs: { started_at: string; ok: boolean | null; trigger: string; error: string | null; stats: { scanned?: number; added?: number } }[] };
type Status = { mode: string; note: string; accounts: Acc[]; kartik: { snapshot_at: string | null; sync_at: string | null };
  recent: { id: string; account: string; kind: string; email: string; from_email: string; name: string | null; contact_id: string | null; matched_by: string | null; received_at: string | null; detected_at: string; subject: string | null; snippet: string | null; intents: string[] | null; remarks: string | null; campaign: string | null }[] };
type Cnt = { reply: number; opt_out: number; bounce: number };
type Compare = { days: number; since: string; kartik_data_at: string | null; total: number; matched: number; match_rate: number | null; online_only: number; kartik_only: number; kartik_without_account: number;
  table: { account: string; day: string; online: Cnt; kartik: Cnt; matched: Cnt }[];
  mismatches: { side: string; kind: string; email: string; account: string | null; at: string; day: string; detail: string; reason: string }[] };

const KIND: Record<string, string> = { reply: "Reply", opt_out: "Said no", bounce: "Bounce", auto_reply: "Auto-reply (ignored)", bounce_delay: "Delayed (not a bounce)", unresolved_bounce: "Bounce, no match" };
const ACC: Record<string, string> = { altus: "Altus", unleashed: "Unleashed", ps: "Productivity Shastra", bss: "BSS" };
const pill = (s: string | null) => !s ? <span className="pill pill-amber">not run yet</span> : s.startsWith("ok") ? <span className="pill pill-green">{s}</span> : s === "running" ? <span className="pill pill-gold">running</span> : <span className="pill pill-red">{s}</span>;
const day = (d: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", weekday: "short" }).format(new Date(d + "T12:00:00+05:30"));
const cell = (o: number, k: number, m: number) => o === 0 && k === 0 ? <span className="muted">·</span> : <span className={o === k && m === o ? "" : "pill pill-amber"}>{o} / {k}</span>;

export function InboxCheckPanel() {
  const st = useApi<Status>("inbox-check/status", [], 30000);
  const [days, setDays] = useState(7);
  const cmp = useApi<Compare>(`inbox-check/compare?days=${days}`, [days], 60000);
  const s = st.data; const c = cmp.data;
  return <>
    <div className="card stack">
      <div className="row between"><h3 style={{ margin: 0 }}>Inbox checking (online)</h3><span className="pill pill-gold">shadow mode</span></div>
      <p className="small muted" style={{ margin: 0 }}>Every 10 minutes the online copy reads the four campaign inboxes (read-only, nothing is marked read and nothing is sent) and looks for replies, “no” replies and bounces with the same rules Kartik uses. Out-of-office and auto-replies are ignored. Replies from a different address are matched back to the original email through the email thread. For now it only records what it finds here. Kartik still updates the do-not-send list and stops follow-ups.</p>
      {s && <table className="list-table"><thead><tr><th>Account</th><th>Last check</th><th>Status</th><th>Found online</th><th>Recent runs</th></tr></thead><tbody>
        {s.accounts.map((a) => <tr key={a.key}>
          <td><b>{ACC[a.key] ?? a.key}</b><br /><span className="small muted">{a.email}</span>{!a.has_password && <><br /><span className="pill pill-red">no app password stored</span></>}</td>
          <td className="small">{a.last_run_at ? ist(a.last_run_at) : "—"}{a.last_ok_at && a.last_ok_at !== a.last_run_at ? <><br /><span className="muted">last OK {ist(a.last_ok_at)}</span></> : null}{a.backfill_since && <><br /><span className="muted">reading from {ist(a.backfill_since, false)}</span></>}</td>
          <td className="small">{pill(a.last_status)}{a.last_error && <><br /><span className="muted">{a.last_error}</span></>}{a.last_stats?.scanned != null && <><br /><span className="muted">{a.last_stats.scanned} read · {a.last_stats.added ?? 0} new</span></>}</td>
          <td className="small">{a.replies} replies · {a.opt_outs} said no · {a.bounces} bounces<br /><span className="muted">{a.auto_replies} auto-replies ignored{a.unresolved ? ` · ${a.unresolved} bounce notices with no match` : ""}</span></td>
          <td className="small">{a.runs.slice(0, 6).map((r, i) => <span key={i} title={`${ist(r.started_at)} · ${r.trigger}${r.error ? " · " + r.error : ""}`} style={{ display: "inline-block", width: 10, height: 10, borderRadius: 5, marginRight: 4, background: r.ok ? "var(--rd-green, #2f7d4f)" : r.ok === false ? "#c0392b" : "#c9a227" }} />)}</td>
        </tr>)}</tbody></table>}
      {s && <p className="small muted" style={{ margin: 0 }}>Newest Kartik data in the online copy: {s.kartik.snapshot_at ? ist(s.kartik.snapshot_at) : "—"}{s.kartik.sync_at ? <> · Kartik&apos;s last inbox check {ist(s.kartik.sync_at)}</> : null}</p>}
      {st.error && <div className="notice">{String(st.error)}</div>}
    </div>

    <div className="card stack">
      <div className="row between"><h3 style={{ margin: 0 }}>Online vs Kartik</h3>
        <select className="input" style={{ width: 140 }} value={days} onChange={(e) => setDays(Number(e.target.value))}>{[1, 3, 7, 14].map((d) => <option key={d} value={d}>Last {d} day{d > 1 ? "s" : ""}</option>)}</select></div>
      {c && <p className="small" style={{ margin: 0 }}><b>{c.matched}</b> of <b>{c.total}</b> matched{c.match_rate != null ? ` (${c.match_rate}%)` : ""} · {c.online_only} only online · {c.kartik_only} only on Kartik{c.kartik_without_account ? ` · ${c.kartik_without_account} Kartik entries have no inbox noted` : ""}. Each cell shows <b>online / Kartik</b>; amber means they differ.</p>}
      {c && <div style={{ overflowX: "auto" }}><table className="list-table"><thead><tr><th>Day</th>{Object.keys(ACC).map((k) => <th key={k} colSpan={3}>{ACC[k]}</th>)}</tr>
        <tr><th></th>{Object.keys(ACC).map((k) => <Fragment key={k}><th className="small">Replies</th><th className="small">No</th><th className="small">Bounces</th></Fragment>)}</tr></thead>
        <tbody>{[...new Set(c.table.map((r) => r.day))].reverse().map((d) => <tr key={d}><td className="small"><b>{day(d)}</b></td>
          {Object.keys(ACC).map((k) => { const r = c.table.find((x) => x.account === k && x.day === d)!; return <Fragment key={k}>
            <td>{cell(r.online.reply, r.kartik.reply, r.matched.reply)}</td><td>{cell(r.online.opt_out, r.kartik.opt_out, r.matched.opt_out)}</td><td>{cell(r.online.bounce, r.kartik.bounce, r.matched.bounce)}</td></Fragment>; })}
        </tr>)}</tbody></table></div>}
      {c && c.mismatches.length > 0 && <><h4 style={{ margin: "8px 0 0" }}>Differences</h4>
        <table className="list-table"><thead><tr><th>Found by</th><th>What</th><th>Person</th><th>When</th><th>Why</th></tr></thead><tbody>
          {c.mismatches.map((m, i) => <tr key={i}><td>{m.side === "online_only" ? <span className="pill pill-gold">online only</span> : <span className="pill pill-amber">Kartik only</span>}</td>
            <td className="small">{KIND[m.kind] ?? m.kind}<br /><span className="muted">{m.account ? ACC[m.account] ?? m.account : "inbox not noted"}</span></td>
            <td className="small">{m.email}</td><td className="small">{ist(m.at)}</td><td className="small">{m.reason}<br /><span className="muted">{m.detail}</span></td></tr>)}
        </tbody></table></>}
      {c && c.total === 0 && <div className="empty">Nothing to compare yet in this window.</div>}
    </div>

    {s && <div className="card stack"><h3 style={{ margin: 0 }}>Found online (latest 40)</h3>
      <table className="list-table"><thead><tr><th>When</th><th>What</th><th>Person</th><th>Account</th><th>Message</th></tr></thead><tbody>
        {s.recent.map((r) => <tr key={r.id}><td className="small">{ist(r.received_at ?? r.detected_at)}</td>
          <td className="small"><b>{KIND[r.kind] ?? r.kind}</b>{r.intents?.length ? <><br /><span className="muted">{r.intents.join(", ")}</span></> : null}</td>
          <td className="small">{r.contact_id ? <a href={`/contacts/${r.contact_id}`}>{r.name || r.email}</a> : (r.email || "—")}{r.name && <><br /><span className="muted">{r.email}</span></>}{r.from_email && r.email && r.from_email !== r.email && <><br /><span className="muted">wrote from {r.from_email}{r.matched_by === "thread" ? " (matched by thread)" : ""}</span></>}</td>
          <td className="small">{ACC[r.account] ?? r.account}{r.campaign && <><br /><span className="muted">{r.campaign}</span></>}</td>
          <td className="small">{r.subject}{r.snippet && <><br /><span className="muted">{r.snippet}</span></>}</td></tr>)}
      </tbody></table>{s.recent.length === 0 && <div className="empty">Nothing found online yet.</div>}</div>}
  </>;
}
