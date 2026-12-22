"use client";
import { useEffect, useState } from "react";
import { api, ist, useApi } from "@mm/lib/client";
import { PageHeader, useLive, useMe } from "@mm/components/shell";
import { AccountPanel, UsersPanel } from "@mm/components/auth-settings";
import { EngineCard } from "@mm/components/sending";
import { InboxCheckPanel } from "@mm/components/inbox-check";

type Key = { id: string; name: string; prefix: string; scope?: string; created_at: string; last_used_at: string | null; revoked_at: string | null };
type Appr = { allow_send: boolean; allow_publish: boolean; allow_delete: boolean };

export function SettingsPage() {
  const keys = useApi<Key[]>("settings/api-keys");
  const appr = useApi<Appr>("settings/approvals");
  const integ = useApi<{ name: string; stored: boolean; source: string | null; updated_at: string | null }[]>("settings/integrations");
  const ts = useApi<{ configured: boolean; url_set: boolean; token_stored: boolean; last: { ok: boolean; at: string; added: number; error?: string; skipped?: string } | null; latest_open_ist: string | null; latest_click_ist: string | null; tracker_events: number }>("admin/tracker-sync", [], 30000);
  const re = useApi<{ ok?: boolean; at?: string; error?: string; captured?: string; reason?: string }>("admin/reimport", [], 20000);
  const [name, setName] = useState(""); const [created, setCreated] = useState<string>(); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string>();
  const [scope, setScope] = useState("standard"); const [areas, setAreas] = useState<string[]>([]);
  const areaList = useApi<string[]>("settings/api-key-areas");
  const [edit, setEdit] = useState<{ id: string; name: string; level: string; areas: string[] } | null>(null);
  const create = async () => { try { const r = await api<{ key: string }>("settings/api-keys", { body: { name, scope, areas: scope === "full" ? [] : areas } }); setCreated(r.key); setName(""); setAreas([]); keys.reload(); } catch (e) { alert((e as Error).message); } };
  const saveEdit = async () => { if (!edit) return; try { await api(`settings/api-keys/${edit.id}`, { method: "PATCH", body: { scope: edit.level, areas: edit.level === "full" ? [] : edit.areas } }); setEdit(null); keys.reload(); } catch (e) { alert((e as Error).message); } };
  const toggle = async (k: keyof Appr) => {
    if (!appr.data) return;
    const next = { ...appr.data, [k]: !appr.data[k] };
    if (next[k] && !confirm(`Turn on "${k}"? Actions of this type will then work when a request also passes approve: true.`)) return;
    appr.setData(await api<Appr>("settings/approvals", { method: "PUT", body: next }));
  };
  const runImport = async () => { setBusy(true); try { const r = await api<{ ok: boolean; error?: string }>("admin/reimport", { body: {} }); setMsg(r.ok ? "Re-import finished." : "Re-import failed: " + r.error); re.reload(); } finally { setBusy(false); } };
  const [origin, setOrigin] = useState("http://127.0.0.1:3210");
  const [sec, setSec] = useState("brand");
  const me = useMe();
  useEffect(() => { setOrigin(window.location.origin); const s = new URLSearchParams(window.location.search).get("sec"); if (s) setSec(s); }, []);
  const SECTIONS: [string, string][] = [...(me?.role === "admin" ? [["users", "Users"] as [string, string]] : []), ["account", "My account"], ["brand", "General & brand"], ["sending", "Sending & copy"], ["ai", "AI"], ["integrations", "Integrations & keys"], ["api", "API keys"], ["engine", "Direct sending"], ["approvals", "Approvals"], ["sync", "Data sync"], ["inbox", "Inbox checking"], ["keywords", "Reply keywords"]];
  return <>
    <PageHeader title="Settings & API" description="Everything the app uses, stored in the database and editable here." />
    <div className="rd-settings">
      <nav className="rd-tabs" aria-label="Settings sections">{SECTIONS.map(([k, l]) => <button key={k} type="button" className={sec === k ? "on" : ""} onClick={() => setSec(k)}>{l}</button>)}</nav>
      <div className="stack rd-settings-body" style={{ minWidth: 0 }}>
        {sec === "users" && me?.role === "admin" && <UsersPanel />}
        {sec === "inbox" && <InboxCheckPanel />}
        {sec === "account" && <AccountPanel />}
        {sec === "brand" && <ConfigCard groups={["Brand"]} title="General & brand" />}
        {sec === "sending" && <ConfigCard groups={["Sending defaults (new accounts)", "Campaign defaults", "Email copy"]} title="Sending & copy" />}
        {sec === "ai" && <ConfigCard groups={["AI"]} title="AI drafting" />}
        {sec === "integrations" && <><ConfigCard groups={["Integrations"]} title="Integration endpoints" />
          <div className="card stack"><h3>Connected keys</h3><p className="small muted">Stored encrypted; values are never shown.</p>
            <table className="list-table"><tbody>{(integ.data ?? []).map((i) => <tr key={i.name}><td><b>{i.name}</b></td><td>{i.stored ? <span className="pill pill-green">stored</span> : <span className="pill pill-amber">missing</span>}</td><td className="small muted">{i.source ?? ""}{i.updated_at ? " · " + ist(i.updated_at) : ""}</td></tr>)}</tbody></table>
            {msg && <div className="notice">{msg}</div>}
            <div><button className="btn" onClick={async () => { try { const r = await api<{ integrations: { found: string[]; missing: string[] } }>("admin/import-credentials", { body: {} }); setMsg(`Keys found: ${r.integrations.found.join(", ") || "none"}. Missing: ${r.integrations.missing.join(", ") || "none"}.`); integ.reload(); } catch (e) { setMsg((e as Error).message); } }}>Import keys & Kartik credentials</button></div></div></>}
        {sec === "api" && <>
      <div className="card stack"><h3>API keys</h3><p className="small">Use these for the MCP server, scripts, or other agents. Send as <span className="mono">Authorization: Bearer mm_…</span>. Keys are stored hashed.</p>
        <div className="row"><input className="input" placeholder="Key name, e.g. Grok Bot MCP" value={name} onChange={(e) => setName(e.target.value)} /><select className="input" style={{ width: 160 }} value={scope} onChange={(e) => setScope(e.target.value)}><option value="read">Read only</option><option value="standard">Standard</option><option value="full">Full access</option></select><button className="btn btn-primary" disabled={!name} onClick={create}>Create key</button></div>
        <p className="small muted">Read only: can look but not change anything. Standard: can read and make everyday changes; sending, publishing and deleting still need the Approvals switches. Full access: same as the admin login, including managing keys.</p>
        {scope !== "full" && <AreaPicker all={areaList.data ?? []} value={areas} onChange={setAreas} />}
        {created && <div className="notice green">Copy this key now — it won’t be shown again:<br /><span className="mono" style={{ wordBreak: "break-all" }}>{created}</span></div>}
        <table className="list-table"><tbody>{(keys.data ?? []).map((k) => <tr key={k.id}><td><b>{k.name}</b><br /><span className="mono small">{k.prefix}…</span><ScopePills scope={k.scope} /></td><td className="small">Created {ist(k.created_at)}<br />Last used {ist(k.last_used_at)}</td>
          <td>{k.revoked_at ? <span className="pill pill-red">revoked</span> : <><button className="btn btn-sm" onClick={() => { const p = parseKeyScope(k.scope); setEdit({ id: k.id, name: k.name, level: p.level, areas: p.areas }); }}>Edit permissions</button> <button className="btn btn-sm btn-danger" onClick={async () => { if (confirm("Revoke this key?")) { await api(`settings/api-keys/${k.id}/revoke`, { body: {} }); keys.reload(); } }}>Revoke</button></>}</td></tr>)}</tbody></table>
        {edit && <div className="card stack"><h3>Permissions for {edit.name}</h3>
          <div className="row"><select className="input" style={{ width: 180 }} value={edit.level} onChange={(e) => setEdit({ ...edit, level: e.target.value })}><option value="read">Read only</option><option value="standard">Standard</option><option value="full">Full access</option></select></div>
          {edit.level !== "full" && <AreaPicker all={areaList.data ?? []} value={edit.areas} onChange={(a) => setEdit({ ...edit, areas: a })} />}
          <div className="row"><button className="btn btn-primary" onClick={saveEdit}>Save permissions</button><button className="btn" onClick={() => setEdit(null)}>Cancel</button></div>
          <p className="small muted">The key itself doesn&apos;t change and is never shown again. Apps using it keep working with the new permissions.</p></div>}
        {keys.data?.length === 0 && <div className="empty">No API keys yet.</div>}
        <div className="small muted">API base: <span className="mono">{origin}/api/v1</span> · <span className="mono">GET /api/v1</span> lists every endpoint · <a href="/docs">API & MCP docs</a>.</div>
      </div>
        </>}
        {sec === "engine" && <><EngineCard /><ConfigCard groups={["Direct sending engine"]} title="Engine settings" /></>}
        {sec === "approvals" && <>
        <div className="card stack"><h3>Approvals</h3><p className="small">Actions that send email, publish posts or delete data are blocked unless the matching switch is on <b>and</b> the request says approve: true. All off by default.</p>
          {appr.data && (Object.keys(appr.data) as (keyof Appr)[]).map((k) => <label key={k} className="row between" style={{ padding: "6px 0", borderTop: "1px solid var(--mm-line-2)" }}>
            <span><b>{{ allow_send: "Send email", allow_publish: "Publish social posts", allow_delete: "Delete data" }[k]}</b></span>
            <button className={"btn btn-sm " + (appr.data![k] ? "btn-gold" : "")} onClick={() => toggle(k)}>{appr.data![k] ? "On" : "Off"}</button></label>)}
          <div className="notice">Direct sending is built in (Email → Sending). It stays paused until you switch it on, so the Kartik sender keeps doing the real sending until switch-over.</div>
        </div>
        </>}
        {sec === "sync" && <>
          <div className="card stack"><h3>Kartik data sync</h3>
          <p className="small">Copies the campaign files from the Kartik sender folder (read-only) and imports them on a timer, so numbers stay live.</p>
          {re.data?.at ? <p className="small">Last run {ist(re.data.at)} ({re.data.reason}) {re.data.ok ? <span className="pill pill-green">OK</span> : <span className="pill pill-red">Failed</span>}{re.data.captured && <> · source captured {ist(re.data.captured)}</>}{re.data.error && <><br />{re.data.error}</>}</p> : <p className="small">Not run yet.</p>}
          <p className="small"><b>Opens &amp; clicks from the Campaign Tracker sheet:</b> {ts.data ? <>newest open {ts.data.latest_open_ist ? `${ts.data.latest_open_ist} IST` : "none yet"}{ts.data.latest_click_ist ? `, newest click ${ts.data.latest_click_ist} IST` : ""} · {ts.data.tracker_events.toLocaleString()} events stored · {ts.data.configured ? <span className="pill pill-green">auto-pull on</span> : <span className="pill pill-amber">auto-pull off (web-app URL / token not set)</span>}{ts.data.last?.error && <><br />Last pull failed: {ts.data.last.error}</>}{ts.data.last?.ok && !ts.data.last.skipped && <> · last pull added {ts.data.last.added}</>}</> : "Loading…"}</p>
          {msg && <div className="notice">{msg}</div>}
          <div><button className="btn" disabled={busy} onClick={runImport}>{busy ? "Importing… (can take a minute)" : "Re-import now"}</button></div></div>
          <ConfigCard groups={["Kartik import"]} title="Kartik import settings" /></>}
        {sec === "keywords" && <KeywordsCard />}
      </div>
    </div>
  </>;
}

