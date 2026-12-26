"use client";
import Link from "@mm/lib/nav-link";
import { useRouter, useSearchParams } from "@mm/lib/nav";
import { LibraryPage } from "@mm/components/library";
import { useEffect, useMemo, useState } from "react";
import { api, ist, uid, useApi , useConfig } from "@mm/lib/client";
import { applyMerge, blocksToHtml, copyWarnings, mergeFields, type Block } from "@mm/lib/email-render";
import { DevicePreview } from "@mm/components/device-preview";
import { RichEditor } from "@mm/components/rich-editor";
import { PageHeader } from "@mm/components/shell";
import { Icon } from "@mm/components/ui";

type Tpl = { id: string; name: string; subject: string; mode: "blocks" | "html"; blocks: Block[]; html: string; updated_at: string };

// One place for templates: "Your templates" (write and edit designs) and "Template library" (the ready emails
// for every Productivity Shastra and Business Scale-Up Shastra stage, with their auto switches).
export function TemplatesPage() {
  const sp = useSearchParams();
  const router = useRouter();
  const tab = sp.get("tab") === "library" ? "library" : "mine";
  const tabs = <div className="lib-tabs" role="tablist" aria-label="Templates">
    <button role="tab" aria-selected={tab === "mine"} className={tab === "mine" ? "on" : ""} onClick={() => router.push("/templates")}>Your templates</button>
    <button role="tab" aria-selected={tab === "library"} className={tab === "library" ? "on" : ""} onClick={() => router.push("/templates?tab=library")}>Template library</button>
  </div>;
  if (tab === "library") return <>{tabs}<LibraryPage embedded /></>;
  return <>{tabs}<MyTemplates /></>;
}

function MyTemplates() {
  const { data, error } = useApi<Tpl[]>("templates");
  const router = useRouter();
  const create = async () => { const r = await api<{ id: string }>("templates", { body: { name: "Untitled template", subject: "", mode: "blocks", blocks: [] } }); router.push("/templates/" + r.id); };
  return <>
    <PageHeader title="Email templates" description="Drag-and-drop blocks, paste HTML, or draft with AI. Merge fields like {{first_name}} fill in per contact.">
      <button className="btn btn-primary" onClick={create}><Icon name="plus" size={15} /> New template</button>
    </PageHeader>
    {error && <div className="notice red">{error}</div>}
    {data && data.length === 0 && <div className="card"><div className="empty">No templates yet. Create your first one.</div></div>}
    <div className="grid-3">{(data ?? []).map((t) => <Link key={t.id} href={"/templates/" + t.id} className="card kcard">
      <strong>{t.name}</strong><span className="muted small">{t.subject || "No subject"}</span>
      <div className="row between small"><span className={"pill " + (t.mode === "html" ? "pill-blue" : "pill-green")}>{t.mode === "html" ? "HTML" : "Blocks"}</span><span className="muted">{ist(t.updated_at)}</span></div>
    </Link>)}</div>
  </>;
}

const SESSION_SAMPLE: Record<string, string> = { Date: "Saturday, 10 January", Time: "4:00 PM", Meeting_ID: "812 3456 7890", Passcode: "PS2026", Zoom_Link: "https://zoom.us/j/81234567890", Register_Link: "https://productivityshastra.com/register", Next_Date: "Saturday, 17 January", Executive_Name: "Priya", Executive_Phone: "+91 98200 00000", Industry_Proof_Line: "A jewellery exporter we worked with doubled turnover in two years.", Proof_Video_Name: "Jimit Jhaveri", Proof_Video_Link: "https://www.youtube.com/watch?v=lJh3rJW8F9o", Proof_Video_Thumb: "/api/email-thumb/lJh3rJW8F9o" };

const palette: { type: Block["type"]; label: string }[] = [
  { type: "rich", label: "Rich text (write freely)" }, { type: "heading", label: "Heading" }, { type: "text", label: "Text" }, { type: "section", label: "Section" }, { type: "button", label: "Button" },
  { type: "image", label: "Image" }, { type: "divider", label: "Divider" }, { type: "spacer", label: "Spacer" },
];
function blank(type: Block["type"]): Block {
  const id = uid();
  switch (type) {
    case "rich": return { id, type, html: "" };
    case "heading": return { id, type, text: "Hi {{first_name}}," };
    case "text": return { id, type, text: "" };
    case "section": return { id, type, title: "", text: "" };
    case "button": return { id, type, label: "Book a demo", url: "https://altuscorp.in" };
    case "image": return { id, type, url: "" };
    case "divider": return { id, type };
    case "spacer": return { id, type, height: 16 };
  }
}

