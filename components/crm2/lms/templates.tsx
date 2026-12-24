"use client";
// Message templates (screen Z6): one place for the texts the LMS sends, with {{variables}}. The active
// "New nurture video" email template is the one used when a nurture series gains a video; without it
// the standard text is used. One active template per purpose and channel, so it is always clear which
// one is used. The server (app/lib/lms/nurture.ts) checks every rule again before saving.
import { useEffect, useMemo, useRef, useState } from "react";
import { lmsGetTemplateLog, lmsGetTemplates, lmsSaveTemplate, lmsSetTemplateStatus } from "@/app/crm/lms-actions";
import type { ContentLogRow } from "@/app/lib/lms/content-types";
import {
  DEFAULT_NURTURE_EMAIL, TPL_CHANNELS, TPL_CHANNEL_LABEL, TPL_USES, TPL_USE_LABEL, TPL_VARS, fillTemplate, templateIssues,
  type Template, type TemplateInput, type TplChannel, type TplUse,
} from "@/app/lib/lms/nurture-types";
import { Icon, Pill, fdt, toneStyle, useToast } from "../ui";
import { History, NotReady, PageHead, StatusPill } from "./parts";

const blank = (): TemplateInput => ({ name: "", usedFor: "nurture_new_video", channel: "email", subject: DEFAULT_NURTURE_EMAIL.subject, body: DEFAULT_NURTURE_EMAIL.body });
const inputOf = (t: Template): TemplateInput => ({ name: t.name, usedFor: t.usedFor, channel: t.channel, subject: t.subject, body: t.body });
/** Sample values for the preview. */
const SAMPLE: Record<string, string> = {
  name: "Priya", prospect: "Sandeep", ambassador: "Rohan", owner: "Mayur", video: "What an owner sees every morning", topic: "daily dashboards",
  series: "Altus OS · educational", product: "Altus OS", link: "https://cdn.example.com/video.mp4", links: "1. Altus OS in 5 minutes https://…",
  crm_link: "https://crm.example.com", meet_link: "https://meet.google.com/abc-defg-hij",
};

