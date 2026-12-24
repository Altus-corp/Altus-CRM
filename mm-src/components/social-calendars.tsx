"use client";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as RMouseEvent } from "react";
import { api, ist, useApi } from "@mm/lib/client";
import { Icon } from "@mm/components/ui";

type CalItem = {
  id: string; source_tab: string; is_archive: boolean; post_date: string | null; status: string;
  objective: string | null; content_type: string | null; topic: string | null; brief_context: string | null;
  design_brief: string | null; drive_link: string | null; approval_status: string | null;
  platforms_posted_on: string[]; facebook_status: string | null; instagram_status: string | null;
  linkedin_status: string | null; post_links: Record<string, string>; email_note: string | null;
  whatsapp_note: string | null; newsletter_note: string | null; remarks: string | null; buffer_post_id: string | null;
};
type IdeaBank = { id: string; bank: "reel_video" | "hook_steps" | "carousel_ideas"; title: string | null; content: string | null; notes: string | null; status: string | null; raw: Record<string, string> };
type TypeGuide = { id: string; content_type: string; required_fields: string | null; caption_tips: string | null; design_notes: string | null };
type CalData = { items: CalItem[]; archive: CalItem[]; idea_banks: IdeaBank[]; type_guides: TypeGuide[]; sync: { at?: string; total?: number; counts?: Record<string, number> } | null };

type WaGroup = {
  id: string; serial_no: string | null; name: string; whatsapp_link: string | null;
  week1_day: string | null; week2_day: string | null; week3_day: string | null; week4_day: string | null;
  rules: string | null; is_removed: boolean; admin_only: boolean; notes: string | null;
};
type WaWeek = { id: number; group_id: string; week_label: string; week_date: string | null; status: string; notes: string | null; marked_at?: string | null };
type WaData = { groups: WaGroup[]; weeks: WaWeek[]; sync: { at?: string; groups?: number; weeks?: number } | null };

const CAL_STATUSES = ["Idea", "Designing", "Approval", "Scheduled", "Posted", "Week-Off"] as const;
const STATUS_STYLE: Record<string, { bg: string; bd: string; fg: string }> = {
  Idea: { bg: "#F4F1E8", bd: "#D8D0BE", fg: "#4B463B" },
  Designing: { bg: "#FDF6DC", bd: "#E8C96B", fg: "#785700" },
  Approval: { bg: "#FCEFE3", bd: "#E5A872", fg: "#8C4200" },
  Scheduled: { bg: "#EBF3FE", bd: "#9CC0F6", fg: "#184E9E" },
  Posted: { bg: "#E6F2EC", bd: "#94C9AD", fg: "#145A38" },
  "Week-Off": { bg: "#F2F2F2", bd: "#D4D4D4", fg: "#666666" },
};

