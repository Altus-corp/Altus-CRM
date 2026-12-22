"use client";
// Suppression — the do-not-email list, in the CRM's own look. Filled automatically (bounces and opt-out replies from the
// inbox check, unsubscribe link clicks) and by hand. Every entry has a remark. Removing: admin / marketing manager only.
import { useEffect, useState } from "react";
import { DataTable, type Col } from "../DataTable";
import { Icon, Pill, Win, fdt, useToast } from "../ui";
import { emApi } from "./api";
import type { EmailScreenProps } from "./EmailApp";

type Entry = { id: string; email: string; category: string; remarks: string; addedAt: string; addedBy: string; leadName: string | null };
const CATEGORY: Record<string, { l: string; tone: "rose" | "butter" | "lav" | "slate" | "sky" }> = {
  hard_bounce: { l: "Hard bounce", tone: "rose" }, soft_bounce_final: { l: "Soft bounce (final)", tone: "rose" }, opt_out: { l: "Opted out", tone: "lav" },
  not_interested: { l: "Not interested", tone: "butter" }, complaint: { l: "Complaint", tone: "rose" }, manual: { l: "Added by hand", tone: "slate" },
};

export function SuppressionScreen({ state }: EmailScreenProps) {
  const toast = useToast();
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [error, setError] = useState("");
  const [gen, setGen] = useState(0);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState("");
  useEffect(() => {
    let live = true;
    emApi<{ entries: Omit<Entry, "id">[] }>("suppression").then((r) => { if (live) { setRows(r.entries.map((e) => ({ ...e, id: e.email }))); setError(""); } })
      .catch((e) => live && setError(e instanceof Error ? e.message : "Could not load the list."));
    return () => { live = false; };
  }, [gen]);

  const remove = async (e: Entry) => {
    if (!confirm(`Remove ${e.email} from the do-not-email list?\n\nCampaigns will be able to email this address again.\nReason it was added: ${e.remarks}`)) return;
    setBusy(e.email);
    try { const r = await emApi(`suppression?email=${encodeURIComponent(e.email)}`, { method: "DELETE" }); toast(r.message ?? "Removed."); setGen((g) => g + 1); }
    catch (err) { toast(err instanceof Error ? err.message : "Could not remove it."); }
    finally { setBusy(""); }
  };

  const cols: Col<Entry>[] = [
    { k: "email", label: "Email", group: false, render: (e) => <b>{e.email}</b> },
    { k: "leadName", label: "Lead", val: (e) => e.leadName ?? "—" },
    { k: "category", label: "Reason", groupVal: (e) => CATEGORY[e.category]?.l ?? e.category, groupTone: (e) => CATEGORY[e.category]?.tone ?? "slate", render: (e) => <Pill tone={CATEGORY[e.category]?.tone ?? "slate"}>{CATEGORY[e.category]?.l ?? e.category}</Pill> },
    { k: "remarks", label: "Remark", group: false, render: (e) => <span title={e.remarks} style={{ whiteSpace: "normal", fontSize: 11.5 }}>{e.remarks}</span> },
    { k: "addedBy", label: "Added by" },
    { k: "addedAt", label: "Added", render: (e) => fdt(e.addedAt) },
    ...(state.canManageAccounts ? [{ k: "act", label: "Actions", group: false, render: (e: Entry) => <button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => void remove(e)}><Icon n="x" s="s" /> Remove</button> }] as Col<Entry>[] : []),
  ];

  return <>
    <div className="bar" style={{ flex: "none" }}>
      <span className="lbl">{rows ? `${rows.length} address${rows.length === 1 ? "" : "es"}` : "Loading…"}</span>
      <span className="sample" style={{ marginLeft: "auto" }}>No campaign ever emails these addresses. Bounces, “no / unsubscribe” replies and unsubscribe-link clicks are added automatically.</span>
      <button type="button" className="btn red sm" onClick={() => setAdding(true)}><Icon n="plus" s="s" /> Add address</button>
    </div>
    {error && <div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{error}</div>}
    {rows && (rows.length === 0
      ? <div className="empty">The do-not-email list is empty.</div>
      : <DataTable<Entry> id="em-suppression" rows={rows} cols={cols} frozen={1} exportName="Do-not-email list" />)}
    {adding && <AddWin onClose={() => setAdding(false)} onAdded={(m) => { setAdding(false); toast(m); setGen((g) => g + 1); }} />}
  </>;
}

function AddWin({ onClose, onAdded }: { onClose: () => void; onAdded: (msg: string) => void }) {
  const [email, setEmail] = useState("");
  const [category, setCategory] = useState("manual");
  const [remarks, setRemarks] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const add = async () => {
    setBusy(true); setError("");
    try { const r = await emApi("suppression", { body: { email, category, remarks } }); onAdded(r.message ?? "Added."); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not add it."); }
    finally { setBusy(false); }
  };
  return <Win small title="Add to the do-not-email list" onClose={onClose}><div className="win-b">
    <div className="fgrid">
      <div className="fld"><label>Email *</label><input value={email} placeholder="name@company.com" onChange={(e) => setEmail(e.target.value)} /></div>
      <div className="fld"><label>Reason</label><select value={category} onChange={(e) => setCategory(e.target.value)}>
        <option value="manual">Added by hand</option><option value="not_interested">Not interested</option><option value="opt_out">Asked to stop</option><option value="complaint">Complaint</option>
      </select></div>
      <div className="fld" style={{ gridColumn: "1 / -1" }}><label>Remark *</label><input value={remarks} placeholder="e.g. Asked on a call not to be emailed" onChange={(e) => setRemarks(e.target.value)} /></div>
    </div>
    {error && <div style={{ padding: "0 14px" }}><div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{error}</div></div>}
    <div style={{ padding: 14, display: "flex", gap: 8, justifyContent: "flex-end" }}>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy || !email.trim() || !remarks.trim()} onClick={() => void add()}><Icon n="check" s="s" /> {busy ? "Adding…" : "Add"}</button>
    </div>
  </div></Win>;
}
