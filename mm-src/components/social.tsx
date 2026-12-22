"use client";
import { useState } from "react";
import { useRouter, useSearchParams } from "@mm/lib/nav";
import { api, ist, useApi } from "@mm/lib/client";
import { PageHeader } from "@mm/components/shell";
import { ContentCalendarTab, WhatsAppGroupsTab } from "@mm/components/social-calendars";
import { Icon } from "@mm/components/ui";

type Ch = { id: string; name: string; service: string; organizationId: string; avatar?: string };
type Buf = { id: string; name: string; token_last4: string; channels: Ch[]; organizations: { id: string; name: string }[]; last_synced_at: string | null; last_error: string | null };
type Post = { id: string; text: string; status: string; channel_ids: string[]; media: { url: string; type: string }[]; mode: string; due_at: string | null; created_at: string; error: string | null };
type Media = { url: string; type: "image" | "video"; local?: boolean };

export function SocialPage() {
  const bufs = useApi<Buf[]>("buffer/accounts");
  const sp = useSearchParams(); const router = useRouter();
  type Tab = "compose" | "queue" | "sent" | "reports" | "calendar" | "whatsapp" | "accounts";
  const tab = (["compose", "queue", "sent", "reports", "calendar", "whatsapp", "accounts"].includes(sp.get("tab") ?? "") ? sp.get("tab") : "compose") as Tab;
  const setTab = (t: Tab) => router.replace("/social?tab=" + t);
  const has = (bufs.data ?? []).length > 0;
  return <>
    <PageHeader title="Buffer social" description="Compose, queue, plan content, and track WhatsApp flyer groups." />
    {tab === "calendar" && <ContentCalendarTab />}
    {tab === "whatsapp" && <WhatsAppGroupsTab />}
    {!has && tab !== "accounts" && tab !== "calendar" && tab !== "whatsapp" && <div className="card stack"><h3>Connect a Buffer account</h3><p>Create an API key in Buffer → Settings → API, then add it under Accounts. You can add more Buffer accounts any time.</p>
      <div><button className="btn btn-primary" onClick={() => setTab("accounts")}>Connect Buffer account</button></div></div>}
    {has && tab === "compose" && <Composer bufs={bufs.data!} />}
    {has && (tab === "queue" || tab === "sent") && <Posts bufs={bufs.data!} status={tab === "queue" ? "scheduled" : "sent"} />}
    {has && tab === "reports" && <Reports bufs={bufs.data!} />}
    {tab === "accounts" && <Accounts bufs={bufs.data ?? []} reload={bufs.reload} />}
  </>;
}

