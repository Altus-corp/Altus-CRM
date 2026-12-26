"use client";
// "What to send" window: opens from a lead's Email or WhatsApp button, from the lead window and from the card
// that shows after a call. It shows where the lead is (new, registered, follow-up after a call…), the proof picked
// for their niche (YouTube testimonial, Google and LinkedIn review photos), and 3 ready messages, best first.
// One press sends it (email from your mailbox; WhatsApp opens with the text ready) and a notice confirms it.
import { useCallback, useEffect, useRef, useState } from "react";
import type { LeadRow } from "@/app/lib/crm2/types";
import { v2AfterCallSuggestion, v2DismissAfterCall, v2NextSend, v2NextSendPlan, type NextSendView } from "@/app/crm/next-send-actions";
import { DevicePreview } from "@mm/components/device-preview";
import { EmailCompose } from "./EmailCompose";
import { v2LeadRowsFor } from "@/app/crm/actions";
import { Icon, useToast } from "./ui";
import { useCrm } from "./context";
import "./next-send.css";

export type NextSendOpen = { row: LeadRow; channel: "email" | "whatsapp"; reason?: string };
/** Opens the window from anywhere (a table row, the lead window, a card) without passing state around. */
export const openNextSend = (detail: NextSendOpen) => window.dispatchEvent(new CustomEvent<NextSendOpen>("crm:next-send", { detail }));

const STOP = /not interested|dnd|lost|wrong number|don.t follow|test/i;
type Ready = Extract<NextSendView, { ok: true }>;

