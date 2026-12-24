"use client";
// Google Meet from the LMS (phase 9 · screen R5 · workflow F10).
// MeetWin: create an instant or scheduled Meet for a lead (the CRM's own Meet action makes it and sends the
// calendar invite), invite the Ambassador / Sales Manager, then send the link on WhatsApp or email.
// MeetsPage ("Meets and transcripts"): every Meet in the viewer's scope with its transcript status.
// MeetDetailWin: fetch the transcript from Google, read it (each open is logged), write or draft the
// summary and action points (they become Demo follow-ups), and save it on the lead's timeline.
// The server (app/lib/lms/meet.ts) checks every rule again.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  lmsCreateMeet, lmsDraftSummary, lmsFetchTranscript, lmsMeet, lmsMeets, lmsOpenTranscript, lmsPrepareMeet, lmsRefreshMeets, lmsSaveMeetSummary,
} from "@/app/crm/lms-actions";
import { DEFAULT_INVITE, MAX_ACTIONS, TRANSCRIPT_LABEL, istLocal, type MeetAction, type MeetCreated, type MeetDetail, type MeetPrep, type MeetRow, type MeetsView, type TranscriptStatus } from "@/app/lib/lms/meet-types";
import { waUrl } from "@/app/lib/lms/sharing-types";
import { useCrm } from "../context";
import { Icon, Pill, Tiles, Win, fdt, useToast } from "../ui";
import { PageHead, downloadCsv, useHandoff } from "./parts";
import { NotSetUp, openLeadById } from "./share-parts";

const MIN = 60_000;
const STAFF = ["admin", "sales_manager", "sales_executive", "consultant"];
const first = (n: string) => n.trim().split(/\s+/)[0] || n;
const TONE: Record<TranscriptStatus, "sky" | "butter" | "mint" | "slate" | "lav"> = { upcoming: "sky", pending: "butter", saved: "mint", none: "slate", manual: "lav" };
const ended = (r: MeetRow, now: number) => !!r.endedAt || new Date(r.startTime).getTime() + r.durationMin * MIN < now;
const notReadyText = "Run supabase/migrations/20261225_lms_meet.sql in the Supabase SQL Editor, then refresh.";
const toLocalInput = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * MIN).toISOString().slice(0, 16); };
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : "");
const length = (r: MeetRow) => {
  if (r.startedAt && r.endedAt) return `${Math.max(1, Math.round((new Date(r.endedAt).getTime() - new Date(r.startedAt).getTime()) / MIN))} min`;
  return `${r.durationMin} min planned`;
};

export function TranscriptPill({ s }: { s: TranscriptStatus }) { return <Pill tone={TONE[s]}>{TRANSCRIPT_LABEL[s]}</Pill>; }

