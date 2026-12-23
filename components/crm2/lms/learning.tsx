"use client";
// Learning content (screens Z1 and Z2): the ordered path every Ambassador follows, the Subjects it is
// grouped by, and the editor for one video with its FAQ builder and "Preview as Ambassador".
// Admin edits; a Sales Manager with View access sees everything read-only. The server repeats every
// check (app/lib/lms/content.ts), so this screen only helps the admin get it right first time.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  lmsArchiveSubject, lmsGetLearning, lmsGetLearningVideo, lmsReorderLearning, lmsSaveLearningVideo, lmsSaveSubject, lmsSetLearningStatus,
  type LmsLearningView,
} from "@/app/crm/lms-actions";
import {
  FAQ_KINDS, MAX_FAQ, MAX_OPTIONS, SUBJECT_TONES, fmtLen, fmtPath, learningIssues, questionIssues,
  type ContentLogRow, type FaqKind, type FaqQuestion, type LearningInput, type LearningVideo, type LmsSubject,
} from "@/app/lib/lms/content-types";
import { TONES } from "@/app/lib/crm2/config";
import { Icon, Pill, Tiles, Win, fmt, toneStyle, useToast } from "../ui";
import { Check, History, MediaBox, NotReady, PageHead, StatusPill, TagInput, Thumb, downloadCsv } from "./parts";

const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10));
type Tab = "path" | "published" | "draft" | "archived";

