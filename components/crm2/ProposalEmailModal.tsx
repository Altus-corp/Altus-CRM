"use client";
// Compose-before-send modal for emailing an approved proposal — opened from LeadWindow's "Add Proposal" tab.
// Recipients come from a CRM-wide directory (see /api/crm2/email-recipients), not just this lead's own
// contacts, and any extra files attached here are also recorded on the lead's Attachments tab.
import { useEffect, useState } from "react";
import { v2SendProposalEmail, type ProposalEmailInput } from "@/app/crm/actions";
import { uploadLeadAttachment, type UploadedLeadFile } from "@/app/lib/lead-attachments-client";
import { Icon, Win, useToast } from "./ui";

type Recipient = { name: string; email: string; tag: string };

function ChipField({ label, value, onChange, placeholder }: { label: string; value: string[]; onChange: (v: string[]) => void; placeholder?: string }) {
  const [q, setQ] = useState(""); const [open, setOpen] = useState(false);
  const [results, setResults] = useState<{ people: Recipient[]; leads: Recipient[] }>({ people: [], leads: [] });

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    let live = true;
    const h = setTimeout(() => {
      fetch(`/api/crm2/email-recipients?q=${encodeURIComponent(term)}`).then((r) => r.json())
        .then((j) => { if (live && j.ok) setResults({ people: j.people, leads: j.leads }); })
        .catch(() => { if (live) setResults({ people: [], leads: [] }); });
    }, 250);
    return () => { live = false; clearTimeout(h); };
  }, [q]);

  const add = (email: string) => {
    const e = email.trim().toLowerCase();
    if (!e || value.includes(e)) return;
    onChange([...value, e]); setQ(""); setOpen(false);
  };
  const remove = (email: string) => onChange(value.filter((v) => v !== email));
  const hasMatches = q.trim().length >= 2 && (results.people.length > 0 || results.leads.length > 0);

  return <div className="fld" style={{ position: "relative" }}>
    <label>{label}</label>
    <div style={{ border: "1px solid var(--line)", borderRadius: 9, padding: 6, display: "flex", flexWrap: "wrap", gap: 6 }}>
      {value.map((e) => <span key={e} className="pill" style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>{e}
        <button type="button" onClick={() => remove(e)} aria-label={`Remove ${e}`} style={{ border: 0, background: "none", cursor: "pointer", color: "var(--muted)", fontWeight: 700 }}>×</button>
      </span>)}
      <input value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => { if (e.key === "Enter" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(q.trim())) { e.preventDefault(); add(q.trim()); } }}
        placeholder={placeholder ?? "Search CRM users, ambassadors or leads, or type an email…"} style={{ flex: 1, minWidth: 200, border: 0, outline: "none", fontSize: 13 }} />
    </div>
    {open && hasMatches && <div className="pop" style={{ position: "absolute", top: "100%", left: 0, right: 0, zIndex: 30, maxHeight: 240, overflow: "auto", marginTop: 2 }}>
      {results.people.length > 0 && <div className="ph">CRM team</div>}
      {results.people.map((p) => <button type="button" key={"p" + p.email} className="pi" onMouseDown={(e) => e.preventDefault()} onClick={() => add(p.email)}>
        <b>{p.name}</b>&nbsp;<span style={{ color: "var(--muted)", fontSize: 11.5 }}>{p.email} · {p.tag}</span>
      </button>)}
      {results.leads.length > 0 && <div className="ph">Leads</div>}
      {results.leads.map((p) => <button type="button" key={"l" + p.email} className="pi" onMouseDown={(e) => e.preventDefault()} onClick={() => add(p.email)}>
        <b>{p.name}</b>&nbsp;<span style={{ color: "var(--muted)", fontSize: 11.5 }}>{p.email}</span>
      </button>)}
    </div>}
  </div>;
}

export function ProposalEmailModal({ leadId, assignmentId, proposalId, proposalFileName, leadName, defaultTo, onClose, onSent }: {
  leadId: string; assignmentId: string; proposalId: string; proposalFileName: string; leadName: string; defaultTo: string[];
  onClose: () => void; onSent: (message: string) => void;
}) {
  const toast = useToast();
  const [to, setTo] = useState<string[]>(defaultTo);
  const [cc, setCc] = useState<string[]>([]);
  const [bcc, setBcc] = useState<string[]>([]);
  const [subject, setSubject] = useState(`Proposal — ${leadName}`);
  const [body, setBody] = useState("Hi,\n\nPlease find the attached proposal.\n\nRegards");
  const [files, setFiles] = useState<UploadedLeadFile[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);

  const addFiles = async (list: FileList | null) => {
    if (!list || !list.length) return;
    setUploading(true);
    try {
      for (const file of Array.from(list).slice(0, Math.max(0, 10 - files.length))) {
        const uploaded = await uploadLeadAttachment(leadId, assignmentId, file);
        setFiles((cur) => [...cur, uploaded]);
      }
    } catch (e) { toast(e instanceof Error ? e.message : "Upload failed."); }
    setUploading(false);
  };

  const send = async () => {
    if (!to.length) { toast("Add at least one recipient in To."); return; }
    const input: ProposalEmailInput = { to, cc, bcc, subject, body, extraAttachments: files };
    setBusy(true);
    const r = await v2SendProposalEmail({ leadId, assignmentId }, proposalId, input);
    setBusy(false);
    if (r.ok) onSent(r.message); else toast(r.message);
  };

  return <Win small title="Email proposal" onClose={onClose}>
    <div className="win-b" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="fld"><label>Title</label><input value={subject} onChange={(e) => setSubject(e.target.value)} /></div>
      <ChipField label="To" value={to} onChange={setTo} />
      <ChipField label="Cc" value={cc} onChange={setCc} />
      <ChipField label="Bcc" value={bcc} onChange={setBcc} />
      <div className="fld"><label>Message</label><textarea value={body} onChange={(e) => setBody(e.target.value)} style={{ width: "100%", height: 110, border: "1px solid var(--line)", borderRadius: 9, padding: 10, font: "inherit" }} /></div>
      <div className="fld">
        <label>Attachments</label>
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }}><Icon n="file" s="s" />{proposalFileName}<span style={{ color: "var(--muted)" }}>— the proposal, always included</span></div>
        {files.map((f, i) => <div key={f.url} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5 }}>
          <Icon n="file" s="s" />{f.name}
          <button type="button" onClick={() => setFiles((cur) => cur.filter((_, idx) => idx !== i))} style={{ border: 0, background: "none", color: "var(--muted)", cursor: "pointer" }}>Remove</button>
        </div>)}
        {files.length < 10 && <input type="file" multiple onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} disabled={uploading} />}
        <p style={{ fontSize: 11, color: "var(--muted)", margin: 0 }}>Extra files you add here are also saved to this lead&apos;s Attachments tab, so there&apos;s a record of everything sent.</p>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn red" disabled={busy || uploading || !to.length} onClick={send}>{busy ? "Sending…" : uploading ? "Uploading…" : "Send email"}</button>
      </div>
    </div>
  </Win>;
}