/* ---------- R5 · the Meet window ---------- */
export function MeetWin({ followUpId, leadId, startAt, onClose, onCreated }: { followUpId?: string | null; leadId?: string | null; startAt?: string | null; onClose: () => void; onCreated?: () => void }) {
  const toast = useToast();
  const [prep, setPrep] = useState<MeetPrep | null>(null); const [err, setErr] = useState<string | null>(null);
  const [when, setWhen] = useState<"now" | "schedule">(startAt ? "schedule" : "now");
  const [start, setStart] = useState(() => (startAt ? toLocalInput(startAt) : ""));
  const [duration, setDuration] = useState(30); const [topic, setTopic] = useState("");
  const [amb, setAmb] = useState(true); const [mgr, setMgr] = useState(false); const [extra, setExtra] = useState(""); const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false); const [done, setDone] = useState<MeetCreated | null>(null);
  useEffect(() => {
    let live = true;
    lmsPrepareMeet({ followUpId: followUpId ?? null, leadId: leadId ?? null }).then((r) => {
      if (!live) return;
      if (!r.ok || !r.data) { setErr(r.message ?? (r.ready ? "The Meet window could not be opened." : notReadyText)); return; }
      const p = r.data; setPrep(p); setTopic(p.topic); setDuration(p.minutes); setAmb(!!p.ambassador?.email);
      setMsg((p.templates.whatsapp || DEFAULT_INVITE).replace(/\{\{\s*prospect\s*\}\}/gi, first(p.prospect)).replace(/\{\{\s*owner\s*\}\}/gi, first(p.sender)));
    });
    return () => { live = false; };
  }, [followUpId, leadId]);

  const create = async () => {
    if (!prep) return;
    if (when === "schedule" && !start) { toast("Pick the date and time of the Meet."); return; }
    setBusy(true);
    const r = await lmsCreateMeet({
      leadId: prep.leadId, assignmentId: prep.assignmentId, followUpId: prep.followUpId, when,
      // the server expects India time ("YYYY-MM-DDTHH:mm"); the picker is in the browser's time zone
      startLocal: when === "schedule" ? istLocal(new Date(fromLocalInput(start))) : "", duration, topic,
      inviteAmbassador: amb, inviteManager: mgr, extraEmails: extra, message: msg,
    });
    setBusy(false);
    if (!r.ok || !r.data) { toast(r.message); return; }
    setDone(r.data); onCreated?.();
  };
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); toast("Copied."); } catch { toast("Copy did not work — select the text and copy it."); } };

  if (err) return <Win small title="Create Google Meet" onClose={onClose}><div className="win-b lms"><div className="empty">{err}</div></div></Win>;
  if (!prep) return <Win small title="Create Google Meet" onClose={onClose}><div className="win-b lms"><div className="empty">Loading…</div></div></Win>;
  if (done) return <Win small title="Google Meet ready" onClose={onClose}><div className="win-b lms">
    <div className="lms-check ok"><Icon n="check" s="s" />{done.notice || "Google Meet created."}</div>
    <div className="lms-row" style={{ margin: "10px 0" }}><Icon n="video" s="s" /><a className="lnk" href={done.meetUrl} target="_blank" rel="noopener noreferrer">{done.meetUrl}</a></div>
    <p className="mut" style={{ margin: "0 0 6px" }}>Send {first(prep.prospect)} the link:</p>
    <pre className="lms-msg">{done.text}</pre>
    <div className="lms-row" style={{ marginTop: 10 }}>
      {done.phone && <a className="btn red" href={waUrl(done.phone, done.text)} target="_blank" rel="noopener noreferrer"><Icon n="wa" s="s" />WhatsApp</a>}
      {done.email && <a className="btn" href={`mailto:${done.email}?subject=${encodeURIComponent(done.subject)}&body=${encodeURIComponent(done.text)}`}><Icon n="mail" s="s" />Email</a>}
      <button className="btn" onClick={() => void copy(done.text)}>Copy</button>
      <span style={{ flex: 1 }} />
      <a className="btn" href={done.meetUrl} target="_blank" rel="noopener noreferrer">Join now</a>
      <button className="btn" onClick={onClose}>Done</button>
    </div>
    {done.email && <div className="mut" style={{ fontSize: 12, marginTop: 8 }}>A Google Calendar invite was also sent to {done.email}.</div>}
  </div></Win>;

  return <Win small title={`Google Meet · ${prep.prospect}`} onClose={onClose}><div className="win-b lms">
    <div className="lms-chips" style={{ marginBottom: 10 }}>
      <button type="button" className={`chip ${when === "now" ? "on" : ""}`} onClick={() => setWhen("now")}>Now</button>
      <button type="button" className={`chip ${when === "schedule" ? "on" : ""}`} onClick={() => setWhen("schedule")}>Schedule</button>
    </div>
    <div className="lms-two">
      {when === "schedule" && <label className="lms-f">Date and time<input type="datetime-local" className="lms-in" value={start} onChange={(e) => setStart(e.target.value)} /></label>}
      <label className="lms-f">Length (minutes)<input type="number" min={5} max={480} className="lms-in" value={duration} onChange={(e) => setDuration(Number(e.target.value) || 0)} /></label>
    </div>
    <label className="lms-f" style={{ marginTop: 8 }}>Topic<input className="lms-in" maxLength={200} value={topic} onChange={(e) => setTopic(e.target.value)} /></label>
    <div className="lms-fus" style={{ marginTop: 10 }}>
      <div className="hd">Invite</div>
      <div className="lms-row"><Icon n="user" s="s" /><b>{prep.prospect}</b><span className="mut">{prep.email ? `calendar invite to ${prep.email}` : prep.phone ? "no email — send the link on WhatsApp" : "no email or mobile"}</span></div>
      <label className="lms-row" style={{ gap: 6 }}><input type="checkbox" disabled={!prep.ambassador?.email} checked={amb && !!prep.ambassador?.email} onChange={(e) => setAmb(e.target.checked)} />
        Ambassador {prep.ambassador ? <b>{prep.ambassador.name}</b> : <span className="mut">— none on this lead</span>}{prep.ambassador && !prep.ambassador.email && <span className="mut">(no email)</span>}</label>
      <label className="lms-row" style={{ gap: 6 }}><input type="checkbox" disabled={!prep.manager?.email} checked={mgr && !!prep.manager?.email} onChange={(e) => setMgr(e.target.checked)} />
        Sales Manager {prep.manager ? <b>{prep.manager.name}</b> : <span className="mut">— not linked</span>}</label>
      <label className="lms-f">Other emails (optional)<input className="lms-in" value={extra} onChange={(e) => setExtra(e.target.value)} placeholder="name@company.com, …" /></label>
    </div>
    <label className="lms-f" style={{ marginTop: 8 }}>Message to {first(prep.prospect)}<textarea className="lms-in lms-sum" rows={4} maxLength={2000} value={msg} onChange={(e) => setMsg(e.target.value)} /></label>
    <div className="mut" style={{ fontSize: 12, marginTop: 4 }}>{"{{meet_link}}"} becomes the Meet link{when === "schedule" ? " and {{time}} the date and time" : ""}. The message always says the call is transcribed.</div>
    <div className="lms-row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy || (!prep.email && !prep.phone)} onClick={() => void create()}><Icon n="video" s="s" />{busy ? "Creating…" : when === "now" ? "Create Meet now" : "Schedule Meet"}</button>
    </div>
  </div></Win>;
}