export function LearningPage() {
  const toast = useToast();
  const [view, setView] = useState<LmsLearningView | null>(null);
  const [gen, setGen] = useState(0);
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [tab, setTab] = useState<Tab>("path");
  const [q, setQ] = useState("");
  const [subjectsOpen, setSubjectsOpen] = useState(false);
  const [order, setOrder] = useState<string[] | null>(null);
  const [drag, setDrag] = useState<{ id: string; over: string | null } | null>(null);
  const reload = () => setGen((g) => g + 1);
  useEffect(() => { let live = true; lmsGetLearning().then((v) => { if (live) { setView(v); setOrder(null); } }); return () => { live = false; }; }, [gen]);

  const data = view?.data ?? null;
  const subjects = useMemo(() => data?.subjects ?? [], [data]);
  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const path = useMemo(() => {
    const vids = (data?.videos ?? []).filter((v) => v.status !== "archived");
    if (!order) return vids;
    const byId = new Map(vids.map((v) => [v.id, v]));
    return order.map((id) => byId.get(id)).filter((v): v is LearningVideo => !!v);
  }, [data, order]);

  if (!view) return <div className="card grow"><div className="empty">Loading learning content…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Learning content could not be loaded."}</div></div>;
  if (!view.ready || !data) return <NotReady message={view.message} />;
  const canEdit = view.canEdit;

  if (editing) return <VideoEditor key={editing} id={editing === "new" ? null : editing} canEdit={canEdit} subjects={subjects} pathLen={path.length} defaults={view.defaults}
    onSubjects={() => setSubjectsOpen(true)} subjectsWin={subjectsOpen && <SubjectsWin subjects={subjects} canEdit={canEdit} onClose={() => setSubjectsOpen(false)} onChanged={reload} />}
    onClose={(changed) => { setEditing(null); if (changed) reload(); }} />;

  const all = data.videos;
  const published = all.filter((v) => v.status === "published");
  const drafts = all.filter((v) => v.status === "draft");
  const archived = all.filter((v) => v.status === "archived");
  const pathSec = published.reduce((t, v) => t + (v.durationSec ?? 0), 0);
  const faqTotal = published.reduce((t, v) => t + v.faqCount, 0);
  const srOf = new Map(path.map((v, i) => [v.id, i + 1]));

  const source = tab === "path" ? path : tab === "published" ? path.filter((v) => v.status === "published") : tab === "draft" ? path.filter((v) => v.status === "draft") : archived;
  const needle = q.trim().toLowerCase();
  const list = needle ? source.filter((v) => [v.title, v.description, subjectById.get(v.subjectId ?? "")?.name ?? "", ...v.tags].join(" ").toLowerCase().includes(needle)) : source;
  const canDrag = canEdit && tab === "path" && !needle && path.length > 1;

  const drop = async (targetId: string) => {
    if (!drag || drag.id === targetId) { setDrag(null); return; }
    const ids = path.map((v) => v.id);
    const from = ids.indexOf(drag.id); const to = ids.indexOf(targetId);
    ids.splice(from, 1); ids.splice(to, 0, drag.id);
    setDrag(null); setOrder(ids);
    const r = await lmsReorderLearning(ids);
    toast(r.message);
    reload();
  };

  const exportCsv = () => downloadCsv("lms-learning-content", ["Sr. No.", "Subject", "Video name", "Tags", "Length", "Ideal day", "FAQ questions", "Pass %", "Retakes", "Required", "Sequential lock", "Status", "Version", "Completed", "Should have by now", "Video link"],
    [...path, ...archived].map((v) => {
      const st = data.stats[v.id];
      return [srOf.get(v.id) ?? "", subjectById.get(v.subjectId ?? "")?.name ?? "", v.title, v.tags.join(", "), fmtLen(v.durationSec), `Day ${v.idealDay}`, v.faqCount, v.faqPassPct, v.faqRetakes, v.isRequired ? "Yes" : "No", v.sequentialLock ? "Yes" : "No", v.status, v.version, st?.watched ?? "", st?.due ?? "", v.videoUrl ?? ""];
    }));

  return <>
    <PageHead title="Learning content" sub={<>The ordered path every Ambassador follows.{canEdit ? " Drag to reorder." : " You have view access only."}</>}>
      <button className="btn" onClick={() => setSubjectsOpen(true)}><Icon n="layers" s="s" />Subjects</button>
      <button className="btn" onClick={exportCsv} disabled={!all.length}><Icon n="download" s="s" />Export</button>
      {canEdit && <button className="btn red" onClick={() => setEditing("new")}><Icon n="plus" s="s" />Add learning video</button>}
    </PageHead>

    <Tiles items={[
      { label: "Videos", value: fmt(path.length), sub: `${published.length} published · ${drafts.length} draft`, tone: "white", icon: "video" },
      { label: "Path length", value: fmtPath(pathSec), sub: "to watch · published videos", tone: "white", icon: "clock" },
      { label: "FAQ questions", value: fmt(faqTotal), sub: `pass ${view.defaults.faqPassPct}% by default`, tone: "white", icon: "list" },
      data.dropOff
        ? { label: "Highest drop-off", value: `Video ${srOf.get(data.dropOff.videoId) ?? "—"}`, sub: `at ${fmtLen(data.dropOff.atSec)} · ${data.dropOff.people} Ambassador${data.dropOff.people === 1 ? "" : "s"} stopped there`, tone: "white", icon: "trend" }
        : { label: "Highest drop-off", value: "—", sub: data.progressReady ? `no one has stopped part-way · ${data.ambassadors} Ambassadors` : "run the learning migration to start tracking", tone: "white", icon: "trend" },
    ]} />

    <div className="card grow" style={{ minHeight: 0 }}>
      <div className="tabs">
        {([["path", "Path", path.length], ["published", "Published", published.length], ["draft", "Drafts", drafts.length], ["archived", "Archived", archived.length]] as [Tab, string, number][]).map(([k, l, c]) =>
          <button key={k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l} <span className="lms-cnt">{c}</span></button>)}
        <span style={{ flex: 1 }} />
        <div className="lms-search"><Icon n="search" s="s" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, subject or tag" /></div>
      </div>
      {list.length ? <div className="lms-scroll"><table className="lt lms-path">
        <thead><tr><th style={{ width: 56 }}>Sr.</th><th>Subject</th><th>Video name</th><th>Tags</th><th>Length</th><th>Ideal day</th><th>FAQ</th><th>Status</th><th title="Ambassadors who watched it ÷ Ambassadors who should have by now">Completed</th><th /></tr></thead>
        <tbody>{list.map((v) => {
          const sub = subjectById.get(v.subjectId ?? ""); const st = data.stats[v.id];
          return <tr key={v.id} draggable={canDrag} className={`${drag?.id === v.id ? "dragging" : ""} ${drag?.over === v.id && drag.id !== v.id ? "over" : ""}`}
            onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", v.id); setDrag({ id: v.id, over: null }); }}
            onDragOver={(e) => { if (!drag) return; e.preventDefault(); if (drag.over !== v.id) setDrag({ ...drag, over: v.id }); }}
            onDragEnd={() => setDrag(null)} onDrop={(e) => { e.preventDefault(); void drop(v.id); }}>
            <td className="sr">{canDrag && <span className="grip" title="Drag to reorder">⠿</span>}{v.status === "archived" ? "—" : srOf.get(v.id)}</td>
            <td>{sub ? <span className="pill" style={toneStyle(sub.tone)}>{sub.name}</span> : <span className="mut">No subject</span>}</td>
            <td><div className="nm"><Thumb url={v.thumbnailUrl} /><div><b>{v.title}</b>{v.version > 1 && <div className="h">Version {v.version}</div>}</div></div></td>
            <td><div className="lms-tagl">{v.tags.map((t) => <span key={t}>{t}</span>)}</div></td>
            <td className="num">{fmtLen(v.durationSec)}</td>
            <td style={{ whiteSpace: "nowrap" }}>Day {v.idealDay}</td>
            <td style={{ whiteSpace: "nowrap" }}>{v.faqCount} Q</td>
            <td><StatusPill status={v.status} /></td>
            <td className="num" title={st?.watched == null ? "Run supabase/migrations/20261223_lms_learning.sql to start counting" : undefined}>{v.status === "published" ? `${st?.watched ?? "—"} / ${st?.due ?? 0}` : "—"}</td>
            <td style={{ textAlign: "right" }}><button className="btn sm" onClick={() => setEditing(v.id)}>{canEdit && v.status !== "archived" ? "Edit" : "View"}</button></td>
          </tr>;
        })}</tbody>
      </table></div>
        : <div className="empty"><Icon n="video" s="l" /><div style={{ marginTop: 8 }}>{needle ? "No video matches that search." : tab === "archived" ? "No archived videos." : all.length ? "Nothing here." : canEdit ? "No learning videos yet. Add the first one — it becomes Sr. No. 1 on every Ambassador's path." : "No learning videos yet."}</div></div>}
      <div className="foot">Completed = Ambassadors who watched it ÷ Ambassadors who should have by now (their ideal day has arrived). Reordering keeps everyone&apos;s progress; archived videos leave the path but keep their watch history.</div>
    </div>
    {subjectsOpen && <SubjectsWin subjects={subjects} canEdit={canEdit} onClose={() => setSubjectsOpen(false)} onChanged={reload} />}
  </>;
}

