"use client";
// Chats — conversation list · thread · customer details.
//
// Responsive behaviour is CSS-driven (whatsapp.css): three panes on desktop, two on tablet (customer
// panel drops), and on a phone the list fills the screen until a conversation is opened, at which point
// the thread takes over with a back button. `openId` is the single piece of state that drives all three.
//
// Meta's 24-hour rule shapes the composer: inside the window a reply can be free text or an attachment;
// outside it, only an approved template may be sent, so the composer swaps itself for the template
// picker rather than letting the user type something WhatsApp would reject.
import { useEffect, useMemo, useRef, useState } from "react";
import { waMarkRead, waSendChatMessage, waSendChatTemplate, waStartChat } from "@/app/crm/whatsapp-actions";
import { isWindowOpen, type WaMessage, type WaTemplate } from "@/app/lib/whatsapp/types";
import { Icon, Pill, Win, fdate, fdt, useToast } from "../ui";
import { uploadWaMedia } from "./upload";
import type { WaScreenProps } from "./WhatsAppApp";

const since = (iso: string | null) => {
  if (!iso) return "";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "now";
  if (mins < 60) return `${mins}m`;
  if (mins < 1440) return `${Math.round(mins / 60)}h`;
  return fdate(iso);
};
const left = (iso: string | null) => {
  if (!iso) return "";
  const mins = Math.max(0, Math.round((new Date(iso).getTime() - Date.now()) / 60000));
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
};

