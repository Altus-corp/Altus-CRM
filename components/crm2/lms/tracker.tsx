"use client";
// Ambassador learning tracker (screen R6) and the FAQ answers drawer (R7), for staff. The same base
// columns as the Ambassador's own table, plus the staff-only columns in amber: target date (editable,
// every change logged), watched on, delay days (0 green, 1–3 amber, over 3 red), reminders, FAQ score
// and answers. Three views: rows (Ambassador × video), by Ambassador and by video. Scope and every
// rule are checked again on the server (app/lib/lms/tracker.ts).
import { useCallback, useEffect, useMemo, useState } from "react";
import { lmsAllowAttempt, lmsAttempts, lmsCreateCoaching, lmsSetTarget, lmsTargetLog, lmsTracker } from "@/app/crm/lms-actions";
import { fmtLen } from "@/app/lib/lms/content-types";
import { summarize, type AttemptsView, type TrackerRow, type TrackerView } from "@/app/lib/lms/sales-types";
import { Icon, Pill, Tiles, Win, fdate, fdt, useToast } from "../ui";
import { NotReady, PageHead, downloadCsv, useHandoff } from "./parts";
import { RemindWin, type RemindTarget } from "./remind";

type View = "rows" | "amb" | "video";
type Filter = "all" | "delayed" | "lowfaq" | "notstarted";
const MAX_ROWS = 600;
const dTone = (d: number) => (d <= 0 ? 0 : d <= 3 ? 1 : 2);

export function TrackerPage() {
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsTracker>> | null>(null);
  const load = useCallback(() => { lmsTracker().then(setView); }, []);
  useEffect(() => { let live = true; lmsTracker().then((v) => { if (live) setView(v); }); return () => { live = false; }; }, []);
  if (!view) return <div className="card grow"><div className="empty">Loading the learning tracker…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "The learning tracker could not be loaded."}</div></div>;
  if (!view.ready || !view.data) return <NotReady message={view.message} />;
  return <Tracker data={view.data} reload={load} />;
}

