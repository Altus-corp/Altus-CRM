"use client";
// Demo follow-ups (screens R1 and R4) for Sales Executives, Managers and Admin. R1: the cards he cannot
// miss — new follow-ups from Ambassador demos, calls requested from the watch page, overdue ones (they
// escalate to the Sales Manager), today's meets and Ambassadors behind on learning — then the list itself
// and "My Ambassadors · learning". R4: the checklist window of one follow-up (call the Ambassador, call the
// prospect, next step); closing it saves the call resolution, stage and next follow-up on the CRM lead
// through the CRM's own lead actions. The server (app/lib/lms/followups.ts) checks every rule again.
import { useCallback, useEffect, useMemo, useState } from "react";
import { lmsCloseFollowUp, lmsFollowUpStarted, lmsFollowUps, lmsSaveFollowUp } from "@/app/crm/lms-actions";
import { resolutionRequiresCancellationNote, resolutionRequiresConversionAmount, resolutionRequiresFollowUp } from "@/app/lib/crm2/config";
import { FU_NEXT, FU_NEXT_LABEL, UNREACHABLE, closeIssues, type AmbSummary, type CloseResult, type FollowUpInput, type FollowUpRow, type FollowUpsView, type FuNext } from "@/app/lib/lms/sales-types";
import { feedbackHover, feedbackText, waUrl } from "@/app/lib/lms/sharing-types";
import { useCrm } from "../context";
import { dialLead } from "../leads";
import { Icon, Pill, Tiles, Win, fdate, fdt, useToast } from "../ui";
import { PageHead, downloadCsv, useHandoff } from "./parts";
import { FeedbackPill, NotSetUp, openLeadById } from "./share-parts";
import { RemindWin, type RemindTarget } from "./remind";
import { MeetWin, MeetsCard } from "./meet";

type Tab = "new" | "calls" | "overdue" | "escalated" | "open" | "actions" | "coaching" | "closed";
const HOUR = 3600_000;
const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };
const time = (d: Date) => d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
const toLocal = (iso: string | null) => { if (!iso) return ""; const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : null);
const norm = (x: string) => x.trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

function dueText(r: FollowUpRow, now: number) {
  if (r.status === "closed") return r.closedAt ? `Closed ${fdate(r.closedAt)}` : "Closed";
  const due = new Date(r.dueAt); const ms = due.getTime() - now; const h = Math.round(Math.abs(ms) / HOUR);
  if (ms < 0) return h < 48 ? `Overdue ${Math.max(1, h)} h` : `Overdue ${Math.round(h / 24)} d`;
  if (r.priority && h < 12) return `Call in ${Math.max(1, h)} h`;
  const day = (d: Date) => d.toDateString();
  const tomorrow = new Date(now + 24 * HOUR);
  if (day(due) === day(new Date(now))) return `Today ${time(due)}`;
  if (day(due) === day(tomorrow)) return `Tomorrow ${time(due)}`;
  return fdt(r.dueAt);
}

export function FollowUpsPage() {
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsFollowUps>> | null>(null);
  const load = useCallback(() => { lmsFollowUps().then(setView); }, []);
  useEffect(() => { let live = true; lmsFollowUps().then((v) => { if (live) setView(v); }); return () => { live = false; }; }, []);
  if (!view) return <div className="card grow"><div className="empty">Loading your follow-ups…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Demo follow-ups could not be loaded."}</div></div>;
  if (!view.ready || !view.data) return <NotSetUp message={view.message} title="Demo follow-ups are not set up yet" />;
  return <FollowUps data={view.data} reload={load} />;
}

