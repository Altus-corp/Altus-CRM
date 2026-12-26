"use client";
import { useState } from "react";
import { api, fmt, ist, useApi } from "@mm/lib/client";
import { PageHeader } from "@mm/components/shell";
import { Icon } from "@mm/components/ui";
import { DrillNum } from "@mm/components/drill";
const todayIst = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

type Acc = { id: string; key: string; email: string; display_name: string; kind: string; managed_by_kartik: boolean; daily_cap: number; send_window_start: string; send_window_end: string;
  min_gap_seconds: number; status: string; smtp_host: string | null; smtp_port: number | null; imap_host: string | null; username: string | null; secret_last4: string | null; has_secret: boolean; direct_send: boolean;
  note: string | null; last_test: { check?: string; kind?: string; ok: boolean; message?: string } | { check?: string; kind?: string; ok: boolean; message?: string }[] | null; sent_today: number };
type Dns = { domain: string; spf: { found: boolean; record: string | null; status: string }; dmarc: { found: boolean; record: string | null; policy: string | null; status: string }; dkim: { found: string[]; note: string } };

const kindPill = (a: Acc) => a.kind === "smtp" || a.kind === "kartik" ? <span className="pill pill-green">SMTP + IMAP</span> : a.kind === "brevo" ? <span className="pill pill-red">Brevo</span> : <span className="pill pill-purple">Resend</span>;