export function TemplatesPage() {
  const toast = useToast();
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsGetTemplates>> | null>(null);
  const [gen, setGen] = useState(0);
  const [tab, setTab] = useState<"active" | "archived">("active");
  const [editing, setEditing] = useState<{ id: string | null; input: TemplateInput; saved: string } | null>(null);
  const [logState, setLogState] = useState<{ id: string; log: ContentLogRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { let live = true; lmsGetTemplates().then((v) => { if (live) setView(v); }); return () => { live = false; }; }, [gen]);
  useEffect(() => {
    const id = editing?.id; if (!id) return;
    let live = true; lmsGetTemplateLog(id).then((r) => { if (live) setLogState({ id, log: r.log }); });
    return () => { live = false; };
  }, [editing?.id, gen]);
  const issues = useMemo(() => (editing ? templateIssues(editing.input) : []), [editing]);

  if (!view) return <div className="card grow"><div className="empty">Loading message templates…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Message templates could not be loaded."}</div></div>;
  if (!view.ready || !view.data) return <NotReady message={view.message ?? "Run supabase/migrations/20261224_lms_nurture.sql in the Supabase SQL Editor, then refresh."} />;
  const all = view.data;
  const canEdit = view.canEdit;
  const list = all.filter((t) => t.status === tab);
  const cur = editing?.id ? all.find((t) => t.id === editing.id) ?? null : null;
  const editable = canEdit && (!cur || cur.status === "active");
  const dirty = editing ? JSON.stringify(editing.input) !== editing.saved : false;
  const hasNurture = all.some((t) => t.status === "active" && t.usedFor === "nurture_new_video");

  const open = (t: Template | null) => {
    if (editing && dirty && !confirm("Discard the changes to the template you are editing?")) return;
    const input = t ? inputOf(t) : { ...blank(), ...(hasNurture ? { usedFor: "other" as TplUse, subject: "", body: "" } : {}) };
    setEditing({ id: t?.id ?? null, input, saved: JSON.stringify(t ? input : null) });
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const close = () => { if (dirty && !confirm("Discard your changes?")) return; setEditing(null); };
  const setIn = (p: Partial<TemplateInput>) => setEditing((e) => e && ({ ...e, input: { ...e.input, ...p } }));
  const insertVar = (v: string) => {
    const el = bodyRef.current; const e = editing?.input; if (!e) return;
    const at = el ? el.selectionStart : e.body.length; const end = el ? el.selectionEnd : at;
    const body = `${e.body.slice(0, at)}{{${v}}}${e.body.slice(end)}`;
    setIn({ body });
    setTimeout(() => { if (el) { el.focus(); const p = at + v.length + 4; el.setSelectionRange(p, p); } }, 0);
  };
  const save = async () => {
    if (!editing) return;
    if (issues.length) { toast(issues[0]); return; }
    setBusy(true);
    const r = await lmsSaveTemplate(editing.id, editing.input);
    setBusy(false); toast(r.message);
    if (!r.ok) return;
    setEditing({ id: r.id ?? editing.id, input: editing.input, saved: JSON.stringify(editing.input) });
    setGen((g) => g + 1);
  };
  const setStatus = async (t: Template, status: "active" | "archived") => {
    if (status === "archived" && !confirm(`Archive "${t.name}"?${t.usedFor === "nurture_new_video" ? " Nurture emails go back to the standard text." : ""}`)) return;
    const r = await lmsSetTemplateStatus(t.id, status); toast(r.message);
    if (r.ok) { setGen((g) => g + 1); if (status === "archived") setEditing(null); }
  };

  const e = editing?.input;
  return <>
    <PageHead crumb={<>LMS <Icon n="chevr" s="s" /> <span>Message templates</span></>} title="Message templates" sub="One place for the texts the LMS sends, with variables filled in for each person.">
      {canEdit && <button className="btn red" onClick={() => open(null)}><Icon n="plus" s="s" />New template</button>}
    </PageHead>

    <div className="card">
      <div className="tabs">
        {(["active", "archived"] as const).map((k) => <button key={k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{k === "active" ? "Active" : "Archived"} <span className="lms-cnt">{all.filter((t) => t.status === k).length}</span></button>)}
      </div>
      {list.length ? <div className="lms-scroll"><table className="lt">
        <thead><tr><th>Template</th><th>Used for</th><th>Channel</th><th>Text</th><th>Status</th><th>Updated</th><th /></tr></thead>
        <tbody>{list.map((t) => <tr key={t.id} className={editing?.id === t.id ? "sel" : ""}>
          <td><b>{t.name}</b></td>
          <td>{TPL_USE_LABEL[t.usedFor]}</td>
          <td><Pill tone={t.channel === "email" ? "sky" : t.channel === "whatsapp" ? "mint" : "lav"}>{TPL_CHANNEL_LABEL[t.channel]}</Pill></td>
          <td className="mut" style={{ maxWidth: 380, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{t.subject ? `${t.subject} · ` : ""}{t.body}</td>
          <td><StatusPill status={t.status === "active" ? "active" : "archived"} /></td>
          <td className="num">{fdt(t.updatedAt)}</td>
          <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
            <button className="btn sm" onClick={() => open(t)}>{canEdit && t.status === "active" ? "Edit" : "View"}</button>
            {canEdit && <button className="btn sm ghost" onClick={() => void setStatus(t, t.status === "active" ? "archived" : "active")}>{t.status === "active" ? "Archive" : "Restore"}</button>}
          </td>
        </tr>)}</tbody>
      </table></div>
        : <div className="empty"><Icon n="mail" s="l" /><div style={{ marginTop: 8 }}>{tab === "archived" ? "No archived templates." : canEdit ? "No templates yet. Nurture emails use the standard text until you add a “New nurture video” template." : "No templates yet."}</div></div>}
      <div className="foot">Only one active template per purpose and channel. {hasNurture ? "Nurture emails use your “New nurture video” template." : "Nurture emails use the standard text."}</div>
    </div>

    {editing && e && <div ref={formRef} className="lms-grid2 lms-edit">
      <div className="card">
        <div className="card-h"><span className="hi" style={toneStyle("sky")}><Icon n="mail" /></span><h3>{editing.id ? `${cur?.name ?? "Template"} · ${editable ? "edit" : "view"}` : "New template"}</h3>
          {dirty && editable && <span className="chg" style={{ marginLeft: 8 }}><Icon n="edit" s="s" />Unsaved</span>}
          <span style={{ flex: 1 }} /><button className="ib" onClick={close} title="Close"><Icon n="x" /></button></div>
        <div className="card-b lms-form">
          <div className="fld"><label>Template name</label><input disabled={!editable} maxLength={120} value={e.name} placeholder="e.g. New nurture video email" onChange={(ev) => setIn({ name: ev.target.value })} /></div>
          <div className="lms-row" style={{ alignItems: "flex-end" }}>
            <div className="fld" style={{ flex: 1 }}><label>Used for</label>
              <select disabled={!editable} value={e.usedFor} onChange={(ev) => { const u = ev.target.value as TplUse; setIn({ usedFor: u, ...(u === "nurture_new_video" ? { channel: "email" as TplChannel } : {}) }); }}>
                {TPL_USES.map((u) => <option key={u.v} value={u.v}>{u.l}</option>)}</select></div>
            <div className="fld"><label>Channel</label>
              <select disabled={!editable || e.usedFor === "nurture_new_video"} value={e.channel} onChange={(ev) => setIn({ channel: ev.target.value as TplChannel })}>
                {TPL_CHANNELS.map((c) => <option key={c.v} value={c.v}>{c.l}</option>)}</select></div>
          </div>
          {e.usedFor !== "nurture_new_video" && <div className="lms-note">Only “New nurture video” templates are sent by the system today. Other templates are kept here for the screens that will use them.</div>}
          {e.channel === "email" && <div className="fld"><label>Subject</label><input disabled={!editable} maxLength={200} value={e.subject} placeholder="Email subject" onChange={(ev) => setIn({ subject: ev.target.value })} /></div>}
          <div className="fld"><label>Message</label>
            <textarea ref={bodyRef} disabled={!editable} rows={9} maxLength={4000} value={e.body} placeholder="Write the message. Use the variables below." onChange={(ev) => setIn({ body: ev.target.value })} /></div>
          <div className="lms-row" style={{ gap: 6 }}><span className="mut">Variables</span>
            {TPL_VARS[e.usedFor].map((v) => <button key={v} type="button" className="btn sm ghost" disabled={!editable} onClick={() => insertVar(v)}>{`{{${v}}}`}</button>)}</div>
        </div>
      </div>

      <div className="lms-col" style={{ gap: 10 }}>
        <div className="card"><div className="card-h"><h3>Preview</h3></div><div className="card-b lms-col">
          {e.channel === "email" && <div><span className="mut">Subject</span> <b>{fillTemplate(e.subject, SAMPLE) || "—"}</b></div>}
          <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.55 }}>{fillTemplate(e.body, SAMPLE) || <span className="mut">Nothing written yet.</span>}</div>
          <div className="mut">Filled with sample values.</div>
        </div></div>
        <div className="card"><div className="card-b lms-row">
          <span style={{ flex: 1 }} />
          {editable && <button className="btn red" disabled={busy || !dirty} onClick={() => void save()}><Icon n="check" s="s" />{busy ? "Saving…" : "Save template"}</button>}
        </div>
          {editable && issues.length > 0 && <div className="foot" style={{ color: "#8E2A40" }}>{issues.slice(0, 3).join(" ")}</div>}
        </div>
        {editing.id && <div className="card"><div className="card-h"><h3>History</h3></div>
          <History log={logState?.id === editing.id ? logState.log : []} /></div>}
      </div>
    </div>}
  </>;
}
