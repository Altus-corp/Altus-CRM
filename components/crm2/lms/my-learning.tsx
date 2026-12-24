"use client";
// My learning (screens A1–A4): an Ambassador's learning path. A1 Up next shows his next pending videos as
// cards with the path strip; A2 is the same path as a table (Unwatched / Watched / All) with only the
// columns he may see; A3 is the player that saves progress every 10 seconds and never lets him skip ahead
// of what he has watched; A4 is the FAQ after a video. The server (app/lib/lms/learning.ts) enforces every
// rule again — this screen only makes them visible.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lmsDismissReminder, lmsFaqStart, lmsFaqSubmit, lmsHeartbeat, lmsMyLearning, lmsPlayer, lmsSaveNote, type LmsMyPathView } from "@/app/crm/lms-actions";
import { fmtLen } from "@/app/lib/lms/content-types";
import type { FaqForm, FaqResult, MyVideo, PlayerData } from "@/app/lib/lms/learning-types";
import { DataTable, type Col } from "../DataTable";
import { Icon, Pill, Tiles, Win, fdate, toneStyle, useToast } from "../ui";
import { NotReady, PageHead, Thumb, downloadCsv, useHandoff } from "./parts";

type Mode = { kind: "list" } | { kind: "player"; id: string } | { kind: "faq"; id: string };
type Tab = "next" | "unwatched" | "watched" | "all";
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dm = (iso: string | null) => { if (!iso) return "—"; const d = new Date(iso); return `${String(d.getDate()).padStart(2, "0")} ${MON[d.getMonth()]}`; };
const greeting = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };
const faqLabel = (v: MyVideo) => (v.faqCount === 0 ? "—" : v.faqDone ? "Done" : v.watchedAt ? "Pending" : "—");

export function MyLearningPage() {
  const hand = useHandoff("my-learning"); // "Resume" / "Answer the FAQ" on the Ambassador dashboard
  const [mode, setMode] = useState<Mode>(() => (hand.play ? { kind: "player", id: hand.play } : hand.faq ? { kind: "faq", id: hand.faq } : { kind: "list" }));
  const [gen, setGen] = useState(0);
  const back = useCallback(() => { setMode({ kind: "list" }); setGen((g) => g + 1); }, []);
  if (mode.kind === "player") return <Player key={mode.id} id={mode.id} onBack={back} onOpen={(id) => setMode({ kind: "player", id })} onFaq={(id) => setMode({ kind: "faq", id })} />;
  if (mode.kind === "faq") return <Faq key={mode.id} id={mode.id} onBack={() => setMode({ kind: "player", id: mode.id })} onList={back} onOpen={(id) => setMode({ kind: "player", id })} />;
  return <PathView key={gen} onOpen={(id) => setMode({ kind: "player", id })} />;
}