/* ---------- background refresh: finished Meets still waiting for their transcript ---------- */
function useRefresh(view: MeetsView | null, reload: () => void) {
  const done = useRef(false);
  useEffect(() => {
    if (!view || done.current) return;
    done.current = true;
    const now = Date.now();
    const ids = view.rows.filter((r) => r.status === "pending" && ended(r, now)).map((r) => r.meetingId).slice(0, 4);
    if (ids.length) void lmsRefreshMeets(ids).then((r) => { if (r.changed) reload(); });
  }, [view, reload]);
}

/* ---------- Meets and transcripts ---------- */
type Tab = "all" | "pending" | "saved" | "upcoming" | "nosummary";
export function MeetsPage() {
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsMeets>> | null>(null);
  const load = useCallback(() => { lmsMeets().then(setView); }, []);
  useEffect(() => { let live = true; lmsMeets().then((v) => { if (live) setView(v); }); return () => { live = false; }; }, []);
  useRefresh(view?.data ?? null, load);
  if (!view) return <div className="card grow"><div className="empty">Loading Meets…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Meets could not be loaded."}</div></div>;
  if (!view.ready || !view.data) return <NotSetUp message={view.message ?? notReadyText} title="Meets and transcripts are not set up yet" />;
  return <Meets data={view.data} reload={load} />;
}

