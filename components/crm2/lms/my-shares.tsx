"use client";
// My shares and leads (screen A9): one row per prospect, with every video sent to him across sends,
// whether he opened them, and his lead stage (stage only — never notes, calls or transcripts). "Nudge him"
// resends the same links when nothing was opened, within the LMS sharing rules; "Request stop" asks for
// follow-ups to stop. Not interested / DND rows are locked. Staff see the sends in their scope as
// "Demo shares". The server (app/lib/lms/sharing.ts) checks every rule again.
import { useCallback, useEffect, useMemo, useState } from "react";
import { lmsMyShares, lmsNudge, lmsRenewShare, lmsStopShare } from "@/app/crm/lms-actions";
import { CHANNEL_LABEL, feedbackHover, feedbackText, mailUrl, waUrl, type ShareRow, type SharesView } from "@/app/lib/lms/sharing-types";
import { useCrm } from "../context";
import { Icon, Pill, Tiles, Win, fdate, useToast } from "../ui";
import { PageHead, downloadCsv, useHandoff } from "./parts";
import { FeedbackPill, LeadStatePill, NotSetUp, openLeadById } from "./share-parts";

type Tab = "all" | "notopened" | "opened" | "hot" | "meeting" | "won" | "lost";
const TABS: Tab[] = ["all", "notopened", "opened", "hot", "meeting", "won", "lost"];
type Nudge = { row: ShareRow; message: string; phone: string; email: string; subject: string; renew: boolean };

export function MySharesPage() {
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsMyShares>> | null>(null);
  const load = useCallback(() => { lmsMyShares().then(setView); }, []);
  useEffect(() => { let live = true; lmsMyShares().then((v) => { if (live) setView(v); }); return () => { live = false; }; }, []);
  if (!view) return <div className="card grow"><div className="empty">Loading your shares…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Your shares could not be loaded."}</div></div>;
  if (!view.ready || !view.data) return <NotSetUp message={view.message} />;
  return <Shares data={view.data} reload={load} />;
}