/* ---------- A1 · A2 ---------- */
function PathView({ onOpen }: { onOpen: (id: string) => void }) {
  const toast = useToast();
  const [view, setView] = useState<LmsMyPathView | null>(null);
  const [tab, setTab] = useState<Tab>("next");
  const [q, setQ] = useState("");
  const [subject, setSubject] = useState("");
  const [tag, setTag] = useState("");
  const [detail, setDetail] = useState<MyVideo | null>(null);
  const [hidden, setHidden] = useState<string | null>(null);
  useEffect(() => { let live = true; lmsMyLearning().then((v) => { if (live) setView(v); }); return () => { live = false; }; }, []);
  const data = view?.data ?? null;
  const videos = useMemo(() => data?.videos ?? [], [data]);

  if (!view) return <div className="card grow"><div className="empty">Loading your learning…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Your learning could not be loaded."}</div></div>;
  if (!view.ready || !data) return <NotReady message={view.message} />;

  const done = videos.filter((v) => v.state === "watched");
  const pending = videos.filter((v) => v.state !== "watched");
  const upNext = videos.filter((v) => v.inUpNext);
  const watchedCount = videos.filter((v) => v.watchedAt).length;
  const faqDone = videos.filter((v) => v.watchedAt && (v.faqCount === 0 || v.faqDone)).length;
  const nextIdeal = upNext[0] ?? null;
  const pctPath = videos.length ? Math.round((done.length / videos.length) * 100) : 0;
  const subjects = [...new Set(videos.map((v) => v.subject?.name).filter((x): x is string => !!x))].sort();
  const tags = [...new Set(videos.flatMap((v) => v.tags))].sort();
  const needle = q.trim().toLowerCase();
  const match = (v: MyVideo) => (!needle || [v.title, v.description, ...v.tags].join(" ").toLowerCase().includes(needle)) && (!subject || v.subject?.name === subject) && (!tag || v.tags.includes(tag));
  const rows = (tab === "watched" ? [...done].sort((a, b) => (b.watchedAt ?? "").localeCompare(a.watchedAt ?? "")) : tab === "unwatched" ? pending : videos).filter(match);

  const open = (v: MyVideo) => {
    if (v.playable) onOpen(v.id);
    else toast(v.state === "locked" ? `This video unlocks once you finish video ${v.lockedBy}.` : "Finish the videos in Up next first.");
  };
  const exportCsv = () => downloadCsv("my-learning", ["Sr. No.", "Subject", "Video name", "Video tags", "Description", "Length", "Watch %", "FAQ done", "Ideal watch date", "Watched on"],
    videos.map((v) => [v.sr, v.subject?.name ?? "", v.title, v.tags.join(", "), v.description, fmtLen(v.durationSec), `${v.pct}%`, v.faqCount === 0 ? "No FAQ" : v.faqDone ? "Yes" : "No", fdate(v.idealDate), v.watchedAt ? fdate(v.watchedAt) : ""]));
  const share = async () => {
    const text = `My Altus learning: ${done.length} of ${videos.length} videos done (${pctPath}%).${upNext.length ? `\nUp next: ${upNext.map((v) => `${v.sr}. ${v.title}`).join(", ")}` : ""}`;
    try {
      if (navigator.share) { await navigator.share({ title: "My learning", text }); return; }
      await navigator.clipboard.writeText(text); toast("Summary copied — paste it anywhere.");
    } catch { /* share sheet closed */ }
  };

  const cols: Col<MyVideo>[] = [
    { k: "sr", label: "Sr.", w: 56, num: true, val: (v) => v.sr },
    { k: "subject", label: "Subject", w: 150, text: (v) => v.subject?.name ?? "", render: (v) => (v.subject ? <span className="pill" style={toneStyle(v.subject.tone)}>{v.subject.name}</span> : "—") },
    { k: "title", label: "Video name", w: 260, text: (v) => v.title, render: (v) => <button className="lnk lms-vlink" onClick={(e) => { e.stopPropagation(); open(v); }}>{v.title}{!v.playable && <Icon n="key" s="s" />}</button> },
    { k: "tags", label: "Video tags", w: 150, text: (v) => v.tags.join(", "), render: (v) => <span className="lms-tagl">{v.tags.map((t) => <span key={t}>{t}</span>)}</span> },
    { k: "description", label: "Description", w: 240, text: (v) => v.description },
    { k: "length", label: "Length", w: 80, num: true, val: (v) => v.durationSec ?? 0, text: (v) => fmtLen(v.durationSec) },
    { k: "pct", label: "Watch %", w: 90, num: true, val: (v) => v.pct, text: (v) => `${v.pct}%` },
    { k: "faq", label: "FAQ done", w: 90, text: (v) => (v.faqCount === 0 ? "No FAQ" : v.faqDone ? "Yes" : "No") },
    { k: "ideal", label: "Ideal watch date", w: 130, val: (v) => v.idealDate, text: (v) => fdate(v.idealDate) },
    ...(tab === "unwatched" ? [] : [{ k: "watchedOn", label: "Watched on", w: 120, val: (v: MyVideo) => v.watchedAt ?? "", text: (v: MyVideo) => (v.watchedAt ? fdate(v.watchedAt) : "") }]),
  ];

  return <>
    <PageHead title={`${greeting()}, ${data.firstName}`} sub={videos.length ? `You have watched ${done.length} of ${videos.length} videos.${upNext.length ? ` Your next ${upNext.length === 1 ? "one is" : `${upNext.length} are`} below.` : " You have finished your path."}` : "Your learning path is being prepared."}>
      <button className="btn" onClick={exportCsv} disabled={!videos.length}><Icon n="download" s="s" />Export</button>
      <button className="btn" onClick={() => void share()} disabled={!videos.length}><Icon n="send" s="s" />Share</button>
    </PageHead>
    {data.reminder && hidden !== data.reminder.id && <div className="lms-remind">
      <Icon n="bell" s="s" />
      <div className="grow"><b>Reminder from {data.reminder.from}</b> <span className="mut">· {fdate(data.reminder.at)}</span><pre>{data.reminder.message.replace(/\n*Open My learning: \S+\s*$/, "")}</pre></div>
      <button className="ib" title="Close" onClick={() => { const id = data.reminder!.id; setHidden(id); void lmsDismissReminder(id); }}><Icon n="x" s="s" /></button>
    </div>}

    <Tiles items={[
      { label: "Path progress", value: `${done.length} / ${videos.length}`, sub: `${pctPath}% of Ambassador path`, tone: "white", icon: "trend" },
      { label: "Up next", value: upNext.length, sub: "in order", tone: "white", icon: "play" },
      { label: "FAQs done", value: faqDone, sub: `of ${watchedCount} watched`, tone: "white", icon: "check" },
      { label: "Next ideal date", value: nextIdeal ? dm(nextIdeal.idealDate) : "—", sub: nextIdeal ? nextIdeal.title : "nothing pending", tone: "white", icon: "cal" },
    ]} />

    <div className="card">
      <div className="tabs">
        {([["next", "Up next", upNext.length], ["unwatched", "Unwatched", pending.length], ["watched", "Watched", done.length], ["all", "All", videos.length]] as [Tab, string, number][]).map(([k, l, c]) =>
          <button key={k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l} <span className="lms-cnt">{c}</span></button>)}
        <span style={{ flex: 1 }} />
        <div className="lms-search"><Icon n="search" s="s" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search videos, tags…" /></div>
      </div>
      {tab === "next" ? (
        !videos.length ? <div className="empty"><Icon n="cap" s="l" /><div style={{ marginTop: 8 }}>No learning videos have been published yet.</div></div>
          : !upNext.length ? <div className="empty"><Icon n="trophy" s="l" /><div style={{ marginTop: 8, fontWeight: 700, color: "var(--ink)" }}>You have finished every video on your path.</div><div style={{ marginTop: 4 }}>New videos will appear here when they are added.</div></div>
          : <div className="lms-cards">{upNext.filter(match).map((v) => <UpCard key={v.id} v={v} watchPct={data.rules.watchPct} onPlay={() => open(v)} onDetails={() => setDetail(v)} />)}
            {!upNext.filter(match).length && <div className="empty" style={{ gridColumn: "1 / -1" }}>No video in Up next matches that search.</div>}</div>
      ) : <div className="lms-filters">
        <select className="lms-in" value={subject} onChange={(e) => setSubject(e.target.value)}><option value="">All subjects</option>{subjects.map((x) => <option key={x}>{x}</option>)}</select>
        <select className="lms-in" value={tag} onChange={(e) => setTag(e.target.value)}><option value="">All tags</option>{tags.map((x) => <option key={x}>{x}</option>)}</select>
        {data.rules.sequential && <span className="mut" style={{ fontSize: 11.5 }}>Videos open in order. A video beyond Up next opens once the ones before it are done.</span>}
      </div>}
    </div>
    {tab !== "next" && <DataTable<MyVideo> id={`lms-my-${tab}`} rows={rows} cols={cols} frozen={1} exportName="My learning" minHeight={360}
      title={tab === "watched" ? "Watched videos, newest first" : tab === "unwatched" ? "Videos still to watch, in path order" : "Every video on your path"} onOpen={(v) => open(v)} />}

    {videos.length > 0 && <div className="card">
      <div className="card-h"><h3>Your path</h3><span style={{ flex: 1 }} /><span className="sub">Day {data.dayNo} since joining · {fdate(data.joinedAt)}</span></div>
      <div className="card-b">
        <div className="lms-strip">{videos.map((v) => <span key={v.id} title={`${v.sr}. ${v.title} · ${v.state === "watched" ? "watched" : v.pct > 0 ? `${v.pct}% watched` : "pending"}`} className={v.state === "watched" ? "done" : v.pct > 0 || v.state === "faq" ? "prog" : ""} onClick={() => v.playable && onOpen(v.id)} />)}</div>
        <div className="lms-strip-l"><span>1. {videos[0].title}</span><span>{videos.length}. {videos[videos.length - 1].title}</span></div>
      </div>
    </div>}

    {detail && <Win small title={`${detail.sr}. ${detail.title}`} onClose={() => setDetail(null)}><div className="win-b lms">
      <div className="lms-player" style={{ maxHeight: 220 }}><div className="ph">{detail.thumbnailUrl && <span className="img" style={{ backgroundImage: `url("${detail.thumbnailUrl.replace(/"/g, "%22")}")`, opacity: 1 }} />}</div></div>
      <div className="pv-h">{detail.subject && <span className="pill" style={toneStyle(detail.subject.tone)}>{detail.subject.name}</span>}{detail.tags.map((t) => <span key={t} className="lms-tagl"><span>{t}</span></span>)}</div>
      {detail.description && <p style={{ margin: "8px 0" }}>{detail.description}</p>}
      <div className="lms-kv">
        <span>Length</span><b>{fmtLen(detail.durationSec)}</b>
        <span>Ideal watch date</span><b>{fdate(detail.idealDate)} · Day {detail.idealDay}</b>
        <span>Watched</span><b>{detail.pct}%{detail.watchedAt ? ` · on ${fdate(detail.watchedAt)}` : ""}</b>
        <span>FAQ</span><b>{detail.faqCount === 0 ? "No questions" : `${detail.faqCount} question${detail.faqCount === 1 ? "" : "s"} · ${faqLabel(detail)}`}</b>
      </div>
      <div className="lms-row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} />
        <button className="btn red" disabled={!detail.playable} onClick={() => { setDetail(null); onOpen(detail.id); }}><Icon n="play" s="s" />{detail.furthestSec > 0 && detail.state !== "watched" ? `Resume at ${fmtLen(detail.furthestSec)}` : "Play"}</button></div>
    </div></Win>}
  </>;
}