function Meets({ data, reload }: { data: MeetsView; reload: () => void }) {
  const ctx = useCrm();
  const hand = useHandoff("meets");
  const [now] = useState(() => Date.now());
  const [tab, setTab] = useState<Tab>(() => (["all", "pending", "saved", "upcoming", "nosummary"].includes(hand.tab) ? (hand.tab as Tab) : "all"));
  const [q, setQ] = useState(hand.q ?? ""); const [openId, setOpenId] = useState<string | null>(null);
  const is: Record<Tab, (r: MeetRow) => boolean> = {
    all: () => true,
    upcoming: (r) => r.status === "upcoming",
    pending: (r) => r.status === "pending",
    saved: (r) => r.status === "saved" || r.status === "manual",
    nosummary: (r) => r.status !== "upcoming" && !r.hasSummary,
  };
  const needle = q.trim().toLowerCase();
  const list = data.rows.filter(is[tab]).filter((r) => !needle || [r.prospect, r.leadNo, r.topic, r.hostName, r.ownerName ?? "", ...r.attendees].join(" ").toLowerCase().includes(needle));
  const showOwner = data.scope !== "owned";
  const exportCsv = () => downloadCsv("meets", ["Prospect", "Lead no", "Topic", "Start", "Length", "Host", "Owner", "Transcript", "Attendees", "Summary saved", "Action points", "Transcript opens"],
    list.map((r) => [r.prospect, r.leadNo, r.topic, fdt(r.startTime), length(r), r.hostName, r.ownerName ?? "", TRANSCRIPT_LABEL[r.status], r.attendees.join(", "), r.savedAt ? fdt(r.savedAt) : "", r.actions, r.views]));
  return <>
    <PageHead title="Meets and transcripts" sub={`${data.scope === "full" ? "Everyone's" : data.scope === "team" ? "Your team's" : "Your"} Google Meets with prospects · last 6 months`}>
      <button className="btn" onClick={exportCsv} disabled={!list.length}><Icon n="download" s="s" />Export</button>
    </PageHead>
    <Tiles items={[
      { label: "Upcoming", value: data.rows.filter(is.upcoming).length, sub: "scheduled Meets", tone: "white", icon: "cal", onClick: () => setTab("upcoming") },
      { label: "Transcript pending", value: data.rows.filter(is.pending).length, sub: "Google takes up to an hour", tone: "white", icon: "clock", onClick: () => setTab("pending") },
      { label: "Summary not saved", value: data.rows.filter(is.nosummary).length, sub: "after the call", tone: data.rows.some(is.nosummary) ? "peach" : "white", icon: "note", onClick: () => setTab("nosummary") },
      { label: "Saved", value: data.rows.filter(is.saved).length, sub: "transcript or minutes", tone: "white", icon: "check", onClick: () => setTab("saved") },
    ]} />
    <div className="card">
      <div className="tabs">
        {([["all", "All"], ["upcoming", "Upcoming"], ["pending", "Transcript pending"], ["nosummary", "Summary not saved"], ["saved", "Saved"]] as [Tab, string][]).map(([k, l]) =>
          <button key={k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l} <span className="lms-cnt">{data.rows.filter(is[k]).length}</span></button>)}
        <span style={{ flex: 1 }} />
        <div className="lms-search"><Icon n="search" s="s" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search prospect, topic, attendee…" /></div>
      </div>
      <div className="lms-scroll">
        <table className="lt">
          <thead><tr><th>Prospect</th><th>When</th><th>Length</th><th>Host</th>{showOwner && <th>Owner</th>}<th>Transcript</th><th>Summary</th><th /></tr></thead>
          <tbody>
            {list.map((r) => <tr key={r.meetingId}>
              <td><button className="lnk" onClick={() => openLeadById(ctx, r.leadId)}>{r.prospect}</button><div className="h">{[r.leadNo, r.topic].filter(Boolean).join(" · ")}</div></td>
              <td className="nowrap">{fdt(r.startedAt ?? r.startTime)}</td>
              <td className="nowrap">{length(r)}{r.attendees.length > 0 && <div className="h" title={r.attendees.join(", ")}>{r.attendees.length} joined</div>}</td>
              <td>{r.hostName}</td>
              {showOwner && <td>{r.ownerName ?? <span className="mut">—</span>}</td>}
              <td><TranscriptPill s={r.status} />{r.views > 0 && <div className="h">opened {r.views}×</div>}</td>
              <td>{r.hasSummary ? <>Saved{r.actions > 0 && <div className="h">{r.actions} action point{r.actions === 1 ? "" : "s"}</div>}</> : r.status === "upcoming" ? "—" : <span className="red">Not saved</span>}</td>
              <td className="nowrap">
                {r.status === "upcoming" && !ended(r, now) && <a className="btn sm" href={r.meetUrl} target="_blank" rel="noopener noreferrer">Join</a>}{" "}
                <button className="btn sm" onClick={() => setOpenId(r.meetingId)}>Open</button>
              </td>
            </tr>)}
            {!list.length && <tr><td colSpan={showOwner ? 8 : 7}><div className="empty">{data.rows.length ? "Nothing here right now." : "No Google Meets yet. Create one from a demo follow-up or a lead."}</div></td></tr>}
          </tbody>
        </table>
      </div>
      <div className="foot">Transcripts come from Google Meet after the call (usually within an hour). Each time someone opens a transcript it is logged with who and when.</div>
    </div>
    {openId && <MeetDetailWin meetingId={openId} aiReady={data.aiReady} onClose={() => setOpenId(null)} onSaved={reload} />}
  </>;
}