function FollowUps({ data, reload }: { data: FollowUpsView; reload: () => void }) {
  const ctx = useCrm(); const toast = useToast();
  const [now] = useState(() => Date.now());
  const hand = useHandoff("follow-ups");
  const [tab, setTab] = useState<Tab>(() => (["new", "calls", "overdue", "escalated", "open", "actions", "coaching", "closed"].includes(hand.tab) ? (hand.tab as Tab) : "new")); const [q, setQ] = useState(hand.q ?? "");
  const [openId, setOpenId] = useState<string | null>(null);
  const [remind, setRemind] = useState<RemindTarget[] | null>(null);
  const [meetFor, setMeetFor] = useState<string | null>(null);
  const [started, setStarted] = useState<Set<string>>(() => new Set());
  const rows = useMemo(() => data.rows.map((r) => (started.has(r.id) && !r.startedAt ? { ...r, startedAt: new Date(now).toISOString() } : r)), [data.rows, started, now]);
  const lead = (r: FollowUpRow) => r.kind === "demo" || r.kind === "retry";
  const is: Record<Tab, (r: FollowUpRow) => boolean> = {
    new: (r) => r.status === "open" && lead(r) && !r.startedAt,
    calls: (r) => r.status === "open" && r.priority,
    overdue: (r) => r.status === "open" && r.overdue,
    escalated: (r) => r.status === "open" && r.escalated,
    open: (r) => r.status === "open",
    actions: (r) => r.status === "open" && r.kind === "action",
    coaching: (r) => r.status === "open" && r.kind === "coaching",
    closed: (r) => r.status === "closed",
  };
  const needle = q.trim().toLowerCase();
  const list = rows.filter(is[tab]).filter((r) => !needle || [r.prospect, r.company, r.phone, r.email, r.ambassadorName ?? "", r.ownerName ?? "", r.leadNo, ...r.videos.map((v) => v.code)].join(" ").toLowerCase().includes(needle));
  const fresh = rows.filter(is.new);
  const oldest = fresh.length ? Math.max(...fresh.map((r) => now - new Date(r.createdAt).getTime())) / HOUR : 0;
  const today = new Date(now).toDateString();
  const meets = ctx.ws.meetings.filter((m) => m.u === ctx.ws.me && new Date(m.t).toDateString() === today);
  const learning = data.learning;
  const delayedAmb = (learning ?? []).filter((a) => a.delayed > 0);
  const showOwner = data.scope !== "owned";
  const current = rows.find((r) => r.id === openId) ?? null;

  const start = (r: FollowUpRow) => {
    if (r.status !== "open" || r.startedAt) return;
    setStarted((s) => new Set(s).add(r.id));
    void lmsFollowUpStarted(r.id);
  };
  const exportCsv = () => downloadCsv("demo-follow-ups", ["Type", "Prospect", "Lead no", "Mobile", "Email", "Company", "Ambassador", "Videos", "Feedback", "Owner", "Created", "Due", "Priority", "Status", "Started", "Closed", "Next step", "Lead stage", "Resolution"],
    list.map((r) => [r.kind === "coaching" ? "Coaching" : r.kind === "retry" ? "Retry" : r.kind === "action" ? "Action point" : "Demo", r.prospect, r.leadNo, r.phone, r.email, r.company, r.ambassadorName ?? "", r.videos.map((v) => `${v.code} ${v.opened ? `${v.watchPct}%` : "not opened"}`).join(", "),
      feedbackText(r.feedback), r.ownerName ?? "", fdt(r.createdAt), fdt(r.dueAt), r.priority ? "Call requested" : "", r.status === "open" ? (r.startedAt ? "Started" : "New") : "Closed", r.startedAt ? fdt(r.startedAt) : "", r.closedAt ? fdt(r.closedAt) : "",
      r.nextStep ? FU_NEXT_LABEL[r.nextStep] : "", r.stage ?? "", r.resolution ?? ""]));
  const share = async () => {
    const text = `Demo follow-ups: ${fresh.length} new · ${rows.filter(is.calls).length} calls requested · ${rows.filter(is.overdue).length} overdue · ${data.stats.demoLeads} demo leads this month${data.stats.within != null ? ` · ${data.stats.within}% followed up within ${data.rules.escalationHours} h` : ""}.`;
    try { if (navigator.share) { await navigator.share({ title: "Demo follow-ups", text }); return; } await navigator.clipboard.writeText(text); toast("Summary copied — paste it anywhere."); } catch { /* closed */ }
  };

  return <>
    <PageHead title={`${greeting()}, ${(ctx.ws.displayName || "there").split(" ")[0]}`}
      sub={`${data.scope === "full" ? "Everyone's" : data.scope === "team" ? "Your team's" : "Your"} demo follow-ups · ${rows.filter(is.open).length} open${learning ? ` · ${learning.length} Ambassador${learning.length === 1 ? "" : "s"}` : ""}`}>
      <button className="btn" onClick={exportCsv} disabled={!list.length}><Icon n="download" s="s" />Export</button>
      <button className="btn" onClick={() => void share()}><Icon n="send" s="s" />Share</button>
    </PageHead>

    <Tiles items={[
      { label: "New follow-ups", value: fresh.length, sub: fresh.length ? `from demos · oldest ${Math.floor(oldest)} h` : "from Ambassador demos", tone: fresh.length && oldest >= data.rules.redHours ? "rose" : "white", icon: "flag", onClick: () => setTab("new") },
      { label: "Calls requested", value: rows.filter(is.calls).length, sub: `due within ${data.rules.callHours} hour${data.rules.callHours === 1 ? "" : "s"}`, tone: rows.some(is.calls) ? "peach" : "white", icon: "phone", onClick: () => setTab("calls") },
      { label: "Follow-ups overdue", value: rows.filter(is.overdue).length, sub: `escalates at ${data.rules.escalationHours} h`, tone: "white", icon: "clock", onClick: () => setTab("overdue") },
      { label: "Meets today", value: meets.length, sub: meets.length ? `next ${time(new Date([...meets].sort((a, b) => a.t.localeCompare(b.t))[0].t))}` : "on your calendar", tone: "white", icon: "video" },
      ...(learning ? [{ label: "Ambassadors delayed", value: delayedAmb.length, sub: `learning, ${delayedAmb.reduce((n, a) => n + a.delayed, 0)} videos`, tone: "white" as const, icon: "cap", onClick: () => ctx.go({ module: "lms", page: "learning-tracker" }) }] : []),
    ]} />

    <div className="card">
      <div className="tabs">
        {([["new", "New"], ["calls", "Calls requested"], ["overdue", "Overdue"], ["escalated", "Escalated"], ["open", "All open"], ["actions", "Actions"], ["coaching", "Coaching"], ["closed", "Closed"]] as [Tab, string][]).map(([k, l]) =>
          <button key={k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l} <span className="lms-cnt">{rows.filter(is[k]).length}</span></button>)}
        <span style={{ flex: 1 }} />
        <div className="lms-search"><Icon n="search" s="s" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, Ambassador, video…" /></div>
      </div>
      <div className="lms-scroll">
        <table className="lt lms-fu">
          <thead><tr><th>Prospect</th><th>Ambassador</th><th>Videos</th><th>Feedback</th><th>Due</th><th>Status</th>{showOwner && <th>Owner</th>}<th>Contact</th><th /></tr></thead>
          <tbody>
            {list.map((r) => <tr key={r.id} className={`${r.blocked ? "locked" : ""} ${r.overdue ? "late" : ""}`}>
              <td>
                {r.kind === "coaching" ? <b>{r.ambassadorName ?? "Ambassador"}</b> : r.leadId ? <button className="lnk" onClick={() => openLeadById(ctx, r.leadId!)}>{r.prospect || "Prospect"}</button> : <b>{r.prospect}</b>}
                <div className="h">{r.kind === "coaching" ? <Pill tone="lav">Coaching</Pill> : r.kind === "retry" ? <Pill tone="butter">Retry</Pill> : r.kind === "action" ? <Pill tone="peach">Action</Pill> : null} {r.kind === "coaching" ? r.videoTitle : r.kind === "action" ? r.title.replace(/^Action: /, "") : [r.phone, r.company].filter(Boolean).join(" · ")}</div>
              </td>
              <td>{r.kind === "coaching" ? (r.scorePct != null ? `FAQ ${r.scorePct}%` : "—") : r.ambassadorName ?? <span className="mut">Sent by staff</span>}</td>
              <td>{r.videos.length ? <span className="lms-codes">{r.videos.map((v) => <span key={v.code} title={`${v.title}${v.opened ? ` · watched ${v.watchPct}%` : " · not opened"}`} className={v.opened ? "on" : ""}>{v.code}</span>)}</span> : "—"}</td>
              <td title={feedbackHover(r.feedback)}>{r.feedback ? <FeedbackPill f={r.feedback} /> : r.videos.length && !r.videos.some((v) => v.opened) ? <span className="mut">Not opened</span> : "—"}</td>
              <td className={`nowrap ${r.overdue ? "red" : ""}`}>{r.priority && r.status === "open" && <Icon n="fire" s="s" />} {dueText(r, now)}</td>
              <td>{r.status === "closed" ? <Pill tone="mint">Closed</Pill> : r.escalated ? <Pill tone="rose">Escalated</Pill> : r.startedAt ? <Pill tone="sky">Started</Pill> : <Pill tone="slate">New</Pill>}</td>
              {showOwner && <td>{r.ownerName ?? <span className="mut">Unassigned</span>}</td>}
              <td><Contact r={r} onStart={() => start(r)} onMeet={() => setMeetFor(r.id)} /></td>
              <td><button className="btn sm" onClick={() => setOpenId(r.id)}>{r.status === "open" ? "Open" : "View"}</button></td>
            </tr>)}
            {!list.length && <tr><td colSpan={showOwner ? 9 : 8}><div className="empty">{rows.length ? "Nothing here right now." : "No demo follow-ups yet. Each demo video send opens one here for the lead's owner."}</div></td></tr>}
          </tbody>
        </table>
      </div>
      <div className="foot">A follow-up counts as started once you call, message or save it, or work the lead in the CRM. Not started within {data.rules.escalationHours} h, it escalates to the Sales Manager.</div>
    </div>

    {learning && <LearningCard list={learning} onRemind={(a) => setRemind([{ ambassadorId: a.id, name: a.name, videoIds: [] }])} onOpen={() => ctx.go({ module: "lms", page: "learning-tracker" })} />}

    <Tiles items={[
      { label: "Demo leads this month", value: data.stats.demoLeads, sub: `from ${data.stats.fromAmbassadors} Ambassador${data.stats.fromAmbassadors === 1 ? "" : "s"}`, tone: "white", icon: "users" },
      { label: `Followed up within ${data.rules.escalationHours} h`, value: data.stats.within == null ? "—" : `${data.stats.within}%`, sub: data.stats.withinOf ? `of ${data.stats.withinOf} due so far` : "nothing due yet", tone: "white", icon: "clock" },
      { label: "Demo to meeting", value: data.stats.meetingPct == null ? "—" : `${data.stats.meetingPct}%`, sub: `${data.stats.meetings} meeting${data.stats.meetings === 1 ? "" : "s"}`, tone: "white", icon: "cal" },
    ]} />

    {current && <FollowUpWin row={current} onClose={() => setOpenId(null)} onSaved={reload} onStart={() => start(current)} />}
    {remind && <RemindWin targets={remind} onClose={() => setRemind(null)} onSent={reload} />}
    {meetFor && <MeetWin followUpId={meetFor} onClose={() => setMeetFor(null)} onCreated={() => { start(rows.find((x) => x.id === meetFor)!); }} />}
  </>;
}