function Accounts({ bufs, reload }: { bufs: Buf[]; reload: () => void }) {
  const [name, setName] = useState(""); const [token, setToken] = useState(""); const [msg, setMsg] = useState<string>(); const [busy, setBusy] = useState(false);
  const add = async () => { setBusy(true); try { const r = await api<{ channels: number }>("buffer/accounts", { body: { name, token } }); setMsg(`Connected · ${r.channels} channels found.`); setToken(""); setName(""); reload(); } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); } };
  return <div className="grid-2">
    <div className="card stack"><h3>Add a Buffer account</h3>
      <ol className="small" style={{ margin: 0, paddingLeft: 18, lineHeight: 1.7 }}>
        <li>Open <a href="https://publish.buffer.com/settings/api" target="_blank" rel="noreferrer">publish.buffer.com/settings/api</a> while logged in to the Buffer account you want to add.</li>
        <li>Click <b>Create key</b> (any name, e.g. “Marketing Manager”) and copy it.</li>
        <li>Paste it below with a label, then press <b>Connect</b>. Its channels appear in the composer straight away.</li></ol>
      <label className="field">Label<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Altus Corp Buffer" /></label>
      <label className="field">Buffer API key<input type="password" autoComplete="new-password" value={token} onChange={(e) => setToken(e.target.value)} /><small>Log in to the Buffer account you want to add → Settings → API (publish.buffer.com/settings/api) → Create key, then paste it here. Each Buffer login needs its own key. Stored encrypted; never shown again.</small></label>
      {msg && <div className="notice">{msg}</div>}
      <div><button className="btn btn-primary" disabled={!token || busy} onClick={add}>{busy ? "Connecting…" : "Connect"}</button></div></div>
    <div className="stack">{bufs.map((b) => <div key={b.id} className="card stack">
      <div className="row between"><h3>{b.name}</h3><div className="row"><span className="pill">key ••••{b.token_last4}</span><button className="btn btn-sm" onClick={async () => { const n = prompt("Label for this Buffer account", b.name); if (n && n.trim()) { await api(`buffer/accounts/${b.id}`, { method: "PATCH", body: { name: n } }); reload(); } }}>Rename</button></div></div>
      <div className="small muted">Organisation: {b.organizations.map((o) => o.name).join(", ") || "—"} · {b.channels.length} channel{b.channels.length === 1 ? "" : "s"}</div>
      <div className="row">{b.channels.map((c) => <span key={c.id} className="pill pill-green">{c.service} · {c.name}</span>)}{!b.channels.length && <span className="muted small">No channels</span>}</div>
      {b.last_error && <div className="notice red">{b.last_error}</div>}
      <div className="row"><span className="small muted">Synced {ist(b.last_synced_at)}</span><button className="btn btn-sm" onClick={async () => { try { await api(`buffer/accounts/${b.id}/sync`, { body: {} }); reload(); } catch (e) { alert((e as Error).message); } }}>Refresh channels</button></div>
    </div>)}{!bufs.length && <div className="card"><div className="empty">No Buffer accounts connected yet.</div></div>}</div>
  </div>;
}