export function AccountsPage() {
  const { data, error, reload } = useApi<Acc[]>("accounts", [], 30000);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Acc | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [dns, setDns] = useState<Record<string, Dns | string>>({});
  const [msg, setMsg] = useState<Record<string, string>>({});
  const act = async (a: Acc, what: "test" | "pause" | "resume") => {
    setBusy(a.id + what);
    try {
      if (what === "test") { const r = await api<{ results: { ok: boolean; message: string }[] }>(`accounts/${a.id}/test`, { body: {} }); setMsg((m) => ({ ...m, [a.id]: r.results.map((x) => (x.ok ? "✓ " : "✗ ") + x.message).join("  ") })); }
      else if (what === "pause") await api(`accounts/${a.id}/pause`, { body: {} });
      else { if (!confirm("Activate this account? It still won't send until live sending is enabled for a campaign.")) return; await api(`accounts/${a.id}/resume`, { body: { approve: true } }); }
      reload();
    } catch (e) { setMsg((m) => ({ ...m, [a.id]: (e as Error).message })); } finally { setBusy(null); }
  };
  const lookup = async (a: Acc) => {
    const domain = a.email.split("@")[1];
    setDns((d) => ({ ...d, [a.id]: "Checking…" }));
    try { setDns((d) => ({ ...d, [a.id]: "" })); const r = await api<Dns>("dns/" + encodeURIComponent(domain)); setDns((d) => ({ ...d, [a.id]: r })); } catch (e) { setDns((d) => ({ ...d, [a.id]: (e as Error).message })); }
  };
  return <>
    <PageHeader title="Sending accounts" description="Connect SMTP mailboxes, Resend or Brevo. Every new account starts paused.">
      <button className="btn btn-primary" onClick={() => setAdding(true)}><Icon name="plus" size={15} /> Add account</button>
    </PageHeader>
    {msg._top && <div className="notice green">{msg._top}</div>}
    <div className="notice">New accounts can’t send until you activate them, and activation only works once a campaign uses the account with a template and a list of recipients. Brevo stays paused for campaign sends (standing rule).</div>
    {error && <div className="notice red">{error}</div>}
    <div className="grid-2">
      {(data ?? []).map((a) => { const d = dns[a.id]; return <div key={a.id} className="card stack">
        <div className="row between"><div><h3>{a.display_name || a.email}</h3><span className="muted small">{a.email}</span></div>
          <div className="row">{kindPill(a)}<span className={"pill " + (a.status === "active" ? "pill-green" : "pill-amber")}>{a.status}</span></div></div>
        <div className="grid-4 small">
          <div><div className="muted">Daily cap</div><b>{fmt(a.daily_cap)}</b></div>
          <div><div className="muted">Sent today</div><b><DrillNum spec={{ metric: "sent", unit: "events", account: a.key, date: todayIst() }} opts={{ title: (a.display_name || a.key) + " · sent today", expected: a.sent_today }}>{fmt(a.sent_today)}</DrillNum></b></div>
          <div><div className="muted">Window (IST)</div><b>{a.send_window_start?.slice(0, 5)}–{a.send_window_end?.slice(0, 5)}</b></div>
          <div><div className="muted">Gap</div><b>{a.min_gap_seconds}s</b></div>
        </div>
        {a.direct_send && <div className="notice green small">One-off contact emails are allowed from this account.</div>}
        {(a.kind === "smtp" || a.kind === "kartik") && <div className="small muted">SMTP {a.smtp_host}:{a.smtp_port} · IMAP {a.imap_host ?? "—"} · user {a.username} · password {a.has_secret ? "••••" + (a.secret_last4 ?? "") : "not stored"}</div>}
        {(a.kind === "brevo" || a.kind === "resend") && <div className="small muted">API key ••••{a.secret_last4} (encrypted)</div>}
        {a.note && <div className={"notice" + (a.kind === "brevo" ? " red" : "")}>{a.note}</div>}
        {msg[a.id] && <div className="notice green" style={{ whiteSpace: "pre-wrap" }}>{msg[a.id]}</div>}
        {a.last_test && !msg[a.id] && <div className="small muted">Last test: {(Array.isArray(a.last_test) ? a.last_test : [a.last_test]).map((t) => (t.ok ? "✓ " : "✗ ") + (t.check ?? t.kind ?? "check") + (!Array.isArray(a.last_test) && t.message ? " — " + t.message : "")).join(" · ")}</div>}
        {d && typeof d !== "string" && <div className="small" style={{ lineHeight: 1.6 }}>
          <b>{d.domain}</b>: SPF <span className={"pill " + (d.spf.found ? "pill-green" : "pill-amber")}>{d.spf.found ? "found" : "missing"}</span>{" "}
          DMARC <span className={"pill " + (d.dmarc.found ? "pill-green" : "pill-amber")}>{d.dmarc.found ? `p=${d.dmarc.policy}` : "missing"}</span>{" "}
          DKIM <span className={"pill " + (d.dkim.found.length ? "pill-green" : "pill-amber")}>{d.dkim.found.length ? d.dkim.found.join(", ") : "no common selector"}</span>
          {!d.dkim.found.length && <div className="muted">{d.dkim.note}</div>}</div>}
        {typeof d === "string" && d && <div className="small muted">{d}</div>}
        <div className="row">
          <button className="btn btn-sm" disabled={!!busy} onClick={() => act(a, "test")}>{busy === a.id + "test" ? "Testing…" : a.kind === "smtp" || a.kind === "kartik" ? "Check SMTP/IMAP login" : "Check API key"}</button>
          <button className="btn btn-sm" onClick={() => lookup(a)}>SPF / DKIM / DMARC</button>
          <button className="btn btn-sm" onClick={() => setEditing(a)}>Edit</button>
          {a.has_secret && a.kind !== "brevo" && <button className="btn btn-sm" onClick={async () => {
            if (!a.direct_send && !confirm(`Allow one-off contact emails from ${a.email}? Each send still needs the send approval and your confirmation.`)) return;
            try { await api("accounts/" + a.id + "/direct-send", { body: { enabled: !a.direct_send, approve: true } }); reload(); } catch (e) { setMsg((m) => ({ ...m, [a.id]: (e as Error).message })); }
          }}>{a.direct_send ? "Stop one-off emails" : "Allow one-off emails…"}</button>}
          {a.status === "active" ? <button className="btn btn-sm" onClick={() => act(a, "pause")}>Pause</button>
            : a.kind !== "brevo" && <button className="btn btn-sm btn-primary" onClick={() => act(a, "resume")}>Activate…</button>}
        </div>
      </div>; })}
    </div>
    {data && data.length === 0 && <div className="card"><div className="empty">No sending accounts yet.</div></div>}
    {adding && <AddAccount onClose={() => { setAdding(false); reload(); }} />}
    {editing && <EditAccount account={editing} onClose={() => { setEditing(null); reload(); }} />}
  </>;
}

