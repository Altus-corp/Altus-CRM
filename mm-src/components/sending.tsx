"use client";
import { useState } from "react";
import { api, ist, fmt, useApi } from "@mm/lib/client";
import { PageHeader } from "@mm/components/shell";
import { Icon } from "@mm/components/ui";
import { SendToday, useSendGuard } from "@mm/components/send-guard";

type Acc = { id: string; key: string; email: string; kind: string; status: string; managed_by_kartik: boolean; daily_cap: number; sent_today: number; engine_sent_today: number; has_secret: boolean; last_test: { ok: boolean; message: string; at: string } | null };
type Run = { id: number; started_at: string; trigger: string; dry_run: boolean; processed: number; sent: number; skipped: number; failed: number; note: string | null };
export type EngineStatus = { enabled: boolean; allow_send: boolean; in_window: boolean; now_ist: string; window: [string, string]; send_days: number[]; tick_seconds: number; batch_size: number;
  allow_kartik_accounts: boolean; brevo_sending_enabled: boolean; will_send: boolean; blockers: string[]; warnings?: string[]; tracking_active?: boolean; queue: { active: number; due: number; campaigns: number }; accounts: Acc[]; runs: Run[]; timer: boolean };
type Step = { email?: string; campaign: string; node?: string; action: string; detail?: string };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function EngineCard({ compact = false }: { compact?: boolean }) {
  const st = useApi<EngineStatus>("engine/status");
  const [msg, setMsg] = useState<string>(); const [busy, setBusy] = useState(false);
  const s = st.data;
  const flip = async () => {
    if (!s) return;
    if (!s.enabled && !confirm("Turn the Direct sending engine ON?\n\nRunning campaigns will start sending inside the send window.")) return;
    setBusy(true); try { st.setData(await api<EngineStatus>("engine/switch", { method: "PUT", body: { enabled: !s.enabled, approve: true } })); setMsg(undefined); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };
  if (!s) return <div className="card">Loading engine…</div>;
  return <div className="card stack engine-card">
    <div className="row between"><div><h3 style={{ margin: 0 }}><Icon name="paperplane" size={15} /> Direct sending engine</h3>
      <p className="small">SMTP (your encrypted accounts), Resend and Brevo (paused). First email → follow-ups → open/click/reply branches, with caps, window and DND checks.</p></div>
      <div className="row"><span className={"pill " + (s.enabled ? "pill-green" : "pill-amber")}>{s.enabled ? "ON" : "Paused"}</span>
        <button className={"btn btn-sm " + (s.enabled ? "btn-danger" : "btn-primary")} disabled={busy} onClick={flip}>{s.enabled ? "Pause engine" : "Turn on"}</button></div></div>
    <div className="grid-4">
      <div className="kpi"><strong>{s.will_send ? "Live" : "Held"}</strong><span>{s.will_send ? "Will send on the next tick" : "Not sending"}</span></div>
      <div className="kpi"><strong>{fmt(s.queue?.due)}</strong><span>Due now · {fmt(s.queue?.active)} active</span></div>
      <div className="kpi"><strong>{s.window[0]}–{s.window[1]}</strong><span>Send window IST (now {s.now_ist}) {s.in_window ? "· open" : "· closed"}</span></div>
      <div className="kpi"><strong>{s.allow_send ? "On" : "Off"}</strong><span>“Send email” approval</span></div>
    </div>
    {s.blockers.length > 0 && <div className="notice"><b>Why nothing is sent right now:</b><ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{s.blockers.map((b) => <li key={b}>{b}</li>)}</ul></div>}
    {(s.warnings ?? []).length > 0 && <div className="notice" style={{ marginTop: 8 }}><b>Heads-up:</b><ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>{(s.warnings ?? []).map((b) => <li key={b}>{b}</li>)}</ul></div>}
    {!compact && <div className="small muted">Days: {s.send_days.map((d) => DAYS[d]).join(", ")} · tick every {s.tick_seconds}s · max {s.batch_size}/tick · Brevo {s.brevo_sending_enabled ? "enabled" : "paused"}. Change these in Settings → Direct sending engine.</div>}
    {msg && <div className="notice red">{msg}</div>}
  </div>;
}

function Accounts() {
  const st = useApi<EngineStatus>("engine/status");
  const [res, setRes] = useState<Record<string, { ok: boolean; message: string }>>({}); const [busy, setBusy] = useState(false);
  const verifyAll = async () => { setBusy(true); try { const r = await api<{ results: { account: string; ok: boolean; message: string }[] }>("engine/verify", { body: {} }); setRes(Object.fromEntries(r.results.map((x) => [x.account, x]))); st.reload(); } finally { setBusy(false); } };
  return <div className="card stack"><div className="row between"><h3 style={{ margin: 0 }}>Accounts, caps & connection</h3>
    <button className="btn btn-sm" disabled={busy} onClick={verifyAll}><Icon name="shield" size={14} /> {busy ? "Verifying…" : "Verify all (SMTP verify, sends nothing)"}</button></div>
    <table className="list-table"><thead><tr><th>Account</th><th>Type</th><th>Status</th><th>Today / cap</th><th>Connection</th></tr></thead><tbody>
      {(st.data?.accounts ?? []).map((a) => { const t = res[a.key] ?? a.last_test; return <tr key={a.id}><td><b>{a.key}</b><br /><span className="small muted">{a.email}</span></td>
        <td className="small">{a.kind}</td>
        <td><span className={"pill " + (a.status === "active" ? "pill-green" : "pill-amber")}>{a.status}</span></td>
        <td className="small">{fmt(a.sent_today)} / {fmt(a.daily_cap)}<div className="bar"><i style={{ width: `${Math.min(100, (a.sent_today / Math.max(1, a.daily_cap)) * 100)}%` }} /></div><span className="muted">{fmt(a.engine_sent_today)} by engine</span></td>
        <td className="small">{!a.has_secret ? <span className="muted">no credentials</span> : t ? <><span className={"pill " + (t.ok ? "pill-green" : "pill-red")}>{t.ok ? "OK" : "Failed"}</span> <span className="muted">{t.message}</span></> : <span className="muted">not checked</span>}</td></tr>; })}
    </tbody></table></div>;
}

function Runs() {
  const st = useApi<EngineStatus>("engine/status");
  const [steps, setSteps] = useState<Step[] | null>(null); const [busy, setBusy] = useState(false); const [sum, setSum] = useState<string>(); const [err, setErr] = useState<string>();
  const dry = async () => { setBusy(true); setErr(undefined); try { const r = await api<{ processed: number; would_send: number; skipped: number; steps: Step[] }>("engine/tick", { body: { dry_run: true } }); setSteps(r.steps); setSum(`${r.processed} contacts checked · ${r.would_send} would get an email now · ${r.skipped} held`); st.reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const live = async () => { if (!confirm("Run a live sending pass now? Emails go out only if the engine is on, the Send email approval is on, and each recipient passes DND and daily-cap checks.")) return; setBusy(true); setErr(undefined); try { const r = await api<{ processed: number; sent?: number; skipped: number; failed?: number; note?: string | null; steps: Step[] }>("engine/tick", { body: { dry_run: false, approve: true } }); setSteps(r.steps); setSum(`${r.processed} contacts checked · ${r.sent ?? 0} sent · ${r.skipped} held · ${r.failed ?? 0} failed${r.note ? " · " + r.note : ""}`); st.reload(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  return <div className="card stack"><div className="row between"><h3 style={{ margin: 0 }}>Engine runs</h3><div className="row"><button className="btn btn-sm" disabled={busy} onClick={dry}><Icon name="play" size={13} /> {busy ? "Checking…" : "Dry run now (sends nothing)"}</button><button className="btn btn-sm btn-primary" disabled={busy} onClick={live}>{busy ? "Running…" : "Send due emails now"}</button></div></div>
    {sum && <div className="notice green">{sum}</div>}
    {err && <div className="notice red">{err}</div>}
    {steps && <table className="list-table"><thead><tr><th>Campaign</th><th>Step</th><th>Result</th><th>Detail</th></tr></thead><tbody>{steps.slice(0, 50).map((x, i) => <tr key={i}><td className="small">{x.campaign}</td><td className="small">{x.node}</td><td><b className="small">{x.action}</b></td><td className="small muted">{x.detail}</td></tr>)}</tbody></table>}
    <table className="list-table"><thead><tr><th>When (IST)</th><th>Trigger</th><th>Checked</th><th>Sent</th><th>Held</th><th>Failed</th><th>Note</th></tr></thead><tbody>
      {(st.data?.runs ?? []).map((r) => <tr key={r.id}><td className="small">{ist(r.started_at)}</td><td className="small">{r.trigger}{r.dry_run ? " (dry)" : ""}</td><td>{r.processed}</td><td>{r.sent}</td><td>{r.skipped}</td><td>{r.failed}</td><td className="small muted">{r.note}</td></tr>)}
      {st.data?.runs.length === 0 && <tr><td colSpan={7} className="empty">No runs yet. The engine is paused until you turn it on.</td></tr>}
    </tbody></table></div>;
}

type QRow = { id: string; campaign: string; email: string; status: string; current_node: string | null; next_run_at: string | null; account: string; sent: number; stopped_reason: string | null };
function Queue() {
  const q = useApi<{ total: number; rows: QRow[] }>("engine/queue?limit=100");
  return <div className="card stack"><h3 style={{ margin: 0 }}>Queue ({fmt(q.data?.total)})</h3>
    <table className="list-table"><thead><tr><th>Contact</th><th>Campaign</th><th>Account</th><th>Status</th><th>Sent</th><th>Next step (IST)</th></tr></thead><tbody>
      {(q.data?.rows ?? []).map((r) => <tr key={r.id}><td className="small">{r.email}</td><td className="small">{r.campaign}</td><td className="small">{r.account}</td><td><span className="pill">{r.status}</span>{r.stopped_reason && <div className="small muted">{r.stopped_reason}</div>}</td><td>{r.sent}</td><td className="small">{r.next_run_at ? ist(r.next_run_at) : "—"}</td></tr>)}
      {q.data?.rows.length === 0 && <tr><td colSpan={6} className="empty">Nobody queued. Start a campaign (Campaigns → Start) to enroll its audience.</td></tr>}
    </tbody></table></div>;
}

type LRow = { id: number; sent_at: string; status: string; error: string | null; provider: string | null; subject: string; to: string; from: string; account: string; campaign: string | null; kind: string; step_no: number | null };
function Log() {
  const [status, setStatus] = useState("");
  const l = useApi<{ total: number; rows: LRow[] }>("engine/log?limit=100" + (status ? "&status=" + status : ""), [status]);
  return <div className="card stack"><div className="row between"><h3 style={{ margin: 0 }}>Delivery history ({fmt(l.data?.total)})</h3>
    <div className="tabs">{["", "sent", "failed", "sending"].map((s) => <button key={s} className={status === s ? "on" : ""} onClick={() => setStatus(s)}>{s || "All"}</button>)}</div></div>
    <table className="list-table"><thead><tr><th>When (IST)</th><th>From → To</th><th>Subject</th><th>Type</th><th>Status</th></tr></thead><tbody>
      {(l.data?.rows ?? []).map((r) => <tr key={r.id}><td className="small">{ist(r.sent_at)}</td><td className="small">{r.from}<br />→ {r.to}</td><td className="small">{r.subject}</td>
        <td className="small">{r.kind.startsWith("engine") ? `${r.campaign ?? "campaign"} · step ${r.step_no ?? "?"}` : r.kind === "app:test" ? "test" : "one-off"}{r.provider ? ` · ${r.provider}` : ""}</td>
        <td><span className={"pill " + (r.status === "sent" ? "pill-green" : r.status === "failed" ? "pill-red" : "pill-amber")}>{r.status}</span>{r.error && <div className="small muted">{r.error}</div>}</td></tr>)}
      {l.data?.rows.length === 0 && <tr><td colSpan={5} className="empty">No emails sent from this app yet. Kartik’s sends are in Tracker → Email log.</td></tr>}
    </tbody></table></div>;
}

type Tpl = { id: string; name: string; subject: string };
function Compose() {
  const accs = useApi<EngineStatus>("engine/status").data?.accounts.filter((a) => a.has_secret) ?? [];
  const tpls = useApi<Tpl[]>("templates").data ?? [];
  const [f, setF] = useState({ account_id: "", to: "", test: true, template_id: "", subject: "", html: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string }>(); const [busy, setBusy] = useState(false);
  const { guard, modal } = useSendGuard(); const [tick, setTick] = useState(0);
  const send = async () => {
    setBusy(true); setMsg(undefined);
    try {
      const r = await api<{ total: number; rows: { id: string; email: string }[] }>("contacts?limit=5&q=" + encodeURIComponent(f.to.trim()));
      let contact = r.rows.find((c) => c.email.toLowerCase() === f.to.trim().toLowerCase());
      if (!contact && f.test) contact = (await api<{ rows: { id: string; email: string }[] }>("contacts?limit=1")).rows[0];
      if (!contact) throw new Error("No contact with that email. Add the contact first, or tick “Test send”.");
      if (!f.test && !confirm(`Send this email for real to ${contact.email}?`)) return;
      const id = contact.id;
      await guard(async (override) => {
        try {
          const out = await api<{ to: string; overridden?: boolean }>(`contacts/${id}/send`, { body: { account_id: f.account_id, subject: f.subject, html: f.html || undefined, template_id: f.template_id || undefined, test_to: f.test ? f.to.trim() : undefined, approve: true, override } });
          setMsg({ ok: true, text: `Sent to ${out.to}${f.test ? " (test, subject prefixed [TEST])" : ""}${out.overridden ? " despite the DND warning (override logged)" : ""}.` }); setTick((t) => t + 1);
        } catch (e) { if (override) setMsg({ ok: false, text: (e as Error).message }); else throw e; }
      });
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }); } finally { setBusy(false); }
  };
  return <div className="card stack" style={{ maxWidth: 760 }}><h3 style={{ margin: 0 }}>Quick compose</h3>
    <p className="small">One email through the same gates as campaigns (Send email approval; a pop-up blocks anyone who said no, unsubscribed, bounced or replied unless you confirm). “Test send” goes only to the address you type, with merge fields from a sample contact.</p>
    <div className="grid-2">
      <label className="stack" style={{ gap: 4 }}><span className="small muted">From</span><select className="input" value={f.account_id} onChange={(e) => setF({ ...f, account_id: e.target.value })}><option value="">Choose account…</option>{accs.map((a) => <option key={a.id} value={a.id}>{a.email} ({a.key})</option>)}</select></label>
      <label className="stack" style={{ gap: 4 }}><span className="small muted">To</span><input className="input" placeholder="name@company.com" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
    </div>
    <label className="row small"><input type="checkbox" checked={f.test} onChange={(e) => setF({ ...f, test: e.target.checked })} /> Test send (recommended)</label>
    <label className="stack" style={{ gap: 4 }}><span className="small muted">Template (optional)</span><select className="input" value={f.template_id} onChange={(e) => setF({ ...f, template_id: e.target.value })}><option value="">— write below —</option>{tpls.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
    <input className="input" placeholder="Subject (merge fields like {{first_name|there}} work)" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} />
    <textarea className="input" rows={8} placeholder="HTML or plain text body" value={f.html} onChange={(e) => setF({ ...f, html: e.target.value })} />
    <div className="row"><button className="btn btn-primary" disabled={busy || !f.account_id || !f.to || (!f.template_id && (!f.subject || !f.html))} onClick={send}><Icon name="paperplane" size={14} /> {busy ? "Sending…" : f.test ? "Send test" : "Send"}</button></div>
    {f.account_id && <SendToday accountId={f.account_id} tick={tick} />}
    {msg && <div className={"notice " + (msg.ok ? "green" : "red")}>{msg.text}</div>}
    {modal}
  </div>;
}

export function SendingPage({ tab: initial = "engine" }: { tab?: string }) {
  const [tab, setTab] = useState(initial);
  const T: [string, string][] = [["engine", "Engine"], ["queue", "Queue"], ["log", "Delivery log"], ["compose", "Quick compose"]];
  return <>
    <PageHeader title="Sending" description="Direct email sending from Marketing Manager on the CRM. Paused until you turn the engine on." />
    <div className="tabs" style={{ marginBottom: 14 }}>{T.map(([k, l]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>
    {tab === "engine" && <div className="stack"><EngineCard /><Accounts /><Runs /></div>}
    {tab === "queue" && <Queue />}
    {tab === "log" && <Log />}
    {tab === "compose" && <Compose />}
  </>;
}