const todayIso = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
function addDays(iso: string, n: number) {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function weekStart(iso: string) {
  const d = new Date(iso + "T00:00:00Z");
  const dow = d.getUTCDay(); // 0=Sun..6=Sat
  const diff = dow === 0 ? -6 : 1 - dow;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}
function fmtShort(iso: string) {
  const d = new Date(iso + "T00:00:00Z");
  return d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

async function fileToBase64(file: File): Promise<string> {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function ContentCalendarTab() {
  const { data, error, reload } = useApi<CalData>("social/calendar");
  const [view, setView] = useState<"calendar" | "bucket" | "production" | "banks" | "archive">("calendar");
  const [mode, setMode] = useState<"week" | "day">("week");
  const [groupBy, setGroupBy] = useState<"platform" | "content_type">("platform");
  const [anchor, setAnchor] = useState(todayIso);
  const [statusFilter, setStatusFilter] = useState("");
  const [editing, setEditing] = useState<Partial<CalItem> | null>(null);
  const [msg, setMsg] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [mlOpen, setMlOpen] = useState(false);

  const items = useMemo(() => (data?.items ?? []).filter((x) => !statusFilter || x.status === statusFilter), [data?.items, statusFilter]);
  const calendarItems = useMemo(() => items.filter((x) => x.source_tab === "Content Calendar" || x.source_tab === "app"), [items]);
  const bucketItems = useMemo(() => items.filter((x) => x.source_tab === "MK content bucket" || x.source_tab === "app"), [items]);
  const productionItems = calendarItems;

  const days = useMemo(() => {
    if (mode === "day") return [anchor];
    const s = weekStart(anchor);
    return Array.from({ length: 7 }, (_, i) => addDays(s, i));
  }, [mode, anchor]);

  const rows = useMemo(() => {
    if (groupBy === "platform") {
      const base = new Set(["Instagram", "LinkedIn", "Facebook", "Email", "WhatsApp", "Newsletter", "Unassigned"]);
      for (const it of calendarItems) for (const p of it.platforms_posted_on ?? []) base.add(p);
      return [...base];
    }
    const types = new Set<string>(["Unassigned"]);
    for (const g of data?.type_guides ?? []) if (g.content_type) types.add(g.content_type);
    for (const it of calendarItems) if (it.content_type) types.add(it.content_type);
    return [...types];
  }, [groupBy, calendarItems, data?.type_guides]);

  const refreshSheet = async () => {
    setBusy(true); setMsg(undefined);
    try {
      const r = await api<{ total: number; counts: Record<string, number> }>("social/calendar/refresh", { body: {} });
      setMsg(`Refreshed ${r.total} rows (${Object.entries(r.counts).map(([k, v]) => `${k}: ${v}`).join(", ")}).`);
      reload();
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };

  const uploadXlsx = async (file: File) => {
    setBusy(true); setMsg(undefined);
    try {
      const file_base64 = await fileToBase64(file);
      const r = await api<{ total: number; counts: Record<string, number> }>("social/calendar/refresh", { body: { file_base64 } });
      setMsg(`Imported ${r.total} rows from ${file.name} (${Object.entries(r.counts).map(([k, v]) => `${k}: ${v}`).join(", ")}).`);
      reload();
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };

  const today = todayIso();

  return <div className="stack">
    <div className="card" style={{ padding: "12px 16px" }}>
      <div className="row between" style={{ gap: 10 }}>
        <div className="tabs">
          {([["calendar", "Calendar"], ["bucket", "Quick bucket"], ["production", "Full production"], ["banks", "Idea banks & Guide"], ["archive", `Archive (${data?.archive.length ?? 0})`]] as const).map(([k, l]) =>
            <button key={k} className={view === k ? "on" : ""} onClick={() => setView(k)}>{l}</button>)}
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-sm" onClick={() => setMlOpen((o) => !o)}>✨ AI Suggestions</button>
          <button className="btn btn-sm" disabled={busy} onClick={refreshSheet}>{busy ? "Syncing…" : "Refresh from sheet"}</button>
          <label className="btn btn-sm" style={{ cursor: "pointer" }}>Upload .xlsx<input type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && void uploadXlsx(e.target.files[0])} /></label>
          <button className="btn btn-sm btn-primary" onClick={() => setEditing({ post_date: anchor, status: "Idea", platforms_posted_on: [], post_links: {} })}><Icon name="plus" size={13} /> New item</button>
        </div>
      </div>
      {data?.sync?.at && <div className="small muted" style={{ marginTop: 6 }}>Last sheet sync: {ist(data.sync.at)} · {data.sync.total ?? 0} rows · Marketing Manager is the source of truth (never writes back to Google Sheets).</div>}
    </div>

    {msg && <div className="notice">{msg} <button className="link-button" onClick={() => setMsg(undefined)}>dismiss</button></div>}
    {error && <div className="notice red">{error}</div>}
    {mlOpen && <SocialMlPanel onAddIdea={(idea) => setEditing({ post_date: anchor, status: "Idea", content_type: idea.content_type, topic: idea.title, brief_context: idea.brief_context, remarks: idea.hook ? `Hook: ${idea.hook}` : "", platforms_posted_on: [], post_links: {} })} />}

    {view === "calendar" && <div className="card stack" style={{ padding: 14 }}>
      <div className="row between" style={{ gap: 10 }}>
        <div className="row" style={{ gap: 6 }}>
          <button className="btn btn-sm" onClick={() => setAnchor(addDays(anchor, mode === "day" ? -1 : -7))}>‹</button>
          <button className="btn btn-sm" onClick={() => setAnchor(today)}>Today</button>
          <button className="btn btn-sm" onClick={() => setAnchor(addDays(anchor, mode === "day" ? 1 : 7))}>›</button>
          <span className="small" style={{ fontWeight: 600, marginLeft: 6 }}>{mode === "day" ? fmtShort(anchor) : `${fmtShort(days[0])} – ${fmtShort(days[6])}`}</span>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <div className="tabs">
            <button className={mode === "day" ? "on" : ""} onClick={() => setMode("day")}>Day</button>
            <button className={mode === "week" ? "on" : ""} onClick={() => setMode("week")}>Week</button>
          </div>
          <div className="tabs">
            <button className={groupBy === "platform" ? "on" : ""} onClick={() => setGroupBy("platform")}>Platforms</button>
            <button className={groupBy === "content_type" ? "on" : ""} onClick={() => setGroupBy("content_type")}>Content types</button>
          </div>
          <select className="input" style={{ width: 150 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            {CAL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      </div>

      <div className="row" style={{ gap: 6, justifyContent: "flex-end" }}>
        {CAL_STATUSES.map((s) => {
          const st = STATUS_STYLE[s];
          return <span key={s} className="pill" style={{ background: st.bg, border: `1px solid ${st.bd}`, color: st.fg, fontSize: 11 }}>{s}</span>;
        })}
      </div>

      <div style={{ overflowX: "auto", border: "1px solid var(--mm-line)", borderRadius: 12 }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: mode === "day" ? 540 : 940 }}>
          <thead>
            <tr style={{ background: "#FAF8F3" }}>
              <th style={{ width: 160, textAlign: "left", padding: "10px 12px", borderBottom: "1px solid var(--mm-line)", borderRight: "1px solid var(--mm-line)", position: "sticky", left: 0, background: "#FAF8F3", zIndex: 2 }}>
                {groupBy === "platform" ? "Platform" : "Content type"}
              </th>
              {days.map((d) => <th key={d} style={{ padding: "10px 8px", textAlign: "left", borderBottom: "1px solid var(--mm-line)", borderRight: "1px solid var(--mm-line)", background: d === today ? "#F5EFE0" : "#FAF8F3", fontWeight: d === today ? 700 : 600 }}>
                {fmtShort(d)} {d === today && <span className="pill pill-gold" style={{ fontSize: 10, marginLeft: 4 }}>Today</span>}
              </th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((rowName) => <tr key={rowName}>
              <td style={{ padding: "10px 12px", borderBottom: "1px solid var(--mm-line)", borderRight: "1px solid var(--mm-line)", fontWeight: 600, fontSize: 13, position: "sticky", left: 0, background: "#fff", zIndex: 1 }}>{rowName}</td>
              {days.map((d) => {
                const cellItems = calendarItems.filter((it) => {
                  if (it.post_date !== d) return false;
                  if (groupBy === "platform") {
                    const ps = new Set(it.platforms_posted_on ?? []);
                    if (it.email_note) ps.add("Email");
                    if (it.whatsapp_note) ps.add("WhatsApp");
                    if (it.newsletter_note) ps.add("Newsletter");
                    if (!ps.size) ps.add("Unassigned");
                    return ps.has(rowName);
                  }
                  return (it.content_type || "Unassigned") === rowName;
                });
                return <td key={d} style={{ verticalAlign: "top", padding: 6, borderBottom: "1px solid var(--mm-line)", borderRight: "1px solid var(--mm-line)", background: d === today ? "#FCF9F2" : "#fff", minWidth: 120 }}>
                  <div className="stack" style={{ gap: 5 }}>
                    {cellItems.map((it) => {
                      const st = STATUS_STYLE[it.status] ?? STATUS_STYLE.Idea;
                      const label = rowName === "Email" && it.email_note ? it.email_note
                        : rowName === "WhatsApp" && it.whatsapp_note ? it.whatsapp_note
                          : rowName === "Newsletter" && it.newsletter_note ? it.newsletter_note
                            : it.topic || it.brief_context?.slice(0, 42) || it.content_type || "Untitled";
                      return <button key={it.id} type="button" onClick={() => setEditing(it)} style={{
                        textAlign: "left", padding: "6px 8px", borderRadius: 8, border: `1px solid ${st.bd}`,
                        background: st.bg, color: st.fg, cursor: "pointer", fontSize: 12, lineHeight: 1.35,
                      }}>
                        <div style={{ fontWeight: 600 }}>{label.slice(0, 60)}</div>
                        <div style={{ fontSize: 11, opacity: 0.8 }}>{[it.content_type, it.status].filter(Boolean).join(" · ")}</div>
                      </button>;
                    })}
                  </div>
                </td>;
              })}
            </tr>)}
          </tbody>
        </table>
      </div>
    </div>}

    {view === "bucket" && <div className="card" style={{ padding: 0, overflow: "auto" }}>
      <table className="list-table"><thead><tr><th>Date</th><th>Content Type</th><th>Brief Content Context</th><th>Platforms Posted On</th><th>Remarks</th><th>Link</th></tr></thead><tbody>
        {bucketItems.map((it) => <tr key={it.id} className="click" onClick={() => setEditing(it)}>
          <td className="small">{it.post_date ?? "—"}</td>
          <td>{it.content_type ?? "—"}</td>
          <td className="small">{it.brief_context || it.topic || "—"}</td>
          <td><div className="row" style={{ gap: 4 }}>{(it.platforms_posted_on ?? []).map((p) => <span key={p} className="pill">{p}</span>)}</div></td>
          <td className="small muted">{it.remarks ?? "—"}</td>
          <td className="small" onClick={(e) => e.stopPropagation()}>{it.post_links?.link ? <a href={it.post_links.link} target="_blank" rel="noreferrer">Open</a> : "—"}</td>
        </tr>)}
        {!bucketItems.length && <tr><td colSpan={6}><div className="empty">No MK content bucket rows yet.</div></td></tr>}
      </tbody></table>
    </div>}

    {view === "production" && <div className="card" style={{ padding: 0, overflow: "auto" }}>
      <table className="list-table small"><thead><tr>
        <th>Date</th><th>Objective</th><th>Content Type</th><th>Topic</th><th>Design Brief</th><th>Drive Link</th><th>Approval</th><th>Facebook</th><th>Instagram</th><th>LinkedIn</th><th>Email / WA / Newsletter</th>
      </tr></thead><tbody>
        {productionItems.map((it) => <tr key={it.id} className="click" onClick={() => setEditing(it)}>
          <td>{it.post_date ?? "—"}</td><td>{it.objective ?? "—"}</td><td>{it.content_type ?? "—"}</td><td><b>{it.topic ?? "—"}</b></td>
          <td>{it.design_brief ?? "—"}</td>
          <td onClick={(e) => e.stopPropagation()}>{it.drive_link ? <a href={it.drive_link} target="_blank" rel="noreferrer">Drive</a> : "—"}</td>
          <td><span className="pill">{it.approval_status ?? it.status}</span></td>
          <td>{it.facebook_status ?? "—"}</td><td>{it.instagram_status ?? "—"}</td><td>{it.linkedin_status ?? "—"}</td>
          <td>{[it.email_note && `Email: ${it.email_note}`, it.whatsapp_note && `WA: ${it.whatsapp_note}`, it.newsletter_note && `NL: ${it.newsletter_note}`].filter(Boolean).join(" · ") || "—"}</td>
        </tr>)}
        {!productionItems.length && <tr><td colSpan={11}><div className="empty">No production rows yet.</div></td></tr>}
      </tbody></table>
    </div>}

    {view === "banks" && <IdeaBanksView banks={data?.idea_banks ?? []} guides={data?.type_guides ?? []} reload={reload} />}

    {view === "archive" && <div className="card stack">
      <div className="notice">Read-only archive from <b>Previous Content calendar (NEED TO DELETE)</b>. Preserved for reference; not editable.</div>
      <div style={{ overflow: "auto" }}><table className="list-table small"><thead><tr><th>Date</th><th>Content Type</th><th>Topic / Context</th><th>Status</th><th>Remarks</th></tr></thead><tbody>
        {(data?.archive ?? []).map((it) => <tr key={it.id} className="click" onClick={() => setEditing(it)}>
          <td>{it.post_date ?? "—"}</td><td>{it.content_type ?? "—"}</td><td>{it.topic || it.brief_context || "—"}</td><td><span className="pill">{it.status}</span></td><td>{it.remarks ?? "—"}</td>
        </tr>)}
        {!(data?.archive ?? []).length && <tr><td colSpan={5}><div className="empty">No archived rows imported yet.</div></td></tr>}
      </tbody></table></div>
    </div>}

    {editing && <CalendarItemModal item={editing} guides={data?.type_guides ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
  </div>;
}

function CalendarItemModal({ item, guides, onClose, onSaved }: { item: Partial<CalItem>; guides: TypeGuide[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<Partial<CalItem>>({ ...item, platforms_posted_on: item.platforms_posted_on ?? [], post_links: item.post_links ?? {} });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();
  const [draftMsg, setDraftMsg] = useState<string>();
  const readOnly = Boolean(item.is_archive);
  const guide = guides.find((g) => g.content_type.toLowerCase() === (f.content_type ?? "").trim().toLowerCase());

  const save = async () => {
    setBusy(true); setErr(undefined);
    try {
      if (f.id) await api("social/calendar/" + f.id, { method: "PATCH", body: f });
      else await api("social/calendar", { body: f });
      onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  const makeDraft = async () => {
    if (!f.id) return;
    setBusy(true); setErr(undefined);
    try {
      const r = await api<{ post_id: string }>(`social/calendar/${f.id}/draft`, { body: {} });
      setDraftMsg(`Saved as Buffer draft (${r.post_id.slice(0, 8)}…). Not published.`);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return <div className="modal-back" onClick={onClose}><div className="modal" style={{ maxWidth: 760 }} onClick={(e) => e.stopPropagation()}>
    <div className="row between"><h2 style={{ margin: 0 }}>{readOnly ? "Archived post (read-only)" : f.id ? "Edit calendar item" : "New calendar item"}</h2>
      <button className="btn btn-sm btn-ghost" onClick={onClose}><Icon name="x" size={14} /></button></div>
    <div className="grid-2" style={{ marginTop: 10 }}>
      <label className="field">Date<input type="date" disabled={readOnly} value={f.post_date ?? ""} onChange={(e) => setF({ ...f, post_date: e.target.value })} /></label>
      <label className="field">Status<select disabled={readOnly} value={f.status ?? "Idea"} onChange={(e) => setF({ ...f, status: e.target.value })}>
        {CAL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
      </select></label>
      <label className="field">Content Type<input list="mm-ct-list" disabled={readOnly} value={f.content_type ?? ""} onChange={(e) => setF({ ...f, content_type: e.target.value })} />
        <datalist id="mm-ct-list">{guides.map((g) => <option key={g.id} value={g.content_type} />)}</datalist></label>
      <label className="field">Objective<input disabled={readOnly} value={f.objective ?? ""} onChange={(e) => setF({ ...f, objective: e.target.value })} /></label>
    </div>
    {guide && <div className="notice" style={{ marginTop: 8 }}>
      <b>Content Type Guide · {guide.content_type}</b>
      <div className="small">
        {guide.required_fields && <div><b>Required fields:</b> {guide.required_fields}</div>}
        {guide.caption_tips && <div><b>Caption tips:</b> {guide.caption_tips}</div>}
        {guide.design_notes && <div><b>Design notes:</b> {guide.design_notes}</div>}
      </div>
    </div>}
    <label className="field">Topic<input disabled={readOnly} value={f.topic ?? ""} onChange={(e) => setF({ ...f, topic: e.target.value })} /></label>
    <label className="field">Brief Content Context<textarea className="input" rows={3} disabled={readOnly} value={f.brief_context ?? ""} onChange={(e) => setF({ ...f, brief_context: e.target.value })} /></label>
    <div className="grid-2">
      <label className="field">Design Brief<textarea className="input" rows={2} disabled={readOnly} value={f.design_brief ?? ""} onChange={(e) => setF({ ...f, design_brief: e.target.value })} /></label>
      <label className="field">Platforms (comma-separated)<input disabled={readOnly} value={(f.platforms_posted_on ?? []).join(", ")} onChange={(e) => setF({ ...f, platforms_posted_on: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} /></label>
      <label className="field">Drive Link<input disabled={readOnly} value={f.drive_link ?? ""} onChange={(e) => setF({ ...f, drive_link: e.target.value })} /></label>
      <label className="field">Approval Status<input disabled={readOnly} value={f.approval_status ?? ""} onChange={(e) => setF({ ...f, approval_status: e.target.value })} /></label>
      <label className="field">Facebook<input disabled={readOnly} value={f.facebook_status ?? ""} onChange={(e) => setF({ ...f, facebook_status: e.target.value })} /></label>
      <label className="field">Instagram<input disabled={readOnly} value={f.instagram_status ?? ""} onChange={(e) => setF({ ...f, instagram_status: e.target.value })} /></label>
      <label className="field">LinkedIn<input disabled={readOnly} value={f.linkedin_status ?? ""} onChange={(e) => setF({ ...f, linkedin_status: e.target.value })} /></label>
      <label className="field">Post Link<input disabled={readOnly} value={f.post_links?.link ?? ""} onChange={(e) => setF({ ...f, post_links: { ...(f.post_links ?? {}), link: e.target.value } })} /></label>
      <label className="field">Email<input disabled={readOnly} value={f.email_note ?? ""} onChange={(e) => setF({ ...f, email_note: e.target.value })} /></label>
      <label className="field">WhatsApp<input disabled={readOnly} value={f.whatsapp_note ?? ""} onChange={(e) => setF({ ...f, whatsapp_note: e.target.value })} /></label>
      <label className="field">Newsletter<input disabled={readOnly} value={f.newsletter_note ?? ""} onChange={(e) => setF({ ...f, newsletter_note: e.target.value })} /></label>
      <label className="field">Remarks<input disabled={readOnly} value={f.remarks ?? ""} onChange={(e) => setF({ ...f, remarks: e.target.value })} /></label>
    </div>
    {draftMsg && <div className="notice green">{draftMsg}</div>}
    {err && <div className="notice red">{err}</div>}
    <div className="row" style={{ justifyContent: "flex-end", marginTop: 10 }}>
      {!readOnly && f.id && <button className="btn" disabled={busy} onClick={makeDraft}>Create Buffer draft</button>}
      <button className="btn" onClick={onClose}>Close</button>
      {!readOnly && <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button>}
    </div>
  </div></div>;
}

function IdeaBanksView({ banks, guides, reload }: { banks: IdeaBank[]; guides: TypeGuide[]; reload: () => void }) {
  const [tab, setTab] = useState<"reel_video" | "hook_steps" | "carousel_ideas" | "guide">("reel_video");
  const [title, setTitle] = useState(""); const [content, setContent] = useState(""); const [notes, setNotes] = useState("");
  const addBank = async () => {
    if (tab === "guide") {
      await api("social/type-guides", { body: { content_type: title, required_fields: content, caption_tips: notes } });
    } else {
      await api("social/idea-banks", { body: { bank: tab, title, content, notes } });
    }
    setTitle(""); setContent(""); setNotes(""); reload();
  };
  const filtered = banks.filter((b) => b.bank === tab);
  return <div className="card stack">
    <div className="tabs">
      <button className={tab === "reel_video" ? "on" : ""} onClick={() => setTab("reel_video")}>Reel / Video Content</button>
      <button className={tab === "hook_steps" ? "on" : ""} onClick={() => setTab("hook_steps")}>Hook steps</button>
      <button className={tab === "carousel_ideas" ? "on" : ""} onClick={() => setTab("carousel_ideas")}>Carousel Ideas</button>
      <button className={tab === "guide" ? "on" : ""} onClick={() => setTab("guide")}>Content Type Guide</button>
    </div>
    <div className="row" style={{ gap: 8 }}>
      <input className="input" style={{ flex: 1 }} placeholder={tab === "guide" ? "Content type name" : "Title / hook"} value={title} onChange={(e) => setTitle(e.target.value)} />
      <input className="input" style={{ flex: 2 }} placeholder={tab === "guide" ? "Required fields" : "Content / script"} value={content} onChange={(e) => setContent(e.target.value)} />
      <input className="input" style={{ flex: 1 }} placeholder={tab === "guide" ? "Caption tips" : "Notes"} value={notes} onChange={(e) => setNotes(e.target.value)} />
      <button className="btn btn-sm btn-primary" disabled={!title} onClick={addBank}>Add</button>
    </div>
    {tab !== "guide" ? <table className="list-table small"><thead><tr><th>Title</th><th>Content</th><th>Notes</th><th>Status</th></tr></thead><tbody>
      {filtered.map((b) => <tr key={b.id}>
        <td><b>{b.title ?? "—"}</b></td><td>{b.content ?? "—"}</td><td>{b.notes ?? "—"}</td>
        <td><input className="input" style={{ width: 110 }} defaultValue={b.status ?? "Idea"} onBlur={(e) => e.target.value !== b.status && api(`social/idea-banks/${b.id}`, { method: "PATCH", body: { status: e.target.value } }).then(reload)} /></td>
      </tr>)}
      {!filtered.length && <tr><td colSpan={4}><div className="empty">No items in this bank yet.</div></td></tr>}
    </tbody></table> : <table className="list-table small"><thead><tr><th>Content Type</th><th>Required Fields</th><th>Caption Tips</th><th>Design Notes</th></tr></thead><tbody>
      {guides.map((g) => <tr key={g.id}>
        <td><b>{g.content_type}</b></td>
        <td><input className="input" defaultValue={g.required_fields ?? ""} onBlur={(e) => api(`social/type-guides/${g.id}`, { method: "PATCH", body: { required_fields: e.target.value } }).then(reload)} /></td>
        <td><input className="input" defaultValue={g.caption_tips ?? ""} onBlur={(e) => api(`social/type-guides/${g.id}`, { method: "PATCH", body: { caption_tips: e.target.value } }).then(reload)} /></td>
        <td><input className="input" defaultValue={g.design_notes ?? ""} onBlur={(e) => api(`social/type-guides/${g.id}`, { method: "PATCH", body: { design_notes: e.target.value } }).then(reload)} /></td>
      </tr>)}
      {!guides.length && <tr><td colSpan={4}><div className="empty">No Content Type Guide rows yet.</div></td></tr>}
    </tbody></table>}
  </div>;
}

const WA_STYLE = (status: string, removed: boolean, adminOnly: boolean): { bg: string; bd: string; fg: string } => {
  const s = status.trim().toLowerCase();
  if (removed || s.includes("removed")) return { bg: "#F2F2F2", bd: "#D4D4D4", fg: "#777" };
  if (s === "done" || s.includes("done")) return { bg: "#E6F2EC", bd: "#94C9AD", fg: "#145A38" };
  if (s.includes("missed")) return { bg: "#FCE8E6", bd: "#EA9999", fg: "#A51D24" };
  if (adminOnly || s.includes("admin")) return { bg: "#FDF6DC", bd: "#E8C96B", fg: "#785700" };
  if (s === "na" || s === "n/a") return { bg: "#F4F1E8", bd: "#DDD6C5", fg: "#6B675C" };
  if (s) return { bg: "#EBF3FE", bd: "#9CC0F6", fg: "#184E9E" };
  return { bg: "#fff", bd: "#ECE5D3", fg: "#8A8476" };
};

type WaCol = { label: string; date: string | null; isToday: boolean; isOlder: boolean };
type WaCellRef = { group_id: string; week_label: string; week_date: string | null };

const DAY_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Same label format the sheet import uses ("21 Dec 2026"), so a day's mark and a sheet column for that date share one cell. */
export function waDayLabel(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${DAY_MONTHS[(m ?? 1) - 1]} ${y}`;
}
function waDayHead(iso: string) {
  const d = new Date(iso + "T00:00:00Z");
  return {
    dow: d.toLocaleDateString("en-IN", { weekday: "short", timeZone: "UTC" }),
    dm: d.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }),
  };
}
const waMarkedOn = (ts: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).format(new Date(ts));
const WA_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "—" },
  { value: "DONE", label: "DONE" },
  { value: "Missed", label: "Missed" },
  { value: "NA", label: "NA" },
  { value: "only admins can send", label: "Only admins" },
  { value: "removed", label: "Removed" },
  ...["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => ({ value: d, label: d })),
];
const waLabelOf = (v: string) => WA_OPTIONS.find((o) => o.value.toLowerCase() === v.trim().toLowerCase())?.label ?? v;
/** The dropdown value for a stored mark: a known option when it matches (ignoring case and spaces), else the mark itself. */
const waValueOf = (v: string) => WA_OPTIONS.find((o) => o.value.toLowerCase() === v.trim().toLowerCase())?.value ?? v;

const WA_DOW = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const WA_DOW_FULL: Record<string, string> = { sun: "sunday", mon: "monday", tue: "tuesday", wed: "wednesday", thu: "thursday", fri: "friday", sat: "saturday" };
const WA_DOW_NAME: Record<string, string> = { sun: "Sunday", mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday" };
function waDow(iso: string) { return WA_DOW[new Date(iso + "T00:00:00Z").getUTCDay()]; }
// The next date, today or later, that falls on this weekday.
function waNextDate(from: string, dow: string) { for (let i = 0; i < 7; i++) { const d = addDays(from, i); if (waDow(d) === dow) return d; } return from; }
// Week of the month as the tracker counts it: days 1-7 are week 1, and day 22 onward is week 4.
function waWeekOfMonth(iso: string) { return Math.min(4, Math.ceil(Number(iso.slice(8, 10)) / 7)); }
// The weekdays a pattern cell names, like "Mon", "Monday" or "Mon/Thu". "NA" and blanks name none.
export function waCellDays(v: string | null | undefined) {
  const out = new Set<string>();
  for (const t of (v ?? "").toLowerCase().split(/[^a-z]+/)) {
    const k = t.slice(0, 3);
    if (t.length >= 3 && WA_DOW_FULL[k]?.startsWith(t)) out.add(k);
  }
  return out;
}
// Does this group post on that weekday? With a week number, only that week of the month counts.
export function waPostsOn(g: Pick<WaGroup, "week1_day" | "week2_day" | "week3_day" | "week4_day">, dow: string, week: number | null) {
  const cells = [g.week1_day, g.week2_day, g.week3_day, g.week4_day];
  return week ? waCellDays(cells[week - 1]).has(dow) : cells.some((c) => waCellDays(c).has(dow));
}

export function WhatsAppGroupsTab() {
  const { data, error, reload } = useApi<WaData>("social/whatsapp-groups");
  const [filter, setFilter] = useState("");
  // Day filter: pick a weekday to see only the groups whose pattern says to post that day.
  const [dayFilter, setDayFilter] = useState(""); // "" for all days, "today", or mon to sun
  const [dayWeeks, setDayWeeks] = useState<"this" | "any">("this");
  const [selected, setSelected] = useState<{ group: WaGroup; week?: WaWeek } | null>(null);
  const [newGroup, setNewGroup] = useState(false);
  const [mlDue, setMlDue] = useState<{ current_week: string; due_groups: { id: string; name: string; expected_day: string; rules: string | null; latest_status: string }[]; missed_groups: { id: string; name: string; missed_weeks: string[]; rules: string | null }[]; note: string } | null>(null);
  const [msg, setMsg] = useState<string>();
  const [busy, setBusy] = useState(false);

  // Newest first: today (IST) next to Pattern / Rules, then yesterday and older. A new day appears by itself.
  const [today, setToday] = useState(todayIso);
  const [days, setDays] = useState(30);
  const [showOlder, setShowOlder] = useState(true);
  useEffect(() => {
    const t = setInterval(() => { const now = todayIso(); setToday((prev) => (prev === now ? prev : now)); }, 30_000);
    return () => clearInterval(t);
  }, []);

  // Marks saved but not yet reloaded, so a dropdown shows the new mark at once.
  const [pending, setPending] = useState<Map<string, string>>(new Map());

  // Bulk marking
  const [sel, setSel] = useState<Map<string, WaCellRef>>(new Map());
  const [selectMode, setSelectMode] = useState(false);
  const [anchor, setAnchor] = useState<{ r: number; c: number } | null>(null);
  const [undo, setUndo] = useState<{ status: string; cells: WaCellRef[] }[] | null>(null);
  const drag = useRef<{ start: { r: number; c: number }; base: Map<string, WaCellRef>; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);

  const weekCols = useMemo<WaCol[]>(() => {
    const cols: WaCol[] = [];
    const seen = new Set<string>();
    for (let i = 0; i < days; i++) {
      const date = addDays(today, -i);
      const label = waDayLabel(date);
      cols.push({ label, date, isToday: i === 0, isOlder: false }); seen.add(label);
    }
    if (showOlder) {
      const oldest = addDays(today, -(days - 1));
      const older = new Map<string, string | null>();
      for (const w of data?.weeks ?? []) {
        if (seen.has(w.week_label)) continue;
        if (w.week_date && w.week_date >= oldest) continue; // a later date than the window: not shown
        if (!older.has(w.week_label)) older.set(w.week_label, w.week_date);
      }
      for (const [label, date] of [...older.entries()].sort((a, b) => (b[1] ?? b[0]).localeCompare(a[1] ?? a[0]))) cols.push({ label, date, isToday: false, isOlder: true });
    }
    return cols;
  }, [data?.weeks, today, days, showOlder]);

  const weekMap = useMemo(() => {
    const m = new Map<string, WaWeek>();
    for (const w of data?.weeks ?? []) m.set(`${w.group_id}|${w.week_label}`, w);
    return m;
  }, [data?.weeks]);

  const dayTarget = useMemo(() => {
    if (!dayFilter) return null;
    const dow = dayFilter === "today" ? waDow(today) : dayFilter;
    const date = waNextDate(today, dow);
    return { dow, date, week: dayWeeks === "this" ? waWeekOfMonth(date) : null };
  }, [dayFilter, dayWeeks, today]);
  const groups = useMemo(() => (data?.groups ?? []).filter((g) => !filter || g.name.toLowerCase().includes(filter.toLowerCase()) || (g.rules ?? "").toLowerCase().includes(filter.toLowerCase())).filter((g) => !dayTarget || (!g.is_removed && waPostsOn(g, dayTarget.dow, dayTarget.week))), [data?.groups, filter, dayTarget]);

  const keyOf = (gid: string, label: string) => `${gid}|${label}`;
  const refOf = (g: WaGroup, wc: WaCol): WaCellRef => ({ group_id: g.id, week_label: wc.label, week_date: wc.date });
  const statusOf = (k: string) => pending.get(k) ?? weekMap.get(k)?.status ?? "";
  const rect = (a: { r: number; c: number }, b: { r: number; c: number }, base?: Map<string, WaCellRef>) => {
    const next = new Map(base ?? []);
    for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) {
      const g = groups[r]; if (!g) continue;
      for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) {
        const wc = weekCols[c]; if (!wc) continue;
        next.set(keyOf(g.id, wc.label), refOf(g, wc));
      }
    }
    return next;
  };
  const toggleMany = (refs: WaCellRef[]) => setSel((prev) => {
    const next = new Map(prev);
    const all = refs.every((x) => next.has(keyOf(x.group_id, x.week_label)));
    for (const x of refs) { const k = keyOf(x.group_id, x.week_label); if (all) next.delete(k); else next.set(k, x); }
    return next;
  });
  const selectRow = (r: number) => { const g = groups[r]; if (g) { setSelectMode(true); toggleMany(weekCols.map((wc) => refOf(g, wc))); } };
  const selectCol = (c: number) => { const wc = weekCols[c]; if (wc) { setSelectMode(true); toggleMany(groups.map((g) => refOf(g, wc))); } };
  const clearSel = () => { setSel(new Map()); setAnchor(null); };

  useEffect(() => {
    const up = () => setDragging(false);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setSel(new Map()); setAnchor(null); } };
    window.addEventListener("mouseup", up); window.addEventListener("keydown", key);
    return () => { window.removeEventListener("mouseup", up); window.removeEventListener("keydown", key); };
  }, []);
  // A new day changes the columns, so drop a selection that no longer lines up.
  useEffect(() => { setSel(new Map()); setAnchor(null); }, [today, days, showOlder, filter, dayTarget]);
  // Once fresh data has arrived, the saved marks no longer need holding.
  useEffect(() => { setPending(new Map()); }, [data?.weeks]);

  const onCellMouseDown = (e: RMouseEvent, r: number, c: number) => {
    if (e.button !== 0 || e.shiftKey) return;
    drag.current = { start: { r, c }, base: e.ctrlKey || e.metaKey ? new Map(sel) : new Map(), moved: false };
  };
  const onCellMouseEnter = (e: RMouseEvent, r: number, c: number) => {
    const d = drag.current; if (!d || !(e.buttons & 1)) return;
    if (!d.moved && d.start.r === r && d.start.c === c) return;
    d.moved = true; setDragging(true);
    setSel(rect(d.start, { r, c }, d.base)); setAnchor(d.start);
  };
  const onCellClick = (e: RMouseEvent, g: WaGroup, wc: WaCol, r: number, c: number) => {
    if (drag.current?.moved) { drag.current = null; return; }
    drag.current = null;
    if (e.shiftKey && anchor) { setSel(rect(anchor, { r, c }, e.ctrlKey || e.metaKey ? sel : undefined)); return; }
    toggleMany([refOf(g, wc)]); setAnchor({ r, c });
  };

  const selCells = [...sel.values()];
  const alreadyMarked = selCells.filter((x) => statusOf(keyOf(x.group_id, x.week_label)) !== "").length;

  const postMarks = (status: string, cells: WaCellRef[]) => api<{ updated: number }>("social/whatsapp-groups/marks", { body: { status, cells } });
  const markCells = async (status: string, cells: WaCellRef[], quiet = false) => {
    if (!cells.length) return;
    setBusy(true); if (!quiet) setMsg(undefined);
    const before = new Map<string, WaCellRef[]>();
    for (const x of cells) {
      const prev = statusOf(keyOf(x.group_id, x.week_label));
      if (prev === status) continue;
      before.set(prev, [...(before.get(prev) ?? []), x]);
    }
    setPending((p) => { const n = new Map(p); for (const x of cells) n.set(keyOf(x.group_id, x.week_label), status); return n; });
    try {
      const r = await postMarks(status, cells);
      setUndo([...before.entries()].map(([s, c]) => ({ status: s, cells: c })));
      if (!quiet) setMsg(status ? `Marked ${r.updated} cell${r.updated === 1 ? "" : "s"} as ${waLabelOf(status)}.` : `Cleared ${r.updated} cell${r.updated === 1 ? "" : "s"}.`);
      reload();
    } catch (e) {
      setPending((p) => { const n = new Map(p); for (const x of cells) n.delete(keyOf(x.group_id, x.week_label)); return n; });
      setMsg((e as Error).message);
    } finally { setBusy(false); }
  };
  const applyBulk = async (status: string) => { await markCells(status, selCells); clearSel(); setSelectMode(false); };
  const runUndo = async () => {
    if (!undo) return;
    setBusy(true);
    try { for (const u of undo) if (u.cells.length) await postMarks(u.status, u.cells); setUndo(null); setMsg("Undone. The cells are back to what they were."); reload(); }
    catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };

  const refreshSheet = async () => {
    setBusy(true); setMsg(undefined);
    try {
      const r = await api<{ groups: number; weeks: number }>("social/whatsapp-groups/refresh", { body: {} });
      setMsg(`Refreshed ${r.groups} WhatsApp groups (${r.weeks} week cells).`);
      reload();
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };

  const uploadXlsx = async (file: File) => {
    setBusy(true); setMsg(undefined);
    try {
      const file_base64 = await fileToBase64(file);
      const r = await api<{ groups: number; weeks: number }>("social/whatsapp-groups/refresh", { body: { file_base64 } });
      setMsg(`Imported ${r.groups} WhatsApp groups (${r.weeks} week cells) from ${file.name}.`);
      reload();
    } catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };

  const checkDue = async () => {
    setBusy(true);
    try { setMlDue(await api("social/ml/whatsapp-due", { body: {} })); }
    catch (e) { setMsg((e as Error).message); } finally { setBusy(false); }
  };

  const thBase: CSSProperties = { padding: "8px 8px", textAlign: "left", borderBottom: "1px solid var(--mm-line)", borderRight: "1px solid var(--mm-line)", whiteSpace: "nowrap", fontSize: 12 };

  return <div className="stack">
    <div className="card" style={{ padding: "12px 16px" }}>
      <div className="row between" style={{ gap: 10, flexWrap: "wrap" }}>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <input className="input" style={{ width: 240 }} placeholder="Filter groups or rules…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          <select className="input" style={{ width: "auto" }} value={dayFilter} onChange={(e) => setDayFilter(e.target.value)} aria-label="Posting day">
            <option value="">All days</option>
            <option value="today">Today ({WA_DOW_NAME[waDow(today)]})</option>
            {["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => <option key={d} value={d}>{WA_DOW_NAME[d]}</option>)}
          </select>
          {dayFilter && <select className="input" style={{ width: "auto" }} value={dayWeeks} onChange={(e) => setDayWeeks(e.target.value as "this" | "any")} aria-label="Which weeks">
            <option value="this">Due that week only</option>
            <option value="any">Any week of the month</option>
          </select>}
          <select className="input" style={{ width: "auto" }} value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Days to show">
            <option value={7}>Last 7 days</option><option value={14}>Last 14 days</option><option value={30}>Last 30 days</option><option value={60}>Last 60 days</option><option value={90}>Last 90 days</option>
          </select>
          <label className="row small" style={{ gap: 4 }}><input type="checkbox" checked={showOlder} onChange={(e) => setShowOlder(e.target.checked)} /> Show older weeks</label>
          <span className="small muted">{groups.length} groups{dayTarget ? ` posting on ${WA_DOW_NAME[dayTarget.dow]}${dayTarget.week ? ` ${waDayHead(dayTarget.date).dm} (week ${dayTarget.week} of the month)` : ", any week"}` : ""} · today is {waDayHead(today).dow}, {waDayHead(today).dm}</span>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <button className={"btn btn-sm" + (selectMode ? " btn-primary" : "")} onClick={() => { if (selectMode) clearSel(); setSelectMode(!selectMode); }}>{selectMode ? "Done picking" : "Pick cells to bulk mark"}</button>
          <button className="btn btn-sm" disabled={busy} onClick={checkDue}>✨ Due this week & Missed</button>
          <button className="btn btn-sm" disabled={busy} onClick={refreshSheet}>{busy ? "Working…" : "Refresh from sheet"}</button>
          <label className="btn btn-sm" style={{ cursor: "pointer" }}>Upload .xlsx<input type="file" accept=".xlsx" hidden onChange={(e) => e.target.files?.[0] && void uploadXlsx(e.target.files[0])} /></label>
          <button className="btn btn-sm btn-primary" onClick={() => setNewGroup(true)}><Icon name="plus" size={13} /> New group</button>
        </div>
      </div>
      {data?.sync?.at && <div className="small muted" style={{ marginTop: 6 }}>Last sheet sync: {ist(data.sync.at)} · {data.sync.groups ?? 0} groups · Marketing Manager is the source of truth (never writes back to Google Sheets).</div>}
    </div>

    {msg && <div className="notice">{msg} {undo && undo.length > 0 && <button className="link-button" disabled={busy} onClick={() => void runUndo()}>Undo</button>} <button className="link-button" onClick={() => { setMsg(undefined); setUndo(null); }}>dismiss</button></div>}
    {error && <div className="notice red">{error}</div>}

    {mlDue && <div className="card stack">
      <div className="row between"><h3 style={{ margin: 0 }}>WhatsApp Posting Suggestions · {mlDue.current_week}</h3><button className="btn btn-sm btn-ghost" onClick={() => setMlDue(null)}>Close</button></div>
      <div className="small muted">{mlDue.note}</div>
      <div className="grid-2">
        <div>
          <div className="section-h">Due this week ({mlDue.due_groups.length})</div>
          {mlDue.due_groups.map((d) => <div key={d.id} className="small" style={{ padding: "4px 0", borderBottom: "1px solid var(--mm-line)" }}>
            <b>{d.name}</b> · <span className="pill">{d.expected_day}</span> {d.rules && <span className="muted">({d.rules})</span>}
          </div>)}
          {!mlDue.due_groups.length && <div className="empty">No active groups due.</div>}
        </div>
        <div>
          <div className="section-h">Flagged Missed ({mlDue.missed_groups.length})</div>
          {mlDue.missed_groups.map((m) => <div key={m.id} className="small" style={{ padding: "4px 0", borderBottom: "1px solid var(--mm-line)" }}>
            <b>{m.name}</b> · <span className="pill pill-red">Missed: {m.missed_weeks.join(", ")}</span>
          </div>)}
          {!mlDue.missed_groups.length && <div className="empty">No groups marked Missed.</div>}
        </div>
      </div>
    </div>}

    <div className="card stack" style={{ padding: 14 }}>
      <div className="row between" style={{ gap: 6, flexWrap: "wrap" }}>
        <div className="small muted">{selectMode ? "Tap or drag across cells to pick them (Shift-click for a range). Tap a date to pick its column, or a group's ☐ for its row. Then choose a mark below." : "Choose a mark from a cell's dropdown to save it. To mark many at once, tap “Pick cells to bulk mark”, a date, or a group's ☐."}</div>
        <div className="row" style={{ gap: 6 }}>
          {[["DONE", "#E6F2EC", "#94C9AD", "#145A38"], ["Weekday", "#EBF3FE", "#9CC0F6", "#184E9E"], ["Missed", "#FCE8E6", "#EA9999", "#A51D24"], ["Only admins", "#FDF6DC", "#E8C96B", "#785700"], ["NA", "#F4F1E8", "#DDD6C5", "#6B675C"], ["Removed", "#F2F2F2", "#D4D4D4", "#777"]].map(([l, bg, bd, fg]) =>
            <span key={l} className="pill" style={{ background: bg, border: `1px solid ${bd}`, color: fg, fontSize: 11 }}>{l}</span>)}
        </div>
      </div>
      <div style={{ overflowX: "auto", border: "1px solid var(--mm-line)", borderRadius: 12, userSelect: dragging ? "none" : undefined }}>
        <table style={{ width: "100%", borderCollapse: "collapse", minWidth: 900 }}>
          <thead>
            <tr style={{ background: "#FAF8F3" }}>
              <th style={{ ...thBase, width: 260, padding: "10px 12px", position: "sticky", left: 0, background: "#FAF8F3", zIndex: 2, fontSize: undefined }}>WhatsApp Group</th>
              <th style={{ ...thBase, width: 130, padding: "10px 8px", fontSize: undefined }}>Pattern / Rules</th>
              {weekCols.map((wc, c) => {
                const h = wc.date ? waDayHead(wc.date) : null;
                const colAll = groups.length > 0 && groups.every((g) => sel.has(keyOf(g.id, wc.label)));
                return <th key={wc.label} title="Click to pick this whole column for bulk marking" onClick={() => selectCol(c)} style={{
                  ...thBase, cursor: "pointer",
                  background: colAll ? "#DCE9FD" : wc.isToday ? "#E6F2EC" : wc.isOlder ? "#F4F2EC" : "#FAF8F3",
                  borderBottom: wc.isToday ? "2px solid #145A38" : thBase.borderBottom,
                  color: wc.isOlder ? "#8A8476" : undefined,
                }}>
                  {!h ? wc.label : <div style={{ lineHeight: 1.2 }}>
                    <div style={{ fontSize: 10.5, fontWeight: 500, color: "#6B675C" }}>{h.dow}{wc.isToday ? " · Today" : wc.isOlder ? " · week of" : ""}</div>
                    <div style={{ fontWeight: 700, color: wc.isToday ? "#145A38" : undefined }}>{h.dm}{wc.isOlder ? ` ${wc.date!.slice(0, 4)}` : ""}</div>
                  </div>}
                </th>;
              })}
            </tr>
          </thead>
          <tbody>
            {groups.map((g, r) => {
              const rowAll = weekCols.length > 0 && weekCols.every((wc) => sel.has(keyOf(g.id, wc.label)));
              return <tr key={g.id}>
                <td className="click" onClick={() => setSelected({ group: g })} style={{ padding: "8px 12px", borderBottom: "1px solid var(--mm-line)", borderRight: "1px solid var(--mm-line)", position: "sticky", left: 0, background: "#fff", zIndex: 1 }}>
                  <div className="row" style={{ gap: 6, alignItems: "flex-start" }}>
                    <button type="button" title="Pick this whole row for bulk marking" aria-label={`Pick all dates for ${g.name}`} onClick={(e) => { e.stopPropagation(); selectRow(r); }} style={{
                      flex: "0 0 auto", width: 18, height: 18, marginTop: 1, borderRadius: 4, padding: 0, cursor: "pointer",
                      border: `1.5px solid ${rowAll ? "#184E9E" : "#C9C1AE"}`, background: rowAll ? "#184E9E" : "#fff", color: "#fff", fontSize: 11, lineHeight: "14px",
                    }}>{rowAll ? "✓" : ""}</button>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13 }}>{g.serial_no ? `${g.serial_no}. ` : ""}{g.name}</div>
                      <div className="row" style={{ gap: 4, marginTop: 2 }}>
                        {g.admin_only && <span className="pill pill-amber" style={{ fontSize: 10 }}>Only admins</span>}
                        {g.is_removed && <span className="pill" style={{ fontSize: 10 }}>Removed</span>}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="small muted" style={{ padding: "8px", borderBottom: "1px solid var(--mm-line)", borderRight: "1px solid var(--mm-line)" }}>
                  {[g.week1_day, g.week2_day, g.week3_day, g.week4_day].filter(Boolean).join("/") || "—"}
                  {g.rules ? <div style={{ color: "#785700" }}>{g.rules}</div> : null}
                </td>
                {weekCols.map((wc, c) => {
                  const k = keyOf(g.id, wc.label);
                  const cell = weekMap.get(k);
                  const status = statusOf(k);
                  const st = WA_STYLE(status, g.is_removed, g.admin_only && !status);
                  const on = sel.has(k);
                  const value = waValueOf(status);
                  const markedAt = !pending.has(k) && cell?.marked_at && status.trim().toLowerCase() === "done" ? waMarkedOn(cell.marked_at) : null;
                  return <td key={wc.label} style={{ padding: 5, borderBottom: "1px solid var(--mm-line)", borderRight: "1px solid var(--mm-line)", background: wc.isToday ? "#F6FBF8" : undefined, verticalAlign: "top" }}>
                    {selectMode
                      ? <button type="button" aria-pressed={on}
                          onMouseDown={(e) => onCellMouseDown(e, r, c)} onMouseEnter={(e) => onCellMouseEnter(e, r, c)} onClick={(e) => onCellClick(e, g, wc, r, c)}
                          style={{
                            width: "100%", minWidth: 84, padding: "5px 6px", borderRadius: 7, border: `1px solid ${on ? "#184E9E" : st.bd}`,
                            background: st.bg, color: st.fg, fontSize: 11.5, fontWeight: 600, cursor: "pointer", textAlign: "center",
                            boxShadow: on ? "0 0 0 2px #184E9E" : undefined,
                          }}>{status ? waLabelOf(status) : "—"}</button>
                      : <select aria-label={`Mark for ${g.name} on ${wc.label}`} value={value} disabled={busy && pending.has(k)}
                          onChange={(e) => void markCells(e.target.value, [refOf(g, wc)], true)}
                          style={{
                            width: "100%", minWidth: 84, padding: "5px 4px", borderRadius: 7, border: `1px solid ${st.bd}`,
                            background: st.bg, color: st.fg, fontSize: 11.5, fontWeight: 600, cursor: "pointer", textAlignLast: "center",
                          }}>
                          {WA_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                          {!WA_OPTIONS.some((o) => o.value === value) && <option value={value}>{status}</option>}
                        </select>}
                    {markedAt && <div style={{ fontSize: 10, color: "#145A38", textAlign: "center", marginTop: 2, whiteSpace: "nowrap" }}>✓ {markedAt}</div>}
                  </td>;
                })}
              </tr>;
            })}
            {!groups.length && <tr><td colSpan={2 + weekCols.length}><div className="empty">No WhatsApp groups imported yet. Click “Refresh from sheet” or upload the exported .xlsx.</div></td></tr>}
          </tbody>
        </table>
      </div>
    </div>

    {sel.size > 0 && <div className="card" style={{ position: "sticky", bottom: 12, zIndex: 5, padding: "10px 14px", boxShadow: "0 6px 24px rgba(0,0,0,.12)", border: "1px solid #9CC0F6" }}>
      <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
        <div className="small"><b>{sel.size} cell{sel.size === 1 ? "" : "s"} picked</b>{alreadyMarked ? <span className="muted"> · {alreadyMarked} already have a mark and will change</span> : null}</div>
        <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
          <select className="input" style={{ width: "auto", height: 32, fontWeight: 600 }} disabled={busy} value="__" onChange={(e) => e.target.value !== "__" && void applyBulk(e.target.value)} aria-label="Mark all picked cells as">
            <option value="__">Mark all picked cells as…</option>
            {WA_OPTIONS.map((o) => <option key={o.value || "clear"} value={o.value}>{o.value ? o.label : "— (clear the mark)"}</option>)}
          </select>
          <button className="btn btn-sm btn-ghost" onClick={clearSel}>Unpick all</button>
        </div>
      </div>
    </div>}

    {selected && <WaDetailModal group={selected.group} week={selected.week} history={(data?.weeks ?? []).filter((w) => w.group_id === selected.group.id)} onClose={() => setSelected(null)} onSaved={() => { setSelected(null); reload(); }} />}
    {newGroup && <WaDetailModal group={{ id: "", serial_no: "", name: "", whatsapp_link: "", week1_day: "", week2_day: "", week3_day: "", week4_day: "", rules: "", is_removed: false, admin_only: false, notes: "" }} history={[]} onClose={() => setNewGroup(false)} onSaved={() => { setNewGroup(false); reload(); }} />}
  </div>;
}

function WaDetailModal({ group, week, history, onClose, onSaved }: { group: WaGroup; week?: WaWeek; history: WaWeek[]; onClose: () => void; onSaved: () => void }) {
  const [g, setG] = useState<WaGroup>(group);
  const [wStatus, setWStatus] = useState(week?.status ?? "");
  const [wNotes, setWNotes] = useState(week?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string>();

  const save = async () => {
    setBusy(true); setErr(undefined);
    try {
      // Only save the group when its details changed, so marking one cell needs no group edit.
      if (g.id) { if (JSON.stringify(g) !== JSON.stringify(group)) await api(`social/whatsapp-groups/${g.id}`, { method: "PATCH", body: g }); }
      else await api("social/whatsapp-groups", { body: g });
      if (g.id && week) {
        await api(`social/whatsapp-groups/${g.id}/week`, { method: "PATCH", body: { week_label: week.week_label, week_date: week.week_date, status: wStatus, notes: wNotes } });
      }
      onSaved();
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return <div className="modal-back" onClick={onClose}><div className="modal" style={{ maxWidth: 680 }} onClick={(e) => e.stopPropagation()}>
    <div className="row between"><h2 style={{ margin: 0 }}>{g.id ? g.name : "New WhatsApp group"}</h2>
      <button className="btn btn-sm btn-ghost" onClick={onClose}><Icon name="x" size={14} /></button></div>
    {g.whatsapp_link && <div className="small" style={{ marginTop: 4 }}><a href={g.whatsapp_link} target="_blank" rel="noreferrer">{g.whatsapp_link}</a></div>}
    {week && <div className="notice" style={{ marginTop: 10 }}>
      <b>Week: {week.week_label}</b>
      <div className="grid-2" style={{ marginTop: 6 }}>
        <label className="field">Status<input list="mm-wa-st" value={wStatus} onChange={(e) => setWStatus(e.target.value)} />
          <datalist id="mm-wa-st">{["DONE", "Missed", "NA", "only admins can send", "removed", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((x) => <option key={x} value={x} />)}</datalist></label>
        <label className="field">Week notes<input value={wNotes} onChange={(e) => setWNotes(e.target.value)} /></label>
      </div>
    </div>}
    <div className="grid-2" style={{ marginTop: 10 }}>
      <label className="field">Serial No<input value={g.serial_no ?? ""} onChange={(e) => setG({ ...g, serial_no: e.target.value })} /></label>
      <label className="field">Group Name<input value={g.name} onChange={(e) => setG({ ...g, name: e.target.value })} /></label>
      <label className="field">WhatsApp Link<input value={g.whatsapp_link ?? ""} onChange={(e) => setG({ ...g, whatsapp_link: e.target.value })} /></label>
      <label className="field">Rules<input value={g.rules ?? ""} onChange={(e) => setG({ ...g, rules: e.target.value })} placeholder="e.g. Wednesday Only, Saturday Only" /></label>
      <label className="field">Week 1 day<input value={g.week1_day ?? ""} onChange={(e) => setG({ ...g, week1_day: e.target.value })} /></label>
      <label className="field">Week 2 day<input value={g.week2_day ?? ""} onChange={(e) => setG({ ...g, week2_day: e.target.value })} /></label>
      <label className="field">Week 3 day<input value={g.week3_day ?? ""} onChange={(e) => setG({ ...g, week3_day: e.target.value })} /></label>
      <label className="field">Week 4 day<input value={g.week4_day ?? ""} onChange={(e) => setG({ ...g, week4_day: e.target.value })} /></label>
    </div>
    <div className="row" style={{ gap: 16, marginTop: 6 }}>
      <label className="row small"><input type="checkbox" checked={g.admin_only} onChange={(e) => setG({ ...g, admin_only: e.target.checked })} /> Only admins can send</label>
      <label className="row small"><input type="checkbox" checked={g.is_removed} onChange={(e) => setG({ ...g, is_removed: e.target.checked })} /> Removed</label>
    </div>
    <label className="field" style={{ marginTop: 6 }}>Notes<input value={g.notes ?? ""} onChange={(e) => setG({ ...g, notes: e.target.value })} /></label>
    {history.length > 0 && <div style={{ marginTop: 10 }}>
      <div className="section-h">Week history ({history.length})</div>
      <div className="row" style={{ gap: 6, maxHeight: 130, overflow: "auto" }}>
        {history.map((h) => <span key={h.week_label} className="pill" style={{ fontSize: 11 }}>{h.week_label}: <b>{h.status || "—"}</b></span>)}
      </div>
    </div>}
    {err && <div className="notice red">{err}</div>}
    <div className="row" style={{ justifyContent: "flex-end", marginTop: 10 }}>
      <button className="btn" onClick={onClose}>Close</button>
      <button className="btn btn-primary" disabled={busy || !g.name.trim()} onClick={save}>{busy ? "Saving…" : "Save"}</button>
    </div>
  </div></div>;
}

function SocialMlPanel({ onAddIdea }: { onAddIdea: (idea: { title: string; content_type: string; brief_context: string; hook: string }) => void }) {
  const [ideas, setIdeas] = useState<{ provider: string; suggestions: { title: string; content_type: string; brief_context: string; hook: string; reason: string }[]; note: string } | null>(null);
  const [sendTime, setSendTime] = useState<{ provider: string; best_window_ist: string | null; summary?: string; note: string } | null>(null);
  const [replies, setReplies] = useState<{ provider: string; items: { id?: string; email?: string; snippet?: string; classification: string; reason: string }[]; note: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (kind: "ideas" | "time" | "replies") => {
    setBusy(true);
    try {
      if (kind === "ideas") setIdeas(await api("social/ml/content-ideas", { body: {} }));
      if (kind === "time") setSendTime(await api("social/ml/best-send-time", { body: {} }));
      if (kind === "replies") setReplies(await api("social/ml/reply-classify", { body: {} }));
    } finally { setBusy(false); }
  };

  return <div className="card stack">
    <div className="row between">
      <b>AI Suggestions (read-only — never sends, posts, or changes data without your confirmation)</b>
      <div className="row" style={{ gap: 6 }}>
        <button className="btn btn-sm" disabled={busy} onClick={() => run("ideas")}>Suggest next content ideas</button>
        <button className="btn btn-sm" disabled={busy} onClick={() => run("time")}>Best send time</button>
        <button className="btn btn-sm" disabled={busy} onClick={() => run("replies")}>Classify replies</button>
      </div>
    </div>
    {ideas && <div className="stack">
      <div className="small muted">Provider: {ideas.provider} · {ideas.note}</div>
      {ideas.suggestions.map((s, i) => <div key={i} className="row between small" style={{ padding: "6px 0", borderBottom: "1px solid var(--mm-line)" }}>
        <div><b>{s.title}</b> <span className="pill">{s.content_type}</span><div>{s.brief_context}</div><div className="muted">{s.reason}</div></div>
        <button className="btn btn-sm" onClick={() => onAddIdea(s)}>Add as Idea</button>
      </div>)}
    </div>}
    {sendTime && <div className="notice"><b>Best send time ({sendTime.provider}):</b> {sendTime.best_window_ist ?? "—"} — {sendTime.summary} <span className="small muted">({sendTime.note})</span></div>}
    {replies && <div className="stack">
      <div className="small muted">Reply classification ({replies.provider}) · {replies.note}</div>
      {replies.items.slice(0, 8).map((r, i) => <div key={i} className="small" style={{ padding: "4px 0", borderBottom: "1px solid var(--mm-line)" }}>
        <b>{r.email || "Reply"}</b> · <span className="pill pill-gold">{r.classification}</span> · {r.snippet?.slice(0, 90)} <span className="muted">({r.reason})</span>
      </div>)}
    </div>}
  </div>;
}