const presets: Record<string, { smtp: string; port: number; sec: string; imap: string }> = {
  gmail: { smtp: "smtp.gmail.com", port: 587, sec: "starttls", imap: "imap.gmail.com" },
  zoho: { smtp: "smtp.zoho.in", port: 587, sec: "starttls", imap: "imap.zoho.in" },
  outlook: { smtp: "smtp.office365.com", port: 587, sec: "starttls", imap: "outlook.office365.com" },
  custom: { smtp: "", port: 587, sec: "starttls", imap: "" },
};

function AddAccount({ onClose }: { onClose: () => void }) {
  const [kind, setKind] = useState<"smtp" | "resend" | "brevo">("smtp");
  const [f, setF] = useState({ email: "", display_name: "", smtp_host: "smtp.gmail.com", smtp_port: 587, smtp_security: "starttls", imap_host: "imap.gmail.com", imap_port: 993, username: "", secret: "", daily_cap: 50, window_start: "11:30", window_end: "19:30", min_gap_seconds: 60 });
  const [err, setErr] = useState<string>();
  const set = (k: string, v: string | number) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => { try { await api("accounts", { body: { ...f, kind, username: f.username || f.email } }); onClose(); } catch (e) { setErr((e as Error).message); } };
  return <div className="modal-back" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()}>
    <h2>Add a sending account</h2>
    <div className="tabs">{(["smtp", "resend", "brevo"] as const).map((k) => <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{k === "smtp" ? "SMTP mailbox" : k === "resend" ? "Resend" : "Brevo"}</button>)}</div>
    {kind === "brevo" && <div className="notice red">Standing rule: no Brevo for campaign sends. You can connect it, but it stays paused.</div>}
    <div className="grid-2">
      <label className="field">From email<input value={f.email} onChange={(e) => set("email", e.target.value)} placeholder="name@domain.com" /></label>
      <label className="field">Display name<input value={f.display_name} onChange={(e) => set("display_name", e.target.value)} placeholder="Manan Vasa" /></label>
    </div>
    {kind === "smtp" && <>
      <div className="row small">Preset: {Object.keys(presets).map((p) => <button key={p} className="btn btn-sm" onClick={() => setF((x) => ({ ...x, smtp_host: presets[p].smtp, smtp_port: presets[p].port, smtp_security: presets[p].sec, imap_host: presets[p].imap }))}>{p}</button>)}</div>
      <div className="grid-3">
        <label className="field">SMTP host<input value={f.smtp_host} onChange={(e) => set("smtp_host", e.target.value)} /></label>
        <label className="field">Port<input type="number" value={f.smtp_port} onChange={(e) => set("smtp_port", Number(e.target.value))} /></label>
        <label className="field">Security<select value={f.smtp_security} onChange={(e) => set("smtp_security", e.target.value)}><option value="starttls">STARTTLS</option><option value="ssl">SSL/TLS</option><option value="none">None</option></select></label>
        <label className="field">IMAP host (receiving)<input value={f.imap_host} onChange={(e) => set("imap_host", e.target.value)} /></label>
        <label className="field">IMAP port<input type="number" value={f.imap_port} onChange={(e) => set("imap_port", Number(e.target.value))} /></label>
        <label className="field">Username<input value={f.username} onChange={(e) => set("username", e.target.value)} placeholder="defaults to email" /></label>
      </div>
    </>}
    <label className="field">{kind === "smtp" ? "App password" : "API key"}<input type="password" autoComplete="new-password" value={f.secret} onChange={(e) => set("secret", e.target.value)} />
      <small>Encrypted at rest (AES-256-GCM). Never shown again.</small></label>
    <div className="grid-4">
      <label className="field">Daily cap<input type="number" value={f.daily_cap} onChange={(e) => set("daily_cap", Number(e.target.value))} /></label>
      <label className="field">Window start<input type="time" value={f.window_start} onChange={(e) => set("window_start", e.target.value)} /></label>
      <label className="field">Window end<input type="time" value={f.window_end} onChange={(e) => set("window_end", e.target.value)} /></label>
      <label className="field">Gap (sec)<input type="number" value={f.min_gap_seconds} onChange={(e) => set("min_gap_seconds", Number(e.target.value))} /></label>
    </div>
    {err && <div className="notice red">{err}</div>}
    <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={!f.email || !f.secret} onClick={save}>Save (paused)</button></div>
  </div></div>;
}