/* ---------- a lead's Meets (follow-up window side column) ---------- */
export function MeetsCard({ leadId, onNew, version }: { leadId: string; onNew?: () => void; version?: number }) {
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsMeets>> | null>(null);
  const [tick, setTick] = useState(0); const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => { let live = true; lmsMeets(leadId).then((v) => { if (live) setView(v); }); return () => { live = false; }; }, [leadId, tick, version]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  useRefresh(view?.data ?? null, reload);
  const rows = view?.data?.rows ?? [];
  return <div className="card"><div className="card-h"><h3>Meets</h3><span style={{ flex: 1 }} />{onNew && <button className="btn sm" onClick={onNew}><Icon n="video" s="s" />New</button>}</div><div className="card-b">
    {!view ? <div className="mut">Loading…</div> : !view.ok || !view.ready ? <div className="mut" style={{ fontSize: 12 }}>{view.message ?? notReadyText}</div>
      : rows.length ? rows.slice(0, 5).map((r) => <div key={r.meetingId} className="lms-row" style={{ justifyContent: "space-between", padding: "4px 0" }}>
        <span>{fdt(r.startedAt ?? r.startTime)}<span className="mut"> · {length(r)}</span></span>
        <span className="lms-row"><TranscriptPill s={r.status} /><button className="btn sm" onClick={() => setOpenId(r.meetingId)}>Open</button></span>
      </div>) : <div className="mut">No Meets with this lead yet.</div>}
  </div>
    {openId && <MeetDetailWin meetingId={openId} aiReady={!!view?.data?.aiReady} onClose={() => setOpenId(null)} onSaved={reload} />}
  </div>;
}