const LIMITS: Record<string, number> = { twitter: 280, x: 280, threads: 500, bluesky: 300, mastodon: 500, linkedin: 3000, instagram: 2200, facebook: 63206, tiktok: 2200, youtube: 5000, pinterest: 500, googlebusiness: 1500 };
function Composer({ bufs }: { bufs: Buf[] }) {
  const router = useRouter();
  const all = bufs.flatMap((b) => b.channels.map((c) => ({ ...c, key: b.id + ":" + c.id, acct: b.id, acctName: b.name })));
  const [chs, setChs] = useState<string[]>([]); const [text, setText] = useState("");
  const [media, setMedia] = useState<Media[]>([]); const [url, setUrl] = useState(""); const [mode, setMode] = useState("addToQueue"); const [due, setDue] = useState("");
  const [over, setOver] = useState(false); const [msg, setMsg] = useState<string>(); const [busy, setBusy] = useState(false);
  const picked = all.filter((c) => chs.includes(c.key));
  const toggle = (k: string, on: boolean) => setChs((x) => (on ? [...new Set([...x, k])] : x.filter((y) => y !== k)));
  const upload = async (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      const fd = new FormData(); fd.append("file", f);
      const r = await fetch("/api/v1/media", { method: "POST", body: fd }); const j = await r.json();
      if (r.ok) setMedia((m) => [...m, { url: j.url, type: j.type, local: true }]); else setMsg(j.error);
    }
  };
  const submit = async (publish: boolean) => {
    if (publish && media.some((m) => m.local)) { setMsg("Buffer needs public media URLs. Local uploads work after deployment; paste a public URL for now."); return; }
    const byAcct = new Map<string, string[]>();
    for (const c of picked) byAcct.set(c.acct, [...(byAcct.get(c.acct) ?? []), c.id]);
    if (!byAcct.size) byAcct.set(bufs[0].id, []);
    setBusy(true); const out: string[] = [];
    for (const [acct, ids] of byAcct) {
      const name = bufs.find((b) => b.id === acct)?.name;
      try {
        const r = await api<{ status: string; message?: string; error?: string }>("social/posts", { body: { buffer_account_id: acct, channel_ids: ids, text, media: media.map(({ url: u, type }) => ({ url: u.startsWith("/") ? location.origin + u : u, type })), mode, due_at: mode === "customScheduled" && due ? new Date(due + ":00+05:30").toISOString() : null, publish, approve: publish } });
        out.push(`${name}: ${r.message ?? r.status}${r.error ? " — " + r.error : ""}`);
      } catch (e) { out.push(`${name}: ${(e as Error).message}`); }
    }
    setBusy(false); setMsg(out.join(" · "));
  };
  const [pv, setPv] = useState<string>();
  const cur = picked.find((c) => c.key === pv) ?? picked[0];
  const SVC: Record<string, string> = { linkedin: "#0A66C2", instagram: "#E1306C", facebook: "#1877F2", youtube: "#FF0000", pinterest: "#E60023", twitter: "#111", x: "#111", threads: "#111", tiktok: "#111" };
  const Av = ({ c, size = 34 }: { c: { name: string; service: string; avatar?: string }; size?: number }) => <span className="ch-av" style={{ width: size, height: size }}>
    {c.avatar ? <img src={c.avatar} alt="" referrerPolicy="no-referrer" onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }} /> : <span className="ch-ini">{c.name.slice(0, 1).toUpperCase()}</span>}<i style={{ background: SVC[c.service.toLowerCase()] ?? "#6b675c" }} title={c.service}>{c.service.slice(0, 2)}</i></span>;
  const modes: [string, string][] = [["addToQueue", "Add to queue"], ["shareNext", "Share next"], ["shareNow", "Post now"], ["customScheduled", "Schedule"]];
  return <div className="sc">
    <div className="sc-main card">
      <div className="row between"><h3 style={{ margin: 0 }}>Create post</h3>
        <button className="btn btn-sm" onClick={() => router.replace("/social?tab=accounts")}><Icon name="plus" size={13} /> Add Buffer account</button></div>
      <div className="sc-label">Post to · {picked.length} of {all.length} channels</div>
      {bufs.map((b) => { const keys = b.channels.map((c) => b.id + ":" + c.id); const allOn = keys.length > 0 && keys.every((k) => chs.includes(k));
        return <div key={b.id} className="sc-acct"><div className="row between"><span className="small muted">{b.name}</span>
          {keys.length > 0 && <button className="link-button small" onClick={() => setChs((x) => allOn ? x.filter((k) => !keys.includes(k)) : [...new Set([...x, ...keys])])}>{allOn ? "Clear" : "Select all"}</button>}</div>
          <div className="sc-chs">{b.channels.map((c) => { const k = b.id + ":" + c.id; const on = chs.includes(k); return <button key={k} type="button" className={"sc-ch" + (on ? " on" : "")} onClick={() => toggle(k, !on)} title={`${c.service} · ${c.name}`}>
            <Av c={c} /><span className="sc-chn">{c.name}<small>{c.service}</small></span>{on && <span className="sc-tick">✓</span>}</button>; })}
            {!b.channels.length && <span className="muted small">No channels — refresh under Accounts.</span>}</div></div>; })}
      <div className="sc-label">Caption</div>
      <textarea className="sc-text" rows={7} placeholder="What do you want to share?" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row between small muted"><span>{text.length} characters</span>{picked.map((c) => { const lim = LIMITS[c.service.toLowerCase()]; return lim && text.length > lim ? <span key={c.key} className="pill pill-red">{c.service} over by {text.length - lim}</span> : null; })}</div>
      <div className={"dropzone" + (over ? " over" : "")} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); void upload(e.dataTransfer.files); }}>
        Drag images or videos here, or <label className="link-button" style={{ cursor: "pointer" }}>browse<input type="file" hidden multiple accept="image/*,video/*" onChange={(e) => e.target.files && upload(e.target.files)} /></label></div>
      <div className="row"><input className="input" style={{ flex: 1 }} placeholder="…or paste a public image/video URL" value={url} onChange={(e) => setUrl(e.target.value)} />
        <button className="btn btn-sm" disabled={!url} onClick={() => { setMedia([...media, { url, type: /\.(mp4|mov|webm)(\?|$)/i.test(url) ? "video" : "image" }]); setUrl(""); }}>Add</button></div>
      <div className="media-thumbs">{media.map((m, i) => <div key={i} style={{ position: "relative" }}>{m.type === "video" ? <video src={m.url} /> : <img src={m.url} alt="" />}
        <button className="btn btn-sm" style={{ position: "absolute", top: 2, right: 2 }} onClick={() => setMedia(media.filter((_, j) => j !== i))}><Icon name="x" size={12} /></button></div>)}</div>
      <div className="sc-foot">
        <div className="tabs">{modes.map(([k, l]) => <button key={k} className={mode === k ? "on" : ""} onClick={() => setMode(k)}>{l}</button>)}</div>
        {mode === "customScheduled" && <input className="input" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} title="IST" />}
        <span style={{ flex: 1 }} />
        <button className="btn" disabled={!text || busy} onClick={() => submit(false)}>Save draft</button>
        <button className="btn btn-primary" disabled={!text || !chs.length || busy} onClick={() => submit(true)}>{busy ? "Sending…" : `${modes.find(([k]) => k === mode)?.[1]} · ${picked.length || 0}`}</button>
      </div>
      {msg && <div className="notice">{msg}</div>}
      <div className="small muted">Publishing needs the “publish” approval in Settings → Approvals; otherwise posts wait for approval.</div>
    </div>
    <div className="sc-side">
      <div className="card"><div className="row between"><h3 style={{ margin: 0 }}>Preview</h3><span className="small muted">{picked.length ? `${picked.length} channel${picked.length === 1 ? "" : "s"}` : ""}</span></div>
        {picked.length > 1 && <div className="sc-pvtabs">{picked.map((c) => <button key={c.key} className={cur?.key === c.key ? "on" : ""} onClick={() => setPv(c.key)} title={c.name}><Av c={c} size={26} /></button>)}</div>}
        {!cur ? <div className="empty">Pick one or more channels to preview the post.</div> : (() => { const lim = LIMITS[cur.service.toLowerCase()]; return <div className="sc-pv">
          <div className="row" style={{ gap: 10 }}><Av c={cur} size={40} /><div><b>{cur.name}</b><div className="small muted">{cur.service} · {mode === "customScheduled" && due ? due.replace("T", " ") + " IST" : modes.find(([k]) => k === mode)?.[1]}</div></div></div>
          <div className="sc-pvtext">{(lim ? text.slice(0, lim) : text) || <span className="muted">Your caption will appear here…</span>}{lim && text.length > lim && <span className="muted">… (cut at {lim})</span>}</div>
          {media.length > 0 && <div className={"sc-pvmedia n" + Math.min(media.length, 4)}>{media.slice(0, 4).map((m, i2) => m.type === "video" ? <video key={i2} src={m.url} /> : <img key={i2} src={m.url} alt="" />)}</div>}
          <div className="sc-pvbar"><span>♡ Like</span><span>💬 Comment</span><span>↗ Share</span></div>
        </div>; })()}
      </div>
      <div className="card"><DraftList /></div>
    </div>
  </div>;
}