function Window({ open, onClose }: { open: NextSendOpen; onClose: () => void }) {
  const toast = useToast();
  const ctx = useCrm();
  const { row } = open;
  const [ch, setCh] = useState(open.channel);
  const [plan, setPlan] = useState<Ready | null>(null);
  const [err, setErr] = useState("");
  const [pick, setPick] = useState(0);
  const [assets, setAssets] = useState<number[] | null>(null);
  const [allProof, setAllProof] = useState<Ready["proof"]>([]);
  const [waText, setWaText] = useState<string | null>(null);
  const [edited, setEdited] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState("");
  const [compose, setCompose] = useState(false);

  // Which product to write about: a lead with several products opens on the one with the newest activity.
  const [aid, setAid] = useState(row.id);
  const picked = useRef(false);
  const apply = useCallback((r: NextSendView, first: boolean) => {
    if (!r.ok) { setErr(r.message); return; }
    setErr("");
    if (first && !picked.current && r.products.length > 1 && r.products[0].assignmentId !== r.assignmentId) { picked.current = true; setAid(r.products[0].assignmentId); return; }
    picked.current = true;
    setPlan(r); setEdited(null); setWaText(null); setPick(0);
    if (first) { setAssets(r.proof.map((p) => p.id)); setAllProof(r.proof); }
  }, []);
  const load = (ids: number[]) => { void v2NextSendPlan(aid, ids).then((r) => apply(r, false)); };
  useEffect(() => { let live = true; void v2NextSendPlan(aid).then((r) => { if (live) apply(r, true); }); return () => { live = false; }; }, [aid, apply]);

  const list = plan ? (ch === "email" ? plan.email : plan.whatsapp) : [];
  const cur = list[Math.min(pick, list.length - 1)];
  const toggle = (id: number) => { const next = (assets ?? []).includes(id) ? (assets ?? []).filter((x) => x !== id) : [...(assets ?? []), id]; setAssets(next); load(next); };
  const blocked = plan?.situation === "blocked";
  const noAddress = ch === "email" ? !plan?.lead.email : (plan?.lead.phone ?? "").replace(/\D/g, "").length < 10;

  const send = async () => {
    if (!plan || !cur) return;
    setBusy(true);
    const r = await v2NextSend({ assignmentId: aid, channel: ch, messageId: cur.id, assetIds: assets ?? [], token: plan.token,
      text: ch === "whatsapp" ? (waText ?? undefined) : undefined, html: ch === "email" ? (edited ?? undefined) : undefined });
    setBusy(false);
    if (!r.ok) { toast(r.message); return; }
    if (r.waUrl) window.open(r.waUrl, "_blank", "noopener,noreferrer");
    toast(r.message); setDone(r.message); ctx.refresh();
  };

  if (compose) return <EmailCompose lead={{ leadId: row.leadId, assignmentId: row.id, name: row.name, first: row.first, email: row.email, company: row.company, product: row.product, custom: row.custom }}
    me={ctx.ws.people.find((p) => p.id === ctx.ws.me)?.name ?? ""} onClose={onClose} onSent={(m) => { toast(m); onClose(); ctx.refresh(); }} />;

  return <div className="ns-back" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
    <div className="ns" role="dialog" aria-label={`What to send ${row.name}`}>
      <div className="ns-head">
        <div><b>What to send {row.first || row.name}</b>
          {plan && <span className={"ns-sit" + (blocked ? " stop" : "")}>{plan.situationLabel}<small>{plan.why}{plan.industry ? ` · ${plan.industry}` : ""}</small></span>}
        </div>
        <span className="ns-sp" />
        <div className="ns-seg" role="tablist">
          <button type="button" className={ch === "email" ? "on" : ""} onClick={() => { setCh("email"); setPick(0); }}><Icon n="mail" s="s" /> Email</button>
          <button type="button" className={ch === "whatsapp" ? "on" : ""} onClick={() => { setCh("whatsapp"); setPick(0); }}><Icon n="wa" s="s" /> WhatsApp</button>
        </div>
        <button type="button" className="ns-x" aria-label="Close" onClick={onClose}><Icon n="x" s="s" /></button>
      </div>

      {plan && plan.products.length > 1 && <div className="ns-prods"><span>Write about</span>{plan.products.map((p) => <button key={p.assignmentId} type="button" className={p.assignmentId === aid ? "on" : ""}
        onClick={() => { if (p.assignmentId === aid) return; picked.current = true; setPlan(null); setAid(p.assignmentId); }} title={`Last activity ${new Date(p.lastActivityAt).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}`}>
        <b>{p.product}</b>{p.resolution ? <small>{p.resolution}</small> : p.stage ? <small>{p.stage}</small> : null}</button>)}</div>}
      {err && <p className="ns-note">{err}</p>}
      {!plan && !err && <p className="ns-note">Picking the right message and proof for {row.first || "this lead"}…</p>}
      {done && <div className="ns-done"><Icon n="check" s="s" /> {done}</div>}

      {plan && !done && <div className="ns-body">
        <div className="ns-left">
          {ch === "email" ? <DevicePreview html={edited ?? (cur && "html" in cur ? String(cur.html) : "")} maxHeight={900} onEdit={setEdited}
            editHint="click any text in the email and type. The design, pictures and links stay as they are." />
            : <div className="ns-wa"><div className="ns-wa-bubble"><textarea value={waText ?? cur?.text ?? ""} onChange={(e) => setWaText(e.target.value)} rows={12} aria-label="WhatsApp message" /></div>
              <p className="ns-note">You can change the words here. WhatsApp opens with this ready, and you press send there.</p></div>}
        </div>
        <div className="ns-right">
          <div className="ns-h">Messages for this moment</div>
          <div className="ns-msgs">{list.map((m, i) => <button key={m.id} type="button" className={"ns-msg" + (i === pick ? " on" : "")} onClick={() => { setPick(i); setEdited(null); setWaText(null); }}>
            <span className="ns-msg-t">{m.name}{m.best && <em>Best pick</em>}</span>
            <span className="ns-msg-s">{"subject" in m ? (m as { subject: string }).subject : (m.text.split("\n")[0] ?? "")}</span>
          </button>)}</div>
          <div className="ns-h">Proof picked for {plan.industry ? `their niche (${plan.industry})` : "them"}</div>
          <div className="ns-proof">{allProof.map((p) => <label key={p.id} className={"ns-pf" + ((assets ?? []).includes(p.id) ? " on" : "")} title={p.body ?? p.headline ?? p.person}>
            <input type="checkbox" checked={(assets ?? []).includes(p.id)} onChange={() => toggle(p.id)} />
            {p.thumb ? <img src={p.thumb} alt="" /> : <span className="ns-pf-ph"><Icon n="play" s="s" /></span>}
            <span className="ns-pf-c"><b>{p.person}</b><small>{p.kind === "video" ? "YouTube testimonial" : p.kind === "google_review" ? "Google review" : "LinkedIn review"}</small></span>
          </label>)}</div>
          {plan.lastSent && <p className="ns-note">Last sent {new Date(plan.lastSent.at).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} by {plan.lastSent.by ?? "someone"} on {plan.lastSent.channel === "email" ? "email" : "WhatsApp"}{plan.lastSent.subject ? `: ${plan.lastSent.subject}` : ""}.</p>}
          {blocked && <p className="ns-note">This lead is marked so that nothing should be sent. Change the call outcome first if that has changed.</p>}
          {noAddress && <p className="ns-note">This lead has no {ch === "email" ? "email address" : "WhatsApp number"} yet.</p>}
          <div className="ns-act">
            {ch === "email" && <button type="button" className="ns-link" onClick={() => setCompose(true)}>Write my own instead</button>}
            <span className="ns-sp" />
            <button type="button" className="ns-btn" disabled={busy || blocked || noAddress || !cur} onClick={() => void send()}>
              {busy ? "Sending…" : ch === "email" ? <>Send email <Icon n="send" s="s" /></> : <>Open WhatsApp <Icon n="wa" s="s" /></>}</button>
          </div>
        </div>
      </div>}
    </div>
  </div>;
}