/* ---------- one Meet: transcript, summary, action points ---------- */
export function MeetDetailWin({ meetingId, aiReady, onClose, onSaved }: { meetingId: string; aiReady: boolean; onClose: () => void; onSaved: () => void }) {
  const ctx = useCrm(); const toast = useToast();
  const [d, setD] = useState<MeetDetail | null>(null); const [err, setErr] = useState<string | null>(null);
  const [summary, setSummary] = useState(""); const [actions, setActions] = useState<MeetAction[]>([]); const [ai, setAi] = useState(false);
  const [stageId, setStageId] = useState(""); const [text, setText] = useState<string | null>(null); const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(() => {
    lmsMeet(meetingId).then((r) => {
      if (!r.ok || !r.data) { setErr(r.message ?? notReadyText); return; }
      setD(r.data); setSummary(r.data.summary); setActions(r.data.actionItems); setAi(r.data.aiDrafted); setStageId(r.data.stageId ?? "");
    });
  }, [meetingId]);
  useEffect(() => { let live = true; lmsMeet(meetingId).then((r) => {
    if (!live) return;
    if (!r.ok || !r.data) { setErr(r.message ?? notReadyText); return; }
    setD(r.data); setSummary(r.data.summary); setActions(r.data.actionItems); setAi(r.data.aiDrafted); setStageId(r.data.stageId ?? "");
  }); return () => { live = false; }; }, [meetingId]);
  const staff = useMemo(() => ctx.ws.people.filter((p) => p.roles.some((r) => STAFF.includes(r))).sort((a, b) => a.name.localeCompare(b.name)), [ctx.ws.people]);
  const product = d?.productId ? ctx.ws.products.find((p) => p.id === d.productId) : null;
  const stages = product?.stages ?? [];

  if (err) return <Win title="Meet" onClose={onClose}><div className="win-b lms"><div className="empty">{err}</div></div></Win>;
  if (!d) return <Win title="Meet" onClose={onClose}><div className="win-b lms"><div className="empty">Loading…</div></div></Win>;

  const fetchNow = async () => { setBusy("fetch"); const r = await lmsFetchTranscript(meetingId); setBusy(null); toast(r.message); if (r.ok) { load(); onSaved(); } };
  const openText = async () => { setBusy("open"); const r = await lmsOpenTranscript(meetingId); setBusy(null); if (!r.ok || r.text == null) { toast(r.message); return; } setText(r.text); };
  const draft = async () => {
    if (summary.trim() && !window.confirm("Replace what you have written with Gemini's draft?")) return;
    setBusy("draft"); const r = await lmsDraftSummary(meetingId); setBusy(null); toast(r.message);
    if (r.ok && r.data) { setSummary(r.data.summary); setActions([...actions.filter((a) => a.followupId), ...r.data.actions]); setAi(true); }
  };
  const save = async () => {
    setBusy("save");
    const r = await lmsSaveMeetSummary(meetingId, { summary, actions: actions.filter((a) => a.text.trim()), aiDrafted: ai, stageId: stageId && stageId !== d.stageId ? stageId : null });
    setBusy(null); toast(r.message); if (r.ok) { load(); onSaved(); }
  };
  const setAct = (k: number, p: Partial<MeetAction>) => setActions((xs) => xs.map((x, i) => (i === k ? { ...x, ...p } : x)));
  const hasText = d.status === "saved";

  return <Win title={`Meet · ${d.prospect}`} onClose={onClose}><div className="win-b lms">
    <div className="lms-row lms-fuhead">
      <TranscriptPill s={d.status} />
      <span className="mut">{fdt(d.startedAt ?? d.startTime)} · {length(d)} · host {d.hostName}{d.leadNo ? ` · Lead ${d.leadNo}` : ""}</span>
      <span style={{ flex: 1 }} />
      <button className="lnk" onClick={() => openLeadById(ctx, d.leadId)}>Open lead</button>
    </div>
    <div className="lms-fuw">
      <div className="lms-col">
        <div className="lms-fus">
          <div className="hd"><span className="n">1</span>Transcript</div>
          {hasText ? <div className="lms-row">
            <button className="btn" disabled={busy === "open"} onClick={() => void openText()}><Icon n="note" s="s" />{text == null ? "Read transcript" : "Reload"}</button>
            <span className="mut" style={{ fontSize: 12 }}>Opening it is logged.</span>
          </div> : d.status === "upcoming" ? <div className="mut">The Meet has not happened yet. <a className="lnk" href={d.meetUrl} target="_blank" rel="noopener noreferrer">Join</a></div>
            : <div className="lms-row">
              <button className="btn" disabled={busy === "fetch"} onClick={() => void fetchNow()}><Icon n="refresh" s="s" />{busy === "fetch" ? "Checking Google…" : "Fetch transcript"}</button>
              <span className="mut" style={{ fontSize: 12 }}>{d.status === "none" ? "Google has no transcript — type the minutes below." : d.checkNote ?? "Google usually has it within an hour of the call."}</span>
            </div>}
          {text != null && <pre className="lms-transcript">{text}</pre>}
          {d.transcriptUrl && <div className="mut" style={{ fontSize: 12, marginTop: 6 }}><a className="lnk" href={d.transcriptUrl} target="_blank" rel="noopener noreferrer">Transcript in Google Docs</a>{d.recordingUrl && <> · <a className="lnk" href={d.recordingUrl} target="_blank" rel="noopener noreferrer">Recording</a></>}</div>}
        </div>
        <div className="lms-fus">
          <div className="hd"><span className="n">2</span>{hasText ? "Summary" : "Minutes of the call"}{aiReady && hasText && <><span style={{ flex: 1 }} /><button className="btn sm" disabled={busy === "draft"} onClick={() => void draft()}><Icon n="spark" s="s" />{busy === "draft" ? "Drafting…" : "Draft with Gemini"}</button></>}</div>
          <textarea className="lms-in lms-sum" rows={6} maxLength={4000} value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Who joined, what he needs, what he liked, objections, what was agreed…" />
          {ai && <div className="mut" style={{ fontSize: 12 }}>Drafted by Gemini — check it before saving.</div>}
        </div>
        <div className="lms-fus">
          <div className="hd"><span className="n">3</span>Action points<span className="mut" style={{ fontWeight: 400 }}>· each becomes a Demo follow-up</span></div>
          {actions.map((a, k) => <div key={a.followupId ?? `n${k}`} className="lms-act">
            <input className="lms-in" maxLength={300} value={a.text} onChange={(e) => setAct(k, { text: e.target.value })} placeholder="Send the pricing PDF" />
            <select className="lms-in" value={a.ownerId ?? ""} onChange={(e) => setAct(k, { ownerId: e.target.value || null })}>
              <option value="">Lead owner</option>{staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <input type="datetime-local" className="lms-in" value={a.dueAt ? toLocalInput(a.dueAt) : ""} onChange={(e) => setAct(k, { dueAt: fromLocalInput(e.target.value) || null })} />
            <button className="btn sm" title="Remove" onClick={() => setActions((xs) => xs.filter((_, i) => i !== k))}><Icon n="x" s="s" /></button>
          </div>)}
          {actions.length < MAX_ACTIONS && <button className="btn sm" onClick={() => setActions((xs) => [...xs, { text: "", ownerId: null, dueAt: null }])}>+ Action point</button>}
        </div>
        {stages.length > 0 && <label className="lms-f">Move stage to<select className="lms-in" value={stageId} onChange={(e) => setStageId(e.target.value)}>
          {!d.stageId && <option value="">Keep as it is</option>}{stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>}
      </div>
      <div className="lms-col lms-fuside">
        <div className="card"><div className="card-h"><h3>Meet</h3></div><div className="card-b lms-kv" style={{ marginTop: 0 }}>
          <span>Topic</span><div>{d.topic}</div>
          <span>Link</span><div><a className="lnk" href={d.meetUrl} target="_blank" rel="noopener noreferrer">{d.meetUrl.replace(/^https?:\/\//, "")}</a></div>
          <span>Invited</span><div>{d.invited.length ? d.invited.map((x) => x.name).join(", ") : "—"}</div>
          <span>Joined</span><div>{d.attendees.length ? d.attendees.join(", ") : "—"}</div>
          {d.ownerName && <><span>Lead owner</span><div>{d.ownerName}</div></>}
          {d.savedAt && <><span>Summary saved</span><div>{fdt(d.savedAt)}</div></>}
        </div></div>
        <div className="card"><div className="card-h"><h3>Transcript opened</h3></div><div className="card-b" style={{ fontSize: 12.5 }}>
          {d.recentViews.length ? d.recentViews.map((v, k) => <div key={k}>{v.by} · {fdt(v.at)}</div>) : <div className="mut">Not opened yet.</div>}
        </div></div>
      </div>
    </div>
    <div className="lms-row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} />
      <button className="btn" onClick={onClose}>Close</button>
      <button className="btn red" disabled={busy === "save" || d.status === "upcoming"} onClick={() => void save()}>{busy === "save" ? "Saving…" : d.savedAt ? "Save changes" : "Save on the lead"}</button>
    </div>
  </div></Win>;
}
