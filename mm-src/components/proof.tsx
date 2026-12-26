"use client";
// Proof & what to send (/proof): what each lead should get next (by their last call, niche and source), who was
// sent what, the proof library (Google and LinkedIn review photos, YouTube testimonials) and what is working.
// Sending happens from the CRM's lead buttons, which open with the same pick.
import { useState } from "react";
import { api, ist, useApi } from "@mm/lib/client";
import { PageHeader, useMe } from "@mm/components/shell";
import { DevicePreview } from "@mm/components/device-preview";
import { Icon } from "@mm/components/ui";

type NextRow = { leadId: string; assignmentId: string; name: string; product: string; resolution: string; owner: string | null; situation: string; situationLabel: string; why: string; industry: string | null; bestEmail: string | null; bestWhatsapp: string | null; proof: { id: number; kind: string; person: string }[]; lastCall: string | null; lastSent: string | null; daysQuiet: number };
type Asset = { id: number; kind: string; person: string; headline: string | null; body: string | null; image_path: string | null; thumb_path: string | null; video_link: string | null; industries: string[]; active: boolean; sent: number; win_rate: number | null };
type Send = { id: number; created_at: string; channel: string; situation: string; subject: string | null; user_name: string | null; lead_name: string; lead_id: string; message_name: string | null; opened_at: string | null; viewed_at: string | null; clicked_at: string | null; progressed_at: string | null; proof: { id: number; kind: string; person: string }[] | null };
type Stats = { messages: { id: number; track: string; situation: string; channel: string; variant: number; name: string; trials: number; wins: number }[]; assets: { id: number; kind: string; person: string; trials: number; wins: number }[]; totals: { sent: number; opened: number; viewed: number; clicked: number; moved: number; week: number }; situations: Record<string, string> };

const KIND: Record<string, string> = { video: "YouTube testimonial", google_review: "Google review", linkedin_review: "LinkedIn review" };
const yt = (l?: string | null) => (l ?? "").match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([A-Za-z0-9_-]{11})/)?.[1] ?? "";
const day = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "—");

function NextList() {
  const [filter, setFilter] = useState("due"); const [q, setQ] = useState(""); const [page, setPage] = useState(0);
  const { data, error } = useApi<{ total: number; page: number; rows: NextRow[] }>(`proof/next?filter=${filter}&q=${encodeURIComponent(q)}&page=${page}`, [filter, q, page], -1);
  return <>
    <div className="pf-bar">
      <div className="lib-tabs">{[["due", "Due a message"], ["quiet90", "Not spoken in 90+ days"], ["never", "Never contacted"], ["all", "All open leads"]].map(([k, l]) =>
        <button key={k} type="button" className={filter === k ? "on" : ""} onClick={() => { setFilter(k); setPage(0); }}>{l}</button>)}</div>
      <input className="pf-q" placeholder="Search name, email or phone" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} />
    </div>
    {error && <p className="lib-small">{error}</p>}
    {!data && !error && <p className="lib-small">Working out what each lead should get…</p>}
    {data && <>
      <p className="lib-small">{data.total.toLocaleString("en-IN")} leads. Send from the lead&apos;s WhatsApp or Email button in the CRM: it opens with this pick ready.</p>
      <div className="pf-table"><table><thead><tr><th>Lead</th><th>Where they are</th><th>Send next</th><th>Proof for their niche</th><th>Last call</th><th>Last sent</th></tr></thead><tbody>
        {data.rows.map((r) => <tr key={r.assignmentId}>
          <td><b>{r.name || "No name"}</b><small>{r.product}{r.owner ? ` · ${r.owner}` : ""}</small></td>
          <td><span className={"pf-sit s-" + r.situation}>{r.situationLabel}</span><small>{r.why}</small></td>
          <td>{r.situation === "blocked" ? <small>Nothing</small> : <><span>Email: {r.bestEmail}</span><small>WhatsApp: {r.bestWhatsapp}</small></>}</td>
          <td>{r.industry && <small className="pf-ind">{r.industry}</small>}<small>{r.proof.map((p) => p.person).join(", ")}</small></td>
          <td>{day(r.lastCall)}{r.daysQuiet >= 90 && <small className="pf-warn">{r.daysQuiet} days ago</small>}</td>
          <td>{day(r.lastSent)}</td>
        </tr>)}</tbody></table></div>
      <div className="pf-pages"><button type="button" className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page + 1} of {Math.max(1, Math.ceil(data.total / 50))}</span><button type="button" className="btn" disabled={(page + 1) * 50 >= data.total} onClick={() => setPage(page + 1)}>Next</button></div>
    </>}
  </>;
}