function Tracker({ data, reload }: { data: TrackerView; reload: () => void }) {
  const toast = useToast();
  const hand = useHandoff("learning-tracker");
  const [view, setView] = useState<View>(() => (["rows", "amb", "video"].includes(hand.view) ? (hand.view as View) : "rows"));
  const [filter, setFilter] = useState<Filter>(() => (["all", "delayed", "lowfaq", "notstarted"].includes(hand.filter) ? (hand.filter as Filter) : "all"));
  const [amb, setAmb] = useState(() => (hand.amb && data.ambassadors.some((a) => a.id === hand.amb) ? hand.amb : "")); const [subject, setSubject] = useState("");
  const [target, setTarget] = useState<TrackerRow | null>(null); const [answers, setAnswers] = useState<TrackerRow | null>(null);
  const [remind, setRemind] = useState<RemindTarget[] | null>(null);
  const name = useMemo(() => new Map(data.ambassadors.map((a) => [a.id, a])), [data.ambassadors]);
  const sums = useMemo(() => data.ambassadors.map((a) => summarize(a, data.rows)), [data.ambassadors, data.rows]);
  const is: Record<Filter, (r: TrackerRow) => boolean> = {
    all: () => true, delayed: (r) => r.delay > 0 && !r.watchedOn, lowfaq: (r) => r.bestScore != null && !r.passed && r.bestScore < r.passPct, notstarted: (r) => r.pct === 0 && !r.watchedOn,
  };
  const rows = data.rows.filter((r) => (!amb || r.ambassadorId === amb) && (!subject || r.subject === subject) && is[filter](r));
  const delayedRows = data.rows.filter(is.delayed);
  const delayedAmbs = sums.filter((s) => s.delayed > 0);
  const scores = data.rows.map((r) => r.bestScore).filter((x): x is number => x != null);
  const below = data.rows.filter(is.lowfaq);
  const first = (id: string) => (name.get(id)?.name ?? "").split(" ")[0];
  const remindRow = (r: TrackerRow) => setRemind([{ ambassadorId: r.ambassadorId, name: name.get(r.ambassadorId)?.name ?? "Ambassador", videoIds: [r.videoId], what: `${r.sr}. ${r.title}` }]);
  const remindAll = () => setRemind(delayedAmbs.map((s) => ({ ambassadorId: s.id, name: s.name, videoIds: [], what: `${s.delayed} delayed video${s.delayed === 1 ? "" : "s"}` })));

  const exportCsv = () => {
    if (view === "amb") return downloadCsv("ambassador-learning-by-ambassador", ["Ambassador", "Sales Executive", "Watched", "Videos", "Progress %", "FAQ avg %", "Delayed videos", "Max delay days", "Last reminder"],
      sums.filter((s) => !amb || s.id === amb).map((s) => [s.name, name.get(s.id)?.rmName ?? "", s.watched, s.total, s.progress, s.faqAvg ?? "", s.delayed, s.maxDelay, s.lastReminderAt ? fdate(s.lastReminderAt) : ""]));
    if (view === "video") return downloadCsv("ambassador-learning-by-video", ["Sr. No.", "Video", "Subject", "Watched by", "Ambassadors", "Avg watch %", "FAQ avg %", "Below pass", "Delayed"],
      byVideo().map((v) => [v.sr, v.title, v.subject ?? "", v.watched, v.total, v.avgPct, v.faqAvg ?? "", v.below, v.delayed]));
    downloadCsv("ambassador-learning", ["Ambassador", "Sr. No.", "Subject", "Video", "Tags", "Length", "Watch %", "FAQ done", "Ideal watch date", "Target date", "Watched on", "Delay days", "Last reminder", "FAQ score %", "Attempts"],
      rows.map((r) => [name.get(r.ambassadorId)?.name ?? "", r.sr, r.subject ?? "", r.title, r.tags.join(", "), fmtLen(r.durationSec), r.pct, r.faqCount ? (r.faqDone ? "Yes" : "No") : "No FAQ", fdate(r.idealDate), fdate(r.targetDate), r.watchedOn ? fdate(r.watchedOn) : "", r.delay, name.get(r.ambassadorId)?.lastReminderAt ? fdate(name.get(r.ambassadorId)!.lastReminderAt) : "", r.bestScore ?? "", r.attemptsUsed ? `${r.attemptsUsed} of ${r.attemptsAllowed}` : ""]));
  };
  const share = async () => {
    const text = `Ambassador learning: ${sums.filter((s) => s.delayed === 0).length} of ${sums.length} on time · ${delayedRows.length} delayed videos · avg FAQ ${scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : 0}%.`;
    try { if (navigator.share) { await navigator.share({ title: "Ambassador learning", text }); return; } await navigator.clipboard.writeText(text); toast("Summary copied — paste it anywhere."); } catch { /* closed */ }
  };
  function byVideo() {
    return data.videos.filter((v) => !subject || v.subject === subject).map((v) => {
      const list = data.rows.filter((r) => r.videoId === v.id && (!amb || r.ambassadorId === amb));
      const sc = list.map((r) => r.bestScore).filter((x): x is number => x != null);
      return { ...v, total: list.length, watched: list.filter((r) => r.watchedOn).length, avgPct: list.length ? Math.round(list.reduce((n, r) => n + r.pct, 0) / list.length) : 0,
        faqAvg: sc.length ? Math.round(sc.reduce((a, b) => a + b, 0) / sc.length) : null, below: list.filter(is.lowfaq).length, delayed: list.filter(is.delayed).length };
    });
  }

  return <>
    <PageHead title="Ambassador learning" sub={`${data.scope === "full" ? "All" : "Your"} ${data.ambassadors.length} Ambassador${data.ambassadors.length === 1 ? "" : "s"} · ${data.videos.length} video${data.videos.length === 1 ? "" : "s"} · staff-only columns in amber`}>
      <button className="btn red" disabled={!delayedAmbs.length || !data.ready} onClick={remindAll}><Icon n="bell" s="s" />Remind all delayed {delayedAmbs.length ? `(${delayedAmbs.length})` : ""}</button>
      <button className="btn" onClick={exportCsv} disabled={!data.rows.length}><Icon n="download" s="s" />Export</button>
      <button className="btn" onClick={() => void share()}><Icon n="send" s="s" />Share</button>
    </PageHead>
    {!data.ready && <div className="sample" style={{ flex: "none" }}>Target dates, reminders and extra FAQ attempts need <b>supabase/migrations/20261223_lms_sales.sql</b>. Run it in the Supabase SQL Editor, then refresh.</div>}

    <Tiles items={[
      { label: "On time", value: `${sums.filter((s) => s.delayed === 0).length} of ${sums.length}`, sub: "Ambassadors", tone: "white", icon: "check", onClick: () => setFilter("all") },
      { label: "Delayed videos", value: delayedRows.length, sub: `${delayedAmbs.length} Ambassador${delayedAmbs.length === 1 ? "" : "s"}`, tone: delayedRows.length ? "peach" : "white", icon: "clock", onClick: () => { setView("rows"); setFilter("delayed"); } },
      { label: "Avg FAQ score", value: scores.length ? `${Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)}%` : "—", sub: `pass ${data.rules.faqPassPct}%`, tone: "white", icon: "target" },
      { label: "Below pass", value: below.length, sub: below[0] ? `${first(below[0].ambassadorId)} · video ${below[0].sr}` : "nobody", tone: below.length ? "rose" : "white", icon: "flag", onClick: () => { setView("rows"); setFilter("lowfaq"); } },
      { label: "Reminders sent", value: data.reminders.week, sub: `this week · ${data.reminders.ledToWatch} led to a watch`, tone: "white", icon: "bell" },
    ]} />

    <div className="card">
      <div className="tabs lms-trk-bar">
        <select className="lms-in" value={amb} onChange={(e) => setAmb(e.target.value)}><option value="">All Ambassadors</option>{data.ambassadors.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <select className="lms-in" value={subject} onChange={(e) => setSubject(e.target.value)}><option value="">All subjects</option>{data.subjects.map((s) => <option key={s} value={s}>{s}</option>)}</select>
        {view === "rows" && ([["all", "All"], ["delayed", "Delayed"], ["lowfaq", "Low FAQ"], ["notstarted", "Not started"]] as [Filter, string][]).map(([k, l]) =>
          <button key={k} className={`tab ${filter === k ? "on" : ""}`} onClick={() => setFilter(k)}>{l} <span className="lms-cnt">{data.rows.filter((r) => (!amb || r.ambassadorId === amb) && (!subject || r.subject === subject) && is[k](r)).length}</span></button>)}
        <span style={{ flex: 1 }} />
        <div className="lms-seg">{([["amb", "By Ambassador"], ["video", "By video"], ["rows", "Rows"]] as [View, string][]).map(([k, l]) => <button key={k} className={view === k ? "on" : ""} onClick={() => setView(k)}>{l}</button>)}</div>
      </div>
      <div className="lms-scroll">
        {view === "rows" && <table className="lt lms-trk">
          <thead><tr><th>Ambassador</th><th>Video</th><th>Tags</th><th>Length</th><th>Watch %</th><th>FAQ done</th><th>Ideal watch</th>
            <th className="st">Target date</th><th className="st">Watched on</th><th className="st">Delay days</th><th className="st">Send reminder</th><th className="st">FAQ score</th><th className="st">FAQ answers</th></tr></thead>
          <tbody>
            {rows.slice(0, MAX_ROWS).map((r) => { const a = name.get(r.ambassadorId); return <tr key={`${r.ambassadorId}|${r.videoId}`}>
              <td><b>{a?.name}</b></td>
              <td>{r.sr}. {r.title}{r.subject && <div className="h">{r.subject}</div>}</td>
              <td><span className="lms-tagl">{r.tags.map((t) => <span key={t}>{t}</span>)}</span></td>
              <td className="num">{fmtLen(r.durationSec)}</td>
              <td className="num">{r.pct}%</td>
              <td>{r.faqCount === 0 ? <span className="mut">No FAQ</span> : r.faqDone ? "Yes" : "No"}</td>
              <td className="num">{fdate(r.idealDate)}</td>
              <td className="st num">{fdate(r.targetDate)}{r.targetMoved && <span className="mut" title="Moved from the ideal date"> *</span>} {a?.canEditTarget && data.ready && <button className="lnk" title="Change target date" onClick={() => setTarget(r)}><Icon n="edit" s="s" /></button>}</td>
              <td className="st num">{r.watchedOn ? fdate(r.watchedOn) : "—"}</td>
              <td className="st"><span className={`lms-delay d${dTone(r.delay)}`} title={r.delay > data.rules.escalateDays ? `Over ${data.rules.escalateDays} days — escalated to the Sales Manager` : undefined}>{r.delay} d</span></td>
              <td className="st">{r.watchedOn ? "—" : <><button className="btn sm" disabled={!data.ready || (a?.remindersToday ?? 0) >= data.rules.reminderCap} onClick={() => remindRow(r)}>Send reminder</button>{a?.lastReminderAt && <div className="h">last: {fdate(a.lastReminderAt)}</div>}</>}</td>
              <td className="st">{r.bestScore == null ? "—" : <span className={r.passed || r.bestScore >= r.passPct ? "" : "red"}>{r.bestScore}%</span>}{r.coaching && !r.coachingOpen && <div className="h red">Coaching due</div>}</td>
              <td className="st">{r.attemptsUsed ? <button className="lnk" onClick={() => setAnswers(r)}>View</button> : "—"}</td>
            </tr>; })}
            {rows.length > MAX_ROWS && <tr><td colSpan={13}><div className="empty">Showing the first {MAX_ROWS} of {rows.length}. Pick an Ambassador or a filter to see the rest.</div></td></tr>}
            {!rows.length && <tr><td colSpan={13}><div className="empty">{data.ambassadors.length ? (data.videos.length ? "Nothing matches this view." : "No learning videos are published yet.") : "No Ambassadors are linked to you yet."}</div></td></tr>}
          </tbody>
        </table>}
        {view === "amb" && <table className="lt">
          <thead><tr><th>Ambassador</th><th>Sales Executive</th><th>Progress</th><th>FAQ avg</th><th className="st">Delayed videos</th><th className="st">Max delay</th><th className="st">Last reminder</th><th /></tr></thead>
          <tbody>
            {sums.filter((s) => !amb || s.id === amb).map((s) => <tr key={s.id}>
              <td><button className="lnk" onClick={() => { setAmb(s.id); setView("rows"); setFilter("all"); }}>{s.name}</button>{s.maxDelay > data.rules.escalateDays && <> <Pill tone="rose">Escalated</Pill></>}</td>
              <td>{name.get(s.id)?.rmName ?? "—"}</td>
              <td><span className="lms-mbar"><i style={{ width: `${s.progress}%` }} /></span> {s.watched} of {s.total} · {s.progress}%</td>
              <td>{s.faqAvg == null ? "—" : `${s.faqAvg}%`}</td>
              <td className="st">{s.delayed}</td>
              <td className="st"><span className={`lms-delay d${dTone(s.maxDelay)}`}>{s.maxDelay} d</span></td>
              <td className="st">{s.lastReminderAt ? fdt(s.lastReminderAt) : "—"}</td>
              <td>{s.done ? <Pill tone="mint">Done</Pill> : s.delayed > 0 && <button className="btn sm" disabled={!data.ready} onClick={() => setRemind([{ ambassadorId: s.id, name: s.name, videoIds: [], what: `${s.delayed} delayed video${s.delayed === 1 ? "" : "s"}` }])}>Remind</button>}</td>
            </tr>)}
            {!sums.length && <tr><td colSpan={8}><div className="empty">No Ambassadors are linked to you yet.</div></td></tr>}
          </tbody>
        </table>}
        {view === "video" && <table className="lt">
          <thead><tr><th>Video</th><th>Subject</th><th>Watched by</th><th>Avg watch %</th><th>FAQ avg</th><th className="st">Below pass</th><th className="st">Delayed</th></tr></thead>
          <tbody>
            {byVideo().map((v) => <tr key={v.id}>
              <td>{v.sr}. {v.title}</td><td>{v.subject ?? "—"}</td>
              <td><span className="lms-mbar"><i style={{ width: `${v.total ? Math.round((v.watched / v.total) * 100) : 0}%` }} /></span> {v.watched} of {v.total}</td>
              <td>{v.avgPct}%</td><td>{v.faqAvg == null ? "—" : `${v.faqAvg}%`}</td><td className="st">{v.below}</td><td className="st">{v.delayed}</td>
            </tr>)}
            {!data.videos.length && <tr><td colSpan={7}><div className="empty">No learning videos are published yet.</div></td></tr>}
          </tbody>
        </table>}
      </div>
      <div className="foot">Delay days: 0 on time (green), 1–3 (amber), over 3 (red); counted in {data.rules.dayCounting === "working" ? "working days" : "calendar days"} from the target date. Over {data.rules.escalateDays} days escalates to the Sales Manager. At most {data.rules.reminderCap} reminder{data.rules.reminderCap === 1 ? "" : "s"} per Ambassador a day.</div>
    </div>

    {target && <TargetWin row={target} who={name.get(target.ambassadorId)?.name ?? "Ambassador"} onClose={() => setTarget(null)} onSaved={() => { setTarget(null); reload(); }} />}
    {answers && <AnswersWin row={answers} canAct={data.ready} onClose={() => setAnswers(null)} onChanged={reload} />}
    {remind && <RemindWin targets={remind} onClose={() => setRemind(null)} onSent={reload} />}
  </>;
}

/* ---------- target date (change logged) ---------- */
function TargetWin({ row, who, onClose, onSaved }: { row: TrackerRow; who: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [date, setDate] = useState(row.targetDate); const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<{ from: string | null; to: string; by: string; at: string }[] | null>(null);
  useEffect(() => { let live = true; lmsTargetLog(row.ambassadorId, row.videoId).then((r) => { if (live) setLog(r.data); }); return () => { live = false; }; }, [row.ambassadorId, row.videoId]);
  const save = async (d: string | null) => {
    setBusy(true); const r = await lmsSetTarget(row.ambassadorId, row.videoId, d); setBusy(false);
    toast(r.message); if (r.ok) onSaved();
  };
  return <Win small title={`Target date · ${who}`} onClose={onClose}><div className="win-b lms">
    <div className="mut" style={{ marginBottom: 8 }}>{row.sr}. {row.title} · ideal watch date {fdate(row.idealDate)}</div>
    <label className="lms-f">Target date<input type="date" className="lms-in" value={date} onChange={(e) => setDate(e.target.value)} /></label>
    <div className="lms-row" style={{ marginTop: 12 }}>
      {row.targetMoved && <button className="btn" disabled={busy} onClick={() => void save(null)}>Back to ideal date</button>}
      <span style={{ flex: 1 }} />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy || !date || date === row.targetDate} onClick={() => void save(date)}>Save</button>
    </div>
    <div className="lms-f" style={{ marginTop: 14 }}>Changes</div>
    {log == null ? <div className="mut">Loading…</div> : log.length ? <div className="lms-hist">{log.map((l, k) => <div key={k}><b>{l.from ? fdate(l.from) : "—"} → {fdate(l.to)}</b> <span className="mut">· {l.by} · {fdt(l.at)}</span></div>)}</div> : <div className="mut">Never changed — it is the ideal watch date.</div>}
  </div></Win>;
}

/* ---------- R7 · FAQ answers drawer ---------- */
function AnswersWin({ row, canAct, onClose, onChanged }: { row: TrackerRow; canAct: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<AttemptsView | null>(null); const [err, setErr] = useState("");
  const [pick, setPick] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [gen, setGen] = useState(0);
  useEffect(() => {
    let live = true;
    lmsAttempts(row.ambassadorId, row.videoId).then((r) => { if (!live) return; if (r.ok && r.data) { setData(r.data); setPick((p) => p ?? r.data!.bestId); } else setErr(r.message ?? "The answers could not be loaded."); });
    return () => { live = false; };
  }, [row.ambassadorId, row.videoId, gen]);
  const att = data?.attempts.find((a) => a.id === pick) ?? null;
  const act = async (fn: () => Promise<{ ok: boolean; message: string }>) => {
    setBusy(true); const r = await fn(); setBusy(false); toast(r.message);
    if (r.ok) { setGen((g) => g + 1); onChanged(); }
  };
  return <Win drawer title={data ? `${data.ambassador} · FAQ ${data.sr}. ${data.video}` : "FAQ answers"} onClose={onClose}><div className="win-b lms">
    {!data ? <div className="mut">{err || "Loading…"}</div> : <>
      <div className="lms-row" style={{ flexWrap: "wrap", gap: 6 }}>
        {data.passed ? <Pill tone="mint">Passed</Pill> : <Pill tone="rose">Not passed</Pill>}
        <span className="mut">Pass mark {data.passPct}% · {data.used} of {data.retakes + data.extra} attempt{data.retakes + data.extra === 1 ? "" : "s"} used{data.extra ? ` (${data.extra} extra allowed)` : ""}</span>
      </div>
      <div className="lms-chips" style={{ margin: "10px 0" }}>{data.attempts.map((a) => <button key={a.id} type="button" className={pick === a.id ? "on" : ""} onClick={() => setPick(a.id)}>Attempt {a.no}{!a.current ? ` (v${a.version})` : ""} · {a.score}%{a.id === data.bestId ? " ★" : ""}</button>)}</div>
      {att && <div className="lms-col" style={{ gap: 10 }}>
        <div className="mut">{fdt(att.at)} · {att.correct} of {att.total} right · {att.passed ? "passed" : "below the pass mark"}</div>
        {att.answers.map((q, k) => <div key={k} className={`lms-ans ${q.right ? "right" : "wrong"}`}>
          <div className="q"><Icon n={q.right ? "check" : "x"} s="s" /> {k + 1}. {q.question}</div>
          {q.options.map((o) => { const picked = q.picked.includes(o.id); return <div key={o.id} className={`o ${o.correct ? "c" : ""} ${picked ? "p" : ""}`}>{picked ? "● " : "○ "}{o.text}{o.correct ? " · right answer" : ""}</div>; })}
        </div>)}
      </div>}
      {!data.attempts.length && <div className="mut">No attempts yet.</div>}
      <div className="lms-row" style={{ marginTop: 14, flexWrap: "wrap" }}>
        <span style={{ flex: 1 }} />
        {data.canAllow && <button className="btn" disabled={busy || !canAct} onClick={() => void act(() => lmsAllowAttempt(row.ambassadorId, row.videoId))}>Allow one more attempt</button>}
        {data.coachingOpen ? <span className="mut">A coaching follow-up is open.</span>
          : <button className="btn red" disabled={busy || !canAct || !att} onClick={() => void act(() => lmsCreateCoaching(row.ambassadorId, row.videoId, att?.id ?? null))}>Create coaching follow-up</button>}
      </div>
    </>}
  </div></Win>;
}
