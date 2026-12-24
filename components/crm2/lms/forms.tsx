"use client";
// Feedback forms (screen Z4): the questions a prospect sees at the end of a demo video, and where each
// answer goes — the temperature, a lead field the CRM admin configured, a lead note, the best time to
// call, or the "Request a call" button (a priority follow-up). One form can serve many demo videos.
// Editing a form never changes answers already given: each answer keeps its own copy of the question.
// The server (app/lib/lms/feedback.ts) checks every rule again before saving.
import { useEffect, useMemo, useRef, useState } from "react";
import { lmsGetFormLog, lmsGetForms, lmsSaveForm, lmsSetFormStatus } from "@/app/crm/lms-actions";
import type { ContentLogRow } from "@/app/lib/lms/content-types";
import {
  FB_KINDS, MAX_FB_OPTIONS, MAX_FB_QUESTIONS, SAVES_FOR, SAVES_LABEL, fbIssues, newQuestion, publicForm, standardQuestions,
  type FbForm, type FbFormInput, type FbKind, type FbQuestion, type FbTemp, type LeadField,
} from "@/app/lib/lms/feedback-types";
import { FeedbackFormView } from "@/components/lms-public/feedback-form";
import { Icon, Pill, Win, fdt, toneStyle, useToast } from "../ui";
import { Check, History, NotReady, PageHead, StatusPill } from "./parts";

const rid = () => Math.random().toString(36).slice(2, 10);
const blank = (): FbFormInput => ({ name: "", questions: [], showOnEnd: true, showAfterHalf: true, showBefore: false, ratingWarmAt: 4 });
const inputOf = (f: FbForm): FbFormInput => ({ name: f.name, questions: f.questions.map((q) => ({ ...q, options: q.options.map((o) => ({ ...o })) })), showOnEnd: f.showOnEnd, showAfterHalf: f.showAfterHalf, showBefore: f.showBefore, ratingWarmAt: f.ratingWarmAt });
const hasOptions = (k: FbKind) => k === "single" || k === "multi" || k === "dropdown";