function UpCard({ v, watchPct, onPlay, onDetails }: { v: MyVideo; watchPct: number; onPlay: () => void; onDetails: () => void }) {
  const badge = v.state === "locked" ? <Pill tone="slate">Locked until #{v.lockedBy}</Pill>
    : v.state === "faq" ? <Pill tone="peach">FAQ to answer</Pill>
    : v.state === "in_progress" ? <Pill tone="butter">In progress</Pill>
    : v.rewatch ? <Pill tone="sky">New version</Pill> : <Pill tone="slate">Up next</Pill>;
  return <div className="lms-card">
    <div className="th" style={v.thumbnailUrl ? { backgroundImage: `url("${v.thumbnailUrl.replace(/"/g, "%22")}")` } : undefined} onClick={v.playable ? onPlay : undefined}><span className="pb"><Icon n="play" s="l" /></span></div>
    <div className="cm">{v.subject ? <span className="pill" style={toneStyle(v.subject.tone)}>{v.subject.name}</span> : <span />}{badge}</div>
    <b className="ct">{v.sr}. {v.title}</b>
    {v.description && <span className="cd">{v.description}</span>}
    <div className="cm mut"><span>{fmtLen(v.durationSec)} · Ideal by {dm(v.idealDate)}</span><span>FAQ: {faqLabel(v)}</span></div>
    <div className="lms-bar"><div><i style={{ width: `${v.pct}%` }} /></div><span>{v.pct}%</span></div>
    {v.rewatch && <span className="cd">This video was updated — please watch the new version.</span>}
    <div className="lms-row">
      <button className="btn red" disabled={!v.playable} onClick={onPlay}>{v.state === "faq" ? "Answer FAQ" : v.furthestSec > 0 ? `Resume at ${fmtLen(v.furthestSec)}` : "Play"}</button>
      <button className="btn" onClick={onDetails}>Details</button>
      {v.state !== "faq" && v.pct > 0 && v.pct < watchPct && <span className="mut" style={{ fontSize: 11 }}>{watchPct}% needed</span>}
    </div>
  </div>;
}

