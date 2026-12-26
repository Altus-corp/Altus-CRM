"use client";
// "New email" window for writing to a lead from the CRM (Lead window / Lead screen → Email).
// Layout follows the compose designs Manan sir's team shared: title row with minimise and close, To chips
// with avatars and Cc/Bcc, a large subject line, the message with a floating format bar, attachment cards,
// and a bottom bar (attach, schedule, template, contacts) with Ask AI and Send. Colours are the new UI's
// cream, green and gold only.
//
// Sending goes through v2SendLeadEmail → sendLeadComposedEmail: the signed-in person's own mailbox
// (Settings → My email · SMTP), logged on the lead as an Email activity. Templates come from the template
// library (Marketing Manager → Template library); merge fields are filled from the lead and checked before send.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { v2CancelScheduledLeadEmail, v2ScheduledLeadEmails, v2SendLeadEmail } from "@/app/crm/actions";
import { DevicePreview } from "@mm/components/device-preview";
import { uploadLeadAttachment, type UploadedLeadFile } from "@/app/lib/lead-attachments-client";
import { Icon, useToast } from "./ui";
import "./email-compose.css";

type Recipient = { name: string; email: string; tag: string };
type LibTemplate = { id: string; program: string; stage: string; stage_label: string; variant: number; design: string | null; design_note: string | null; subject: string | null; preheader: string | null };
type Niche = { value: string; match_words: string | null; pso_line: string | null; bss_line: string | null; video_name: string | null; video_link: string | null };
export type ComposeLead = { leadId: string; assignmentId: string; name: string; first: string; email: string; company: string; product: string; custom: Record<string, string> };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TAG_RE = /\{\{\s*([A-Za-z_]+)(?:\|([^}]*))?\s*\}\}/g;
// Fields the person fills in per email (dates and joining details come from the session they are inviting to).
const FIELD_LABEL: Record<string, string> = {
  Date: "Session date", Time: "Session time", Meeting_ID: "Zoom meeting ID", Passcode: "Zoom passcode", Zoom_Link: "Zoom link",
  Register_Link: "Registration link", Next_Date: "Next session date", Executive_Name: "Your name", Executive_Phone: "Your phone",
  Industry_Proof_Line: "Proof line for their industry", Proof_Video_Name: "Proof video name", Proof_Video_Link: "Proof video link",
};
const initials = (s: string) => s.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join("") || "?";
const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// Filled in by themselves (from the lead or the proof video), so not shown as boxes to type in.
const HIDDEN = new Set(["first_name", "Proof_Video_Thumb", "Proof_Video_Link"]);
const ytId = (link?: string | null) => (link ?? "").match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/)?.[1] ?? "";
const DESIGN_NAMES = ["Frosted", "Clean card", "Forest frame", "Inbox list", "Recap banner"];