export function ChatsScreen({ state, account, reload, refresh }: WaScreenProps) {
  const toast = useToast();
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "unread" | "mine" | "unassigned">("all");
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<WaMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState("");
  const [sending, setSending] = useState("");
  const [picking, setPicking] = useState(false);
  const [starting, setStarting] = useState(false);
  // Bumped after a send so the thread is re-read from the server rather than optimistically guessed —
  // the row the server wrote carries the real status, wamid and failure reason.
  const [threadGen, setThreadGen] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return state.conversations.filter((c) =>
      (filter === "all" || (filter === "unread" ? c.unread > 0 : filter === "unassigned" ? !c.assignedTo : !!c.assignedTo)) &&
      (!needle || c.name.toLowerCase().includes(needle) || c.phone.includes(needle)));
  }, [state.conversations, filter, q]);
  const open = rows.find((c) => c.id === openId) ?? state.conversations.find((c) => c.id === openId) ?? null;

  // Opening (or leaving) a conversation clears the thread here, in the handler, so the effect below only
  // ever sets state from the fetch's own callback.
  const openConversation = (id: string | null) => {
    setOpenId(id); setMessages([]); setLoadingThread(Boolean(id)); setDraft(""); setThreadError("");
    const convo = id ? state.conversations.find((c) => c.id === id) : null;
    // Reading a chat clears its badge and gives the customer blue ticks. Fire-and-forget: a failed read
    // receipt must not stop the thread from opening.
    if (convo && convo.unread > 0 && state.accountId) {
      void waMarkRead({ accountId: state.accountId, conversationId: convo.id }).then(() => reload());
    }
  };
  // The thread is loaded per conversation rather than shipped with the module payload — a long history
  // would dwarf everything else on the screen.
  useEffect(() => {
    if (!open) return;
    let live = true;
    // A failed load must say so. Reporting it as an empty thread made a 401, a 404 and a genuinely
    // empty conversation look identical, which is useless when something is actually wrong.
    fetch(`/api/whatsapp/messages?conversationId=${encodeURIComponent(open.id)}&accountId=${encodeURIComponent(open.accountId)}`, { cache: "no-store" })
      .then(async (r) => {
        const j = (await r.json().catch(() => ({}))) as { ok?: boolean; messages?: WaMessage[]; error?: string };
        if (!live) return;
        if (!r.ok || !j.ok) {
          setMessages([]);
          setThreadError(j.error || (r.status === 401 ? "Your session has expired. Sign in again." : `The conversation could not be loaded (HTTP ${r.status}).`));
          return;
        }
        setMessages(j.messages ?? []); setThreadError("");
      })
      .catch(() => { if (live) { setMessages([]); setThreadError("The conversation could not be loaded — the server did not respond."); } })
      .finally(() => { if (live) setLoadingThread(false); });
    return () => { live = false; };
  }, [open, threadGen]);
  useEffect(() => { endRef.current?.scrollIntoView({ block: "end" }); }, [messages.length]);

  // Inbound messages arrive by webhook, which the browser has no way of knowing about, so Chats polls.
  // Without this a reply sits in the database until the user reloads the page, which reads as "chats
  // are broken". Paused while the tab is hidden so a forgotten tab does not poll all day.
  useEffect(() => {
    if (!state.accountId) return;
    let stopped = false;
    const tick = () => {
      if (stopped || typeof document !== "undefined" && document.visibilityState === "hidden") return;
      // refresh() (not reload()) refreshes the conversation list in place — new chats, unread counts,
      // window timers — and the thread follows. reload() would clear the payload and unmount this
      // screen, losing the open conversation every tick.
      // No need to bump threadGen: refresh() replaces the payload, so `open` is a fresh object and the
      // thread effect below re-runs on its own. Bumping as well would fetch the thread twice per tick.
      void refresh();
    };
    const id = window.setInterval(tick, 12000);
    // Catch up immediately when the user comes back to the tab rather than waiting out the interval.
    const onVisible = () => { if (document.visibilityState === "visible") tick(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { stopped = true; window.clearInterval(id); document.removeEventListener("visibilitychange", onVisible); };
  }, [state.accountId, refresh]);

  const windowOpen = isWindowOpen(open?.windowExpiresAt ?? null);
  const approved = useMemo(() => state.templates.filter((t) => t.status === "APPROVED"), [state.templates]);

  const sendText = async () => {
    if (!open || !state.accountId || !draft.trim()) return;
    // The window can close while a reply sits half-typed - do not throw the draft away, offer the
    // template picker instead. The server enforces the same rule regardless (send.ts), this just
    // avoids a round trip that would only come back as a 409.
    if (!windowOpen) { toast("Outside Meta's 24-hour window - send an approved template instead."); setPicking(true); return; }
    setSending("Sending…");
    const r = await waSendChatMessage({ accountId: state.accountId, conversationId: open.id, body: draft.trim() });
    setSending("");
    if (!r.ok) { toast(r.message); return; }
    setDraft(""); setThreadGen((g) => g + 1); await reload();
  };

  const attach = async (file: File | null) => {
    if (!file || !open || !state.accountId) return;
    setSending("Uploading…");
    try {
      const up = await uploadWaMedia(state.accountId, file);
      setSending("Sending…");
      const r = await waSendChatMessage({ accountId: state.accountId, conversationId: open.id, body: draft.trim(), mediaId: up.mediaId });
      if (!r.ok) throw new Error(r.message);
      setDraft(""); setThreadGen((g) => g + 1); await reload();
    } catch (e) { toast(e instanceof Error ? e.message : "The attachment could not be sent."); }
    setSending("");
    if (fileRef.current) fileRef.current.value = "";
  };

  return <div className={`wa-chat ${open ? "on-thread" : ""}`}>
    {/* 1 · conversations */}
    <div className="wa-pane wa-list">
      <div className="wa-pane-h">
        <div className="lsearch" style={{ flex: 1, width: "auto" }}><Icon n="search" s="s" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or number…" /></div>
        <button className="btn red sm" title="Message a number that has not written in yet" disabled={!state.accountId} onClick={() => setStarting(true)}><Icon n="plus" s="s" /> New</button>
      </div>
      <div className="wa-pane-h" style={{ gap: 4, overflowX: "auto" }}>
        {([["all", "All"], ["unread", "Unread"], ["mine", "Assigned"], ["unassigned", "Unassigned"]] as const).map(([k, l]) =>
          <button key={k} className={`stab ${filter === k ? "on" : ""}`} onClick={() => setFilter(k)}>{l}</button>)}
      </div>
      <div className="wa-list-rows">
        {rows.length === 0 && <div className="empty" style={{ padding: 26, fontSize: 12.5 }}>{state.conversations.length ? "No conversation matches this filter." : "No conversations on this account yet. They appear here as soon as the webhook receives the first message."}</div>}
        {rows.map((c) => <button key={c.id} className={`wa-row ${c.id === openId ? "on" : ""}`} onClick={() => openConversation(c.id)}>
          <span style={{ minWidth: 0, flex: 1 }}>
            <b>{c.name || c.phone}</b>
            <span className="wa-prev">{c.preview || "—"}</span>
          </span>
          <span style={{ textAlign: "right", flex: "none" }}>
            <span style={{ display: "block", fontSize: 10.5, color: "var(--muted)" }}>{since(c.lastMessageAt)}</span>
            {c.unread > 0 && <span className="wa-unread">{c.unread}</span>}
          </span>
        </button>)}
      </div>
    </div>

    {/* 2 · thread */}
    <div className="wa-pane wa-thread">
      {!open ? <div className="empty">Pick a conversation to read it.</div> : <>
        <div className="wa-pane-h">
          <button className="btn sm ghost wa-back" onClick={() => openConversation(null)} title="Back to conversations"><Icon n="chevl" s="s" /></button>
          <span style={{ minWidth: 0 }}>
            <b style={{ display: "block", fontSize: 13 }}>{open.name || open.phone}</b>
            <span style={{ color: "var(--muted)", fontSize: 11 }}>{open.phone}{open.assignedTo ? " · assigned" : " · unassigned"}</span>
          </span>
          <span style={{ flex: 1 }} />
          <span className="wa-window" style={windowOpen ? { background: "#EAF7F0", color: "#216B45" } : { background: "#FCF5D9", color: "#6E5604" }}>
            {windowOpen ? `Reply window open · ${left(open.windowExpiresAt)} left` : "Outside 24h window · template only"}
          </span>
        </div>
        <div className="wa-msgs">
          {loadingThread && <span className="wa-day">Loading…</span>}
          {!loadingThread && threadError && <div className="sample" style={{ whiteSpace: "normal", display: "block", color: "#B00020", margin: 10 }}>{threadError}</div>}
          {!loadingThread && !threadError && messages.length === 0 && <span className="wa-day">No messages yet</span>}
          {messages.map((m, i) => <Bubble key={m.id} m={m} showDay={i === 0 || fdate(messages[i - 1].createdAt) !== fdate(m.createdAt)} />)}
          <div ref={endRef} />
        </div>
        <div className="wa-comp">
          <input ref={fileRef} type="file" hidden accept="image/jpeg,image/png,video/mp4,audio/mpeg,audio/aac,audio/ogg,application/pdf,.doc,.docx,.xls,.xlsx,text/plain" onChange={(e) => void attach(e.target.files?.[0] ?? null)} />
          <button className="sb" disabled={!!sending || !windowOpen} title={windowOpen ? "Attach an image, PDF, video or audio file" : "Attachments need an open 24-hour window"} onClick={() => fileRef.current?.click()}><Icon n="upload" s="s" /></button>
          <input type="text" value={draft} disabled={!!sending} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && draft.trim()) { e.preventDefault(); void sendText(); } }}
            placeholder={sending || (windowOpen ? "Type a message…" : "Type a message - outside the window this sends as a template")} />
          <button className="btn sm" disabled={!!sending || !approved.length} title={approved.length ? "Send an approved template instead" : "No approved template on this account"} onClick={() => setPicking(true)}><Icon n="note" s="s" /></button>
          <button className="btn red sm" disabled={!draft.trim() || !!sending} onClick={() => void sendText()}><Icon n="send" s="s" /> {sending ? "…" : windowOpen ? "Send" : "Send template"}</button>
        </div>
        {!windowOpen && <div className="wa-comp" style={{ gap: 8, borderTop: "none", paddingTop: 0 }}>
          <span style={{ flex: 1, fontSize: 11.5, color: "var(--muted)", padding: "0 4px" }}>
            {open.name || open.phone} last wrote {since(open.lastMessageAt) || "a while ago"}. Outside Meta&apos;s 24-hour window only an approved template may be sent - typing above opens the template picker.
          </span>
        </div>}
      </>}
    </div>

    {/* 3 · customer */}
    <div className="wa-pane wa-cust">
      <div className="wa-pane-h"><span className="lbl">Customer</span></div>
      {!open ? <div className="empty" style={{ padding: 26, fontSize: 12.5 }}>No conversation selected.</div> : <div style={{ padding: 10, display: "flex", flexDirection: "column", gap: 8, overflow: "auto" }}>
        <div className="fld"><label>Name</label><div style={{ fontWeight: 700 }}>{open.name || "—"}</div></div>
        <div className="fld"><label>WhatsApp number</label><div style={{ fontWeight: 700 }}>{open.phone}</div></div>
        <div className="fld"><label>CRM lead</label><div style={{ fontWeight: 700 }}>{open.leadId ? <Pill tone="sky">Linked</Pill> : <span style={{ color: "var(--faint)" }}>Not matched to a lead</span>}</div></div>
        <div className="fld"><label>Assigned to</label><div style={{ fontWeight: 700 }}>{open.assignedTo ? open.assignedName || "Assigned" : <span style={{ color: "var(--faint)" }}>Unassigned</span>}</div></div>
        <div className="fld"><label>Last message</label><div style={{ fontWeight: 700 }}>{open.lastMessageAt ? fdt(open.lastMessageAt) : "—"}</div></div>
        <div className="fld"><label>Account</label><div style={{ fontWeight: 700 }}>{account?.name ?? "—"}</div></div>
      </div>}
    </div>

    {starting && state.accountId && <NewChat
      accountId={state.accountId}
      onClose={() => setStarting(false)}
      onOpened={async (conversationId, message) => {
        setStarting(false); toast(message);
        // The conversation may be brand new, so the list has to be refetched before it can be opened.
        await reload();
        openConversation(conversationId);
      }} />}
    {picking && open && state.accountId && <TemplatePick
      templates={approved} accountId={state.accountId} conversationId={open.id}
      onClose={() => setPicking(false)}
      onSent={async (message) => { setPicking(false); toast(message); setThreadGen((g) => g + 1); await reload(); }} />}
  </div>;
}

