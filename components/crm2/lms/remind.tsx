"use client";
// "Send reminder" / "Remind all delayed" (screen R6), used by the learning tracker and by the follow-ups
// dashboard. One message per Ambassador listing his videos; in-app reminders appear on his My learning
// page, WhatsApp and email ones open ready to send from your own phone or mail. The server applies the
// "Reminder cap" rule (at most N per Ambassador per day).
import { useState } from "react";
import { lmsSendReminders } from "@/app/crm/lms-actions";
import { REMINDER_CHANNELS, type ReminderChannel, type ReminderResult } from "@/app/lib/lms/sales-types";
import { mailUrl, waUrl } from "@/app/lib/lms/sharing-types";
import { Icon, Win } from "../ui";

/** videoIds empty = his delayed videos. `what` describes them for the list. */
export type RemindTarget = { ambassadorId: string; name: string; videoIds: string[]; what?: string };

export function RemindWin({ targets, onClose, onSent }: { targets: RemindTarget[]; onClose: () => void; onSent: () => void }) {
  const [channel, setChannel] = useState<ReminderChannel>("in_app");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const [results, setResults] = useState<ReminderResult[] | null>(null);
  const send = async () => {
    setBusy(true); setError("");
    const r = await lmsSendReminders(targets.map((t) => ({ ambassadorId: t.ambassadorId, videoIds: t.videoIds })), channel);
    setBusy(false);
    if (!r.ok) { setError(r.message ?? "The reminder could not be sent."); return; }
    setResults(r.data); if (r.data.some((x) => x.sent)) onSent();
  };
  const title = targets.length === 1 ? `Remind ${targets[0].name}` : `Remind ${targets.length} Ambassadors`;
  if (results) return <Win small title={title} onClose={onClose}><div className="win-b lms">
    <div className="lms-col" style={{ gap: 8 }}>
      {results.map((r) => <div key={r.ambassadorId} className="lms-remres">
        <div className="lms-row"><b>{r.name}</b><span style={{ flex: 1 }} />
          {r.sent ? (channel === "in_app" ? <span className="ok"><Icon n="check" s="s" />Shown on his My learning</span>
            : channel === "whatsapp" ? <a className="btn sm red" href={waUrl(r.phone, r.message)} target="_blank" rel="noopener noreferrer"><Icon n="wa" s="s" />Open WhatsApp</a>
            : <a className="btn sm red" href={mailUrl(r.email, "Your Altus learning", r.message)}><Icon n="mail" s="s" />Open email</a>)
            : <span className="mut">{r.reason}</span>}
        </div>
        {r.sent && <pre className="lms-msg">{r.message}</pre>}
      </div>)}
    </div>
    <div className="lms-row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} /><button className="btn" onClick={onClose}>Done</button></div>
  </div></Win>;
  return <Win small title={title} onClose={onClose}><div className="win-b lms">
    <div className="lms-f">Send by</div>
    <div className="lms-chips" style={{ margin: "4px 0 10px" }}>{REMINDER_CHANNELS.map((c) => <button key={c.v} type="button" className={channel === c.v ? "on" : ""} onClick={() => setChannel(c.v)}>{c.l}</button>)}</div>
    <div className="mut" style={{ fontSize: 12, marginBottom: 8 }}>{channel === "in_app" ? "He sees it at the top of My learning until he closes it." : channel === "whatsapp" ? "WhatsApp opens with the message ready, one Ambassador at a time." : "Your mail opens with the message ready, one Ambassador at a time."}</div>
    <div className="lms-col" style={{ gap: 4 }}>
      {targets.map((t) => <div key={t.ambassadorId} className="lms-row"><b>{t.name}</b><span className="mut">· {t.what ?? (t.videoIds.length ? `${t.videoIds.length} video${t.videoIds.length === 1 ? "" : "s"}` : "his delayed videos")}</span></div>)}
    </div>
    {error && <div className="lms-issues" style={{ marginTop: 10 }}>{error}</div>}
    <div className="lms-row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} />
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy} onClick={() => void send()}><Icon n="bell" s="s" />{busy ? "Sending…" : "Send reminder"}</button>
    </div>
  </div></Win>;
}