/* ---------- contact icons (same order as the Leads master: phone, WhatsApp, email) ---------- */
function Contact({ r, onStart, onMeet }: { r: FollowUpRow; onStart: () => void; onMeet?: () => void }) {
  const toast = useToast();
  if (r.kind === "coaching") return <span className="cact">
    {r.ambassadorPhone ? <><a href={`tel:${r.ambassadorPhone}`} onClick={onStart} title="Call the Ambassador"><Icon n="phone" /></a><a href={waUrl(r.ambassadorPhone, "")} target="_blank" rel="noopener noreferrer" onClick={onStart} title="WhatsApp"><Icon n="wa" /></a></> : <span className="mut">No number</span>}
  </span>;
  if (r.blocked) return <span className="cact off" title={`${r.blocked} — contact is switched off`}><Icon n="phone" /><Icon n="wa" /><Icon n="mail" /></span>;
  const call = () => {
    onStart();
    if (r.leadId && r.assignmentId) dialLead(r.leadId, r.assignmentId, r.phone).then((res) => toast(res.message));
    else window.location.href = `tel:${r.phone}`;
  };
  return <span className="cact">
    {r.phone && <a href="#" onClick={(e) => { e.preventDefault(); call(); }} title="Call via Altus Contacts"><Icon n="phone" /></a>}
    {r.phone && <a href={waUrl(r.phone, "")} target="_blank" rel="noopener noreferrer" onClick={onStart} title="WhatsApp"><Icon n="wa" /></a>}
    {r.email && <a href={`mailto:${r.email}`} onClick={onStart} title={r.email}><Icon n="mail" /></a>}
    {onMeet && r.status === "open" && r.leadId && r.assignmentId && (r.kind === "demo" || r.kind === "retry") && <a href="#" onClick={(e) => { e.preventDefault(); onMeet(); }} title="Google Meet"><Icon n="video" /></a>}
  </span>;
}

