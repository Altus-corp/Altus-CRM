"use client";
// Nurture series (screen Z5): short educational videos in order, one every N days, built per product.
// When a series gains a video, every CRM user (Ambassadors included) is emailed about it through
// Resend — each video row shows how many were emailed, and "Send to the rest" covers anyone missed.
// Prospects are not emailed from here. The server (app/lib/lms/nurture.ts) checks every rule again.
import { useEffect, useMemo, useRef, useState } from "react";
import { lmsGetNurture, lmsGetSeriesLog, lmsSaveSeries, lmsSendStepRest, lmsSetSeriesStatus } from "@/app/crm/lms-actions";
import type { ContentLogRow } from "@/app/lib/lms/content-types";
import { MAX_STEPS, seriesIssues, stepDay, type NurtureSeries, type NurtureSeriesInput, type NurtureStepInput } from "@/app/lib/lms/nurture-types";
import { Icon, Pill, fdt, toneStyle, useToast } from "../ui";
import { History, MediaBox, NotReady, PageHead, StatusPill, Thumb } from "./parts";

const blank = (): NurtureSeriesInput => ({ name: "", productId: null, description: "", everyDays: 2, steps: [] });
const inputOf = (s: NurtureSeries): NurtureSeriesInput => ({
  name: s.name, productId: s.productId, description: s.description, everyDays: s.everyDays,
  steps: s.steps.map((st) => ({ id: st.id, title: st.title, topic: st.topic, videoUrl: st.videoUrl, thumbnailUrl: st.thumbnailUrl, durationSec: st.durationSec })),
});
const newStep = (): NurtureStepInput => ({ id: null, title: "", topic: "", videoUrl: "", thumbnailUrl: null, durationSec: null });
const len = (sec: number | null) => (sec ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}` : "—");

export function NurturePage() {
  const toast = useToast();
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsGetNurture>> | null>(null);
  const [gen, setGen] = useState(0);
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [editing, setEditing] = useState<{ id: string | null; input: NurtureSeriesInput; saved: string } | null>(null);
  const [openStep, setOpenStep] = useState<number | null>(null);
  const [logState, setLogState] = useState<{ id: string; log: ContentLogRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState<string | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => { let live = true; lmsGetNurture().then((v) => { if (live) setView(v); }); return () => { live = false; }; }, [gen]);
  useEffect(() => {
    const id = editing?.id; if (!id) return;
    let live = true; lmsGetSeriesLog(id).then((r) => { if (live) setLogState({ id, log: r.log }); });
    return () => { live = false; };
  }, [editing?.id, gen]);
  // Emails go out in the background after a save: refresh the counts a few times so they fill in.
  const [polls, setPolls] = useState(0);
  useEffect(() => {
    if (!polls) return;
    const t = setTimeout(() => { setPolls((p) => p - 1); setGen((g) => g + 1); }, 4000);
    return () => clearTimeout(t);
  }, [polls]);
  const data = view?.data ?? null;
  const issues = useMemo(() => (editing ? seriesIssues(editing.input) : []), [editing]);

  if (!view) return <div className="card grow"><div className="empty">Loading nurture series…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Nurture series could not be loaded."}</div></div>;
  if (!view.ready || !data) return <NotReady message={view.message ?? "Run supabase/migrations/20261224_lms_nurture.sql in the Supabase SQL Editor, then refresh."} />;
  const canEdit = view.canEdit;
  const list = data.series.filter((s) => s.status === tab);
  const cur = editing?.id ? data.series.find((s) => s.id === editing.id) ?? null : null;
  const editable = canEdit && (!cur || cur.status === "active");
  const dirty = editing ? JSON.stringify(editing.input) !== editing.saved : false;
  const savedStep = (id: string | null) => (id ? cur?.steps.find((s) => s.id === id) ?? null : null);

  const open = (s: NurtureSeries | null) => {
    if (editing && dirty && !confirm("Discard the changes to the series you are editing?")) return;
    const input = s ? inputOf(s) : blank();
    setEditing({ id: s?.id ?? null, input, saved: JSON.stringify(input) });
    setOpenStep(null);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const close = () => { if (dirty && !confirm("Discard your changes?")) return; setEditing(null); setOpenStep(null); };
  const setIn = (p: Partial<NurtureSeriesInput>) => setEditing((e) => e && ({ ...e, input: { ...e.input, ...p } }));
  const setStep = (i: number, p: Partial<NurtureStepInput>) => setEditing((e) => e && ({ ...e, input: { ...e.input, steps: e.input.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) } }));
  const move = (i: number, d: -1 | 1) => {
    setEditing((e) => {
      if (!e) return e; const st = [...e.input.steps]; const j = i + d; if (j < 0 || j >= st.length) return e;
      [st[i], st[j]] = [st[j], st[i]]; return { ...e, input: { ...e.input, steps: st } };
    });
    setOpenStep((o) => (o === i ? i + d : o === i + d ? i : o));
  };
  const remove = (i: number) => {
    const st = editing!.input.steps[i];
    const sv = savedStep(st.id);
    if (sv && !confirm(`Remove “${st.title || `video ${i + 1}`}” from the series? Its email record is removed with it.`)) return;
    setEditing((e) => e && ({ ...e, input: { ...e.input, steps: e.input.steps.filter((_, j) => j !== i) } }));
    setOpenStep(null);
  };
  const add = () => {
    setEditing((e) => e && ({ ...e, input: { ...e.input, steps: [...e.input.steps, newStep()] } }));
    setOpenStep(editing!.input.steps.length);
  };
  const save = async () => {
    if (!editing) return;
    if (issues.length) { toast(issues[0]); return; }
    const fresh = editing.input.steps.filter((s) => !savedStep(s.id)).length;
    if (fresh && !confirm(`Save and email all ${data.users} CRM users (Ambassadors included) about ${fresh} new video${fresh === 1 ? "" : "s"}?`)) return;
    setBusy(true);
    const r = await lmsSaveSeries(editing.id, editing.input);
    setBusy(false); toast(r.message);
    if (!r.ok) return;
    const fresh2 = await lmsGetNurture();
    setView(fresh2);
    const saved = fresh2.data?.series.find((s) => s.id === r.id);
    if (saved) { const input = inputOf(saved); setEditing({ id: saved.id, input, saved: JSON.stringify(input) }); }
    setOpenStep(null);
    setGen((g) => g + 1);
    if (fresh) setPolls(10);
  };
  const setStatus = async (s: NurtureSeries, status: "active" | "archived") => {
    if (status === "archived" && !confirm(`Archive "${s.name}"? It sends no more emails while archived.`)) return;
    const r = await lmsSetSeriesStatus(s.id, status); toast(r.message);
    if (r.ok) { setGen((g) => g + 1); if (status === "archived") setEditing(null); }
  };
  const sendRest = async (stepId: string) => {
    setSending(stepId);
    const r = await lmsSendStepRest(stepId);
    setSending(null); toast(r.message);
    setGen((g) => g + 1);
  };

  const e = editing?.input;
  return <>
    <PageHead crumb={<>LMS <Icon n="chevr" s="s" /> <span>Nurture series</span></>} title="Nurture series" sub="Short educational videos, one every few days. Every CRM user is emailed when a new video is added.">
      {canEdit && <button className="btn red" onClick={() => open(null)}><Icon n="plus" s="s" />New series</button>}
    </PageHead>

    {!data.mailReady && <div className="sample" style={{ flex: "none" }}>Emails cannot be sent yet: <b>RESEND_API_KEY</b> and <b>RESEND_FROM</b> must be set on the server. Series can still be built; use “Send to the rest” on each video once Resend is set.</div>}

    <div className="card">
      <div className="tabs">
        {(["active", "archived"] as const).map((k) => <button key={k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{k === "active" ? "Active" : "Archived"} <span className="lms-cnt">{data.series.filter((s) => s.status === k).length}</span></button>)}
      </div>
      {list.length ? <div className="lms-scroll"><table className="lt">
        <thead><tr><th>Series</th><th>Product</th><th>Videos</th><th>Timing</th><th>Used by</th><th>Status</th><th>Updated</th><th /></tr></thead>
        <tbody>{list.map((s) => <tr key={s.id} className={editing?.id === s.id ? "sel" : ""}>
          <td><b>{s.name}</b>{s.description && <div className="mut" style={{ fontSize: 12 }}>{s.description}</div>}</td>
          <td>{s.productName ?? <span className="mut">Any</span>}</td>
          <td className="num">{s.steps.length}</td>
          <td>Every {s.everyDays} day{s.everyDays === 1 ? "" : "s"}</td>
          <td>{s.usedBy.length ? <span className="lms-codes">{s.usedBy.map((c) => <span key={c}>{c}</span>)}</span> : <span className="mut">Not used yet</span>}</td>
          <td><StatusPill status={s.status === "active" ? "active" : "archived"} /></td>
          <td className="num">{fdt(s.updatedAt)}</td>
          <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
            <button className="btn sm" onClick={() => open(s)}>{canEdit && s.status === "active" ? "Edit" : "View"}</button>
            {canEdit && <button className="btn sm ghost" onClick={() => void setStatus(s, s.status === "active" ? "archived" : "active")}>{s.status === "active" ? "Archive" : "Restore"}</button>}
          </td>
        </tr>)}</tbody>
      </table></div>
        : <div className="empty"><Icon n="layers" s="l" /><div style={{ marginTop: 8 }}>{tab === "archived" ? "No archived series." : canEdit ? "No nurture series yet. Create one, add its videos, then pick it for a demo video in the Demo video manager." : "No nurture series yet."}</div></div>}
      <div className="foot">A series is picked per demo video in the Demo video manager. Adding a video emails all {data.users} CRM users{data.template ? <> using the template “{data.template}”</> : " with the standard text (set your own in Message templates)"}.</div>
    </div>

    {editing && e && <div ref={formRef} className="lms-grid2 lms-edit">
      <div className="card">
        <div className="card-h"><span className="hi" style={toneStyle("peach")}><Icon n="layers" /></span><h3>{editing.id ? `${cur?.name ?? "Series"} · ${editable ? "edit" : "view"}` : "New nurture series"}</h3>
          {dirty && editable && <span className="chg" style={{ marginLeft: 8 }}><Icon n="edit" s="s" />Unsaved</span>}
          <span style={{ flex: 1 }} /><button className="ib" onClick={close} title="Close"><Icon n="x" /></button></div>
        <div className="card-b lms-form">
          <div className="fld"><label>Series name</label><input disabled={!editable} maxLength={120} value={e.name} placeholder="e.g. Altus OS · educational" onChange={(ev) => setIn({ name: ev.target.value })} /></div>
          <div className="lms-row" style={{ alignItems: "flex-end" }}>
            <div className="fld" style={{ flex: 1 }}><label>Product</label>
              <select disabled={!editable} value={e.productId ?? ""} onChange={(ev) => setIn({ productId: ev.target.value || null })}>
                <option value="">Any product</option>{data.products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            <div className="fld"><label>One video every</label>
              <select disabled={!editable} value={e.everyDays} onChange={(ev) => setIn({ everyDays: Number(ev.target.value) })}>
                {[1, 2, 3, 4, 5, 6, 7, 10, 14, 21, 30].map((d) => <option key={d} value={d}>{d} day{d === 1 ? "" : "s"}</option>)}</select></div>
          </div>
          <div className="fld"><label>Description <span className="mut">(optional)</span></label><input disabled={!editable} maxLength={500} value={e.description} placeholder="What this series teaches" onChange={(ev) => setIn({ description: ev.target.value })} /></div>

          <div className="lms-row" style={{ marginTop: 6 }}><b>Videos</b><span className="mut">{e.steps.length} of {MAX_STEPS}</span></div>
          {!e.steps.length && <div className="lms-note">No videos yet. Add the first one; everyone in the CRM is emailed about it when you save.</div>}
          {e.steps.map((st, i) => {
            const sv = savedStep(st.id);
            const isOpen = openStep === i;
            const missing = sv ? Math.max(0, data.users - sv.mail.sent) : 0;
            return <div key={st.id ?? `new-${i}`} className="lms-fbq">
              <div className="lms-row">
                <span className="qn">Day {stepDay(i + 1, e.everyDays)}</span>
                <Thumb url={st.thumbnailUrl} />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>{st.title || <span className="mut">Untitled video</span>}</b>
                  <div className="mut" style={{ fontSize: 12 }}>{st.topic || "No topic"} · {len(st.durationSec)}</div>
                </span>
                {sv ? <span className="lms-row" style={{ gap: 6 }}>
                  <Pill tone={sv.mail.failed ? "rose" : sv.mail.sent ? "mint" : "sky"}>{sv.mail.sent ? `Emailed ${sv.mail.sent}` : "Not emailed yet"}{sv.mail.failed ? ` · ${sv.mail.failed} failed` : ""}</Pill>
                  {canEdit && cur?.status === "active" && missing > 0 && <button className="btn sm" disabled={sending === sv.id} onClick={() => void sendRest(sv.id)}><Icon n="send" s="s" />{sending === sv.id ? "Sending…" : `Send to the rest (${missing})`}</button>}
                </span> : <Pill tone="peach">New · emailed on save</Pill>}
                {editable && <span className="lms-row" style={{ gap: 2, flexWrap: "nowrap" }}>
                  <button className="ib" title={isOpen ? "Close" : "Edit video"} onClick={() => setOpenStep(isOpen ? null : i)}><Icon n={isOpen ? "chevu" : "edit"} s="s" /></button>
                  <button className="ib" title="Move up" disabled={i === 0} onClick={() => move(i, -1)}><Icon n="chevu" s="s" /></button>
                  <button className="ib" title="Move down" disabled={i === e.steps.length - 1} onClick={() => move(i, 1)}><Icon n="chevd" s="s" /></button>
                  <button className="ib" title="Remove video" onClick={() => remove(i)}><Icon n="x" s="s" /></button></span>}
                {!editable && st.videoUrl && <a className="btn sm ghost" href={st.videoUrl} target="_blank" rel="noopener noreferrer"><Icon n="play" s="s" />Watch</a>}
              </div>
              {sv?.mail.lastError && <div className="lms-hint" style={{ color: "#8E2A40" }}>Last failure: {sv.mail.lastError}</div>}
              {isOpen && editable && <div className="lms-col" style={{ gap: 8, marginTop: 8 }}>
                <div className="fld"><label>Video title</label><input maxLength={160} value={st.title} placeholder="e.g. Why follow ups slip, and how teams fix them" onChange={(ev) => setStep(i, { title: ev.target.value })} /></div>
                <div className="fld"><label>Topic <span className="mut">(optional, used as {"{{topic}}"} in the email)</span></label><input maxLength={160} value={st.topic} placeholder="e.g. follow-up discipline" onChange={(ev) => setStep(i, { topic: ev.target.value })} /></div>
                <MediaBox value={{ videoUrl: st.videoUrl || null, thumbnailUrl: st.thumbnailUrl, durationSec: st.durationSec }}
                  onChange={(m) => setStep(i, { videoUrl: m.videoUrl ?? "", thumbnailUrl: m.thumbnailUrl, durationSec: m.durationSec })} onBusy={setUploading} />
                {sv && st.videoUrl !== sv.videoUrl && <div className="lms-hint">Changing the video of a saved step does not email anyone again.</div>}
              </div>}
            </div>;
          })}
          {editable && e.steps.length < MAX_STEPS && <div className="lms-row"><button className="btn sm" onClick={add}><Icon n="plus" s="s" />Add video</button></div>}
        </div>
      </div>

      <div className="lms-col" style={{ gap: 10 }}>
        <div className="card"><div className="card-h"><h3>Who is emailed</h3></div><div className="card-b lms-col">
          <div>Every CRM user with a role, Ambassadors included: <b>{data.users}</b> people with an email address.</div>
          <div className="mut">Blocked accounts are skipped. Each person gets one email per new video, never twice.</div>
          <div className="mut">Prospects are not emailed from nurture series.</div>
          <div>Sent through <b>Resend</b> {data.mailReady ? <Pill tone="mint">Ready</Pill> : <Pill tone="rose">Not set up</Pill>}</div>
          <div className="mut">Text: {data.template ? <>template “{data.template}”</> : "standard text"} · change it in Message templates.</div>
        </div></div>
        <div className="card"><div className="card-b lms-row">
          <span className="mut">{e.steps.length ? `Last video on day ${stepDay(e.steps.length, e.everyDays)}` : "No videos yet"}</span>
          <span style={{ flex: 1 }} />
          {editable && <button className="btn red" disabled={busy || uploading || !dirty} onClick={() => void save()}><Icon n="check" s="s" />{busy ? "Saving…" : uploading ? "Uploading…" : "Save series"}</button>}
        </div>
          {editable && issues.length > 0 && <div className="foot" style={{ color: "#8E2A40" }}>{issues.slice(0, 3).join(" ")}{issues.length > 3 ? ` (+${issues.length - 3} more)` : ""}</div>}
        </div>
        {editing.id && <div className="card"><div className="card-h"><h3>History</h3></div>
          <History log={logState?.id === editing.id ? logState.log : []} /></div>}
      </div>
    </div>}
  </>;
}