/* ---------- Subjects ---------- */
function SubjectsWin({ subjects, canEdit, onClose, onChanged }: { subjects: LmsSubject[]; canEdit: boolean; onClose: () => void; onChanged: () => void }) {
  const toast = useToast();
  const rows = subjects;
  const [edit, setEdit] = useState<{ id: string | null; name: string; tone: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const save = async () => {
    if (!edit) return;
    setBusy(true);
    const r = await lmsSaveSubject(edit.id, edit.name, edit.tone);
    setBusy(false); toast(r.message);
    if (r.ok) { setEdit(null); onChanged(); }
  };
  const archive = async (s: LmsSubject) => {
    setBusy(true);
    const r = await lmsArchiveSubject(s.id, !s.archived);
    setBusy(false); toast(r.message);
    if (r.ok) onChanged();
  };
  const shown = rows.filter((s) => showArchived || !s.archived);
  const editor = edit && <div className="lms-subj-edit">
    <input className="lms-in" autoFocus value={edit.name} maxLength={60} placeholder="Subject name, e.g. Selling skills" onChange={(e) => setEdit({ ...edit, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") void save(); if (e.key === "Escape") setEdit(null); }} />
    <div className="lms-swatches">{SUBJECT_TONES.map((t) => <button key={t} type="button" className={edit.tone === t ? "on" : ""} style={{ background: TONES[t].bg, borderColor: TONES[t].mk }} title={TONES[t].name} onClick={() => setEdit({ ...edit, tone: t })} />)}</div>
    <button className="btn sm red" disabled={busy || !edit.name.trim()} onClick={() => void save()}>{edit.id ? "Save" : "Add"}</button>
    <button className="btn sm" onClick={() => setEdit(null)}>Cancel</button>
  </div>;
  return <Win title="Subjects" small onClose={onClose}><div className="win-b lms">
    <p className="lms-note">Subjects group the learning videos (Ambassador program, Altus OS, Selling skills…). Archiving a subject keeps it on the videos that already use it.</p>
    <div className="lms-subj">
      {shown.map((s) => edit?.id === s.id ? <div key={s.id}>{editor}</div> : <div key={s.id} className={`sr ${s.archived ? "arch" : ""}`}>
        <span className="pill" style={toneStyle(s.tone)}>{s.name}</span>
        <span className="mut">{s.videoCount} video{s.videoCount === 1 ? "" : "s"}{s.archived ? " · archived" : ""}</span>
        <span style={{ flex: 1 }} />
        {canEdit && !s.archived && <button className="btn sm ghost" onClick={() => setEdit({ id: s.id, name: s.name, tone: s.tone })}><Icon n="edit" s="s" />Rename</button>}
        {canEdit && <button className="btn sm ghost" disabled={busy} onClick={() => void archive(s)}><Icon n={s.archived ? "refresh" : "archive"} s="s" />{s.archived ? "Restore" : "Archive"}</button>}
      </div>)}
      {!shown.length && !edit && <div className="empty" style={{ padding: 20 }}>No subjects yet.</div>}
      {edit && !edit.id && editor}
    </div>
    <div className="lms-row">
      {rows.some((s) => s.archived) && <Check on={showArchived} onChange={setShowArchived} label="Show archived" />}
      <span style={{ flex: 1 }} />
      {canEdit && !edit && <button className="btn red" onClick={() => setEdit({ id: null, name: "", tone: SUBJECT_TONES[rows.length % SUBJECT_TONES.length] })}><Icon n="plus" s="s" />Add subject</button>}
    </div>
  </div></Win>;
}

/* ---------- Z2 · add or edit a learning video ---------- */
type Draft = LearningInput & { questions: FaqQuestion[] };
const blankQuestion = (kind: FaqKind): FaqQuestion => kind === "truefalse"
  ? { kind, question: "", options: [{ id: "true", text: "True", correct: true }, { id: "false", text: "False", correct: false }], explanation: "" }
  : { kind, question: "", options: [{ id: uid(), text: "", correct: true }, { id: uid(), text: "", correct: false }, { id: uid(), text: "", correct: false }], explanation: "" };

function newDraft(pathLen: number, defaults: { faqPassPct: number; faqRetakes: number }): Draft {
  return { sortOrder: pathLen + 1, subjectId: null, title: "", description: "", tags: [], videoUrl: null, thumbnailUrl: null, durationSec: null, idealDay: 1,
    isRequired: true, sequentialLock: true, requireRewatch: false, faqPassPct: defaults.faqPassPct, faqRetakes: defaults.faqRetakes, faqShuffle: true, questions: [] };
}

function VideoEditor({ id, canEdit, subjects, pathLen, defaults, onClose, onSubjects, subjectsWin }: {
  id: string | null; canEdit: boolean; subjects: LmsSubject[]; pathLen: number; defaults: { faqPassPct: number; faqRetakes: number };
  onClose: (changed: boolean) => void; onSubjects: () => void; subjectsWin: ReactNode;
}) {
  const toast = useToast();
  const [video, setVideo] = useState<LearningVideo | null>(null);
  const [log, setLog] = useState<ContentLogRow[]>([]);
  const [draft, setDraft] = useState<Draft | null>(() => (id ? null : newDraft(pathLen, defaults)));
  const [savedJson, setSavedJson] = useState(() => (id ? "" : JSON.stringify(newDraft(pathLen, defaults))));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [tried, setTried] = useState(false);
  const [preview, setPreview] = useState(false);
  const changedAny = useRef(false);
  const [currentId, setCurrentId] = useState(id);

  useEffect(() => {
    if (!currentId) return;
    let live = true;
    lmsGetLearningVideo(currentId).then((r) => {
      if (!live) return;
      if (!r.ok || !r.video) { setError(r.message ?? "The video could not be loaded."); return; }
      const v = r.video;
      const d: Draft = { sortOrder: v.status === "archived" ? null : v.sortOrder, subjectId: v.subjectId, title: v.title, description: v.description, tags: v.tags, videoUrl: v.videoUrl, thumbnailUrl: v.thumbnailUrl,
        durationSec: v.durationSec, idealDay: v.idealDay, isRequired: v.isRequired, sequentialLock: v.sequentialLock, requireRewatch: v.requireRewatch,
        faqPassPct: v.faqPassPct, faqRetakes: v.faqRetakes, faqShuffle: v.faqShuffle, questions: r.questions };
      setVideo(v); setLog(r.log); setDraft(d); setSavedJson(JSON.stringify(d));
    });
    return () => { live = false; };
  }, [currentId]);

  if (error) return <div className="card grow"><div className="empty">{error}<div style={{ marginTop: 10 }}><button className="btn" onClick={() => onClose(false)}>Back to learning content</button></div></div></div>;
  if (!draft) return <div className="card grow"><div className="empty">Loading video…</div></div>;

  const archived = video?.status === "archived";
  const editable = canEdit && !archived;
  const status = video?.status ?? "draft";
  const dirty = JSON.stringify(draft) !== savedJson;
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => d && ({ ...d, [k]: v }));
  const setQ = (i: number, q: FaqQuestion) => set("questions", draft.questions.map((x, j) => (j === i ? q : x)));
  const moveQ = (i: number, by: number) => { const qs = [...draft.questions]; const j = i + by; if (j < 0 || j >= qs.length) return; [qs[i], qs[j]] = [qs[j], qs[i]]; set("questions", qs); };
  const publishIssues = learningIssues(draft, draft.questions, true);
  const draftIssues = learningIssues(draft, draft.questions, false);

  const back = () => { if (dirty && editable && !confirm("Leave without saving your changes?")) return; onClose(changedAny.current); };
  const save = async (intent: "draft" | "publish" | "keep") => {
    setTried(true);
    const issues = intent === "publish" || (intent === "keep" && status === "published") ? publishIssues : draftIssues;
    if (issues.length) { toast(issues[0]); return; }
    setBusy(true);
    const { questions, ...input } = draft;
    const r = await lmsSaveLearningVideo(currentId, input, questions, intent);
    setBusy(false); toast(r.message);
    if (!r.ok) return;
    changedAny.current = true;
    if (!currentId && r.id) { setCurrentId(r.id); return; }
    const again = await lmsGetLearningVideo(r.id ?? currentId!);
    if (again.ok && again.video) {
      const v = again.video;
      const d: Draft = { ...draft, sortOrder: v.sortOrder, questions: again.questions };
      setVideo(v); setLog(again.log); setDraft(d); setSavedJson(JSON.stringify(d)); setTried(false);
    }
  };
  const setStatus = async (next: "archived" | "draft") => {
    if (next === "archived" && !confirm("Archive this video? It leaves every Ambassador's path; watch history is kept and you can restore it later.")) return;
    setBusy(true);
    const r = await lmsSetLearningStatus(currentId!, next);
    setBusy(false); toast(r.message);
    if (r.ok) { changedAny.current = true; onClose(true); }
  };

  const title = currentId ? `${archived ? "View" : editable ? "Edit" : "View"} video${video && !archived ? ` ${video.sortOrder}` : ""}` : "Add learning video";
  return <>
    <PageHead crumb={<><button className="lnk" onClick={back}>Learning content</button><Icon n="chevr" s="s" /><span>{title}</span></>}
      title={draft.title.trim() || (currentId ? "Untitled video" : "New learning video")}
      sub={<>{video ? <><StatusPill status={status} /> <span className="mut">· version {video.version}</span></> : <Pill tone="butter">New · not saved yet</Pill>}{dirty && editable && <span className="chg" style={{ marginLeft: 8 }}><Icon n="edit" s="s" />Unsaved changes</span>}</>}>
      <button className="btn" onClick={back}><Icon n="chevl" s="s" />Back</button>
      {canEdit && currentId && !archived && <button className="btn" disabled={busy} onClick={() => void setStatus("archived")}><Icon n="archive" s="s" />Archive</button>}
      {canEdit && archived && <button className="btn red" disabled={busy} onClick={() => void setStatus("draft")}><Icon n="refresh" s="s" />Restore as draft</button>}
    </PageHead>

    <div className="lms-grid2 lms-edit">
      <div className="card">
        <div className="card-h"><span className="hi" style={toneStyle("sky")}><Icon n="video" /></span><h3>Video details</h3></div>
        <div className="card-b lms-form">
          <MediaBox value={{ videoUrl: draft.videoUrl, thumbnailUrl: draft.thumbnailUrl, durationSec: draft.durationSec }} disabled={!editable} onBusy={setUploading}
            onChange={(m) => setDraft((d) => d && ({ ...d, ...m }))} />
          <div className="lms-f2">
            <div className="fld"><label>Sr. No.</label><input type="number" min={1} max={Math.max(1, pathLen + (currentId ? 0 : 1))} disabled={!editable} value={draft.sortOrder ?? ""} onChange={(e) => set("sortOrder", e.target.value === "" ? null : Number(e.target.value))} /></div>
            <div className="fld"><label>Ideal watch day (after joining)</label><div className="lms-dayin"><span>Day</span><input type="number" min={0} max={3650} disabled={!editable} value={Number.isFinite(draft.idealDay) ? draft.idealDay : ""} onChange={(e) => set("idealDay", e.target.value === "" ? NaN : Number(e.target.value))} /></div></div>
          </div>
          <div className="fld"><label>Subject {editable && <button type="button" className="lnk" onClick={onSubjects}>Manage subjects</button>}</label>
            <select disabled={!editable} value={draft.subjectId ?? ""} onChange={(e) => set("subjectId", e.target.value || null)}>
              <option value="">No subject</option>
              {subjects.filter((s) => !s.archived || s.id === draft.subjectId).map((s) => <option key={s.id} value={s.id}>{s.name}{s.archived ? " (archived)" : ""}</option>)}
            </select></div>
          <div className={`fld ${tried && !draft.title.trim() ? "miss" : ""}`}><label>Video name</label><input disabled={!editable} maxLength={160} value={draft.title} placeholder="e.g. Handling the five common objections" onChange={(e) => set("title", e.target.value)} /></div>
          <div className="fld"><label>Tags</label><TagInput value={draft.tags} disabled={!editable} onChange={(t) => set("tags", t)} /></div>
          <div className="fld"><label>Description</label><textarea rows={3} disabled={!editable} maxLength={2000} value={draft.description} placeholder="What the Ambassador learns from it" onChange={(e) => set("description", e.target.value)} /></div>
          <div className="lms-checks">
            <Check on={draft.isRequired} disabled={!editable} onChange={(v) => set("isRequired", v)} label="Required" hint="Counts towards the learning path; needs at least one FAQ question to publish" />
            <Check on={draft.sequentialLock} disabled={!editable} onChange={(v) => set("sequentialLock", v)} label="Sequential lock" hint="Locked until the video before it is watched" />
            <Check on={draft.requireRewatch} disabled={!editable} onChange={(v) => set("requireRewatch", v)} label="Require rewatch on new version" hint="When the video file is replaced, Ambassadors who watched the old one must watch again" />
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-h"><span className="hi" style={toneStyle("rose")}><Icon n="list" /></span><h3>FAQ builder</h3>
          <span style={{ flex: 1 }} />
          <span className="lms-num"><span>Pass</span><input className="lms-in" type="number" min={0} max={100} disabled={!editable} value={draft.faqPassPct} onChange={(e) => set("faqPassPct", Math.min(100, Math.max(0, Number(e.target.value) || 0)))} /><span>%</span></span>
          <span className="lms-num"><span>Retakes</span><input className="lms-in" type="number" min={1} max={10} disabled={!editable} value={draft.faqRetakes} onChange={(e) => set("faqRetakes", Math.min(10, Math.max(1, Number(e.target.value) || 1)))} /></span>
          <Check on={draft.faqShuffle} disabled={!editable} onChange={(v) => set("faqShuffle", v)} label="Shuffle" hint="Questions and answers are shown in a different order each attempt" />
        </div>
        <div className="card-b">
          {draft.questions.map((qn, i) => <QuestionCard key={qn.id ?? `n${i}`} n={i + 1} q={qn} total={draft.questions.length} editable={editable} showIssues={tried}
            onChange={(x) => setQ(i, x)} onMove={(by) => moveQ(i, by)} onRemove={() => set("questions", draft.questions.filter((_, j) => j !== i))} />)}
          {!draft.questions.length && <div className="empty" style={{ padding: 24 }}>No questions yet.{draft.isRequired ? " A required video needs at least one before it can be published." : ""}</div>}
          {tried && publishIssues.length > 0 && <div className="lms-issues"><b>Before publishing:</b><ul>{publishIssues.map((p) => <li key={p}>{p}</li>)}</ul></div>}
          <div className="lms-row" style={{ marginTop: 10 }}>
            {editable && draft.questions.length < MAX_FAQ && <AddQuestion onAdd={(k) => set("questions", [...draft.questions, blankQuestion(k)])} />}
            <span style={{ flex: 1 }} />
            <button className="btn" onClick={() => setPreview(true)}><Icon n="user" s="s" />Preview as Ambassador</button>
            {editable && status !== "published" && <button className="btn" disabled={busy || uploading} onClick={() => void save("draft")}>Save draft</button>}
            {editable && status === "published" && <button className="btn" disabled={busy || uploading} onClick={() => void save("draft")} title="Takes it off every Ambassador's path until published again">Unpublish</button>}
            {editable && status === "published" && <button className="btn red" disabled={busy || uploading || !dirty} onClick={() => void save("keep")}><Icon n="check" s="s" />{busy ? "Saving…" : "Save changes"}</button>}
            {editable && status !== "published" && <button className="btn red" disabled={busy || uploading} onClick={() => void save("publish")}><Icon n="check" s="s" />{busy ? "Saving…" : "Publish"}</button>}
          </div>
          {uploading && <div className="lms-hint" style={{ textAlign: "right" }}>Saving is held until the upload finishes.</div>}
        </div>
      </div>
    </div>

    {currentId && <div className="card">
      <div className="card-h"><span className="hi" style={toneStyle("slate")}><Icon n="clock" /></span><h3>Version history</h3><span className="sub">Every change, with who and when</span></div>
      <History log={log} />
    </div>}

    {preview && <PreviewWin draft={draft} subject={subjects.find((s) => s.id === draft.subjectId) ?? null} onClose={() => setPreview(false)} />}
    {subjectsWin}
  </>;
}

function AddQuestion({ onAdd }: { onAdd: (k: FaqKind) => void }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button className="btn" onClick={() => setOpen(true)}><Icon n="plus" s="s" />Add question</button>;
  return <span className="lms-addq">{FAQ_KINDS.map((k) => <button key={k.v} className="btn sm" onClick={() => { onAdd(k.v); setOpen(false); }}>{k.l}</button>)}<button className="btn sm ghost" onClick={() => setOpen(false)}><Icon n="x" s="s" /></button></span>;
}

function QuestionCard({ n, q, total, editable, showIssues, onChange, onMove, onRemove }: { n: number; q: FaqQuestion; total: number; editable: boolean; showIssues: boolean; onChange: (q: FaqQuestion) => void; onMove: (by: number) => void; onRemove: () => void }) {
  const issues = showIssues ? questionIssues(q) : [];
  const toggle = (oid: string) => onChange({ ...q, options: q.options.map((o) => (q.kind === "multi" ? (o.id === oid ? { ...o, correct: !o.correct } : o) : { ...o, correct: o.id === oid })) });
  const changeKind = (k: FaqKind) => {
    if (k === q.kind) return;
    if (k === "truefalse") onChange({ ...q, kind: k, options: [{ id: "true", text: "True", correct: true }, { id: "false", text: "False", correct: false }] });
    else if (q.kind === "truefalse") onChange({ ...blankQuestion(k), question: q.question, explanation: q.explanation });
    else { let seen = false; onChange({ ...q, kind: k, options: k === "single" ? q.options.map((o) => { const c = o.correct && !seen; if (o.correct) seen = true; return { ...o, correct: c }; }) : q.options }); }
  };
  return <div className={`lms-q ${issues.length ? "bad" : ""}`}>
    <div className="qh">
      <span className="qn">Q{n} ·</span>
      {editable ? <select className="lms-in" value={q.kind} onChange={(e) => changeKind(e.target.value as FaqKind)}>{FAQ_KINDS.map((k) => <option key={k.v} value={k.v}>{k.l}</option>)}</select> : <span className="mut">{FAQ_KINDS.find((k) => k.v === q.kind)?.l}</span>}
      <span style={{ flex: 1 }} />
      {editable && <>
        <button className="ib" disabled={n === 1} onClick={() => onMove(-1)} title="Move up"><Icon n="chevu" s="s" /></button>
        <button className="ib" disabled={n === total} onClick={() => onMove(1)} title="Move down"><Icon n="chevd" s="s" /></button>
        <button className="ib" onClick={() => { if (!q.question.trim() || confirm(`Remove Q${n}?`)) onRemove(); }} title="Remove question"><Icon n="x" s="s" /></button>
      </>}
    </div>
    {editable ? <textarea className="qt" rows={2} maxLength={500} value={q.question} placeholder="Type the question" onChange={(e) => onChange({ ...q, question: e.target.value })} /> : <div className="qt ro">{q.question}</div>}
    <div className="lms-opts">
      {q.options.map((o) => <span key={o.id} className={`opt ${o.correct ? "right" : ""}`}>
        <button type="button" className="mk" disabled={!editable} onClick={() => toggle(o.id)} title={o.correct ? "Right answer" : "Mark as right answer"}>{o.correct ? <Icon n="check" s="s" /> : null}</button>
        {editable && q.kind !== "truefalse" ? <input value={o.text} maxLength={200} placeholder="Answer" onChange={(e) => onChange({ ...q, options: q.options.map((x) => (x.id === o.id ? { ...x, text: e.target.value } : x)) })} /> : <span className="ot">{o.text}</span>}
        {editable && q.kind !== "truefalse" && q.options.length > 2 && <button type="button" className="rm" onClick={() => onChange({ ...q, options: q.options.filter((x) => x.id !== o.id) })} title="Remove answer"><Icon n="x" s="s" /></button>}
      </span>)}
      {editable && q.kind !== "truefalse" && q.options.length < MAX_OPTIONS && <button type="button" className="btn sm ghost" onClick={() => onChange({ ...q, options: [...q.options, { id: uid(), text: "", correct: false }] })}><Icon n="plus" s="s" />Answer</button>}
    </div>
    <div className="qx">{editable ? <input value={q.explanation} maxLength={500} placeholder="Explanation shown after submit (optional)" onChange={(e) => onChange({ ...q, explanation: e.target.value })} /> : q.explanation ? <span>Explanation: {q.explanation}</span> : null}</div>
    <div className="qhint">{q.kind === "multi" ? "Tick every right answer." : "Tick the one right answer."}</div>
    {issues.length > 0 && <div className="qerr">This question: {issues.join(", ")}.</div>}
  </div>;
}

/* ---------- Preview as Ambassador ---------- */
function shuffled<T>(arr: T[], on: boolean): T[] {
  if (!on) return arr;
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function PreviewWin({ draft, subject, onClose }: { draft: Draft; subject: LmsSubject | null; onClose: () => void }) {
  const [attempt, setAttempt] = useState(1);
  const qs = useMemo(() => shuffled(draft.questions.map((q, i) => ({ ...q, key: q.id ?? `q${i}`, options: q.kind === "truefalse" ? q.options : shuffled(q.options, draft.faqShuffle) })), draft.faqShuffle),
    // A new attempt reshuffles, as the real FAQ does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft.questions, draft.faqShuffle, attempt]);
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const [done, setDone] = useState(false);
  const pick = (k: string, oid: string, multi: boolean) => { if (done) return; setPicked((p) => ({ ...p, [k]: multi ? (p[k]?.includes(oid) ? p[k].filter((x) => x !== oid) : [...(p[k] ?? []), oid]) : [oid] })); };
  const rightOf = (q: (typeof qs)[number]) => { const want = q.options.filter((o) => o.correct).map((o) => o.id).sort().join("|"); return (picked[q.key] ?? []).slice().sort().join("|") === want; };
  const score = qs.length ? Math.round((qs.filter(rightOf).length / qs.length) * 100) : 0;
  const passed = score >= draft.faqPassPct;
  const allAnswered = qs.every((q) => (picked[q.key] ?? []).length > 0);
  return <Win title={<>Preview <span className="mut" style={{ fontWeight: 500 }}>· what an Ambassador sees</span></>} onClose={onClose}><div className="win-b lms lms-prev">
    <div className="lms-player">{draft.videoUrl ? <video src={draft.videoUrl} poster={draft.thumbnailUrl ?? undefined} controls preload="metadata" playsInline /> : <div className="ph"><span className="pm"><Icon n="video" s="l" /><span>No video yet</span></span></div>}</div>
    <div className="pv-h">{subject && <span className="pill" style={toneStyle(subject.tone)}>{subject.name}</span>}<b>{draft.title || "Untitled video"}</b><span className="mut">{fmtLen(draft.durationSec)} · Day {draft.idealDay}</span></div>
    {draft.description && <p className="mut" style={{ margin: "4px 0 0" }}>{draft.description}</p>}
    <div className="lms-note" style={{ marginTop: 8 }}>In the real player he cannot skip ahead, and the FAQ opens only once he has watched the required part of the video. This preview lets you try the questions straight away.</div>
    <h4 className="pv-t">FAQ · {qs.length} question{qs.length === 1 ? "" : "s"} · pass {draft.faqPassPct}% · {draft.faqRetakes} attempt{draft.faqRetakes === 1 ? "" : "s"}</h4>
    {!qs.length && <div className="empty" style={{ padding: 16 }}>This video has no FAQ.</div>}
    {qs.map((q, i) => {
      const multi = q.kind === "multi"; const mine = picked[q.key] ?? []; const ok = done && rightOf(q);
      return <div key={q.key} className={`lms-q pv ${done ? (ok ? "ok" : "bad") : ""}`}>
        <div className="qh"><span className="qn">Q{i + 1}</span><span className="mut">{multi ? "Pick every right answer" : "Pick one"}</span>{done && <span style={{ marginLeft: "auto" }}>{ok ? <Pill tone="mint">Right</Pill> : <Pill tone="rose">Wrong</Pill>}</span>}</div>
        <div className="qt ro">{q.question || "(no question text)"}</div>
        <div className="lms-opts">{q.options.map((o) => <button key={o.id} type="button" className={`opt pick ${mine.includes(o.id) ? "sel" : ""} ${done && o.correct ? "right" : ""}`} onClick={() => pick(q.key, o.id, multi)}>{o.text || "(empty answer)"}</button>)}</div>
        {done && q.explanation && <div className="qx"><span>Explanation: {q.explanation}</span></div>}
      </div>;
    })}
    {qs.length > 0 && <div className="lms-row" style={{ marginTop: 8 }}>
      {done ? <span className={`pv-score ${passed ? "pass" : "fail"}`}>{passed ? "Passed" : "Not passed"} · {score}% (needs {draft.faqPassPct}%)</span> : <span className="mut">{allAnswered ? "All answered." : "Answer every question to submit."}</span>}
      <span style={{ flex: 1 }} />
      {done ? (attempt < draft.faqRetakes ? <button className="btn" onClick={() => { setPicked({}); setDone(false); setAttempt((a) => a + 1); }}><Icon n="refresh" s="s" />Try again ({attempt + 1} of {draft.faqRetakes})</button> : <span className="mut">No attempts left — his Sales Executive would get a coaching follow-up.</span>)
        : <button className="btn red" disabled={!allAnswered} onClick={() => setDone(true)}>Submit</button>}
    </div>}
    <div className="lms-hint" style={{ marginTop: 6 }}>Whether he sees the score itself depends on &quot;Show Ambassador his own FAQ score&quot; in LMS rules.</div>
  </div></Win>;
}
