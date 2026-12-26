"use client";
// Two Marketing Manager pages added with the template library:
// - InboxPage (/inbox): replies to our emails across the five mailboxes, in the inbox / Gmail layout the team
//   shared (search, folders, list, reading pane). Data comes from the online inbox checker (inbox_detections),
//   which reads each mailbox over IMAP once its app password is saved in Sending accounts. Read-only.
// - LibraryPage (/library): the prepared emails (5 designs × 6 stages × 2 programs) and WhatsApp drafts, with
//   the auto switch per template that CRM admins turn on or off.
import Link from "@mm/lib/nav-link";
import { useEffect, useMemo, useState } from "react";
import { api, ist, useApi } from "@mm/lib/client";
import { PageHeader, useMe } from "@mm/components/shell";
import { Icon } from "@mm/components/ui";
import { DevicePreview } from "@mm/components/device-preview";

const MAILBOX_LABEL: Record<string, string> = { altus: "Altus Corp", unleashed: "Unleashed", ps: "Productivity Shastra", bss: "Business Scale-Up Shastra", mananvasa: "Manan Vasa" };
const KIND_LABEL: Record<string, string> = { reply: "Replies", opt_out: "Opt-outs", auto_reply: "Auto-replies", bounce: "Bounces", bounce_delay: "Delayed", unresolved_bounce: "Unmatched bounces" };
const KIND_ONE: Record<string, string> = { reply: "Reply", opt_out: "Opt-out", auto_reply: "Auto-reply", bounce: "Bounce", bounce_delay: "Delayed", unresolved_bounce: "Unmatched bounce" };
const initials = (s: string) => s.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join("") || "?";
const short = (iso: string) => { const d = new Date(iso); const today = new Date(); return d.toDateString() === today.toDateString() ? d.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }) : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" }); };

type InboxItem = { id: string; account: string | null; mailbox: string | null; kind: string; email: string | null; name: string | null; contact_id: string | null; at: string; subject: string | null; snippet: string | null; intents: string[] | null; remarks: string | null; campaign: string | null };
type InboxAccount = { key: string; email: string; has_password: boolean; last_run_at: string | null; last_ok_at: string | null; last_status: string | null; last_error: string | null; replies: number };
type InboxData = { items: InboxItem[]; counts: Record<string, number>; accounts: InboxAccount[]; note: string };