/* ---------- R1 · My Ambassadors · learning ---------- */
function LearningCard({ list, onRemind, onOpen }: { list: AmbSummary[]; onRemind: (a: AmbSummary) => void; onOpen: () => void }) {
  const rows = [...list].sort((a, b) => b.maxDelay - a.maxDelay || a.progress - b.progress).slice(0, 8);
  return <div className="card">
    <div className="card-h"><h3>My Ambassadors · learning</h3><span style={{ flex: 1 }} /><button className="btn sm" onClick={onOpen}>Open tracker</button></div>
    <div className="lms-scroll">
      <table className="lt">
        <thead><tr><th>Ambassador</th><th>Progress</th><th>FAQ</th><th>Avg delay</th><th /></tr></thead>
        <tbody>
          {rows.map((a) => <tr key={a.id}>
            <td><b>{a.name}</b></td>
            <td><span className="lms-mbar" title={`${a.watched} of ${a.total} videos`}><i style={{ width: `${a.progress}%` }} /></span> {a.progress}%</td>
            <td>{a.faqAvg == null ? "—" : `${a.faqAvg}%`}</td>
            <td>{a.done ? <Pill tone="mint">Done</Pill> : <span className={`lms-delay d${a.avgDelay <= 0 ? 0 : a.avgDelay <= 3 ? 1 : 2}`}>{a.avgDelay} d</span>}</td>
            <td>{a.delayed > 0 && <button className="btn sm" onClick={() => onRemind(a)}>Remind</button>}</td>
          </tr>)}
          {!rows.length && <tr><td colSpan={5}><div className="empty">No Ambassadors are linked to you yet.</div></td></tr>}
        </tbody>
      </table>
    </div>
  </div>;
}