/* ---------- A3 · player ---------- */
const HEARTBEAT_MS = 10_000;
const HIDDEN_PAUSE_MS = 60_000;

function Player({ id, onBack, onOpen, onFaq }: { id: string; onBack: () => void; onOpen: (id: string) => void; onFaq: (id: string) => void }) {
  const toast = useToast();
  const [data, setData] = useState<PlayerData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const vidRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const furthest = useRef(0);
  const position = useRef(0); // last known playback second, kept so the final save still works after the video element is gone
  const lastSent = useRef({ pos: -1, furthest: -1 });
  const sending = useRef(false);
  const [now, setNow] = useState({ t: 0, f: 0 });
  const [pct, setPct] = useState(0);
  const [watched, setWatched] = useState(false);
  const [rate, setRate] = useState(1);
  const [note, setNote] = useState("");
  const [noteState, setNoteState] = useState<"" | "saving" | "saved">("");
  const [wmPos, setWmPos] = useState(0);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let live = true;
    lmsPlayer(id).then((r) => {
      if (!live) return;
      if (!r.ok || !r.data) { setError(r.message ?? "The video could not be opened."); return; }
      setData(r.data); setNote(r.data.note);
      furthest.current = r.data.video.furthestSec;
      setPct(r.data.video.pct); setWatched(!!r.data.video.watchedAt);
      position.current = r.data.resumeAt;
      setNow({ t: r.data.resumeAt, f: r.data.video.furthestSec });
    });
    return () => { live = false; };
  }, [id]);

  const len = data?.video.durationSec ?? 0;
  const send = useCallback(async () => {
    if (!data || sending.current) return;
    const pos = position.current; const f = furthest.current;
    if (Math.abs(pos - lastSent.current.pos) < 0.5 && Math.abs(f - lastSent.current.furthest) < 0.5) return;
    sending.current = true;
    const r = await lmsHeartbeat(id, pos, f).catch(() => null);
    sending.current = false;
    if (!r?.ok || !r.data) return;
    lastSent.current = { pos, furthest: r.data.furthestSec };
    // The server only accepts progress as fast as the video can play; if it saved less, follow it.
    if (r.data.furthestSec + 2 < f) { furthest.current = r.data.furthestSec; const el = vidRef.current; if (el && el.currentTime > r.data.furthestSec) el.currentTime = r.data.furthestSec; }
    setPct(r.data.pct);
    if (r.data.justWatched) {
      setWatched(true);
      toast(data.video.faqCount ? `Watched! Answer ${data.video.faqCount} quick question${data.video.faqCount === 1 ? "" : "s"} to finish.` : "Watched! The next video is in Up next.");
      setData((d) => d && ({ ...d, video: { ...d.video, watchedAt: r.data!.watchedAt, faqOpen: d.video.faqCount > 0 && !d.video.faqDone ? true : d.video.faqOpen } }));
    }
  }, [data, id, toast]);

  // Heartbeat every 10 s while the video plays, and on pause / end / leaving the screen.
  useEffect(() => {
    if (!data) return;
    const t = setInterval(() => { if (vidRef.current && !vidRef.current.paused) void send(); }, HEARTBEAT_MS);
    return () => { clearInterval(t); void send(); };
  }, [data, send]);

  // Tab hidden for over a minute: pause, so idle time is never counted.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onVis = () => {
      if (document.hidden) timer = setTimeout(() => { vidRef.current?.pause(); }, HIDDEN_PAUSE_MS);
      else if (timer) { clearTimeout(timer); timer = null; }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => { document.removeEventListener("visibilitychange", onVis); if (timer) clearTimeout(timer); };
  }, []);

  // The watermark moves around now and then so it cannot simply be cropped out.
  useEffect(() => { const t = setInterval(() => setWmPos((p) => (p + 1) % 4), 20_000); return () => clearInterval(t); }, []);

  const saveNote = async (body: string) => {
    setNoteState("saving");
    const r = await lmsSaveNote(id, body);
    setNoteState(r.ok ? "saved" : ""); if (!r.ok) toast(r.message);
  };
  const onNote = (body: string) => { setNote(body); if (noteTimer.current) clearTimeout(noteTimer.current); noteTimer.current = setTimeout(() => void saveNote(body), 1500); };

  if (error) return <div className="card grow"><div className="empty">{error}<div style={{ marginTop: 10 }}><button className="btn" onClick={onBack}>Back to My learning</button></div></div></div>;
  if (!data) return <div className="card grow"><div className="empty">Opening the video…</div></div>;
  const v = data.video; const rules = data.rules;
  const speeds = [1, 1.25, 1.5, 1.75, 2].filter((x) => x <= rules.maxSpeed);
  const full = () => { const el = boxRef.current; if (!el) return; if (document.fullscreenElement) void document.exitFullscreen(); else void el.requestFullscreen?.(); };

  return <>
    <PageHead crumb={<><button className="lnk" onClick={onBack}>My learning</button><Icon n="chevr" s="s" /><span>{v.title}</span></>} title={v.title}>
      <button className="btn" onClick={onBack}><Icon n="chevl" s="s" />Back</button>
    </PageHead>
    <div className="lms-play">
      <div className="lms-play-main">
        <div className="lms-vbox" ref={boxRef}>
          <video ref={vidRef} src={v.videoUrl} poster={v.thumbnailUrl ?? undefined} controls playsInline preload="metadata"
            controlsList="nodownload noplaybackrate nofullscreen noremoteplayback" disablePictureInPicture onContextMenu={(e) => e.preventDefault()}
            onLoadedMetadata={(e) => { const el = e.currentTarget; el.currentTime = Math.min(data.resumeAt, Math.max(0, (el.duration || len) - 1)); el.playbackRate = rate; }}
            onSeeking={(e) => { const el = e.currentTarget; if (el.currentTime > furthest.current + 1) { el.currentTime = furthest.current; toast("You cannot skip ahead of what you have watched."); } }}
            onTimeUpdate={(e) => { const el = e.currentTarget; if (!el.seeking && el.currentTime <= furthest.current + 2) furthest.current = Math.max(furthest.current, el.currentTime); position.current = el.currentTime; setNow({ t: el.currentTime, f: furthest.current }); }}
            onRateChange={(e) => { const el = e.currentTarget; if (el.playbackRate > rules.maxSpeed) el.playbackRate = rules.maxSpeed; }}
            onPause={() => void send()} onEnded={(e) => { furthest.current = Math.max(furthest.current, e.currentTarget.duration || 0); position.current = e.currentTarget.currentTime; void send(); }} />
          <span className={`lms-wm p${wmPos}`}>{data.watermark}</span>
        </div>
        <div className="lms-pbar">
          <span>{fmtLen(now.t)} / {fmtLen(len)} · furthest point {fmtLen(now.f)} · you cannot skip ahead of it</span>
          <span style={{ flex: 1 }} />
          {speeds.length > 1 && <span className="seg">{speeds.map((x) => <button key={x} type="button" className={rate === x ? "on" : ""} onClick={() => { setRate(x); if (vidRef.current) vidRef.current.playbackRate = x; }}>{x}x</button>)}</span>}
          <button className="btn sm" onClick={full}><Icon n="max" s="s" />Full screen</button>
        </div>
        <div className="lms-bar big"><div><i style={{ width: `${pct}%` }} /></div><span><b>{pct}%</b> · {watched ? "watched" : `${rules.watchPct}% needed to mark as watched`}</span></div>
        <div className="card"><div className="card-b">
          <div className="lms-row">{v.subject && <span className="pill" style={toneStyle(v.subject.tone)}>{v.subject.name}</span>}{v.tags.map((t) => <span key={t} className="lms-tagl"><span>{t}</span></span>)}<span style={{ flex: 1 }} /><span className="mut" style={{ fontSize: 12 }}>Video {v.sr} of {data.total} · Ideal by {dm(v.idealDate)}</span></div>
          <h3 style={{ margin: "8px 0 2px", fontSize: 15 }}>{v.title}</h3>
          {v.description && <p className="mut" style={{ margin: 0 }}>{v.description}</p>}
        </div></div>
      </div>

      <div className="lms-play-side">
        <div className="card"><div className="card-h"><h3>FAQ for this video</h3></div><div className="card-b">
          {v.faqCount === 0 ? <div className="lms-lock">This video has no questions.</div>
            : !watched ? <><div className="mut" style={{ fontSize: 12, marginBottom: 8 }}>Opens when you reach {rules.watchPct}%</div><div className="lms-lock"><Icon n="key" s="s" />{v.faqCount} question{v.faqCount === 1 ? "" : "s"} · unlocks at {rules.watchPct}%</div></>
            : v.faqOpen ? <><div style={{ fontWeight: 700, marginBottom: 8 }}>{v.faqDone ? "You can try the questions once more." : `Answer ${v.faqCount} quick question${v.faqCount === 1 ? "" : "s"} to finish.`}</div><button className="btn red" style={{ width: "100%", justifyContent: "center" }} onClick={() => { void send(); onFaq(v.id); }}>{v.faqDone ? "Try the FAQ again" : "Start FAQ"}</button></>
            : <div className="lms-lock ok"><Icon n="check" s="s" />FAQ done</div>}
        </div></div>
        {data.next.length > 0 && <div className="card"><div className="card-h"><h3>Up next</h3></div><div className="card-b lms-next">
          {data.next.map((n) => <button key={n.id} type="button" className="nx" disabled={!n.playable} onClick={() => { void send(); onOpen(n.id); }}>
            <Thumb url={n.thumbnailUrl} /><span><b>{n.sr}. {n.title}</b><span className="mut">{fmtLen(n.durationSec)}{n.state === "locked" ? " · locked" : !n.playable ? " · not open yet" : ""}</span></span>
          </button>)}
        </div></div>}
        <div className="card"><div className="card-h"><h3>My notes</h3><span style={{ flex: 1 }} /><span className="sub">{noteState === "saving" ? "Saving…" : noteState === "saved" ? "Saved · only you see these" : "Only you see these"}</span></div><div className="card-b">
          <textarea className="lms-note-in" rows={5} maxLength={5000} value={note} placeholder="Write a note for yourself…" onChange={(e) => onNote(e.target.value)} onBlur={() => { if (noteTimer.current) { clearTimeout(noteTimer.current); noteTimer.current = null; void saveNote(note); } }} />
        </div></div>
      </div>
    </div>
  </>;
}