function Chips({ label, value, onChange, auto, extra }: { label: string; value: string[]; onChange: (v: string[]) => void; auto?: boolean; extra?: ReactNode }) {
  const [q, setQ] = useState(""); const [open, setOpen] = useState(false);
  const [results, setResults] = useState<{ people: Recipient[]; leads: Recipient[] }>({ people: [], leads: [] });
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (auto) input.current?.focus(); }, [auto]);
  useEffect(() => {
    const term = q.trim(); if (term.length < 2) return; let live = true;
    const h = setTimeout(() => {
      fetch(`/api/crm2/email-recipients?q=${encodeURIComponent(term)}`).then((r) => r.json())
        .then((j) => { if (live && j.ok) setResults({ people: j.people, leads: j.leads }); }).catch(() => { if (live) setResults({ people: [], leads: [] }); });
    }, 250);
    return () => { live = false; clearTimeout(h); };
  }, [q]);
  const add = (email: string) => { const e = email.trim().toLowerCase(); if (!e || value.includes(e)) return; onChange([...value, e]); setQ(""); setOpen(false); };
  const show = open && q.trim().length >= 2 && (results.people.length + results.leads.length > 0);
  return <div className="ec-row ec-to">
    <span className="ec-lbl">{label}</span>
    <div className="ec-chips">
      {value.map((e) => <span key={e} className={"ec-chip" + (EMAIL_RE.test(e) ? "" : " bad")}><span className="ec-av">{initials(e)}</span>{e}
        <button type="button" aria-label={`Remove ${e}`} onClick={() => onChange(value.filter((v) => v !== e))}><Icon n="x" s="s" /></button></span>)}
      <input ref={input} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => { setOpen(false); if (EMAIL_RE.test(q.trim())) add(q.trim()); }, 160)}
        onKeyDown={(e) => { if ((e.key === "Enter" || e.key === "," || e.key === "Tab") && EMAIL_RE.test(q.trim())) { e.preventDefault(); add(q.trim()); } if (e.key === "Backspace" && !q && value.length) onChange(value.slice(0, -1)); }}
        placeholder={value.length ? "" : "Name or email"} aria-label={label} />
    </div>
    {extra}
    {show && <div className="ec-pop">
      {results.people.length > 0 && <div className="ec-ph">Team</div>}
      {results.people.map((p) => <button type="button" key={"p" + p.email} onMouseDown={(e) => e.preventDefault()} onClick={() => add(p.email)}><span className="ec-av">{initials(p.name)}</span><b>{p.name}</b><span>{p.email}</span></button>)}
      {results.leads.length > 0 && <div className="ec-ph">Leads</div>}
      {results.leads.map((p) => <button type="button" key={"l" + p.email} onMouseDown={(e) => e.preventDefault()} onClick={() => add(p.email)}><span className="ec-av">{initials(p.name)}</span><b>{p.name}</b><span>{p.email}</span></button>)}
    </div>}
  </div>;
}

/** A Date as the value a datetime-local input takes (this browser's own time). */
const localInput = (d: Date) => { const p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
function quickTimes(): [string, string][] {
  const at = (days: number, h: number) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d; };
  const list: [string, Date][] = [["Tomorrow 9 AM", at(1, 9)], ["Tomorrow 11 AM", at(1, 11)], ["Tomorrow 4 PM", at(1, 16)]];
  const mon = new Date(); mon.setDate(mon.getDate() + ((8 - mon.getDay()) % 7 || 7)); mon.setHours(9, 0, 0, 0); list.push(["Monday 9 AM", mon]);
  return list.map(([l, d]) => [l, localInput(d)]);
}

function nicheFor(lead: ComposeLead, niches: Niche[]) {
  const text = [lead.company, ...Object.values(lead.custom ?? {})].join(" ").toLowerCase();
  if (!text.trim()) return null;
  return niches.find((n) => (n.match_words ?? "").split(",").map((w) => w.trim().toLowerCase()).filter((w) => w.length > 2).some((w) => text.includes(w))) ?? null;
}