export function TemplateEditor({ id }: { id: string }) {
  const { data, error } = useApi<Tpl>("templates/" + id);
  const [t, setT] = useState<Tpl | null>(null);
  const [msg, setMsg] = useState<string>();
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const [focus, setFocus] = useState<HTMLTextAreaElement | HTMLInputElement | null>(null);
  const [ai, setAi] = useState(""); const [aiBusy, setAiBusy] = useState(false);
  const [sample, setSample] = useState<Record<string, string>>({});
  const [view, setView] = useState<"write" | "blocks" | "html" | null>(null);
  const [showCode, setShowCode] = useState(false);
  const router = useRouter();
  useEffect(() => { if (data && !t) setT(data); }, [data, t]);
  useEffect(() => { api<{ rows: { email: string; first_name: string | null; full_name: string | null; company: string | null; job_title: string | null; city: string | null }[] }>("contacts?limit=1").then((r) => {
    const c = r.rows[0]; if (c) setSample({ email: c.email, first_name: c.first_name ?? c.full_name?.split(" ")[0] ?? "", full_name: c.full_name ?? "", company: c.company ?? "", job_title: c.job_title ?? "", city: c.city ?? "" });
  }).catch(() => {}); }, []);
  const cfg = useConfig();
  const html = useMemo(() => (t ? (t.mode === "html" ? t.html : blocksToHtml(t.blocks, cfg.email_footer)) : ""), [t, cfg.email_footer]);
  // Sample session details for the template library's merge fields, so the preview reads like a real email.
  const preview = useMemo(() => applyMerge(html, { ...SESSION_SAMPLE, ...sample }), [html, sample]);
  const warnings = useMemo(() => copyWarnings(html + " " + (t?.subject ?? ""), cfg), [html, t?.subject, cfg]);
  if (error) return <div className="notice red">{error}</div>;
  if (!t) return <div className="loading"><span />Loading template…</div>;
  const setBlocks = (blocks: Block[]) => setT({ ...t, blocks });
  const logoUrl = cfg.brand_logo_url || (typeof window !== "undefined" ? location.origin + "/marketing-manager/altus-logo.png" : "/marketing-manager/altus-logo.png");
  const v = view ?? (t.mode === "html" ? "html" : t.blocks.length === 1 && t.blocks[0].type === "rich" ? "write" : "blocks");
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const toWrite = () => {
    if (!(t.blocks.length === 1 && t.blocks[0].type === "rich")) {
      const h = t.blocks.map((b) => b.type === "rich" ? b.html : b.type === "heading" ? `<h2>${esc(b.text)}</h2>` : b.type === "text" ? `<p>${esc(b.text).replace(/\n/g, "<br>")}</p>` : b.type === "section" ? `<h3>${esc(b.title)}</h3><p>${esc(b.text)}</p>`
        : b.type === "button" ? `<p><a href="${b.url}" style="display:inline-block;background:#1F6B45;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px">${esc(b.label)}</a></p>` : b.type === "image" && b.url ? `<img src="${b.url}" style="max-width:100%;width:${b.width && b.width <= 100 ? b.width : 100}%">` : b.type === "divider" ? "<hr>" : "").join("");
      setT({ ...t, mode: "blocks", blocks: [{ id: uid(), type: "rich", html: h }] });
    } else setT({ ...t, mode: "blocks" });
    setView("write");
  };
  const styleRow = (b: Block, i: number) => <div className="te-style">
    <span>Width</span><input type="range" min={20} max={100} step={5} value={b.width && b.width <= 100 ? b.width : 100} onChange={(e) => upd(i, { width: Number(e.target.value) })} /><span>{b.width && b.width <= 100 ? b.width : 100}%</span>
    <span>Padding</span><input type="number" min={0} max={60} style={{ width: 56 }} className="input" value={b.padding ?? 0} onChange={(e) => upd(i, { padding: Number(e.target.value) })} />
    <span>Align</span><select className="input" style={{ width: 90 }} value={b.align ?? "left"} onChange={(e) => upd(i, { align: e.target.value as "left" })}><option>left</option><option>center</option><option>right</option></select>
    <span>Background</span><input type="color" value={b.bg ?? "#ffffff"} onChange={(e) => upd(i, { bg: e.target.value })} />
  </div>;
  const dragWidth = (i: number, e: React.PointerEvent, box: HTMLElement) => {
    e.preventDefault(); const parent = box.parentElement!.getBoundingClientRect();
    const move = (ev: PointerEvent) => upd(i, { width: Math.max(10, Math.min(100, Math.round(((ev.clientX - parent.left) / parent.width) * 100))) });
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const upd = (i: number, b: Partial<Block>) => setBlocks(t.blocks.map((x, j) => (j === i ? { ...x, ...b } as Block : x)));
  const insertMerge = (f: string) => {
    const token = `{{${f}}}`;
    if (focus) { const s = focus.selectionStart ?? focus.value.length; const v = focus.value.slice(0, s) + token + focus.value.slice(focus.selectionEnd ?? s);
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(focus), "value")!.set!; setter.call(focus, v); focus.dispatchEvent(new Event("input", { bubbles: true })); }
    else navigator.clipboard?.writeText(token);
  };
  const save = async () => { try { const r = await api<{ warnings: string[] }>("templates/" + id, { method: "PATCH", body: { name: t.name, subject: t.subject, mode: t.mode, blocks: t.blocks, html: t.mode === "html" ? t.html : undefined } }); setMsg("Saved" + (r.warnings.length ? " — check warnings" : ".")); } catch (e) { setMsg((e as Error).message); } };
  const draft = async () => {
    setAiBusy(true);
    try { const r = await api<{ subject: string; paragraphs: string[]; button_label?: string; button_url?: string }>("ai/draft", { body: { prompt: ai } });
      setT({ ...t, mode: "blocks", subject: r.subject, blocks: [blank("heading"), ...r.paragraphs.map((p) => ({ id: uid(), type: "text" as const, text: p })), ...(r.button_label ? [{ id: uid(), type: "button" as const, label: r.button_label, url: r.button_url ?? "https://altuscorp.in" }] : [])] });
      setMsg("AI draft added. Review before saving.");
    } catch (e) { setMsg((e as Error).message); } finally { setAiBusy(false); }
  };
  const onDropCanvas = (e: React.DragEvent, at: number) => {
    e.preventDefault(); const type = e.dataTransfer.getData("application/mm-block") as Block["type"];
    const b = [...t.blocks];
    if (type) b.splice(at, 0, blank(type));
    else if (dragIdx != null) { const [m] = b.splice(dragIdx, 1); b.splice(at > dragIdx ? at - 1 : at, 0, m); }
    setBlocks(b); setDragIdx(null); setOverIdx(null);
  };
  const tf = (v: string, on: (s: string) => void, rows = 3) => <textarea className="input" rows={rows} value={v} onFocus={(e) => setFocus(e.currentTarget)} onChange={(e) => on(e.target.value)} />;
  return <>
    <PageHeader title={t.name || "Untitled template"} description="Changes are only saved when you press Save.">
      <Link className="btn" href="/templates">All templates</Link>
      <button className="btn btn-primary" onClick={save}>Save</button>
      {msg && <span className="small muted">{msg}</span>}
    </PageHeader>
    <div className="grid-3">
      <label className="field">Template name<input value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} /></label>
      <label className="field">Subject line<input value={t.subject} onFocus={(e) => setFocus(e.currentTarget)} onChange={(e) => setT({ ...t, subject: e.target.value })} /></label>
      <div className="field">Editor<div className="tabs">
        <button className={v === "write" ? "on" : ""} onClick={toWrite}>Write</button>
        <button className={v === "blocks" ? "on" : ""} onClick={() => { setT({ ...t, mode: "blocks" }); setView("blocks"); }}>Drag & drop</button>
        <button className={v === "html" ? "on" : ""} onClick={() => { setT({ ...t, mode: "html", html: t.html || blocksToHtml(t.blocks, cfg.email_footer) }); setView("html"); }}>HTML</button></div></div>
    </div>
    <div className="row"><span className="small muted">Merge fields (click to insert at cursor):</span><div className="chips">{mergeFields.map((f) => <span key={f} className="chip" onMouseDown={(e) => e.preventDefault()} onClick={() => insertMerge(f)}>{`{{${f}}}`}</span>)}</div></div>
    {warnings.map((w) => <div key={w} className="notice red">{w}</div>)}
    <div className="card row"><Icon name="bolt" size={16} /><input className="input" style={{ flex: 1 }} placeholder="AI draft: e.g. Invite founders of manufacturing SMEs to a 20-minute Altus OS demo" value={ai} onChange={(e) => setAi(e.target.value)} />
      <button className="btn btn-gold" disabled={!ai || aiBusy} onClick={draft}>{aiBusy ? "Drafting…" : "Draft with AI"}</button></div>
    {v === "write" && t.blocks[0]?.type === "rich" ? <div className="grid-2" style={{ gridTemplateColumns: "3fr 2fr", alignItems: "start" }}>
      <RichEditor key={t.blocks[0].id} html={t.blocks[0].html} logoUrl={logoUrl} minHeight={460} onChange={(h) => upd(0, { html: h })} />
      <DevicePreview html={preview} />
    </div> : t.mode === "blocks" ? <div className="te">
      <div className="stack">
        <div className="small muted">Drag blocks into the email</div>
        {palette.map((p) => <div key={p.type} className="pal card" style={{ padding: "9px 12px", cursor: "grab" }} draggable onDragStart={(e) => e.dataTransfer.setData("application/mm-block", p.type)}
          onClick={() => setBlocks([...t.blocks, blank(p.type)])}>{p.label}</div>)}
      </div>
      <div className="te-canvas" onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDropCanvas(e, t.blocks.length)}>
        {t.blocks.length === 0 && <div className="empty">Drop blocks here to build your email.</div>}
        {t.blocks.map((b, i) => <div key={b.id} className={"te-block" + (overIdx === i ? " drag-over" : "")} onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOverIdx(i); }}
          onDrop={(e) => { e.stopPropagation(); onDropCanvas(e, i); }}>
          <header draggable onDragStart={() => setDragIdx(i)}><span>⋮⋮ {b.type}</span><button className="btn btn-sm btn-ghost" onClick={() => setBlocks(t.blocks.filter((_, j) => j !== i))}><Icon name="x" size={13} /></button></header>
          {b.type === "rich" && <RichEditor key={b.id} html={b.html} logoUrl={logoUrl} onChange={(h) => upd(i, { html: h })} />}
          {(b.type === "heading" || b.type === "text") && tf(b.text, (s) => upd(i, { text: s }), b.type === "text" ? 4 : 1)}
          {b.type === "section" && <><input className="input" placeholder="Section title" value={b.title} onFocus={(e) => setFocus(e.currentTarget)} onChange={(e) => upd(i, { title: e.target.value })} />{tf(b.text, (s) => upd(i, { text: s }))}</>}
          {b.type === "button" && <div className="grid-2"><input className="input" value={b.label} onChange={(e) => upd(i, { label: e.target.value })} /><input className="input" value={b.url} onChange={(e) => upd(i, { url: e.target.value })} /></div>}
          {b.type === "image" && <><div className="row"><input className="input" style={{ flex: 1 }} placeholder="Public image URL (https://…)" value={b.url} onChange={(e) => upd(i, { url: e.target.value })} /><button className="btn btn-sm" onClick={() => upd(i, { url: logoUrl, alt: cfg.company_name, width: 30 })}>Use company logo</button></div>
            {b.url && <div style={{ width: `${b.width && b.width <= 100 ? b.width : 100}%`, position: "relative", marginTop: 6 }}>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={b.url} alt="" style={{ width: "100%", display: "block", borderRadius: 6 }} />
              <span title="Drag to resize" onPointerDown={(e) => dragWidth(i, e, e.currentTarget.parentElement as HTMLElement)} style={{ position: "absolute", right: -6, bottom: -6, width: 14, height: 14, background: "#1F6B45", borderRadius: 3, cursor: "nwse-resize" }} /></div>}</>}
          {b.type === "spacer" && <input className="input" type="number" value={b.height ?? 16} onChange={(e) => upd(i, { height: Number(e.target.value) })} />}
          {b.type !== "spacer" && b.type !== "divider" && styleRow(b, i)}
        </div>)}
      </div>
      <DevicePreview html={preview} />
    </div> : <div className="te-html">
      {/* The email first, on the left: Edit changes its words in place, so nobody has to touch the HTML code. */}
      <DevicePreview html={preview} onEdit={(h) => setT((cur) => (cur ? { ...cur, html: h } : cur))} editSource={t.html}
        editHint="click any text in the email and type. Merge fields like {{first_name}} are filled in per person, so leave them as they are. Press Save when you're done." />
      <div className="te-code">
        <button type="button" className="btn btn-sm" onClick={() => setShowCode((x) => !x)}>{showCode ? "Hide HTML code" : "Show HTML code"}</button>
        {showCode ? <textarea className="input mono" style={{ minHeight: 600 }} value={t.html} onFocus={(e) => setFocus(e.currentTarget)} onChange={(e) => setT({ ...t, html: e.target.value })} placeholder="Paste your HTML email here" />
          : <p className="small muted">This email was built from a design. Use Edit on the preview to change its words safely. The HTML code is only for designers.</p>}
      </div>
    </div>}
    <p className="small muted">Preview fills merge fields with {sample.email ? `a real contact (${sample.email})` : "nothing yet (no contacts imported)"}. Every email gets the footer line “If this isn&apos;t relevant, just reply &quot;no&quot;…” in block mode.
      {" "}<button className="link-button" onClick={() => router.refresh()}>Reload</button></p>
  </>;
}