function DraftList() {
  const { data, reload } = useApi<Post[]>("social/posts", [], 15000);
  return <div><h3 style={{ marginTop: 0 }}>Created here</h3>{!data?.length ? <div className="empty">No posts yet.</div> : data.slice(0, 10).map((p) => <div key={p.id} className="feed-item"><span className="dot social" /><div style={{ flex: 1 }}>
    <div className="row between"><span className={"pill " + (p.status === "error" ? "pill-red" : p.status === "draft" ? "" : p.status === "pending_approval" ? "pill-amber" : "pill-green")}>{p.status}</span><span className="small muted">{ist(p.created_at)}</span></div>
    <div className="small">{p.text.slice(0, 140)}</div>{p.error && <div className="small" style={{ color: "var(--mm-red)" }}>{p.error}</div>}
    {(p.status === "draft" || p.status === "pending_approval") && <button className="link-button" onClick={async () => { const r = await api<{ status: string; message?: string }>(`social/posts/${p.id}/publish`, { body: { approve: true } }).catch((e) => ({ status: "error", message: (e as Error).message })); alert(r.message ?? r.status); reload(); }}>Publish…</button>}
  </div></div>)}</div>;
}

function Posts({ bufs, status }: { bufs: Buf[]; status: "scheduled" | "sent" }) {
  const [acct, setAcct] = useState(bufs[0].id);
  const { data, error, loading } = useApi<{ id: string; text: string; dueAt: string; channelId: string; metrics?: { name: string; value: number; unit: string }[] }[]>(`buffer/accounts/${acct}/posts?status=${status}`, [acct]);
  const ch = (id: string) => bufs.flatMap((b) => b.channels).find((c) => c.id === id);
  return <div className="stack">
    <select className="input" style={{ maxWidth: 300 }} value={acct} onChange={(e) => setAcct(e.target.value)}>{bufs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
    {error && <div className="notice red">{error}</div>}{loading && <div className="loading"><span />Loading from Buffer…</div>}
    {data && !data.length && <div className="card"><div className="empty">{status === "scheduled" ? "Nothing in the queue." : "No sent posts yet."}</div></div>}
    <div className="grid-2">{(data ?? []).map((p) => <div key={p.id} className="card stack"><div className="row between"><span className="pill pill-green">{ch(p.channelId)?.service ?? "channel"} · {ch(p.channelId)?.name ?? p.channelId}</span><span className="small muted">{ist(p.dueAt)}</span></div>
      <div style={{ whiteSpace: "pre-wrap", fontSize: 13.5 }}>{p.text}</div>
      {p.metrics?.length ? <div className="row">{p.metrics.map((m) => <span key={m.name} className="pill pill-gold">{m.name}: {m.value}{m.unit === "percentage" ? "%" : ""}</span>)}</div> : null}</div>)}</div>
  </div>;
}

function Reports({ bufs }: { bufs: Buf[] }) {
  const [acct, setAcct] = useState(bufs[0].id);
  const { data, error, loading } = useApi<{ id: string; channelId: string; metrics?: { name: string; value: number }[] }[]>(`buffer/accounts/${acct}/posts?status=sent`, [acct]);
  const totals = new Map<string, number>(); for (const p of data ?? []) for (const m of p.metrics ?? []) totals.set(m.name, (totals.get(m.name) ?? 0) + Number(m.value || 0));
  const byCh = new Map<string, number>(); for (const p of data ?? []) byCh.set(p.channelId, (byCh.get(p.channelId) ?? 0) + 1);
  const ch = (id: string) => bufs.flatMap((b) => b.channels).find((c) => c.id === id);
  return <div className="stack">
    <select className="input" style={{ maxWidth: 300 }} value={acct} onChange={(e) => setAcct(e.target.value)}>{bufs.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
    {error && <div className="notice red">{error}</div>}{loading && <div className="loading"><span />Loading analytics from Buffer…</div>}
    {data && <div className="grid-4"><div className="card kpi"><span>Sent posts (latest 50)</span><strong>{data.length}</strong></div>
      {[...totals.entries()].slice(0, 7).map(([k, v]) => <div key={k} className="card kpi"><span>{k}</span><strong>{Math.round(v).toLocaleString("en-IN")}</strong></div>)}</div>}
    {data && <div className="card"><h3>Posts per channel</h3>{[...byCh.entries()].map(([k, v]) => <div key={k} className="row between small" style={{ padding: "5px 0" }}><span>{ch(k)?.service} · {ch(k)?.name ?? k}</span><b>{v}</b></div>)}
      {!byCh.size && <div className="empty">No sent posts to report on yet.</div>}</div>}
  </div>;
}