export function ActivityPage() {
  const { items } = useLive();
  return <>
    <PageHeader title="Live activity" description="Everything that happens: Kartik sends, replies and bounces (after each sync), API events, and changes made here." />
    <div className="card"><div className="feed">{items.length === 0 && <div className="empty">No activity yet.</div>}
      {items.map((i) => <div key={i.id} className="feed-item"><span className={"dot " + i.kind} /><div><div>{i.title}</div><small className="muted">{ist(i.created_at)} · {i.kind} · {i.source}</small></div></div>)}</div></div>
  </>;
}

type CfgVal = string | number | boolean | string[] | number[];
function ConfigCard({ groups: only, title = "Business settings" }: { groups?: string[]; title?: string }) {
  const c = useApi<{ values: Record<string, CfgVal>; defaults: Record<string, CfgVal>; meta: Record<string, { group: string; label: string }> }>("settings/config");
  const [draft, setDraft] = useState<Record<string, string>>({}); const [msg, setMsg] = useState<string>();
  if (!c.data) return null;
  const { values, defaults, meta } = c.data;
  const show = (v: CfgVal) => (Array.isArray(v) ? v.join(", ") : String(v));
  const groups = [...new Set(Object.values(meta).map((m) => m.group))].filter((g) => !only || only.includes(g));
  const save = async () => {
    const patch: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(draft)) patch[k] = Array.isArray(defaults[k]) ? v.split(",").map((x) => x.trim()).filter(Boolean) : typeof defaults[k] === "boolean" ? v === "true" : v;
    try { c.setData({ ...c.data!, values: await api("settings/config", { method: "PUT", body: { values: patch } }) }); setDraft({}); setMsg("Saved."); } catch (e) { setMsg((e as Error).message); }
  };
  const dirty = Object.keys(draft).length > 0;
  return <div className="card rd-form" id="business-settings">
    <div className="rd-form-head"><div><h3>{title}</h3><p className="small muted">Stored in the database. Lists are comma-separated. New sending accounts, campaigns, email footers, copy checks, AI drafts, integrations and the Kartik re-import all read these.</p></div>
      {msg && <span className="small muted">{msg}</span>}</div>
    {groups.map((g) => <section key={g} className="rd-form-section"><h4 className="rd-caps">{g}</h4>
      {Object.entries(meta).filter(([, m]) => m.group === g).map(([k, m]) => {
        const v = draft[k] ?? show(values[k]); const set = (x: string) => setDraft((d) => ({ ...d, [k]: x }));
        const long = typeof defaults[k] === "string" && (String(defaults[k]).length > 60);
        const help = Array.isArray(defaults[k]) ? "Comma-separated list" : typeof defaults[k] === "boolean" ? "On or off" : typeof defaults[k] === "number" ? "Number" : long ? "Longer text" : "";
        return <label key={k} className="rd-form-row"><span className="rd-form-label"><b>{m.label}</b>{help && <small>{help}</small>}</span>
          <span className="rd-form-input">{typeof defaults[k] === "boolean" ? <select className="input" value={v} onChange={(e) => set(e.target.value)}><option value="true">Yes</option><option value="false">No</option></select>
            : long ? <textarea className="input" rows={3} value={v} onChange={(e) => set(e.target.value)} />
            : <span className="row" style={{ flexWrap: "nowrap" }}>{/^brand_(accent|gold)$/.test(k) && <input type="color" value={v} onChange={(e) => set(e.target.value)} />}<input className="input" type={typeof defaults[k] === "number" ? "number" : "text"} value={v} onChange={(e) => set(e.target.value)} /></span>}</span>
        </label>;
      })}</section>)}
    <div className="rd-form-foot"><button type="button" className="btn" disabled={!dirty} onClick={() => { setDraft({}); setMsg(undefined); }}>Cancel</button><button type="button" className="btn btn-dark" disabled={!dirty} onClick={save}>Save changes</button></div>
  </div>;
}