function EditAccount({ account, onClose }: { account: Acc; onClose: () => void }) {
  const [f, setF] = useState({ display_name: account.display_name ?? "", smtp_host: account.smtp_host ?? "", smtp_port: account.smtp_port ?? 587, imap_host: account.imap_host ?? "", username: account.username ?? account.email, secret: "", daily_cap: account.daily_cap, window_start: account.send_window_start?.slice(0, 5) ?? "11:30", window_end: account.send_window_end?.slice(0, 5) ?? "19:30", min_gap_seconds: account.min_gap_seconds });
  const [err, setErr] = useState<string>();
  const set = (k: string, v: string | number) => setF((x) => ({ ...x, [k]: v }));
  const save = async () => { try { await api("accounts/" + account.id, { method: "PATCH", body: { ...f, secret: f.secret || undefined } }); onClose(); } catch (e) { setErr((e as Error).message); } };
  return <div className="modal-back" onClick={onClose}><div className="modal" onClick={(e) => e.stopPropagation()}>
    <h2>Edit {account.email}</h2>
    <div className="grid-2">
      <label className="field">Display name<input value={f.display_name} onChange={(e) => set("display_name", e.target.value)} /></label>
      <label className="field">Username<input value={f.username} onChange={(e) => set("username", e.target.value)} /></label>
    </div>
    {(account.kind === "smtp" || account.kind === "kartik") && <div className="grid-3">
      <label className="field">SMTP host<input value={f.smtp_host} onChange={(e) => set("smtp_host", e.target.value)} /></label>
      <label className="field">Port<input type="number" value={f.smtp_port} onChange={(e) => set("smtp_port", Number(e.target.value))} /></label>
      <label className="field">IMAP host<input value={f.imap_host} onChange={(e) => set("imap_host", e.target.value)} /></label>
    </div>}
    <label className="field">New app password / API key (leave blank to keep the stored one)<input type="password" autoComplete="new-password" value={f.secret} onChange={(e) => set("secret", e.target.value)} />
      <small>Encrypted at rest (AES-256-GCM). Never shown again.</small></label>
    <div className="grid-4">
      <label className="field">Daily cap<input type="number" value={f.daily_cap} onChange={(e) => set("daily_cap", Number(e.target.value))} /></label>
      <label className="field">Window start<input type="time" value={f.window_start} onChange={(e) => set("window_start", e.target.value)} /></label>
      <label className="field">Window end<input type="time" value={f.window_end} onChange={(e) => set("window_end", e.target.value)} /></label>
      <label className="field">Gap (sec)<input type="number" value={f.min_gap_seconds} onChange={(e) => set("min_gap_seconds", Number(e.target.value))} /></label>
    </div>
    {err && <div className="notice red">{err}</div>}
    <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" onClick={save}>Save changes</button></div>
  </div></div>;
}
