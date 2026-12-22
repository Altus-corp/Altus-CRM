"use client";
// Do-not-send guard for manual sends: a blocking pop-up when the recipient opted out, unsubscribed, bounced or replied.
// "Don't send" is the default (focused, Esc). "Send anyway" only enables after ticking the acknowledgement,
// and the server still refuses (409) unless override:true is sent, so it can't be skipped from the UI.
import { useEffect, useRef, useState } from "react";
import { ist, useApi } from "@mm/lib/client";
import { Icon } from "@mm/components/ui";

export type GuardReason = { kind: string; label: string; at: string | null; account: string | null; remark: string | null; source: string };
type Blocked = { email: string; reasons: GuardReason[]; retry: () => Promise<void> };

/** Wrap a send: send(false) first; on a 409 do-not-send block, show the pop-up; "Send anyway" calls send(true). */
export function useSendGuard() {
  const [blocked, setBlocked] = useState<Blocked>();
  const guard = async (send: (override: boolean) => Promise<void>) => {
    try { await send(false); }
    catch (e) {
      const x = e as Error & { status?: number; data?: { blocked?: boolean; email?: string; reasons?: GuardReason[] } };
      if (x.status === 409 && x.data?.blocked) { setBlocked({ email: String(x.data.email ?? ""), reasons: x.data.reasons ?? [], retry: () => send(true) }); return; }
      throw e;
    }
  };
  const modal = blocked ? <SendGuardModal email={blocked.email} reasons={blocked.reasons} onCancel={() => setBlocked(undefined)}
    onConfirm={async () => { const b = blocked; setBlocked(undefined); await b.retry(); }} /> : null;
  return { guard, modal };
}

export function SendGuardModal({ email, reasons, onCancel, onConfirm }: { email: string; reasons: GuardReason[]; onCancel: () => void; onConfirm: () => Promise<void> | void }) {
  const [ack, setAck] = useState(false); const [busy, setBusy] = useState(false);
  const stop = useRef<HTMLButtonElement>(null);
  useEffect(() => { stop.current?.focus(); const k = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onCancel]);
  return <div className="modal-back sg-back" style={{ zIndex: 90 }} onClick={onCancel}>
    <div className="modal sg-modal" role="alertdialog" aria-modal="true" aria-labelledby="sg-title" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 560 }}>
      <div className="row" style={{ gap: 12, alignItems: "flex-start" }}>
        <span className="sg-icon" aria-hidden><Icon name="x" size={18} /></span>
        <div><h2 id="sg-title">Don’t email this person</h2><div className="small muted">{email} asked not to be emailed or can’t receive email. Nothing has been sent.</div></div>
      </div>
      <div className="stack" style={{ gap: 8 }}>
        {reasons.map((r, i) => <div key={i} className="notice red sg-reason">
          <b>{r.label}</b>
          <div className="small">{[r.at ? ist(r.at) : null, r.account ? "on " + r.account : null, r.source].filter(Boolean).join(" · ")}</div>
          {r.remark && <div className="small" style={{ marginTop: 4 }}>“{r.remark}”</div>}
        </div>)}
      </div>
      <div className="small muted">Emailing someone who opted out can get the sending account marked as spam. Sending anyway does not take them off the do-not-send list, and the override is logged on their timeline.</div>
      <label className="row small sg-ack" style={{ gap: 8 }}><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I understand this person opted out — send anyway</label>
      <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
        <button className="btn btn-danger" disabled={!ack || busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}>{busy ? "Sending…" : "Send anyway"}</button>
        <button ref={stop} className="btn btn-primary" onClick={onCancel}>Don’t send</button>
      </div>
    </div>
  </div>;
}

type Today = { id: string; key: string; email: string; cap: number; direct_send: boolean; managed_by_kartik: boolean; app_today: number; campaign_today: number };
/** Today's volume for the chosen account: campaign sends (Kartik, as of the last sync online) + one-off/test emails from this app, vs the cap. */
export function SendToday({ accountId, tick = 0 }: { accountId: string; tick?: number }) {
  const t = useApi<Today[]>("send/today", [tick]).data?.find((a) => a.id === accountId);
  if (!t) return null;
  const total = t.campaign_today + t.app_today;
  return <div className="small muted sg-today">Today from {t.email}: <b>{t.campaign_today}</b> campaign + <b>{t.app_today}</b> one-off/test = <b>{total}</b> of the {t.cap}/day cap.{t.managed_by_kartik ? " One-off emails add to Kartik’s campaign volume for this mailbox." : ""}</div>;
}