function SentLog() {
  const { data, error } = useApi<Send[]>("proof/sends?days=60", [], -1);
  return <>{error && <p className="lib-small">{error}</p>}
    {data && !data.length && <p className="lib-small">Nothing sent yet. Messages sent from the CRM&apos;s lead buttons show here, with whether the lead opened, viewed and moved forward.</p>}
    {data && data.length > 0 && <div className="pf-table"><table><thead><tr><th>When</th><th>Lead</th><th>Sent</th><th>Proof</th><th>By</th><th>What happened</th></tr></thead><tbody>
      {data.map((s) => <tr key={s.id}><td>{ist(s.created_at)}</td><td><b>{s.lead_name}</b></td>
        <td>{s.channel === "email" ? "Email" : "WhatsApp"}: {s.message_name}<small>{s.subject}</small></td>
        <td><small>{(s.proof ?? []).map((p) => p.person).join(", ")}</small></td><td>{s.user_name ?? "—"}</td>
        <td className="pf-flags">{s.opened_at && <span>Opened</span>}{s.viewed_at && <span>Saw the stories</span>}{s.clicked_at && <span>Played the video</span>}{s.progressed_at && <span className="ok">Moved forward</span>}</td></tr>)}
    </tbody></table></div>}</>;
}

function Library({ canEdit }: { canEdit: boolean }) {
  const [kind, setKind] = useState("google_review"); const [q, setQ] = useState("");
  const { data, error, setData } = useApi<Asset[]>(`proof/assets?kind=${kind}&q=${encodeURIComponent(q)}`, [kind, q], -1);
  const [open, setOpen] = useState<Asset | null>(null);
  const flip = async (a: Asset) => { const r = await api<{ active: boolean }>(`proof/assets/${a.id}`, { body: { active: !a.active } }); setData((data ?? []).map((x) => (x.id === a.id ? { ...x, active: r.active } : x))); };
  return <>
    <div className="pf-bar">
      <div className="lib-tabs">{Object.entries(KIND).map(([k, l]) => <button key={k} type="button" className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{l}s</button>)}</div>
      <input className="pf-q" placeholder="Search name, words or industry" value={q} onChange={(e) => setQ(e.target.value)} />
    </div>
    {error && <p className="lib-small">{error}</p>}
    {data && <p className="lib-small">{data.length} {KIND[kind].toLowerCase()}s. Each is tagged with the industries it suits, so leads get proof from their own niche.</p>}
    <div className="pf-grid">{(data ?? []).map((a) => <div key={a.id} className={"pf-card" + (a.active ? "" : " off")}>
      <button type="button" className="pf-img" onClick={() => setOpen(a)}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={a.kind === "video" ? `/api/email-thumb/${yt(a.video_link)}` : (a.thumb_path ?? a.image_path ?? "")} alt={a.person} loading="lazy" />
      </button>
      <div className="pf-c"><b>{a.person}</b>{a.headline && <small>{a.headline}</small>}
        {a.industries.length > 0 && <div className="pf-tags">{a.industries.slice(0, 3).map((i) => <span key={i}>{i}</span>)}</div>}
        <small>Sent {a.sent} time{a.sent === 1 ? "" : "s"}{a.win_rate != null ? ` · works ${Math.round(a.win_rate * 100)}% of the time` : ""}</small>
        {canEdit && <label className="lib-switch"><input type="checkbox" checked={a.active} onChange={() => void flip(a)} /><span /><em>{a.active ? "In use" : "Hidden"}</em></label>}
      </div>
    </div>)}</div>
    {open && <div className="lib-modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(null); }}><div className="lib-modal">
      <div className="lib-modal-h"><b>{open.person}</b><span className="lib-sp" /><button type="button" className="btn" onClick={() => setOpen(null)}><Icon name="x" size={14} /></button></div>
      <div className="lib-modal-b">{open.kind === "video" ? <DevicePreview html={`<div style="padding:0;margin:0"><iframe width="100%" height="380" src="https://www.youtube-nocookie.com/embed/${yt(open.video_link)}" style="border:0;border-radius:10px"></iframe></div>`} />
        : <>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={open.image_path ?? ""} alt={open.person} style={{ width: "100%", borderRadius: 12 }} /></>}
        {open.body && <p className="lib-small" style={{ whiteSpace: "pre-wrap" }}>{open.body}</p>}</div>
    </div></div>}
  </>;
}