type KI = { intent: string; label?: string; phrases: { text: string; hits: number }[] };
function KeywordsCard() {
  const lib = useApi<KI[]>("reply-keywords", [], -1);
  const [add, setAdd] = useState<Record<string, string>>({}); const [msg, setMsg] = useState<string>();
  const save = async (next: KI[]) => { try { lib.setData(await api<KI[]>("reply-keywords", { method: "PUT", body: { intents: next } })); setMsg("Saved."); } catch (e) { setMsg((e as Error).message); } };
  const list = lib.data ?? [];
  return <div className="card stack"><div className="row between"><h3>Reply keywords & intents</h3><div className="row">{msg && <span className="small muted">{msg}</span>}
    <button className="btn btn-sm" onClick={() => { const n = prompt("New intent name"); if (n) void save([...list, { intent: n, phrases: [] }]); }}>+ Intent</button></div></div>
    <p className="small muted">Used by workflow conditions (“Reply intent”). Seeded from real replies to date; the number on a phrase is how many real replies matched it. “^no” = the reply starts with “no”.</p>
    {list.map((i) => <div key={i.intent} className="stack" style={{ borderTop: "1px solid var(--mm-line-2)", paddingTop: 8 }}>
      <div className="row between"><b>{i.intent.replace(/_/g, " ")}</b><button className="btn btn-sm btn-ghost" onClick={() => { if (confirm(`Remove intent "${i.intent}"?`)) void save(list.filter((x) => x !== i)); }}>Remove</button></div>
      <div className="row" style={{ flexWrap: "wrap", gap: 4 }}>{i.phrases.map((p) => <span key={p.text} className="pill">{p.text}{p.hits ? ` · ${p.hits}` : ""} <button className="link-button" onClick={() => void save(list.map((x) => x === i ? { ...x, phrases: x.phrases.filter((q) => q !== p) } : x))}>×</button></span>)}</div>
      <div className="row"><input className="input" placeholder="Add phrase(s), comma-separated" value={add[i.intent] ?? ""} onChange={(e) => setAdd({ ...add, [i.intent]: e.target.value })} />
        <button className="btn btn-sm" onClick={() => { const ps = (add[i.intent] ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean); if (ps.length) { void save(list.map((x) => x === i ? { ...x, phrases: [...x.phrases, ...ps.map((text) => ({ text, hits: 0 }))] } : x)); setAdd({ ...add, [i.intent]: "" }); } }}>Add</button></div>
    </div>)}
  </div>;
}