export function FormsPage() {
  const toast = useToast();
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsGetForms>> | null>(null);
  const [gen, setGen] = useState(0);
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [editing, setEditing] = useState<{ id: string | null; input: FbFormInput; saved: string } | null>(null);
  const [logState, setLogState] = useState<{ id: string; log: ContentLogRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => { let live = true; lmsGetForms().then((v) => { if (live) setView(v); }); return () => { live = false; }; }, [gen]);
  useEffect(() => {
    const id = editing?.id; if (!id) return;
    let live = true; lmsGetFormLog(id).then((r) => { if (live) setLogState({ id, log: r.log }); });
    return () => { live = false; };
  }, [editing?.id, gen]);
  const data = view?.data ?? null;
  const issues = useMemo(() => (editing ? fbIssues(editing.input, data?.fields ?? null) : []), [editing, data]);

  if (!view) return <div className="card grow"><div className="empty">Loading feedback forms…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Feedback forms could not be loaded."}</div></div>;
  if (!view.ready || !data) return <NotReady message={view.message ?? "Run supabase/migrations/20261223_lms_feedback.sql in the Supabase SQL Editor, then refresh."} />;
  const canEdit = view.canEdit;
  const list = data.forms.filter((f) => f.status === tab);
  const cur = editing?.id ? data.forms.find((f) => f.id === editing.id) ?? null : null;
  const editable = canEdit && (!cur || cur.status === "active");
  const dirty = editing ? JSON.stringify(editing.input) !== editing.saved : false;

  const open = (f: FbForm | null) => {
    if (editing && dirty && !confirm("Discard the changes to the form you are editing?")) return;
    const input = f ? inputOf(f) : blank();
    setEditing({ id: f?.id ?? null, input, saved: JSON.stringify(input) });
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const close = () => { if (dirty && !confirm("Discard your changes?")) return; setEditing(null); };
  const setIn = (p: Partial<FbFormInput>) => setEditing((e) => e && ({ ...e, input: { ...e.input, ...p } }));
  const setQ = (i: number, p: Partial<FbQuestion>) => setEditing((e) => e && ({ ...e, input: { ...e.input, questions: e.input.questions.map((q, j) => (j === i ? { ...q, ...p } : q)) } }));
  const move = (i: number, d: -1 | 1) => setEditing((e) => {
    if (!e) return e; const qs = [...e.input.questions]; const j = i + d; if (j < 0 || j >= qs.length) return e;
    [qs[i], qs[j]] = [qs[j], qs[i]]; return { ...e, input: { ...e.input, questions: qs } };
  });
  const remove = (i: number) => setEditing((e) => e && ({ ...e, input: { ...e.input, questions: e.input.questions.filter((_, j) => j !== i) } }));
  const add = (k: FbKind) => setEditing((e) => e && ({ ...e, input: { ...e.input, questions: [...e.input.questions, newQuestion(k)] } }));
  const changeKind = (i: number, k: FbKind) => {
    const q = editing!.input.questions[i];
    setQ(i, { kind: k, saves: SAVES_FOR[k][0], fieldKey: null, fieldLabel: null, required: k === "call" ? false : q.required,
      options: hasOptions(k) ? (q.options.length ? q.options.map((o) => ({ ...o, temp: null })) : newQuestion(k).options) : [], label: k === "call" && !q.label ? "Request a call" : q.label });
  };
  const save = async () => {
    if (!editing) return;
    if (issues.length) { toast(issues[0]); return; }
    setBusy(true);
    const r = await lmsSaveForm(editing.id, editing.input);
    setBusy(false); toast(r.message);
    if (!r.ok) return;
    setEditing({ id: r.id ?? editing.id, input: editing.input, saved: JSON.stringify(editing.input) });
    setGen((g) => g + 1);
  };
  const setStatus = async (f: FbForm, status: "active" | "archived") => {
    if (status === "archived" && !confirm(`Archive "${f.name}"? It stays attached to the answers already given.`)) return;
    const r = await lmsSetFormStatus(f.id, status); toast(r.message);
    if (r.ok) { setGen((g) => g + 1); if (status === "archived") setEditing(null); }
  };

  const e = editing?.input;
  const opts = (k: FbTemp) => (e?.questions ?? []).flatMap((q) => (q.saves === "temperature" ? q.options.filter((o) => o.temp === k && o.text).map((o) => `“${o.text}”`) : []));
  const hasRating = !!e?.questions.some((q) => q.kind === "rating");
  const hasCall = !!e?.questions.some((q) => q.kind === "call");
  const fieldOf = (key: string | null) => data.fields.find((f) => f.key === key);

  return <>
    <PageHead crumb={<>LMS <Icon n="chevr" s="s" /> <span>Feedback forms</span></>} title="Feedback forms" sub="The questions a prospect sees at the end of a demo video, and where each answer goes.">
      {canEdit && <button className="btn red" onClick={() => open(null)}><Icon n="plus" s="s" />New form</button>}
    </PageHead>

    <div className="card">
      <div className="tabs">
        {(["active", "archived"] as const).map((k) => <button key={k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{k === "active" ? "Active" : "Archived"} <span className="lms-cnt">{data.forms.filter((f) => f.status === k).length}</span></button>)}
      </div>
      {list.length ? <div className="lms-scroll"><table className="lt">
        <thead><tr><th>Form</th><th>Questions</th><th>Used by</th><th>Answers</th><th>Version</th><th>Status</th><th>Updated</th><th /></tr></thead>
        <tbody>{list.map((f) => <tr key={f.id} className={editing?.id === f.id ? "sel" : ""}>
          <td><b>{f.name}</b></td>
          <td className="num">{f.questions.length}</td>
          <td>{f.usedBy.length ? <span className="lms-codes">{f.usedBy.map((c) => <span key={c}>{c}</span>)}</span> : <span className="mut">Not used yet</span>}</td>
          <td className="num">{f.answers}</td>
          <td className="num">v{f.version}</td>
          <td><StatusPill status={f.status === "active" ? "active" : "archived"} /></td>
          <td className="num">{fdt(f.updatedAt)}</td>
          <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
            <button className="btn sm" onClick={() => open(f)}>{canEdit && f.status === "active" ? "Edit" : "View"}</button>
            {canEdit && <button className="btn sm ghost" onClick={() => void setStatus(f, f.status === "active" ? "archived" : "active")}>{f.status === "active" ? "Archive" : "Restore"}</button>}
          </td>
        </tr>)}</tbody>
      </table></div>
        : <div className="empty"><Icon n="list" s="l" /><div style={{ marginTop: 8 }}>{tab === "archived" ? "No archived forms." : canEdit ? "No feedback forms yet. Create one, then pick it for a demo video in the Demo video manager." : "No feedback forms yet."}</div></div>}
      <div className="foot">A form is picked per demo video in the Demo video manager. Without a form, the watch page still offers “Request a call”.</div>
    </div>

    {editing && e && <div ref={formRef} className="lms-grid2 lms-edit lms-fb">
      <div className="card">
        <div className="card-h"><span className="hi" style={toneStyle("peach")}><Icon n="list" /></span><h3>{editing.id ? `${cur?.name ?? "Form"} · ${editable ? "edit" : "view"}` : "New feedback form"}</h3>
          {dirty && editable && <span className="chg" style={{ marginLeft: 8 }}><Icon n="edit" s="s" />Unsaved</span>}
          <span style={{ flex: 1 }} /><button className="ib" onClick={close} title="Close"><Icon n="x" /></button></div>
        <div className="card-b lms-form">
          <div className="fld"><label>Form name</label><input disabled={!editable} maxLength={120} value={e.name} placeholder="e.g. Altus OS demo" onChange={(ev) => setIn({ name: ev.target.value })} /></div>
          {cur && cur.usedBy.length > 0 && <div className="lms-note">Used by {cur.usedBy.join(", ")}. Changes apply to the next prospect who answers; answers already given stay as they were.</div>}
          {!e.questions.length && editable && <div className="lms-note lms-row"><span style={{ flex: 1 }}>Start from the standard questions (rating, interest, needs, team size, best time, anything else, request a call) and change them as you like.</span>
            <button className="btn sm" onClick={() => setIn({ questions: standardQuestions(data.products[0] ?? "") })}>Use standard questions</button></div>}
          {e.questions.map((q, i) => <div key={q.id} className="lms-fbq">
            <div className="lms-row">
              <span className="qn">Q{i + 1}</span>
              <select className="lms-in" disabled={!editable} value={q.kind} onChange={(ev) => changeKind(i, ev.target.value as FbKind)}>{FB_KINDS.map((k) => <option key={k.v} value={k.v}>{k.l}</option>)}</select>
              <input className="lms-in qt" disabled={!editable} maxLength={160} value={q.label} placeholder={q.kind === "call" ? "Button text" : "Question"} onChange={(ev) => setQ(i, { label: ev.target.value })} />
              {editable && <span className="lms-row" style={{ gap: 2, flexWrap: "nowrap" }}>
                <button className="ib" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}><Icon n="chevu" s="s" /></button>
                <button className="ib" title="Move down" disabled={i === e.questions.length - 1} onClick={() => move(i, 1)}><Icon n="chevd" s="s" /></button>
                <button className="ib" title="Remove question" onClick={() => remove(i)}><Icon n="x" s="s" /></button></span>}
            </div>
            {hasOptions(q.kind) && <div className="lms-fbo">
              {q.options.map((o, j) => <div key={o.id} className="lms-row">
                <input className="lms-in" disabled={!editable} maxLength={80} value={o.text} placeholder={`Option ${j + 1}`} onChange={(ev) => setQ(i, { options: q.options.map((x, k) => (k === j ? { ...x, text: ev.target.value } : x)) })} />
                {q.saves === "temperature" && <select className="lms-in" disabled={!editable} value={o.temp ?? ""} onChange={(ev) => setQ(i, { options: q.options.map((x, k) => (k === j ? { ...x, temp: (ev.target.value || null) as FbTemp | null } : x)) })}>
                  <option value="">No temperature</option><option value="hot">Hot</option><option value="warm">Warm</option><option value="cold">Cold</option></select>}
                {editable && <button className="ib" title="Remove option" disabled={q.options.length <= 2} onClick={() => setQ(i, { options: q.options.filter((_, k) => k !== j) })}><Icon n="x" s="s" /></button>}
              </div>)}
              {editable && q.options.length < MAX_FB_OPTIONS && <button className="btn sm ghost" onClick={() => setQ(i, { options: [...q.options, { id: rid(), text: "", temp: null }] })}><Icon n="plus" s="s" />Add option</button>}
            </div>}
            <div className="lms-row lms-fbs">
              <span className="mut">Saves to</span>
              {SAVES_FOR[q.kind].length > 1 ? <select className="lms-in" disabled={!editable} value={q.saves} onChange={(ev) => setQ(i, { saves: ev.target.value as FbQuestion["saves"], fieldKey: null, fieldLabel: null, options: q.options.map((o) => ({ ...o, temp: null })) })}>
                {SAVES_FOR[q.kind].map((sv) => <option key={sv} value={sv}>{SAVES_LABEL[sv]}</option>)}</select>
                : <b>{q.kind === "call" ? `Priority follow-up for the lead owner` : SAVES_LABEL[q.saves]}</b>}
              {q.saves === "lead_field" && <select className="lms-in" disabled={!editable} value={q.fieldKey ?? ""} onChange={(ev) => { const f = data.fields.find((x) => x.key === ev.target.value); setQ(i, { fieldKey: f?.key ?? null, fieldLabel: f?.label ?? null }); }}>
                <option value="">Pick a lead field</option>{data.fields.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}</select>}
              {q.kind !== "call" && <Check on={q.required} disabled={!editable} onChange={(v) => setQ(i, { required: v })} label="Required" />}
            </div>
            <FieldHint q={q} field={fieldOf(q.fieldKey)} />
          </div>)}
          {editable && e.questions.length < MAX_FB_QUESTIONS && <div className="lms-row">
            <select className="lms-in" value="" onChange={(ev) => ev.target.value && add(ev.target.value as FbKind)}>
              <option value="">+ Add question…</option>{FB_KINDS.filter((k) => k.v !== "call" || !hasCall).map((k) => <option key={k.v} value={k.v}>{k.l}</option>)}</select>
          </div>}
        </div>
      </div>

      <div className="lms-col" style={{ gap: 10 }}>
        <div className="card"><div className="card-h"><h3>When to show the form</h3></div><div className="card-b lms-col">
          <Check on={e.showOnEnd} disabled={!editable} onChange={(v) => setIn({ showOnEnd: v })} label="When the video ends" />
          <Check on={e.showAfterHalf} disabled={!editable} onChange={(v) => setIn({ showAfterHalf: v })} label="Button after 50% watched" />
          <Check on={e.showBefore} disabled={!editable} onChange={(v) => setIn({ showBefore: v })} label="Before the video starts" />
        </div></div>
        <div className="card"><div className="card-h"><h3>Temperature rules</h3></div><div className="card-b lms-col lms-temp">
          <div><Pill tone="rose">Hot</Pill> {[...opts("hot"), ...(hasCall ? ["Request a call"] : [])].join(", ") || <span className="mut">nothing set</span>}</div>
          <div><Pill tone="peach">Warm</Pill> {[...opts("warm"), ...(hasRating ? [`rating ${e.ratingWarmAt} or more`] : [])].join(", ") || <span className="mut">nothing set</span>}</div>
          <div><Pill tone="sky">Cold</Pill> {[...opts("cold"), ...(hasRating && e.ratingWarmAt > 1 ? [`rating below ${e.ratingWarmAt}`] : [])].join(", ") || <span className="mut">nothing set</span>}</div>
          {hasRating && <label className="lms-row"><span className="mut">A rating counts as Warm from</span>
            <select className="lms-in" disabled={!editable} value={e.ratingWarmAt} onChange={(ev) => setIn({ ratingWarmAt: Number(ev.target.value) })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} star{n === 1 ? "" : "s"}</option>)}</select></label>}
          {opts("cold").length > 0 && <div className="mut">{opts("cold").join(", ")} also offers “Stop messages”.</div>}
          <div className="mut">When answers point different ways, Hot wins over Warm, and Warm over Cold.</div>
          <div className="mut">The temperature is written to the lead&apos;s “Lead Temperature” field when the CRM has one.</div>
        </div></div>
        <div className="card"><div className="card-b lms-row">
          <button className="btn" onClick={() => setPreview(true)} disabled={!e.questions.length}><Icon n="play" s="s" />Preview</button>
          <span style={{ flex: 1 }} />
          {editable && <button className="btn red" disabled={busy || !dirty} onClick={() => void save()}><Icon n="check" s="s" />{busy ? "Saving…" : "Save form"}</button>}
        </div>
          {editable && issues.length > 0 && <div className="foot" style={{ color: "#8E2A40" }}>{issues.slice(0, 3).join(" ")}{issues.length > 3 ? ` (+${issues.length - 3} more)` : ""}</div>}
        </div>
        {editing.id && <div className="card"><div className="card-h"><h3>History</h3></div>
          <History log={logState?.id === editing.id ? logState.log : []} /></div>}
      </div>
    </div>}

    {preview && e && <Win small title={`Preview · ${e.name || "New form"}`} onClose={() => setPreview(false)}><div className="win-b lms">
      <FeedbackFormView preview form={publicForm(e)} onSubmit={async () => { toast("Preview — nothing was saved."); return null; }} />
    </div></Win>}
  </>;
}

/** Warns when a dropdown lead field cannot hold some of the options (the CRM only keeps listed values). */
function FieldHint({ q, field }: { q: FbQuestion; field: LeadField | undefined }) {
  if (q.saves !== "lead_field" || !field) return null;
  if (field.type !== "dropdown" || !field.options.length) return <div className="lms-hint">Saved into the lead field “{field.label}”.</div>;
  const bad = q.kind === "text" || q.kind === "multi" ? [] : q.options.filter((o) => o.text && !field.options.some((x) => x.toLowerCase() === o.text.toLowerCase()));
  return <div className="lms-hint">“{field.label}” is a dropdown ({field.options.slice(0, 6).join(", ")}{field.options.length > 6 ? "…" : ""}).
    {bad.length > 0 && <b style={{ color: "#8E2A40" }}> {bad.map((o) => `“${o.text}”`).join(", ")} {bad.length === 1 ? "is" : "are"} not one of its values and will not be saved there.</b>}
    {(q.kind === "text" || q.kind === "multi") && <b style={{ color: "#8E2A40" }}> Only answers matching one of its values are saved.</b>}</div>;
}