function Works() {
  const { data, error } = useApi<Stats>("proof/stats", [], -1);
  if (error) return <p className="lib-small">{error}</p>;
  if (!data) return <p className="lib-small">Loading…</p>;
  const t = data.totals;
  const rate = (w: number, n: number) => (n ? `${Math.round((w / n) * 100)}%` : "Not tried yet");
  const TRACK: Record<string, string> = { session: "", ambassador: "Ambassadors · ", consulting: "Consulting · " };
  const groups = [...new Set(data.messages.map((m) => `${m.track}|${m.situation}`))].map((k) => { const [t, sit] = k.split("|"); return [k, TRACK[t] + (data.situations[sit] ?? sit)] as const; });
  return <>
    <div className="auto-stats"><span><b>{t.sent}</b> sent</span><span><b>{t.opened}</b> opened</span><span><b>{t.viewed}</b> saw the stories</span><span><b>{t.clicked}</b> played a video</span><span><b>{t.moved}</b> moved forward</span></div>
    <p className="lib-small">How it learns: three days after each send, a message and its proof get half a point when the lead opened it, saw their stories or played the video, and a full point when the lead moved forward within a week. The CRM then picks what wins more often for that moment and niche, while still trying the others now and then.</p>
    <div className="pf-works">{groups.map(([k, label]) => <div key={k} className="auto-card"><h3>{label}</h3>
      {["email", "whatsapp"].map((ch) => <div key={ch} className="pf-w"><small>{ch === "email" ? "Email" : "WhatsApp"}</small>
        {data.messages.filter((m) => `${m.track}|${m.situation}` === k && m.channel === ch).map((m) => <div key={m.id} className="pf-wr"><span>{m.name}</span><span className="pf-bar-w"><i style={{ width: m.trials ? `${Math.round((m.wins / m.trials) * 100)}%` : 0 }} /></span><small>{rate(Number(m.wins), Number(m.trials))}{m.trials ? ` of ${m.trials}` : ""}</small></div>)}
      </div>)}</div>)}</div>
  </>;
}

export function ProofPage() {
  const me = useMe();
  const [tab, setTab] = useState<"next" | "sent" | "library" | "works">("next");
  const canEdit = me?.role === "admin" || me?.role === "marketing_manager";
  return <div className="page">
    <PageHeader title="Proof & what to send" description="The right Google review, LinkedIn review and YouTube testimonial for each lead's niche, and the right message for where they are" />
    <div className="lib-tabs pf-main">{([["next", "What to send next"], ["sent", "Who was sent what"], ["library", "Proof library"], ["works", "What's working"]] as const).map(([k, l]) =>
      <button key={k} type="button" className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
    {tab === "next" && <NextList />}{tab === "sent" && <SentLog />}{tab === "library" && <Library canEdit={canEdit} />}{tab === "works" && <Works />}
  </div>;
}