export function InboxPage() {
  const me = useMe();
  const [kind, setKind] = useState("reply");
  const [account, setAccount] = useState("");
  const [q, setQ] = useState(""); const [term, setTerm] = useState("");
  const [sel, setSel] = useState<string>("");
  const [checking, setChecking] = useState(false); const [msg, setMsg] = useState("");
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const path = `inbox?limit=120${kind ? `&kind=${kind}` : ""}${account ? `&account=${account}` : ""}${term ? `&q=${encodeURIComponent(term)}` : ""}`;
  const { data, error, reload } = useApi<InboxData>(path, [path], 60000);
  const items = data?.items ?? [];
  const open = items.find((i) => i.id === sel) ?? items[0];
  const canCheck = me?.role === "admin" || me?.role === "manager";
  const connected = (data?.accounts ?? []).filter((a) => a.has_password).length;

  const check = async () => {
    setChecking(true); setMsg("");
    try {
      const r = await api<{ ok: boolean; message?: string; results?: { account: string; added: number; status: string }[] }>("inbox/check", { body: {} });
      setMsg(r.message ?? ((r.results ?? []).map((x) => `${MAILBOX_LABEL[x.account] ?? x.account}: ${x.added} new`).join(" · ") || "Checked."));
      void reload();
    } catch (e) { setMsg((e as Error).message); }
    setChecking(false);
  };

  return <div className="lib">
    <div className="ibx-top">
      <div className="ibx-search"><Icon name="search" size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search replies by name, email, subject or words" aria-label="Search the inbox" /></div>
      {canCheck && <button className="lib-btn green" disabled={checking} onClick={() => void check()}><Icon name="refresh" size={15} /> {checking ? "Reading mailboxes…" : "Check mailboxes now"}</button>}
    </div>
    {msg && <div className="lib-note">{msg}</div>}
    {error && <div className="lib-note">{error}</div>}
    <div className="ibx">
      <aside className="ibx-side">
        <div className="ibx-h">Folders</div>
        {["reply", "opt_out", "auto_reply", "bounce", ""].map((k) => <button key={k || "all"} className={"ibx-f" + (kind === k ? " on" : "")} onClick={() => { setKind(k); setSel(""); }}>
          <span>{k ? KIND_LABEL[k] : "Everything"}</span><b>{k ? data?.counts?.[k] ?? 0 : Object.values(data?.counts ?? {}).reduce((a, b) => a + b, 0)}</b></button>)}
        <div className="ibx-h">Mailboxes <span>{connected} of {(data?.accounts ?? []).length} connected</span></div>
        <button className={"ibx-f" + (account === "" ? " on" : "")} onClick={() => setAccount("")}><span>All five</span></button>
        {(data?.accounts ?? []).map((a) => <button key={a.key} className={"ibx-f mb" + (account === a.key ? " on" : "")} onClick={() => { setAccount(a.key); setSel(""); }} title={a.email}>
          <span className={"ibx-dot" + (a.has_password ? (a.last_error ? " warn" : " ok") : "")} />
          <span className="ibx-mb"><span>{a.email}</span><small>{!a.has_password ? "Needs its app password" : a.last_ok_at ? `Read ${ist(a.last_ok_at)}` : "Not read yet"}</small></span></button>)}
        <a className="ibx-setup" href="/marketing-manager/accounts">Add or fix mailbox passwords in Sending accounts</a>
      </aside>
      <section className="ibx-list" aria-label="Messages">
        <div className="ibx-list-h"><b>{kind ? KIND_LABEL[kind] : "Everything"}</b><span>{items.length} shown</span></div>
        {!data && !error && <div className="lib-empty">Loading…</div>}
        {data && !items.length && <div className="lib-empty">{connected ? "Nothing here yet." : "No mailbox is connected yet, so no replies have been read. Add the app passwords in Sending accounts and this fills in."}</div>}
        {items.map((i) => <button key={i.id} className={"ibx-row" + (open?.id === i.id ? " on" : "")} onClick={() => setSel(i.id)}>
          <span className="ibx-av">{initials(i.name || i.email || "?")}</span>
          <span className="ibx-main">
            <span className="ibx-l1"><b>{i.name || i.email || "Unknown sender"}</b><span className={"ibx-pill " + i.kind}>{KIND_ONE[i.kind] ?? i.kind}</span><span className="ibx-date">{short(i.at)}</span></span>
            <span className="ibx-l2">{i.subject || "(no subject)"}</span>
            <span className="ibx-l3">{i.snippet || i.remarks || ""}</span>
          </span>
        </button>)}
      </section>
      <section className="ibx-read" aria-label="Message">
        {!open ? <div className="lib-empty">Pick a message to read it.</div> : <>
          <h2>{open.subject || "(no subject)"}</h2>
          <div className="ibx-from">
            <span className="ibx-av lg">{initials(open.name || open.email || "?")}</span>
            <div><b>{open.name || open.email}</b><small>{open.email}{open.mailbox ? ` → ${open.mailbox}` : ""}</small></div>
            <span className="ibx-date">{ist(open.at)}</span>
          </div>
          <div className="ibx-tags">
            <span className={"ibx-pill " + open.kind}>{KIND_ONE[open.kind] ?? open.kind}</span>
            {open.campaign && <span className="ibx-pill plain">Campaign: {open.campaign}</span>}
            {(open.intents ?? []).map((t) => <span key={t} className="ibx-pill plain">{t.replace(/_/g, " ")}</span>)}
          </div>
          <div className="ibx-body">{open.snippet || open.remarks || "Only the first part of each message is kept here."}</div>
          <p className="lib-small">This shows the start of the message as the inbox checker read it. The full message stays in the mailbox.</p>
          {open.email && <div className="ibx-reply">
            <a className="lib-btn green" href={`mailto:${open.email}?subject=${encodeURIComponent("Re: " + (open.subject || ""))}`}><Icon name="paperplane" size={15} /> Reply from your mail app</a>
            <a className="lib-btn" href={`/marketing-manager/leads?q=${encodeURIComponent(open.email)}`}><Icon name="users" size={15} /> Find the lead</a>
          </div>}
        </>}
      </section>
    </div>
    {data?.note && <p className="lib-small">{data.note}</p>}
  </div>;
}