/* ---------- R4 · one follow-up ---------- */
const inputOf = (r: FollowUpRow): FollowUpInput => ({
  ambDone: r.ambDone, ambNote: r.ambNote, ambReason: r.ambReason, prospectDone: r.prospectDone, prospectNote: r.prospectNote, prospectReason: r.prospectReason,
  resolutionId: r.savedResolutionId, stageId: r.savedStageId ?? r.stageId, nextStep: r.nextStep, nextAt: r.nextAt, conversionAmount: "", tellAmbassador: r.tellAmbassador || (!!r.ambassadorId && r.status === "open" && !r.ambNote && !r.ambDone), closeNote: r.closeNote,
});

function FollowUpWin({ row, onClose, onSaved, onStart }: { row: FollowUpRow; onClose: () => void; onSaved: () => void; onStart: () => void }) {
  const ctx = useCrm(); const toast = useToast();
  const [i, setI] = useState<FollowUpInput>(() => inputOf(row));
  const [busy, setBusy] = useState(false); const [issues, setIssues] = useState<string[]>([]);
  const [done, setDone] = useState<CloseResult | null>(null);
  const [meet, setMeet] = useState<{ at: string | null } | null>(null); const [meets, setMeets] = useState(0);
  const set = (p: Partial<FollowUpInput>) => { setI((x) => ({ ...x, ...p })); setIssues([]); };
  const product = ctx.ws.products.find((p) => p.id === row.productId);
  const resolutions = ctx.ws.resolutions.filter((r) => !product?.resolutionIds.length || product.resolutionIds.includes(r.id));
  const stages = product?.stages ?? [];
  const resName = resolutions.find((r) => r.id === i.resolutionId)?.name ?? null;
  const open = row.status === "open";
  const amb = row.ambassadorName?.split(" ")[0] ?? "the Ambassador";
  const pickNext = (n: FuNext | null) => {
    const p: Partial<FollowUpInput> = { nextStep: n };
    const want = n === "not_interested" ? "not interested" : n === "dnd" ? "dnd" : null;
    if (want) { const r = resolutions.find((x) => norm(x.name) === want); if (r) p.resolutionId = r.id; p.nextAt = null; }
    const meeting = n === "meeting" ? resolutions.find((x) => ["meeting scheduled", "demo scheduled"].includes(norm(x.name))) : null;
    if (meeting && !i.resolutionId) p.resolutionId = meeting.id;
    set(p);
  };
  const save = async () => {
    setBusy(true); const r = await lmsSaveFollowUp(row.id, i); setBusy(false);
    toast(r.message); if (r.ok) onSaved();
  };
  const close = async () => {
    const found = closeIssues(row, i, resName);
    if (found.length) { setIssues(found); return; }
    setBusy(true); const r = await lmsCloseFollowUp(row.id, i); setBusy(false);
    if (!r.ok || !r.data) { setIssues([r.message]); return; }
    setDone(r.data); onSaved();
  };
  const step = FU_NEXT.find((n) => n.v === i.nextStep);
  const needDate = step?.date === "required" || (!!resName && resolutionRequiresFollowUp(resName));

  if (done) return <Win small title="Follow-up closed" onClose={onClose}><div className="win-b lms">
    <div className="lms-check ok"><Icon n="check" s="s" />{done.message}</div>
    {done.tell && <p className="mut" style={{ margin: "10px 0 6px" }}>Tell {amb} what happened:</p>}
    {done.tell && <pre className="lms-msg">{done.tell.text}</pre>}
    <div className="lms-row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} />
      {done.tell && <a className="btn red" href={waUrl(done.tell.phone, done.tell.text)} target="_blank" rel="noopener noreferrer"><Icon n="wa" s="s" />Tell {amb} on WhatsApp</a>}
      <button className="btn" onClick={onClose}>Done</button>
    </div>
  </div></Win>;

  if (row.kind === "action") return <Win small title="Action point" onClose={onClose}><div className="win-b lms">
    <div className="lms-row lms-fuhead"><Pill tone="peach">From a Meet</Pill><span className="mut">Due {fdt(row.dueAt)}{row.ownerName ? ` · ${row.ownerName}` : ""}</span></div>
    <p style={{ margin: "8px 0", fontWeight: 600 }}>{row.title.replace(/^Action: /, "")}</p>
    {row.leadId && <div className="lms-row" style={{ marginBottom: 8 }}><button className="lnk" onClick={() => openLeadById(ctx, row.leadId!)}>{row.prospect}{row.leadNo ? ` · Lead ${row.leadNo}` : ""}</button><Contact r={row} onStart={onStart} /></div>}
    <label className="lms-f">Note (optional)<textarea className="lms-in" rows={3} disabled={!open} value={i.closeNote} onChange={(e) => set({ closeNote: e.target.value })} placeholder="What was done" /></label>
    {issues.length > 0 && <div className="lms-issues">{issues.map((x) => <div key={x}>{x}</div>)}</div>}
    {open ? <div className="lms-row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy} onClick={() => void close()}><Icon n="check" s="s" />{busy ? "Saving…" : "Mark done"}</button>
    </div> : <div className="mut" style={{ marginTop: 10 }}>Done {fdt(row.closedAt)} by {row.closedByName}.{row.closeNote ? ` ${row.closeNote}` : ""}</div>}
  </div></Win>;

  if (row.kind === "coaching") return <Win title={row.title} onClose={onClose}><div className="win-b lms">
    <div className="lms-fuw">
      <div className="lms-col">
        <div className="lms-fus"><div className="hd"><span className="n">1</span>Go through the FAQ with {amb}</div>
          <div className="lms-row"><b>{row.ambassadorName}</b>{row.ambassadorPhone && <span className="cact"><a href={`tel:${row.ambassadorPhone}`} onClick={onStart}><Icon n="phone" /></a><a href={waUrl(row.ambassadorPhone, "")} target="_blank" rel="noopener noreferrer" onClick={onStart}><Icon n="wa" /></a></span>}</div>
          <label className="lms-f">What did you go through with him?<textarea className="lms-in" rows={4} disabled={!open} value={i.closeNote} onChange={(e) => set({ closeNote: e.target.value })} placeholder="Which answers you explained, what he will rewatch…" /></label>
        </div>
      </div>
      <div className="lms-col lms-fuside">
        <div className="card"><div className="card-h"><h3>{row.videoTitle ?? "Video"}</h3></div><div className="card-b">
          {row.scorePct != null && <div className="mut" style={{ marginBottom: 6 }}>Scored {row.scorePct}%</div>}
          {row.wrong.length ? row.wrong.map((w, k) => <div key={k} className="lms-wrong"><b>{w.question}</b><div><Icon n="x" s="s" /> {w.picked.join(", ") || "No answer"}</div><div className="ok"><Icon n="check" s="s" /> {w.right.join(", ")}</div></div>) : <div className="mut">No wrong answers attached.</div>}
        </div></div>
      </div>
    </div>
    {issues.length > 0 && <div className="lms-issues">{issues.map((x) => <div key={x}>{x}</div>)}</div>}
    {open ? <div className="lms-row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} />
      <button className="btn" disabled={busy} onClick={() => void save()}>Save draft</button>
      <button className="btn red" disabled={busy} onClick={() => void close()}>Close follow-up</button>
    </div> : <div className="mut" style={{ marginTop: 10 }}>Closed {fdt(row.closedAt)} by {row.closedByName}.</div>}
  </div></Win>;

  return <Win title={row.title} onClose={onClose}><div className="win-b lms">
    <div className="lms-row lms-fuhead">
      <Pill tone={row.kind === "retry" ? "butter" : "sky"}>{row.kind === "retry" ? "Retry" : "Demo follow up"}</Pill>
      {row.priority && <Pill tone="rose">Priority · call requested</Pill>}
      {row.blocked && <Pill tone="rose">{row.blocked}</Pill>}
      <span className="mut">Created {fdt(row.createdAt)} · Due {fdt(row.dueAt)}{row.leadNo ? ` · Lead ${row.leadNo}` : ""}{row.ownerName ? ` · ${row.ownerName}` : ""}</span>
    </div>
    <p className="mut" style={{ margin: "6px 0 10px" }}>Did he watch them? What does he think? How do we take this forward?</p>
    <div className="lms-fuw">
      <div className="lms-col">
        {row.ambassadorId && <div className={`lms-fus ${i.ambDone ? "done" : ""}`}>
          <div className="hd"><span className="n">1</span>Call the Ambassador</div>
          <div className="lms-row"><b>{row.ambassadorName}</b>{row.ambassadorPhone ? <span className="cact"><a href={`tel:${row.ambassadorPhone}`} onClick={onStart} title="Call"><Icon n="phone" /></a><a href={waUrl(row.ambassadorPhone, "")} target="_blank" rel="noopener noreferrer" onClick={onStart} title="WhatsApp"><Icon n="wa" /></a></span> : <span className="mut">No mobile on his profile</span>}</div>
          <label className="lms-f">What did {amb} say?<textarea className="lms-in" rows={2} disabled={!open} value={i.ambNote} onChange={(e) => set({ ambNote: e.target.value })} /></label>
          <Done on={i.ambDone} reason={i.ambReason} disabled={!open} onDone={(v) => set({ ambDone: v, ...(v ? { ambReason: "" } : {}) })} onReason={(v) => set({ ambReason: v, ambDone: false })} />
        </div>}
        <div className={`lms-fus ${i.prospectDone ? "done" : ""}`}>
          <div className="hd"><span className="n">{row.ambassadorId ? 2 : 1}</span>Call the prospect</div>
          <div className="lms-row"><b>{row.prospect}</b><Contact r={row} onStart={onStart} /></div>
          <div className="lms-two">
            <label className="lms-f">Call resolution<select className="lms-in" disabled={!open} value={i.resolutionId ?? ""} onChange={(e) => set({ resolutionId: e.target.value || null })}>
              <option value="">Choose resolution…</option>{resolutions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
            {resName && resolutionRequiresConversionAmount(resName) && <label className="lms-f">Conversion amount<input className="lms-in" inputMode="decimal" disabled={!open} value={i.conversionAmount} onChange={(e) => set({ conversionAmount: e.target.value })} /></label>}
          </div>
          <label className="lms-f">Notes<textarea className="lms-in" rows={2} disabled={!open} value={i.prospectNote} onChange={(e) => set({ prospectNote: e.target.value })} placeholder={resName && resolutionRequiresCancellationNote(resName) ? "Why was it cancelled?" : "What did he say?"} /></label>
          <Done on={i.prospectDone} reason={i.prospectReason} disabled={!open} onDone={(v) => set({ prospectDone: v, ...(v ? { prospectReason: "" } : {}) })} onReason={(v) => set({ prospectReason: v, prospectDone: false })} />
        </div>
        <div className="lms-fus">
          <div className="hd"><span className="n">{row.ambassadorId ? 3 : 2}</span>Next step</div>
          <div className="lms-chips">{FU_NEXT.map((n) => <button key={n.v} type="button" disabled={!open} className={`chip ${i.nextStep === n.v ? "on" : ""}`} onClick={() => pickNext(i.nextStep === n.v ? null : n.v)}>{n.l}</button>)}</div>
          <div className="lms-two">
            {(needDate || step?.date === "optional") && <label className="lms-f">{i.nextStep === "meeting" ? "Meet date and time" : "Next follow-up"}{needDate ? "" : " (optional)"}<input type="datetime-local" className="lms-in" disabled={!open} value={toLocal(i.nextAt)} onChange={(e) => set({ nextAt: fromLocal(e.target.value) })} /></label>}
            {stages.length > 0 && <label className="lms-f">Move stage to<select className="lms-in" disabled={!open} value={i.stageId ?? ""} onChange={(e) => set({ stageId: e.target.value || null })}>{stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
          </div>
          {i.nextStep === "more_videos" && <div className="mut" style={{ fontSize: 12 }}>Send them from Demo videos after closing; they join this lead.</div>}
          {i.nextStep === "meeting" && open && row.leadId && row.assignmentId && !row.blocked && <div className="lms-row"><button type="button" className="btn sm" onClick={() => setMeet({ at: i.nextAt })}><Icon n="video" s="s" />{i.nextAt ? "Create Meet for this time" : "Create Google Meet"}</button><span className="mut" style={{ fontSize: 12 }}>Sends the invite and sets the lead to Meeting Scheduled.</span></div>}
          {row.ambassadorId && <label className="lms-row" style={{ gap: 6 }}><input type="checkbox" disabled={!open || !row.ambassadorPhone} checked={i.tellAmbassador && !!row.ambassadorPhone} onChange={(e) => set({ tellAmbassador: e.target.checked })} /> Tell {amb} on WhatsApp when I close this</label>}
        </div>
      </div>
      <div className="lms-col lms-fuside">
        <div className="card"><div className="card-h"><h3>Context</h3></div><div className="card-b lms-kv" style={{ marginTop: 0 }}>
          <span>Videos</span><div>{row.videos.length ? row.videos.map((v) => `${v.code} ${v.opened ? `${v.watchPct}%` : "(not opened)"}`).join(", ") : "—"}</div>
          <span>Feedback</span><div style={{ whiteSpace: "pre-line" }}>{row.feedback ? feedbackHover(row.feedback) || feedbackText(row.feedback) : "None yet"}</div>
          <span>Lead stage</span><div>{row.stage ?? "—"}</div>
          <span>Last resolution</span><div>{row.resolution ?? "Not called"}</div>
          {row.company && <><span>Company</span><div>{row.company}</div></>}
          {row.leadId && <><span>Lead</span><div><button className="lnk" onClick={() => openLeadById(ctx, row.leadId!)}>Open lead {row.leadNo}</button></div></>}
        </div></div>
        {row.leadId && <MeetsCard leadId={row.leadId} version={meets} onNew={open && row.assignmentId && !row.blocked ? () => setMeet({ at: null }) : undefined} />}
        <div className="card"><div className="card-h"><h3>Closing rules</h3></div><div className="card-b mut" style={{ fontSize: 12.5 }}>
          <div>{row.ambassadorId ? "Both calls" : "The call"} marked done, or a reason given (unreachable, wrong number).</div>
          <div>A call resolution is required; it is saved on the lead like any call.</div>
          <div>Prospect not reached: a retry follow-up is opened.</div>
          <div>Not interested or DND stops demo follow-ups to him.</div>
        </div></div>
      </div>
    </div>
    {issues.length > 0 && <div className="lms-issues">{issues.map((x) => <div key={x}>{x}</div>)}</div>}
    {open ? <div className="lms-row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} />
      <button className="btn" disabled={busy} onClick={() => void save()}>Save draft</button>
      <button className="btn red" disabled={busy} onClick={() => void close()}>{busy ? "Saving…" : "Close follow-up"}</button>
    </div> : <div className="mut" style={{ marginTop: 10 }}>Closed {fdt(row.closedAt)} by {row.closedByName}{row.nextStep ? ` · next step: ${FU_NEXT_LABEL[row.nextStep]}` : ""}{row.closeNote ? ` · ${row.closeNote}` : ""}</div>}
    {meet && <MeetWin followUpId={row.id} startAt={meet.at} onClose={() => setMeet(null)} onCreated={() => { setMeets((n) => n + 1); onStart(); onSaved(); }} />}
  </div></Win>;
}

/** "Done" for a call, or the reason it could not happen. */
function Done({ on, reason, disabled, onDone, onReason }: { on: boolean; reason: string; disabled: boolean; onDone: (v: boolean) => void; onReason: (v: string) => void }) {
  return <div className="lms-row lms-done">
    <button type="button" className={`btn sm ${on ? "ok" : ""}`} disabled={disabled} onClick={() => onDone(!on)}><Icon n="check" s="s" />{on ? "Done" : "Mark done"}</button>
    <span className="mut">or</span>
    <select className="lms-in" disabled={disabled} value={reason} onChange={(e) => onReason(e.target.value)}>
      <option value="">Could not reach…</option>{UNREACHABLE.map((u) => <option key={u} value={u}>{u}</option>)}
    </select>
  </div>;
}