export function EmailCompose({ lead, me, onClose, onSent }: { lead: ComposeLead; me: string; onClose: () => void; onSent: (message: string) => void }) {
  const toast = useToast();
  const [to, setTo] = useState<string[]>(lead.email ? [lead.email.toLowerCase()] : []);
  const [cc, setCc] = useState<string[]>([]); const [bcc, setBcc] = useState<string[]>([]);
  const [showCc, setShowCc] = useState(false); const [showBcc, setShowBcc] = useState(false);
  const [subject, setSubject] = useState("");
  const [min, setMin] = useState(false);
  const [files, setFiles] = useState<UploadedLeadFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [panel, setPanel] = useState<"" | "templates" | "ai" | "schedule">("");
  const [lib, setLib] = useState<{ templates: LibTemplate[]; niches: Niche[] } | null>(null);
  const [libErr, setLibErr] = useState("");
  const [tpl, setTpl] = useState<{ meta: LibTemplate; html: string } | null>(null);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [prog, setProg] = useState<"PSO" | "BSS">(/bss/i.test(lead.product) ? "BSS" : "PSO");
  const [ai, setAi] = useState(""); const [aiBusy, setAiBusy] = useState(false);
  const [hasText, setHasText] = useState(false);
  const [edited, setEdited] = useState<string | null>(null);
  const [when, setWhen] = useState(""); // Schedule send: local date and time from the picker
  const [scheduled, setScheduled] = useState<{ id: string; subject: string; to: string[]; sendAt: string; status: string; mine: boolean }[]>([]);
  const loadScheduled = () => { v2ScheduledLeadEmails(lead.leadId).then(setScheduled).catch(() => {}); };
  useEffect(() => { loadScheduled(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const body = useRef<HTMLDivElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const loadLib = () => {
    if (lib) return;
    fetch("/api/crm2/email-templates").then((r) => r.json()).then((j) => { if (j.ok) setLib({ templates: j.templates, niches: j.niches }); else setLibErr(j.error || "Templates could not be loaded."); })
      .catch(() => setLibErr("Templates could not be loaded."));
  };

  const niche = useMemo(() => (lib ? nicheFor(lead, lib.niches) : null), [lib, lead]);
  // Values that come from the lead, the signed-in person and the lead's industry; the rest are typed in.
  const auto = useMemo(() => {
    const n = niche ?? lib?.niches.find((x) => /anyone else/i.test(x.value)) ?? null;
    return {
      first_name: lead.first || lead.name.split(" ")[0] || "",
      Executive_Name: me,
      Industry_Proof_Line: (tpl?.meta.program === "BSS" ? n?.bss_line : n?.pso_line) ?? "",
      Proof_Video_Name: n?.video_name ?? "", Proof_Video_Link: n?.video_link ?? "",
      // The CRM's picture of the video (YouTube thumbnail with a play button); mail apps load it from the CRM.
      Proof_Video_Thumb: ytId(n?.video_link) && typeof window !== "undefined" ? `${window.location.origin}/api/email-thumb/${ytId(n?.video_link)}` : "",
    } as Record<string, string>;
  }, [lead, me, niche, lib, tpl]);
  const tags = useMemo(() => {
    if (!tpl) return [] as { name: string; fallback: string | undefined }[];
    const seen = new Map<string, string | undefined>();
    for (const m of (tpl.html + " " + (tpl.meta.subject ?? "")).matchAll(TAG_RE)) if (!seen.has(m[1])) seen.set(m[1], m[2]);
    return [...seen.entries()].map(([name, fallback]) => ({ name, fallback }));
  }, [tpl]);
  const valueOf = (name: string, fallback?: string) => (vals[name] ?? auto[name] ?? "").trim() || (fallback ?? "");
  const fill = (s: string, html: boolean) => s.replace(TAG_RE, (_m, name: string, fallback?: string) => { const v = valueOf(name, fallback); return html ? esc(v) : v; });
  const missing = tags.filter((t) => t.name !== "Proof_Video_Thumb" && !valueOf(t.name, t.fallback)).map((t) => FIELD_LABEL[t.name] ?? t.name.replace(/_/g, " "));
  const filledHtml = tpl ? fill(valueOf("Proof_Video_Thumb") ? tpl.html : tpl.html.replace(/<img\b[^>]*\{\{\s*Proof_Video_Thumb[^>]*>/g, ""), true) : "";

  const pick = async (t: LibTemplate) => {
    try {
      const r = await fetch(`/api/crm2/email-templates?id=${t.id}`).then((x) => x.json());
      if (!r.ok) { toast(r.error || "That template could not be opened."); return; }
      setTpl({ meta: t, html: r.template.html || "" }); setEdited(null);
      setSubject(r.template.subject || t.subject || "");
      setPanel("");
    } catch { toast("That template could not be opened."); }
  };

  const cmd = (c: string, v?: string) => { body.current?.focus(); document.execCommand(c, false, v); };
  const link = () => { const u = window.prompt("Link address (keep links few, they can push mail to spam)"); if (u && /^https?:\/\//i.test(u.trim())) cmd("createLink", u.trim()); };

  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return; setUploading(true);
    try { for (const f of Array.from(list).slice(0, Math.max(0, 10 - files.length))) { const up = await uploadLeadAttachment(lead.leadId, lead.assignmentId, f); setFiles((c) => [...c, up]); } }
    catch (e) { toast(e instanceof Error ? e.message : "Upload failed."); }
    setUploading(false);
  };

  const askAi = async () => {
    setAiBusy(true);
    try {
      const r = await fetch("/api/crm2/email-ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ instruction: ai, subject, draft: body.current?.innerText ?? "", lead: { name: lead.name, company: lead.company, product: lead.product } }) }).then((x) => x.json());
      if (!r.ok) { toast(r.error || "AI is not available right now."); setAiBusy(false); return; }
      if (r.subject && !subject.trim()) setSubject(r.subject);
      if (r.body && body.current) { body.current.innerHTML = esc(r.body).replace(/\n/g, "<br>"); setHasText(true); }
      setPanel(""); setAi("");
    } catch { toast("AI is not available right now."); }
    setAiBusy(false);
  };

  const send = async () => {
    const all = [...to, ...cc, ...bcc];
    if (!to.length) { toast("Add at least one person in To."); return; }
    if (all.some((e) => !EMAIL_RE.test(e))) { toast("One of the addresses isn't a valid email."); return; }
    if (!subject.trim()) { toast("Add a subject."); return; }
    if (tpl && missing.length) { toast(`Fill in: ${missing.join(", ")}.`); return; }
    const writtenHtml = body.current?.innerHTML.trim() ?? "";
    const written = body.current?.innerText.trim() ?? "";
    if (!tpl && !written) { toast("Write a message first."); return; }
    const sendAt = when ? new Date(when) : null;
    if (sendAt && (Number.isNaN(sendAt.getTime()) || sendAt.getTime() < Date.now() + 60_000)) { toast("Pick a send time at least a minute from now."); return; }
    if (edited && /\{\{/.test(edited)) { toast("A merge field was changed while editing. Undo your edits or fill in the details on the right."); return; }
    const html = tpl ? (edited ?? filledHtml) : `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1d1d1b">${writtenHtml}</div>`;
    setBusy(true);
    const r = await v2SendLeadEmail({ leadId: lead.leadId, assignmentId: lead.assignmentId }, {
      to, cc, bcc, subject: fill(subject, false).trim(), body: tpl ? "" : written, html, templateKey: tpl ? tpl.meta.id : undefined, sendAt: sendAt ? sendAt.toISOString() : undefined, extraAttachments: files,
    });
    setBusy(false);
    if (r.ok) onSent(r.message); else toast(r.message);
  };

  const groups = useMemo(() => {
    const m = new Map<string, LibTemplate[]>();
    for (const t of lib?.templates ?? []) if (t.program === prog) { const k = t.stage_label || t.stage; m.set(k, [...(m.get(k) ?? []), t]); }
    return [...m.entries()];
  }, [lib, prog]);

  if (min) return <div className="ec-mini" role="dialog" aria-label="New email (minimised)">
    <button type="button" className="ec-mini-t" onClick={() => setMin(false)}><Icon n="mail" s="s" /> {subject.trim() || "New email"}</button>
    <button type="button" className="ec-ib" aria-label="Close" onClick={onClose}><Icon n="x" s="s" /></button>
  </div>;

  return <div className="ec-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <div className={"ec" + (tpl ? " wide" : "")} role="dialog" aria-label="New email">
      <div className="ec-head">
        <b>New email</b>
        <span className="ec-sp" />
        <button type="button" className="ec-ib" title="Minimise" aria-label="Minimise" onClick={() => setMin(true)}><Icon n="min" s="s" /></button>
        <button type="button" className="ec-ib" title="Close" aria-label="Close" onClick={onClose}><Icon n="x" s="s" /></button>
      </div>
      <Chips label="To" value={to} onChange={setTo} extra={(!showCc || !showBcc) && <span className="ec-ccbcc">
        {!showCc && <button type="button" onClick={() => setShowCc(true)}>Cc</button>}
        {!showBcc && <button type="button" onClick={() => setShowBcc(true)}>Bcc</button>}
      </span>} />
      {showCc && <Chips label="Cc" value={cc} onChange={setCc} auto />}
      {showBcc && <Chips label="Bcc" value={bcc} onChange={setBcc} auto />}
      <input className="ec-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" maxLength={200} aria-label="Subject" />

      <div className="ec-body">
        {tpl ? <div className="ec-tpl">
          <div className="ec-tpl-cols">
          <div className="ec-tpl-left">
            <DevicePreview html={edited ?? filledHtml} onEdit={setEdited} maxHeight={900}
              editHint="click any text in the email and type. The design and links stay as they are. Changing the details on the right afterwards clears these edits." />
          </div>
          <div className="ec-tpl-right">
          <div className="ec-tpl-bar">
            <span className="ec-pill">{tpl.meta.program} · {tpl.meta.stage_label} · {tpl.meta.design}</span>
            <span className="ec-sp" />
            <button type="button" className="ec-link" onClick={() => { setTpl(null); setVals({}); setEdited(null); }}>Write my own instead</button>
          </div>
          {tags.filter((t) => !HIDDEN.has(t.name)).length > 0 && <div className="ec-fields">
            {tags.filter((t) => !HIDDEN.has(t.name)).map((t) => <label key={t.name} className={valueOf(t.name, t.fallback) ? "" : "need"}>
              <span>{FIELD_LABEL[t.name] ?? t.name.replace(/_/g, " ")}</span>
              <input value={vals[t.name] ?? auto[t.name] ?? ""} placeholder={t.fallback || "Needed"} onChange={(e) => { setEdited(null); setVals((v) => ({ ...v, [t.name]: e.target.value })); }} />
            </label>)}
            {lib && <p className="ec-note">{niche ? `Industry matched: ${niche.value}.` : "No industry match for this lead, so the general proof line is used."} You can change any of these.</p>}
          </div>}
          {edited && <p className="ec-note">You edited the email&apos;s words. <button type="button" className="ec-link" onClick={() => setEdited(null)}>Undo my edits</button></p>}
          </div>
          </div>
        </div> : <>
          <div className="ec-fmt" role="toolbar" aria-label="Formatting">
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("bold")} title="Bold"><b>B</b></button>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("italic")} title="Italic"><i>I</i></button>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("underline")} title="Underline"><u>U</u></button>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("strikeThrough")} title="Strikethrough"><s>S</s></button>
            <span className="ec-div" />
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("justifyLeft")} title="Align left"><Icon n="menu" s="s" /></button>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd("insertUnorderedList")} title="Bulleted list"><Icon n="list" s="s" /></button>
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={link} title="Add link"><Icon n="ext" s="s" /></button>
          </div>
          <div ref={body} className="ec-text" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label="Message"
            data-empty={hasText ? undefined : "true"} data-ph={`Hi ${lead.first || "there"},`} onInput={(e) => setHasText(!!(e.currentTarget.innerText.trim()))} />
        </>}
      </div>

      {files.length > 0 && <div className="ec-files">
        {files.map((f, i) => <div key={f.url} className="ec-file"><span className="ec-fi"><Icon n="file" s="s" /></span><span className="ec-fn"><b>{f.name}</b><small>{kb(f.size)}</small></span>
          <button type="button" className="ec-ib" aria-label={`Remove ${f.name}`} onClick={() => setFiles((c) => c.filter((_, x) => x !== i))}><Icon n="x" s="s" /></button></div>)}
      </div>}

      {panel === "templates" && <div className="ec-panel">
        <div className="ec-panel-h"><b>Use template</b>
          <div className="ec-seg">{(["PSO", "BSS"] as const).map((p) => <button key={p} type="button" className={prog === p ? "on" : ""} onClick={() => setProg(p)}>{p === "PSO" ? "Productivity Shastra" : "Business Scale-Up Shastra"}</button>)}</div>
          <button type="button" className="ec-ib" aria-label="Close templates" onClick={() => setPanel("")}><Icon n="x" s="s" /></button></div>
        {!lib && !libErr && <p className="ec-note">Loading templates…</p>}
        {libErr && <p className="ec-note">{libErr}</p>}
        {groups.map(([stage, list]) => <div key={stage} className="ec-tg"><span className="ec-tg-h">{stage}</span>
          <div className="ec-tg-l">{list.map((t) => <button key={t.id} type="button" onClick={() => void pick(t)} title={t.design_note ?? ""}>
            <span className="ec-tg-d">{t.design || DESIGN_NAMES[(t.variant - 1) % 5]}</span><span className="ec-tg-s">{t.subject}</span></button>)}</div></div>)}
      </div>}
      {panel === "schedule" && <div className="ec-panel">
        <div className="ec-panel-h"><b>Schedule send</b><span className="ec-sp" /><button type="button" className="ec-ib" aria-label="Close" onClick={() => setPanel("")}><Icon n="x" s="s" /></button></div>
        <div className="ec-sched">
          {quickTimes().map(([label, value]) => <button key={label} type="button" className={when === value ? "on" : ""} onClick={() => setWhen(value)}>{label}</button>)}
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} aria-label="Send on" />
          {when && <button type="button" className="ec-link" onClick={() => setWhen("")}>Send now instead</button>}
        </div>
        <p className="ec-note">{when ? `It goes from your mailbox on ${new Date(when).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}, within 5 minutes of that time, and shows on the lead when it's sent.` : "Pick a time, then press Schedule."}</p>
        {scheduled.length > 0 && <div className="ec-sched-list"><b>Waiting to go on this lead</b>{scheduled.map((x) => <div key={x.id}>
          <span>{new Date(x.sendAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}</span><span>{x.subject}</span>
          {x.status === "failed" ? <span className="ec-note">Didn&apos;t send</span> : x.mine && <button type="button" className="ec-link" onClick={async () => { const r = await v2CancelScheduledLeadEmail(x.id); toast(r.message); loadScheduled(); }}>Cancel</button>}</div>)}</div>}
      </div>}
      {panel === "ai" && <div className="ec-panel">
        <div className="ec-panel-h"><b>Ask AI</b><span className="ec-sp" /><button type="button" className="ec-ib" aria-label="Close" onClick={() => setPanel("")}><Icon n="x" s="s" /></button></div>
        <textarea value={ai} onChange={(e) => setAi(e.target.value)} placeholder="For example: invite them to Saturday's session, short and warm" rows={3} />
        <p className="ec-note">The AI writes in Manan sir&apos;s style: what&apos;s in it for them first, few links, no &quot;by Altus Corp&quot;. You read and edit it before sending.</p>
        <div className="ec-row-end"><button type="button" className="ec-btn gold" disabled={aiBusy || !!tpl} onClick={() => void askAi()}><Icon n="spark" s="s" /> {aiBusy ? "Writing…" : tpl ? "Switch to your own message first" : "Write it"}</button></div>
      </div>}

      <div className="ec-foot">
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => { void addFiles(e.target.files); e.target.value = ""; }} />
        <button type="button" className="ec-ib" title="Attach files" aria-label="Attach files" disabled={uploading || files.length >= 10} onClick={() => fileInput.current?.click()}><Icon n="upload" s="s" /></button>
        <button type="button" className={"ec-ib" + (panel === "schedule" || when ? " on" : "")} title="Schedule send" aria-label="Schedule send" onClick={() => setPanel(panel === "schedule" ? "" : "schedule")}><Icon n="clock" s="s" /></button>
        <button type="button" className={"ec-ib" + (panel === "templates" ? " on" : "")} title="Use template" aria-label="Use template" onClick={() => { loadLib(); setPanel(panel === "templates" ? "" : "templates"); }}><Icon n="layers" s="s" /></button>
        <button type="button" className="ec-ib" title={lead.email ? `Add ${lead.name}` : "Add a contact"} aria-label="Add the lead" onClick={() => { if (lead.email) setTo((t) => (t.includes(lead.email.toLowerCase()) ? t : [...t, lead.email.toLowerCase()])); }}><Icon n="user" s="s" /></button>
        <span className="ec-sp" />
        {uploading && <span className="ec-note">Uploading…</span>}
        <button type="button" className={"ec-btn ghost" + (panel === "ai" ? " on" : "")} onClick={() => setPanel(panel === "ai" ? "" : "ai")}><Icon n="spark" s="s" /> Ask AI</button>
        <button type="button" className="ec-btn green" disabled={busy || uploading || !to.length} onClick={() => void send()}>{busy ? (when ? "Scheduling…" : "Sending…") : when ? "Schedule" : "Send"} <Icon n={when ? "clock" : "send"} s="s" /></button>
      </div>
    </div>
  </div>;
}