/** Opens a thread with a number that has never written in.
 *
 * It deliberately sends nothing. A number with no inbound message has no 24-hour window, so Meta only
 * permits a template — the thread opens and the composer offers the template picker, which keeps one
 * code path for sending instead of a second one that could skip the window rule. */
function NewChat({ accountId, onClose, onOpened }: {
  accountId: string; onClose: () => void; onOpened: (conversationId: string, message: string) => Promise<void>;
}) {
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const digits = phone.replace(/\D/g, "");

  const start = async () => {
    setBusy(true); setError("");
    const r = await waStartChat({ accountId, phone, name });
    setBusy(false);
    if (!r.ok || !r.conversationId) { setError(r.message); return; }
    await onOpened(r.conversationId, r.message);
  };

  return <Win title={<><Icon n="plus" /> New chat</>} onClose={onClose}><div className="win-b" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 14 }}>
    <div className="fld"><label>WhatsApp number *</label>
      <input value={phone} autoFocus onChange={(e) => setPhone(e.target.value)} placeholder="9321441410 or +91 93214 41410"
        onKeyDown={(e) => { if (e.key === "Enter" && digits.length >= 10) { e.preventDefault(); void start(); } }} />
      <span className="sample" style={{ whiteSpace: "normal", display: "block", marginTop: 4 }}>
        A 10-digit number is dialled with country code 91. Include the country code for anywhere else.
      </span>
    </div>
    <div className="fld"><label>Name (optional)</label>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Shown in the conversation list" /></div>
    <div className="sample" style={{ whiteSpace: "normal", display: "block" }}>
      This opens the thread only. Because the number has not messaged you, Meta allows just an approved
      template until they reply — the composer will ask you to pick one.
    </div>
    {error && <div className="sample" style={{ whiteSpace: "normal", display: "block", color: "#B00020" }}>{error}</div>}
    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
      <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
      <button className="btn red" disabled={busy || digits.length < 10} onClick={() => void start()}>
        <Icon n="send" s="s" /> {busy ? "Opening…" : "Open chat"}</button>
    </div>
  </div></Win>;
}