type LibRow = { id: string; channel: "email" | "whatsapp"; program: string; stage: string; stage_label: string; variant: number; design: string | null; design_note: string | null; name: string; subject: string | null; preheader: string | null; merge_tags: string[]; auto_enabled: boolean; auto_updated_at: string | null; wa_status: string | null; wa_name: string | null; wa_body: string | null; wa_category: string | null };
// WhatsApp templates are a CRM screen (Mayur's WhatsApp Marketing): a full page load into the CRM app.
const WA_TEMPLATES = "/crm/marketing/wa-templates";
const SAMPLE: Record<string, string> = { first_name: "Rahul", Date: "Saturday, 10 January", Time: "4:00 PM", Meeting_ID: "812 3456 7890", Passcode: "PS2026", Zoom_Link: "https://zoom.us/j/81234567890", Register_Link: "https://productivityshastra.com/register", Next_Date: "Saturday, 17 January", Executive_Name: "Priya", Executive_Phone: "+91 98200 00000", Industry_Proof_Line: "A jewellery exporter we worked with doubled turnover in two years.", Proof_Video_Name: "Jimit Jhaveri", Proof_Video_Link: "https://www.youtube.com/watch?v=lJh3rJW8F9o", Proof_Video_Thumb: "/api/email-thumb/lJh3rJW8F9o" };
const sample = (html: string) => html.replace(/\{\{\s*([A-Za-z_]+)(?:\|([^}]*))?\s*\}\}/g, (_m, n: string, f?: string) => SAMPLE[n] ?? f ?? n);

