"use client";
import { useEffect, useState } from "react";
import { useApi, ist } from "@mm/lib/client";
import { AlertDetail } from "@mm/components/alert-detail";

type Pop = { kind: "alert" | "email" | "dns"; id: string };
export function openPopup(kind: Pop["kind"], id: string) { window.dispatchEvent(new CustomEvent("mm-popup", { detail: { kind, id } })); }

export function PopupHost() {
  const [pop, setPop] = useState<Pop | null>(null);
  useEffect(() => {
    const h = (e: Event) => setPop((e as CustomEvent<Pop>).detail);
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setPop(null); };
    window.addEventListener("mm-popup", h); window.addEventListener("keydown", k);
    return () => { window.removeEventListener("mm-popup", h); window.removeEventListener("keydown", k); };
  }, []);
  if (!pop) return null;
  return <div className="modal-back" onClick={() => setPop(null)}><div className="modal popup" style={{ maxWidth: 900, maxHeight: "88vh", overflow: "auto" }} onClick={(e) => e.stopPropagation()}>
    <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn btn-sm" onClick={() => setPop(null)}>Close ✕</button></div>
    {pop.kind === "alert" && <AlertDetail id={pop.id} />}
    {pop.kind === "email" && <EmailFull id={pop.id} open={(id) => setPop({ kind: "email", id })} />}
    {pop.kind === "dns" && <DnsFull email={pop.id} open={(id) => setPop({ kind: "email", id })} />}
  </div></div>;
}

type Th = { id: string; subject: string | null; status: string; step: number | null; logged_at: string; account: string | null };
function Thread({ rows, current, open }: { rows: Th[]; current?: string; open: (id: string) => void }) {
  if (!rows.length) return <div className="empty">No emails to this address.</div>;
  return <table className="list-table small"><tbody>{rows.map((t) => <tr key={t.id} className="click" style={{ fontWeight: t.id === current ? 700 : 400, cursor: "pointer" }} onClick={() => open(t.id)}>
    <td>{ist(t.logged_at)}</td><td>{t.step ? `Step ${t.step}` : ""}</td><td>{t.subject ?? "—"}</td><td>{t.account}</td><td><span className="pill">{t.status}</span></td></tr>)}</tbody></table>;
}

function EmailFull({ id, open }: { id: string; open: (id: string) => void }) {
  const { data, error } = useApi<Record<string, string | null> & { thread: Th[]; suppression: Record<string, string> | null; replies: { received_at: string; subject: string; snippet: string; classification: string | null }[] }>(`messages/${id}/full`);
  if (error) return <div className="notice red">{error}</div>;
  if (!data) return <div className="empty">Loading…</div>;
  const hdr: [string, string | null][] = [["From", `${data.from_name ?? ""} <${data.from_email ?? data.account ?? ""}>`], ["To", data.email], ["Subject", data.subject], ["Sent (IST)", data.sent_at ? ist(data.sent_at) : ist(data.logged_at ?? "")],
    ["Status", data.status], ["Campaign / step", `${data.batch ?? ""} · step ${data.step ?? "—"}`], ["Message-ID", data.rfc_message_id], ["Error", data.error]];
  return <>
    <h2 style={{ marginTop: 0 }}>{data.subject ?? "(no subject)"}</h2>
    <table className="list-table small"><tbody>{hdr.filter(([, v]) => v).map(([k, v]) => <tr key={k}><td className="muted" style={{ width: 140 }}>{k}</td><td className="mono">{v}</td></tr>)}</tbody></table>
    {data.suppression && <div className="notice red">On do-not-send: {data.suppression.category} — {data.suppression.remarks}</div>}
    <div className="section-h">Body {data.body_source ? <span className="small muted">· {data.body_source}</span> : null}</div>
    {data.html ? <iframe title="Email body" sandbox="" srcDoc={data.html} style={{ width: "100%", height: 420, border: "1px solid #ECE5D3", borderRadius: 8, background: "#fff" }} />
      : data.text ? <pre style={{ whiteSpace: "pre-wrap", background: "#fff", padding: 12, borderRadius: 8, border: "1px solid #ECE5D3" }}>{data.text}</pre> : <div className="empty">The body for this email isn’t stored.</div>}
    {data.replies.length > 0 && <><div className="section-h">Replies</div>{data.replies.map((r, i) => <div key={i} className="card small"><b>{ist(r.received_at)}</b> · {r.subject} {r.classification && <span className="pill">{r.classification}</span>}<div>{r.snippet}</div></div>)}</>}
    <div className="section-h">Thread with {data.email}</div>
    <Thread rows={data.thread} current={id} open={open} />
  </>;
}

function DnsFull({ email, open }: { email: string; open: (id: string) => void }) {
  const { data, error } = useApi<Record<string, string | null | boolean> & { contact: Record<string, string | null> | null; messages: Th[] }>(`suppression/${encodeURIComponent(email)}/detail`);
  if (error) return <div className="notice red">{error}</div>;
  if (!data) return <div className="empty">Loading…</div>;
  const rows: [string, unknown][] = [["Email", data.email], ["Category", data.category], ["Original reason", data.reason_raw], ["Remark", data.remarks], ["Added (IST)", data.added_at ? ist(String(data.added_at)) : ""], ["Added by", data.added_by],
    ["Name", data.contact?.full_name], ["Company", data.contact?.company], ["Phone", data.contact?.phone], ["City", data.contact?.city], ["Source", data.contact?.source]];
  return <>
    <h2 style={{ marginTop: 0 }}>Do-not-send · {String(data.email)}</h2>
    <table className="list-table small"><tbody>{rows.filter(([, v]) => v).map(([k, v]) => <tr key={k}><td className="muted" style={{ width: 160 }}>{k}</td><td>{String(v)}</td></tr>)}</tbody></table>
    <div className="section-h">Emails sent to this address ({data.messages.length})</div>
    <Thread rows={data.messages} open={open} />
  </>;
}