function parseKeyScope(s?: string) {
  const [level, ...rest] = (s || "standard").split(";");
  const part = rest.find((x) => x.startsWith("areas="));
  return { level: level === "full" || level === "read" ? level : "standard", areas: part && level !== "full" ? part.slice(6).split(",").filter(Boolean) : [] };
}
function ScopePills({ scope }: { scope?: string }) {
  const p = parseKeyScope(scope);
  return <>{p.level === "full" && <span className="pill pill-gold" style={{ marginLeft: 6 }}>full access</span>}{p.level === "read" && <span className="pill" style={{ marginLeft: 6 }}>read only</span>}{p.areas.length > 0 && <span className="pill" style={{ marginLeft: 6 }}>only: {p.areas.join(", ")}</span>}</>;
}
function AreaPicker({ all, value, onChange }: { all: string[]; value: string[]; onChange: (v: string[]) => void }) {
  return <div className="stack" style={{ gap: 4 }}><span className="small muted">Limit this key to some areas (leave all unticked to allow every area):</span>
    <div className="row" style={{ flexWrap: "wrap", gap: 10 }}>{all.map((a) => <label key={a} className="small" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><input type="checkbox" checked={value.includes(a)} onChange={(e) => onChange(e.target.checked ? [...value, a] : value.filter((x) => x !== a))} />{a}</label>)}</div></div>;
}