export function LibraryPage({ embedded }: { embedded?: boolean } = {}) {
  const me = useMe();
  const isAdmin = me?.role === "admin";
  const [program, setProgram] = useState<"PSO" | "BSS">("PSO");
  const [channel, setChannel] = useState<"email" | "whatsapp">("email");
  const { data, error, setData } = useApi<LibRow[]>(`library?program=${program}`, [program], -1);
  const [preview, setPreview] = useState<{ row: LibRow; html: string } | null>(null);
  const [busy, setBusy] = useState(""); const [msg, setMsg] = useState("");
  const rows = (data ?? []).filter((r) => r.channel === channel);
  const stages = useMemo(() => { const m = new Map<string, LibRow[]>(); for (const r of rows) m.set(r.stage_label, [...(m.get(r.stage_label) ?? []), r]); return [...m.entries()]; }, [rows]);
  const onCount = (data ?? []).filter((r) => r.auto_enabled).length;

  const toggle = async (r: LibRow) => {
    setBusy(r.id); setMsg("");
    try { const out = await api<{ auto_enabled: boolean }>(`library/${r.id}/auto`, { body: { enabled: !r.auto_enabled } }); setData((data ?? []).map((x) => (x.id === r.id ? { ...x, auto_enabled: out.auto_enabled } : x))); }
    catch (e) { setMsg((e as Error).message); }
    setBusy("");
  };
  const toggleStage = async (stageRows: LibRow[], enabled: boolean) => {
    const first = stageRows[0]; if (!first) return; setBusy(first.stage); setMsg("");
    try { await api("library/auto", { body: { program, stage: first.stage, channel, enabled } }); setData((data ?? []).map((x) => (x.program === program && x.stage === first.stage && x.channel === channel ? { ...x, auto_enabled: enabled } : x))); }
    catch (e) { setMsg((e as Error).message); }
    setBusy("");
  };
  const open = async (r: LibRow) => {
    try { const full = await api<{ html: string | null }>(`library/${r.id}`); setPreview({ row: r, html: sample(full.html ?? "") }); } catch (e) { setMsg((e as Error).message); }
  };

  return <div className="lib">
    {embedded ? <p className="lib-small">Ready emails and WhatsApp messages for every stage of Productivity Shastra and Business Scale-Up Shastra, written to Manan sir&apos;s rules. Pick one when you email a lead from the CRM.</p>
      : <PageHeader title="Template library" description="Emails and WhatsApp messages for every stage of Productivity Shastra and Business Scale-Up Shastra, written to Manan sir's rules. Pick one when you email a lead from the CRM." />}
    <div className="lib-bar">
      <div className="lib-seg">{(["PSO", "BSS"] as const).map((p) => <button key={p} className={program === p ? "on" : ""} onClick={() => setProgram(p)}>{p === "PSO" ? "Productivity Shastra" : "Business Scale-Up Shastra"}</button>)}</div>
      <div className="lib-seg">{(["email", "whatsapp"] as const).map((c) => <button key={c} className={channel === c ? "on" : ""} onClick={() => setChannel(c)}>{c === "email" ? "Email" : "WhatsApp"}</button>)}</div>
      <span className="lib-sp" />
      <span className="lib-small">{onCount} on auto across both programs</span>
    </div>
    <div className="lib-auto-note">
      <Icon name="bolt" size={16} />
      <span><b>Auto system.</b> {isAdmin ? "Turn a template on to use it for its stage in the PSO / BSSO automated emails." : "Only CRM admins can turn templates on or off."} Nothing goes out until the program&apos;s automation is on in <Link href="/automation">PSO / BSSO automation</Link>, along with Marketing Manager&apos;s sending switch.</span>
    </div>
    {msg && <div className="lib-note">{msg}</div>}
    {error && <div className="lib-note">{error}</div>}
    {!data && !error && <div className="lib-empty">Loading…</div>}
    {stages.map(([label, list]) => <section key={label} className="lib-stage">
      <div className="lib-stage-h"><h3>{label}</h3><span className="lib-small">{list.length} {channel === "email" ? "designs" : "messages"}</span><span className="lib-sp" />
        {isAdmin && <><button className="lib-btn sm" disabled={!!busy} onClick={() => void toggleStage(list, true)}>All on</button><button className="lib-btn sm" disabled={!!busy} onClick={() => void toggleStage(list, false)}>All off</button></>}</div>
      <div className="lib-grid">{list.map((r) => <article key={r.id} className={"lib-card" + (r.auto_enabled ? " live" : "")}>
        <div className="lib-card-h">
          <span className="lib-tag">{channel === "email" ? r.design : (r.wa_category ?? "").toLowerCase() || "WhatsApp"}</span>
          {channel === "whatsapp" && <span className={"lib-tag st " + (r.wa_status ?? "").toLowerCase()}>{r.wa_status === "DRAFT" ? "Draft, not sent to Meta" : r.wa_status ? r.wa_status.toLowerCase() : "not linked"}</span>}
          <span className="lib-sp" />
          <label className={"lib-switch" + (isAdmin ? "" : " ro")} title={isAdmin ? "Auto system on or off" : "Only CRM admins can change this"}>
            <input type="checkbox" checked={r.auto_enabled} disabled={!isAdmin || busy === r.id} onChange={() => void toggle(r)} /><span /><em>{r.auto_enabled ? "Auto on" : "Auto off"}</em></label>
        </div>
        {channel === "email" ? <>
          <b className="lib-subj">{r.subject}</b>
          {r.preheader && <span className="lib-small">{r.preheader}</span>}
          {r.design_note && <span className="lib-small">{r.design_note}</span>}
          <div className="lib-card-f"><button className="lib-btn sm" onClick={() => void open(r)}><Icon name="eye" size={14} /> Preview</button></div>
        </> : <>
          <code className="lib-wa-name">{r.wa_name ?? r.name}</code>
          <p className="lib-wa">{r.wa_body ?? ""}</p>
          {r.wa_status === "DRAFT" && <div className="lib-card-f"><button type="button" className="lib-btn sm" onClick={() => window.location.assign(WA_TEMPLATES)}><Icon name="paperplane" size={14} /> Submit in WhatsApp templates</button></div>}
        </>}
      </article>)}</div>
    </section>)}
    {preview && <div className="lib-modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) setPreview(null); }}>
      <div className="lib-modal" role="dialog" aria-label="Email preview">
        <div className="lib-modal-h"><div><b>{preview.row.subject}</b><span className="lib-small">{preview.row.program} · {preview.row.stage_label} · {preview.row.design} · sample details filled in</span></div>
          <button className="lib-x" aria-label="Close" onClick={() => setPreview(null)}><Icon name="x" size={16} /></button></div>
        <div className="lib-modal-b"><DevicePreview html={preview.html} /></div>
      </div>
    </div>}
  </div>;
}
