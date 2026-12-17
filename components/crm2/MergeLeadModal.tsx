"use client";
// Merge this lead with a duplicate — e.g. the same person later filled the Ambassador
// website form under a different phone number. Search picks the duplicate, then you
// choose which of the two stays as the primary record.
import { useEffect, useState } from "react";
import { v2MergeLeads, v2SearchLeadMergeCandidates, type MergeLeadCandidate } from "@/app/crm/actions";
import { Avatar, Icon, Win, useToast } from "./ui";

export function MergeLeadModal({ leadId, leadName, onClose, onMerged }: { leadId: string; leadName: string; onClose: () => void; onMerged: () => void }) {
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [hitsFor, setHitsFor] = useState<{ q: string; data: MergeLeadCandidate[] } | null>(null);
  const [picked, setPicked] = useState<MergeLeadCandidate | null>(null);
  const [primaryId, setPrimaryId] = useState<string | null>(null);
  const [merging, setMerging] = useState(false);

  const qTrimmed = query.trim();
  const queryReady = qTrimmed.length >= 2;
  const results = hitsFor?.q === qTrimmed ? hitsFor.data : null;
  const searching = queryReady && results === null;
  useEffect(() => {
    if (!queryReady) return;
    let live = true;
    const t = setTimeout(() => {
      v2SearchLeadMergeCandidates(leadId, qTrimmed).then((r) => { if (live) setHitsFor({ q: qTrimmed, data: r }); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [queryReady, qTrimmed, leadId]);

  async function confirmMerge() {
    if (!picked || !primaryId) return;
    setMerging(true);
    const absorbedLeadId = primaryId === leadId ? picked.id : leadId;
    const result = await v2MergeLeads(primaryId, absorbedLeadId);
    setMerging(false);
    toast(result.message);
    if (result.ok) onMerged();
  }

  if (picked) {
    return <Win small title="Confirm merge" onClose={onClose}>
      <div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 12 }}>
        <div>Choose which lead stays as the primary record. The other&apos;s differing contact details are added as a secondary contact, and its whole history moves onto the primary.</div>
        <label className="panel" style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", padding: 10 }}>
          <input type="radio" name="primary" checked={primaryId === leadId} onChange={() => setPrimaryId(leadId)} />
          <Avatar name={leadName} /><b>{leadName}</b> <span style={{ color: "var(--muted)" }}>(this lead)</span>
        </label>
        <label className="panel" style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", padding: 10 }}>
          <input type="radio" name="primary" checked={primaryId === picked.id} onChange={() => setPrimaryId(picked.id)} />
          <Avatar name={picked.name} /><b>{picked.name}</b> <span style={{ color: "var(--muted)" }}>{picked.phone}</span>
        </label>
        <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={() => setPicked(null)}>Back</button>
          <button type="button" className="btn red" disabled={!primaryId || merging} onClick={confirmMerge}>{merging ? "Merging…" : "Merge leads"}</button>
        </div>
      </div>
    </Win>;
  }

  return <Win small title={`Merge "${leadName}" with another lead`} onClose={onClose}>
    <div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ position: "relative" }}>
        <Icon n="search" s="s" className="absolute" />
        <input autoFocus placeholder="Search by name, phone or email…" value={query} onChange={(e) => setQuery(e.target.value)} style={{ width: "100%", height: 36, border: "1px solid var(--line)", borderRadius: 8, padding: "0 10px" }} />
      </div>
      {searching && <div className="empty">Searching…</div>}
      {!searching && queryReady && !results?.length && <div className="empty">No leads you can merge match that search.</div>}
      {!searching && queryReady && results?.map((r) => (
        <button key={r.id} type="button" className="pi" style={{ width: "100%", textAlign: "left" }} onClick={() => setPicked(r)}>
          <Avatar name={r.name} />
          <span><b>{r.name}</b><br /><span style={{ color: "var(--muted)", fontSize: 11 }}>{[r.phone, r.email, ...r.products].filter(Boolean).join(" · ")}</span></span>
        </button>
      ))}
    </div>
  </Win>;
}