/** Lives once in the CRM: the window, plus the card that suggests what to send after a call or a new call outcome. */
export function NextSendHost() {
  const ctx = useCrm();
  const [open, setOpen] = useState<NextSendOpen | null>(null);
  const [card, setCard] = useState<{ row: LeadRow; text: string; key: string } | null>(null);
  const rowsRef = useRef(ctx.ws.rows);
  useEffect(() => { rowsRef.current = ctx.ws.rows; }, [ctx.ws.rows]);

  useEffect(() => {
    const h = (e: Event) => { setOpen((e as CustomEvent<NextSendOpen>).detail); setCard(null); };
    // A new call outcome on one lead (Follow Up, Ringing, Registered…) brings up the card for that lead.
    const c = (e: Event) => {
      const d = (e as CustomEvent<{ ids: string[]; patch: Partial<LeadRow> }>).detail;
      if (d.ids.length !== 1 || !d.patch.resolution || STOP.test(d.patch.resolution)) return;
      const base = rowsRef.current.find((r) => r.id === d.ids[0]);
      const show = (row: LeadRow) => setCard({ row: { ...row, ...d.patch }, key: `res:${row.id}`, text: `You marked ${row.first || row.name} as "${d.patch.resolution}".` });
      if (base) show(base);
    };
    window.addEventListener("crm:next-send", h); window.addEventListener("crm2:rows-patched", c);
    return () => { window.removeEventListener("crm:next-send", h); window.removeEventListener("crm2:rows-patched", c); };
  }, []);

  // After a call ends (any phone, through Altus Contacts), suggest what to send. Looks every 45 seconds while open.
  useEffect(() => {
    let live = true;
    const look = async () => {
      if (document.hidden || open) return;
      const s = await v2AfterCallSuggestion().catch(() => null);
      if (!live || !s) return;
      const row = rowsRef.current.find((r) => r.id === s.assignmentId) ?? (await v2LeadRowsFor(s.leadId).catch(() => [])).find((r) => r.id === s.assignmentId);
      if (row && live) setCard((c) => c ?? { row, key: s.key, text: s.connected ? `Your call with ${row.first || row.name} just ended.` : `${row.first || row.name} didn't pick up.` });
    };
    const t = setInterval(look, 45_000); const first = setTimeout(look, 4000);
    return () => { live = false; clearInterval(t); clearTimeout(first); };
  }, [open]);

  return <>
    {open && <Window open={open} onClose={() => setOpen(null)} />}
    {card && !open && <div className="ns-card" role="status">
      <div><b>{card.text}</b><span>Send them the message and proof that fit this moment.</span></div>
      <div className="ns-card-a">
        <button type="button" className="ns-btn sm" onClick={() => openNextSend({ row: card.row, channel: "whatsapp" })}><Icon n="wa" s="s" /> WhatsApp</button>
        <button type="button" className="ns-btn sm" onClick={() => openNextSend({ row: card.row, channel: "email" })}><Icon n="mail" s="s" /> Email</button>
        <button type="button" className="ns-link" onClick={() => { if (!card.key.startsWith("res:")) void v2DismissAfterCall(card.key); setCard(null); }}>Not now</button>
      </div>
    </div>}
  </>;
}