/** Picks an approved template and fills its {{1}},{{2}}… before sending. The variables are typed in
 * rather than mapped from CRM fields here — this is a single reply, not a campaign. */
function TemplatePick({ templates, accountId, conversationId, onClose, onSent }: {
  templates: WaTemplate[]; accountId: string; conversationId: string;
  onClose: () => void; onSent: (message: string) => Promise<void>;
}) {
  const [id, setId] = useState(templates[0]?.id ?? "");
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const template = templates.find((t) => t.id === id) ?? null;
  const slots = useMemo(() => [...new Set((template?.body.match(/\{\{\s*\d+\s*\}\}/g) ?? []).map((v) => v.replace(/\D/g, "")))].sort((a, b) => Number(a) - Number(b)), [template]);
  const preview = (template?.body ?? "").replace(/\{\{\s*(\d+)\s*\}\}/g, (_m, n: string) => values[n] || `{{${n}}}`);

  const send = async () => {
    setBusy(true); setError("");
    const r = await waSendChatTemplate({ accountId, conversationId, templateId: id, values });
    setBusy(false);
    if (!r.ok) { setError(r.message); return; }
    await onSent(r.message);
  };

  return <Win title={<><Icon n="note" /> Send a template</>} onClose={onClose}><div className="win-b" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 14 }}>
    <div className="fld"><label>Approved template</label>
      <select value={id} onChange={(e) => { setId(e.target.value); setValues({}); }}>
        {templates.map((t) => <option key={t.id} value={t.id}>{t.name} · {t.language} · {t.category}</option>)}
      </select>
    </div>
    {slots.length > 0 && <div className="fgrid">{slots.map((n) => <div key={n} className="fld"><label>Variable &#123;&#123;{n}&#125;&#125;</label>
      <input value={values[n] ?? ""} onChange={(e) => setValues({ ...values, [n]: e.target.value })} placeholder={`Value for {{${n}}}`} /></div>)}</div>}
    <div className="panel" style={{ flex: "none" }}><div className="panel-h"><span className="lbl">Preview</span></div>
      <div style={{ padding: 12, background: "#F5F5F7" }}><span className="wa-b out" style={{ display: "inline-block", maxWidth: "100%" }}>{preview || "—"}</span></div></div>
    {error && <div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{error}</div>}
    <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
      <button className="btn" onClick={onClose} disabled={busy}>Cancel</button>
      <button className="btn red" disabled={busy || !id} onClick={() => void send()}><Icon n="send" s="s" /> {busy ? "Sending…" : "Send template"}</button>
    </div>
  </div></Win>;
}

function Bubble({ m, showDay }: { m: WaMessage; showDay: boolean }) {
  const tick = m.status === "read" ? "✓✓" : m.status === "delivered" ? "✓✓" : m.status === "sent" ? "✓" : m.status === "failed" ? "!" : m.status === "pending" ? "⏳" : "";
  return <>
    {showDay && <span className="wa-day">{fdate(m.createdAt)}</span>}
    <span className={`wa-b ${m.direction === "outbound" ? "out" : "in"}`}>
      {m.mediaUrl && <a href={m.mediaUrl} target="_blank" rel="noopener noreferrer" style={{ display: "block", fontWeight: 700, marginBottom: 4 }}><Icon n="file" s="s" /> {m.mediaName || "Attachment"}</a>}
      {m.body}
      <span className="wa-t">{new Date(m.createdAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
        {m.direction === "outbound" && <span style={{ marginLeft: 4, color: m.status === "read" ? "#1E88E5" : m.status === "failed" ? "#B00020" : "var(--muted)" }}>{tick}</span>}
      </span>
      {m.error && <span className="wa-t" style={{ color: "#B00020" }}>{m.error}</span>}
    </span>
  </>;
}