function Shares({ data, reload }: { data: SharesView; reload: () => void }) {
  const ctx = useCrm(); const toast = useToast();
  const hand = useHandoff("my-shares");
  const [tab, setTab] = useState<Tab>(() => (TABS.includes(hand.tab as Tab) ? (hand.tab as Tab) : "all")); const [q, setQ] = useState(hand.q ?? "");
  const [busy, setBusy] = useState<string | null>(null); const [nudge, setNudge] = useState<Nudge | null>(null);
  const amb = data.isAmbassador; const staff = !amb;
  const rows = data.rows;
  const monthStart = useMemo(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).toISOString(); }, []);
  const is: Record<Tab, (r: ShareRow) => boolean> = {
    all: () => true, notopened: (r) => r.openedCount === 0 && !r.locked, opened: (r) => r.openedCount > 0, hot: (r) => r.feedback?.temperature === "hot",
    meeting: (r) => r.state === "meeting", won: (r) => r.state === "won", lost: (r) => r.locked,
  };
  const needle = q.trim().toLowerCase();
  const list = rows.filter(is[tab]).filter((r) => !needle || [r.prospect, r.company, r.city, r.phone, r.email, r.stage ?? "", ...r.videos.map((v) => v.code), ...r.senderNames].join(" ").toLowerCase().includes(needle));
  const month = rows.filter((r) => r.lastSentAt >= monthStart);
  const opened = rows.filter((r) => r.openedCount > 0).length;
  const stopLabel = data.stopLevel === "request" ? "Request stop" : "Stop follow-ups";

  const doNudge = async (r: ShareRow) => {
    setBusy(r.id);
    const res = await lmsNudge(r.shareIds);
    setBusy(null);
    if (!res.ok || !res.data) { toast(res.message ?? "The nudge could not be prepared."); return; }
    setNudge({ row: r, ...res.data, renew: false }); reload();
  };
  const doRenew = async (r: ShareRow) => {
    setBusy(r.id);
    const res = await lmsRenewShare(r.shareIds);
    setBusy(null);
    if (!res.ok || !res.data) { toast(res.message ?? "The new link could not be prepared."); return; }
    setNudge({ row: r, ...res.data, renew: true }); reload();
  };
  const doStop = async (r: ShareRow) => {
    if (!window.confirm(data.stopLevel === "request" ? `Ask for follow-ups to ${r.prospect} to stop?` : `Stop all follow-ups to ${r.prospect}?`)) return;
    setBusy(r.id);
    const res = await lmsStopShare(r.shareIds);
    setBusy(null); toast(res.message); if (res.ok) reload();
  };
  const exportCsv = () => downloadCsv(amb ? "my-shares" : "demo-shares", ["Prospect", "Mobile", "Email", "Company", "City", "Videos sent", "First sent", "Last sent", "Sends", "Opened", "Feedback", "Answers", "Lead stage", "Follow-ups", ...(staff ? ["Sent by"] : [])],
    list.map((r) => [r.prospect, r.phone, r.email, r.company, r.city, r.videos.map((v) => v.code).join(", "), fdate(r.firstSentAt), fdate(r.lastSentAt), r.sends, `${r.openedCount} of ${r.videos.length}`, feedbackText(r.feedback), feedbackHover(r.feedback).replace(/\n/g, " · "), r.stage ?? "", stopText(r), ...(staff ? [r.senderNames.join(", ")] : [])]));
  const share = async () => {
    const text = `${amb ? "My demo shares" : "Demo shares"}: ${rows.length} prospect${rows.length === 1 ? "" : "s"} · ${opened} opened · ${rows.filter(is.meeting).length} meetings · ${rows.filter(is.won).length} won.`;
    try { if (navigator.share) { await navigator.share({ title: "Demo shares", text }); return; } await navigator.clipboard.writeText(text); toast("Summary copied — paste it anywhere."); } catch { /* closed */ }
  };

  return <>
    <PageHead title={amb ? "My shares and leads" : "Demo shares"} sub={amb ? "Every person you sent a demo to, and what happened next." : `Demo sends ${data.scope === "full" ? "by everyone" : data.scope === "team" ? "by your team and its Ambassadors" : data.scope === "own_team" ? "by you and your Ambassadors" : "by you"}, one row per prospect.`}>
      <button className="btn" onClick={exportCsv} disabled={!list.length}><Icon n="download" s="s" />Export</button>
      <button className="btn" onClick={() => void share()} disabled={!rows.length}><Icon n="send" s="s" />Share</button>
    </PageHead>

    <Tiles items={[
      { label: "People sent to", value: month.length, sub: "this month", tone: "white", icon: "users", onClick: () => setTab("all") },
      { label: "Opened", value: opened, sub: rows.length ? `${Math.round((opened / rows.length) * 100)}% of ${rows.length}` : "nothing sent yet", tone: "white", icon: "play", onClick: () => setTab("opened") },
      { label: "Hot from feedback", value: rows.filter(is.hot).length, sub: `calls requested: ${rows.filter((r) => r.feedback?.call).length}`, tone: "white", icon: "fire", onClick: () => setTab("hot") },
      { label: "Meetings", value: rows.filter(is.meeting).length, sub: amb ? "booked by your RM" : "booked", tone: "white", icon: "cal", onClick: () => setTab("meeting") },
      { label: "Won", value: rows.filter(is.won).length, sub: "converted leads", tone: "white", icon: "trophy", onClick: () => setTab("won") },
    ]} />

    <div className="card">
      <div className="tabs">
        {([["all", "All"], ["notopened", "Not opened"], ["opened", "Opened"], ["hot", "Hot"], ["meeting", "Meeting"], ["won", "Won"], ["lost", "Not interested"]] as [Tab, string][]).map(([k, l]) =>
          <button key={k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l} <span className="lms-cnt">{rows.filter(is[k]).length}</span></button>)}
        <span style={{ flex: 1 }} />
        <div className="lms-search"><Icon n="search" s="s" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, company, video…" /></div>
      </div>
      <div className="lms-scroll">
        <table className="lt lms-shares">
          <thead><tr><th>Prospect</th><th>Company</th><th>Videos sent</th><th>Sent</th><th>Opened</th><th>Feedback</th><th>Lead stage</th>{staff && <th>Sent by</th>}<th>Follow-ups</th><th>Action</th></tr></thead>
          <tbody>
            {list.map((r) => <tr key={r.id} className={r.locked ? "locked" : ""}>
              <td>{r.leadId ? <button className="lnk" onClick={() => openLeadById(ctx, r.leadId!)}>{r.prospect}</button> : <b>{r.prospect}</b>}<div className="h">{r.phone}</div></td>
              <td>{r.company || "—"}{r.city && <div className="h">{r.city}</div>}</td>
              <td><span className="lms-codes">{r.videos.map((v) => <span key={v.code} title={`${v.title}${v.opened ? ` · watched ${v.watchPct}%` : " · not opened"}`} className={v.opened ? "on" : ""}>{v.code}</span>)}</span></td>
              <td className="num">{fdate(r.lastSentAt)}<div className="h">{r.sends > 1 ? `${r.sends} sends · ` : ""}{CHANNEL_LABEL[r.channel]}</div></td>
              <td>{r.openedCount ? <Pill tone="mint">Opened {r.videos.length > 1 ? `${r.openedCount} of ${r.videos.length}` : ""}</Pill> : <Pill tone="slate">Not opened</Pill>}</td>
              <td title={feedbackHover(r.feedback)}>{r.feedback ? <FeedbackPill f={r.feedback} /> : "—"}</td>
              <td>{r.stage ?? "—"} <LeadStatePill state={r.state} /></td>
              {staff && <td>{r.senderNames.join(", ")}</td>}
              <td>{stopText(r)}</td>
              <td className="nowrap">{r.locked ? <span className="mut"><Icon n="ban" s="s" /> Sending blocked</span> : <span className="lms-row" style={{ gap: 6, flexWrap: "nowrap" }}>
                {r.mine && r.stop !== "stopped" && (r.linkRequested || r.expired) && <button className={`btn sm ${r.linkRequested ? "red" : ""}`} disabled={busy === r.id} title={r.linkRequested ? "He asked for a new link" : "His links have expired"} onClick={() => void doRenew(r)}><Icon n="refresh" s="s" />{r.linkRequested ? "Asked for new link · Send" : "Send new link"}</button>}
                {r.canNudge && <button className="btn sm red" disabled={busy === r.id} onClick={() => void doNudge(r)}><Icon n="bell" s="s" />Nudge him</button>}
                {!r.canNudge && r.nudgeIn && <span className="mut" style={{ fontSize: 11.5 }} title={`A nudge opens ${data.nudgeHours} hours after sending, at most once in ${data.nudgeCapDays} days.`}>Nudge from {fdate(r.nudgeIn)}</span>}
                {data.stopLevel !== "none" && r.stop === "none" && (amb ? r.mine : true) && <button className="btn sm" disabled={busy === r.id} onClick={() => void doStop(r)}>{stopLabel}</button>}
                {r.stop !== "none" && staff && r.stop === "requested" && data.stopLevel !== "request" && <button className="btn sm" disabled={busy === r.id} onClick={() => void doStop(r)}>Approve stop</button>}
              </span>}</td>
            </tr>)}
            {!list.length && <tr><td colSpan={staff ? 10 : 9}><div className="empty">{rows.length ? "Nobody matches this view." : amb ? "You have not sent any demo videos yet. Open Demo videos, tick a few and press Send." : "No demo videos have been sent in your scope yet."}</div></td></tr>}
          </tbody>
        </table>
      </div>
      <div className="foot">{amb ? "You see each prospect's lead stage only." : "Click a prospect to open his lead."} Nudge appears when nothing is opened in {data.nudgeHours} hours, at most once in {data.nudgeCapDays} days.</div>
    </div>

    {nudge && <Win small title={`${nudge.renew ? "New link for" : "Nudge"} ${nudge.row.prospect}`} onClose={() => setNudge(null)}><div className="win-b lms">
      <p className="mut" style={{ margin: "0 0 8px" }}>{nudge.renew ? "His links work again. Send them from your WhatsApp or email." : "The same links, with a friendly reminder. Send it from your WhatsApp or email."}</p>
      <pre className="lms-msg">{nudge.message}</pre>
      <div className="lms-row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} />
        <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(nudge.message); toast("Message copied."); } catch { toast("Copy was blocked by the browser."); } }}><Icon n="copy" s="s" />Copy</button>
        {nudge.email && <a className="btn" href={mailUrl(nudge.email, nudge.subject, nudge.message)}><Icon n="mail" s="s" />Open email</a>}
        <a className="btn red" href={waUrl(nudge.phone, nudge.message)} target="_blank" rel="noopener noreferrer"><Icon n="wa" s="s" />Open WhatsApp</a>
      </div>
    </div></Win>}
  </>;
}

const stopText = (r: ShareRow) => (r.optedOut ? "Stopped · he pressed Stop messages" : r.locked ? "Stopped · not interested" : r.stop === "stopped" ? "Stopped" : r.stop === "requested" ? "Stop requested" : "—");