/* ---------- A4 · FAQ ---------- */
function Faq({ id, onBack, onList, onOpen }: { id: string; onBack: () => void; onList: () => void; onOpen: (id: string) => void }) {
  const [form, setForm] = useState<FaqForm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FaqResult | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let live = true;
    lmsFaqStart(id).then((r) => { if (!live) return; if (!r.ok || !r.data) setError(r.message ?? "The FAQ could not be opened."); else { setForm(r.data); setPicked({}); setResult(null); } });
    return () => { live = false; };
  }, [id, round]);

  if (error) return <div className="card grow"><div className="empty">{error}<div style={{ marginTop: 10 }} className="lms-row" ><span style={{ flex: 1 }} /><button className="btn" onClick={onBack}>Back to video</button><button className="btn" onClick={onList}>My learning</button><span style={{ flex: 1 }} /></div></div></div>;
  if (!form) return <div className="card grow"><div className="empty">Opening the questions…</div></div>;
  const all = form.questions.every((q) => (picked[q.id] ?? []).length > 0);
  const pick = (qid: string, oid: string, multi: boolean) => { if (result) return; setPicked((p) => ({ ...p, [qid]: multi ? ((p[qid] ?? []).includes(oid) ? p[qid].filter((x) => x !== oid) : [...(p[qid] ?? []), oid]) : [oid] })); };
  const submit = async () => {
    setBusy(true);
    const r = await lmsFaqSubmit(id, picked);
    setBusy(false);
    if (!r.ok || !r.data) { setError(r.message ?? "Your answers could not be saved."); return; }
    setResult(r.data);
    window.scrollTo?.({ top: 0 });
  };
  const res = new Map((result?.results ?? []).map((x) => [x.id, x]));

  return <>
    <PageHead crumb={<><button className="lnk" onClick={onList}>My learning</button><Icon n="chevr" s="s" /><button className="lnk" onClick={onBack}>{form.title}</button><Icon n="chevr" s="s" /><span>FAQ</span></>}
      title={`FAQ · Video ${form.sr}`} sub={`You watched ${form.pct}%. Answer these to finish the video.${form.retakes > 1 ? ` Attempt ${form.attemptNo} of ${form.retakes}.` : ""}`}>
      <button className="btn" onClick={onBack}><Icon n="chevl" s="s" />Back to video</button>
    </PageHead>
    <div className="lms-play">
      <div className="lms-play-main">
        {form.questions.map((q, i) => {
          const r = res.get(q.id); const multi = q.kind === "multi"; const mine = picked[q.id] ?? [];
          return <div key={q.id} className={`card lms-fq ${r ? (r.right ? "ok" : "bad") : ""}`}><div className="card-b">
            <div className="lms-row"><span className="mut" style={{ fontSize: 11.5, fontWeight: 700 }}>Question {i + 1} of {form.questions.length}{multi ? " · pick every right answer" : ""}</span><span style={{ flex: 1 }} />{r && (r.right ? <Pill tone="mint">Right</Pill> : <Pill tone="rose">Not quite</Pill>)}</div>
            <div className="fq">{q.question}</div>
            <div className="lms-choices">{q.options.map((o) => {
              const sel = mine.includes(o.id); const isRight = r?.correctIds.includes(o.id);
              return <button key={o.id} type="button" className={`ch ${sel ? "sel" : ""} ${r && isRight ? "right" : ""} ${r && sel && !isRight ? "wrong" : ""}`} disabled={!!result} onClick={() => pick(q.id, o.id, multi)}>
                <span className={`mk ${multi ? "sq" : ""}`}>{sel && <Icon n="check" s="s" />}</span>{o.text}</button>;
            })}</div>
            {r && !r.right && r.explanation && <div className="lms-expl">{r.explanation}</div>}
            {r && r.right && r.explanation && <div className="lms-expl ok">{r.explanation}</div>}
          </div></div>;
        })}
        {!result && <div className="lms-row"><span className="mut">{all ? "All answered." : "Answer every question to submit."}</span><span style={{ flex: 1 }} />
          <button className="btn" onClick={onBack}>Back to video</button>
          <button className="btn red" disabled={!all || busy} onClick={() => void submit()}><Icon n="check" s="s" />{busy ? "Submitting…" : "Submit answers"}</button></div>}
      </div>
      <div className="lms-play-side">
        {!result ? <div className="card"><div className="card-h"><h3>After you submit</h3></div><div className="card-b lms-after">
          <div><Icon n="check" s="s" />FAQ Done becomes Yes.</div>
          <div><Icon n="check" s="s" />The next video joins Up next.</div>
          <div><Icon n="check" s="s" />Wrong answers show the right one with a short explanation.</div>
        </div></div>
          : <div className={`card lms-result ${result.passed ? "pass" : ""}`}><div className="card-b">
            <div className="rt">{result.passed ? "Well done" : "Let's try once more"}</div>
            {result.scorePct != null && <div className="rs">Your score: {result.scorePct}%</div>}
            <p className="mut" style={{ margin: "6px 0 12px" }}>
              {result.passed ? `FAQ complete${result.next ? ` · Video ${result.next.sr} is now in Up next` : " · you have finished your path"}.`
                : result.attemptsLeft > 0 ? `Watch the video again for the parts you missed, then try again. ${result.attemptsLeft} attempt${result.attemptsLeft === 1 ? "" : "s"} left.`
                  : "That was the last attempt. Your Sales Executive will go through these questions with you."}
              {!result.passed && result.next ? ` Video ${result.next.sr} is still open in Up next.` : ""}
            </p>
            <div className="lms-col">
              {result.next && <button className="btn red" onClick={() => onOpen(result.next!.id)}><Icon n="play" s="s" />Play next video</button>}
              {!result.passed && result.attemptsLeft > 0 && <button className="btn" onClick={() => setRound((n) => n + 1)}><Icon n="refresh" s="s" />Try again</button>}
              <button className="btn" onClick={onBack}>Back to video</button>
              <button className="btn ghost" onClick={onList}>My learning</button>
            </div>
          </div></div>}
      </div>
    </div>
  </>;
}
