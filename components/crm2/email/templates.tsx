"use client";
// Email Templates — ported from Marketing-Manager components/templates.tsx (list + editor: Write / Drag &
// drop blocks / HTML, placeholders, copy warnings, live device preview), in the CRM's own look, with the
// CRM structure:
//   * two sections — Product (one group per CRM product) and Marketing (one group per campaign);
//   * everyone creates their own templates; admin sees all; others see their own + those assigned to them;
//   * the creator (or admin) edits and assigns — only DOWN the rank (admin → marketing manager → executive);
//   * an assigned template is read-only for the assignee: use it, or Duplicate it into an own copy.
// AI drafting is left out (not part of this module).
import { useEffect, useMemo, useState } from "react";
import { applyMerge, blocksToHtml, copyWarnings, leadMergeValues, mergeFields, type Block } from "@/app/lib/email/render";
import type { EmailSampleLead, EmailTemplate, EmailTemplateRow } from "@/app/lib/email/types";
import type { TemplateSection } from "@/app/lib/email/config";
import { DataTable, type Col } from "../DataTable";
import { Icon, Pill, Win, fdt, useToast } from "../ui";
import { emApi, uid } from "./api";
import { DevicePreview, RichEditor } from "./editor";
import type { EmailScreenProps } from "./EmailApp";

type Scope = "all" | "mine" | "assigned";
const SEL_KEY = "crm2:email:tpl-group";

export function TemplatesScreen(props: EmailScreenProps) {
  const { state, reload, go } = props;
  const toast = useToast();
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [section, setSection] = useState<TemplateSection>(() => { try { return (localStorage.getItem(SEL_KEY + ":s") as TemplateSection) || "product"; } catch { return "product"; } });
  const [group, setGroup] = useState<string>(() => { try { return localStorage.getItem(SEL_KEY + ":g") ?? ""; } catch { return ""; } });
  const [scope, setScope] = useState<Scope>("all");
  const campaigns = state.campaigns.filter((c) => c.status !== "archived");
  const groups = section === "product"
    ? state.products.map((p) => ({ id: p.id, label: p.code, title: p.name }))
    : campaigns.map((c) => ({ id: c.id, label: c.name, title: state.products.find((p) => p.id === c.productId)?.code ?? "" }));
  const current = groups.find((g) => g.id === group) ?? groups[0] ?? null;
  const inGroup = (t: EmailTemplateRow) => t.section === section && (section === "product" ? t.productId === current?.id : t.campaignId === current?.id);
  const inScope = (t: EmailTemplateRow) => scope === "all" || (scope === "mine" ? t.mine : t.assignedToMe);
  const rows = current ? state.templates.filter((t) => inGroup(t) && inScope(t)) : [];
  const countFor = (id: string) => state.templates.filter((t) => t.section === section && (section === "product" ? t.productId === id : t.campaignId === id) && inScope(t)).length;
  const pick = (s: TemplateSection, g: string) => { setSection(s); setGroup(g); try { localStorage.setItem(SEL_KEY + ":s", s); localStorage.setItem(SEL_KEY + ":g", g); } catch { /* ignore */ } };
  const name = (id: string) => state.assignableUsers.find((u) => u.id === id)?.name ?? "someone";

  if (open) return <TemplateEditor {...props} id={open} onBack={async () => { setOpen(null); await reload(); }} />;

  const create = async () => {
    if (!current) return;
    setBusy(true);
    try {
      const body = section === "product" ? { section, productId: current.id, name: `${current.label} template` } : { section, campaignId: current.id, name: `${current.label} — email` };
      const r = await emApi<{ template: EmailTemplate }>("templates", { body });
      setOpen(r.template.id);
    } catch (e) { toast(e instanceof Error ? e.message : "Could not create the template."); }
    finally { setBusy(false); }
  };

  const cols: Col<EmailTemplateRow>[] = [
    { k: "name", label: "Template", group: false, render: (t) => <span><b>{t.name}</b><span style={{ display: "block", color: "var(--muted)", fontSize: 11 }}>{t.subject || "No subject"}</span></span> },
    { k: "ownerName", label: "Created by", render: (t) => t.mine ? <b>You</b> : t.ownerName },
    { k: "access", label: "Access", val: (t) => (t.mine ? (t.assigneeIds.length ? `Assigned to ${t.assigneeIds.length}` : "Only you") : t.assignedToMe ? "Assigned to you" : "Admin view"),
      render: (t) => t.mine ? (t.assigneeIds.length ? <span title={t.assigneeIds.map(name).join(", ")}>Assigned to {t.assigneeIds.length}</span> : <span style={{ color: "var(--faint)" }}>Only you</span>)
        : t.assignedToMe ? <Pill tone="sky">Assigned to you</Pill> : <span style={{ color: "var(--faint)" }}>{t.assigneeIds.length ? `Assigned to ${t.assigneeIds.length}` : "—"}</span> },
    { k: "mode", label: "Editor", val: (t) => (t.mode === "html" ? "HTML" : "Blocks") },
    { k: "isActive", label: "Status", groupVal: (t) => (t.isActive ? "Active" : "Inactive"), render: (t) => <Pill tone={t.isActive ? "mint" : "slate"}>{t.isActive ? "Active" : "Inactive"}</Pill> },
    { k: "updatedAt", label: "Updated", render: (t) => fdt(t.updatedAt) },
    { k: "act", label: "Actions", group: false, render: (t) => <button type="button" className="btn sm" onClick={() => setOpen(t.id)}><Icon n={t.canEdit ? "edit" : "note"} s="s" /> {t.canEdit ? "Open" : "View"}</button> },
  ];

  return <>
    <div className="bar" style={{ flex: "none", flexWrap: "wrap" }}>
      <button type="button" className={`fchip ${section === "product" ? "on" : ""}`} onClick={() => pick("product", state.products[0]?.id ?? "")}><Icon n="layers" s="s" /> Product</button>
      <button type="button" className={`fchip ${section === "marketing" ? "on" : ""}`} onClick={() => pick("marketing", campaigns[0]?.id ?? "")}><Icon n="megaphone" s="s" /> Marketing</button>
      <span className="em-vsep" />
      {(["all", "mine", "assigned"] as Scope[]).map((s) => <button key={s} type="button" className={`fchip ${scope === s ? "on" : ""}`} onClick={() => setScope(s)}>{s === "all" ? (state.me.isAdmin ? "All templates" : "All I can use") : s === "mine" ? "Created by me" : "Assigned to me"}</button>)}
      <span style={{ flex: 1 }} />
      {current && <button type="button" className="btn red sm" disabled={busy} onClick={() => void create()}><Icon n="plus" s="s" /> New {section === "product" ? `${current.label} template` : "campaign template"}</button>}
    </div>

    {groups.length === 0
      ? <div className="empty">{section === "product" ? "No products found." : <>No campaigns yet. Marketing templates belong to a campaign. <button type="button" className="btn sm" onClick={() => go("campaigns")}>Create a campaign</button></>}</div>
      : <>
        <div className="em-groups">
          {groups.map((g) => <button key={g.id} type="button" title={g.title} className={`fchip ${current?.id === g.id ? "on" : ""}`} onClick={() => pick(section, g.id)}>
            {g.label}{section === "marketing" && g.title ? <span className="em-sub">{g.title}</span> : null}<span className="em-count">{countFor(g.id)}</span></button>)}
        </div>
        {rows.length === 0
          ? <div className="empty">No {scope === "mine" ? "templates created by you" : scope === "assigned" ? "templates assigned to you" : "templates"} for <b>{current?.label}</b> yet.</div>
          : <DataTable<EmailTemplateRow> id={`em-templates-${section}`} rows={rows} cols={cols} frozen={1} exportName={`Email templates · ${current?.label ?? ""}`} onOpen={(t) => setOpen(t.id)} />}
      </>}
  </>;
}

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
const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function TemplateEditor({ state, id, onBack }: EmailScreenProps & { id: string; onBack: () => void }) {
  const toast = useToast();
  const [assigning, setAssigning] = useState(false);
  const [t, setT] = useState<EmailTemplate | null>(null);
  const [saved, setSaved] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);
  const [focus, setFocus] = useState<HTMLTextAreaElement | HTMLInputElement | null>(null);
  const [sample, setSample] = useState<EmailSampleLead | null>(null);
  const [view, setView] = useState<"write" | "blocks" | "html" | null>(null);
  const [testAccount, setTestAccount] = useState(() => state.accounts.find((a) => a.hasSecret && a.verifiedSmtpAt)?.id ?? "");

  useEffect(() => {
    let live = true;
    emApi<{ template: EmailTemplate }>(`templates/${id}`).then((r) => { if (live) { setT(r.template); setSaved(JSON.stringify(r.template)); } }).catch((e) => live && setError(e instanceof Error ? e.message : "Could not load the template."));
    return () => { live = false; };
  }, [id]);
  const productId = t?.productId ?? null;
  useEffect(() => {
    let live = true;
    emApi<{ lead: EmailSampleLead | null }>(`sample-lead${productId ? `?productId=${productId}` : ""}`).then((r) => live && setSample(r.lead)).catch(() => live && setSample(null));
    return () => { live = false; };
  }, [productId]);

  const html = useMemo(() => (t ? (t.mode === "html" ? t.html : blocksToHtml(t.blocks)) : ""), [t]);
  const values = useMemo(() => (sample ? leadMergeValues({ ...sample, unsubscribeLink: "#unsubscribe" }) : {}), [sample]);
  const preview = useMemo(() => applyMerge(html, values), [html, values]);
  const warnings = useMemo(() => copyWarnings(html + " " + (t?.subject ?? "")), [html, t?.subject]);

  if (error) return <div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{error} <button className="btn sm" onClick={onBack}>Back</button></div>;
  if (!t) return <div className="empty">Loading template…</div>;

  const dirty = JSON.stringify(t) !== saved;
  const setBlocks = (blocks: Block[]) => setT({ ...t, blocks });
  const upd = (i: number, b: Partial<Block>) => setBlocks(t.blocks.map((x, j) => (j === i ? { ...x, ...b } as Block : x)));
  const logoUrl = typeof window !== "undefined" ? location.origin + "/agreement-black-logo.png" : "/agreement-black-logo.png";
  const v = view ?? (t.mode === "html" ? "html" : t.blocks.length === 1 && t.blocks[0].type === "rich" ? "write" : "blocks");

  const toWrite = () => {
    if (!(t.blocks.length === 1 && t.blocks[0].type === "rich")) {
      const h = t.blocks.map((b) => b.type === "rich" ? b.html : b.type === "heading" ? `<h2>${esc(b.text)}</h2>` : b.type === "text" ? `<p>${esc(b.text).replace(/\n/g, "<br>")}</p>` : b.type === "section" ? `<h3>${esc(b.title)}</h3><p>${esc(b.text)}</p>`
        : b.type === "button" ? `<p><a href="${b.url}" style="display:inline-block;background:${b.color ?? "#C8102E"};color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px">${esc(b.label)}</a></p>` : b.type === "image" && b.url ? `<img src="${b.url}" style="max-width:100%;width:${b.width && b.width <= 100 ? b.width : 100}%">` : b.type === "divider" ? "<hr>" : "").join("");
      setT({ ...t, mode: "blocks", blocks: [{ id: uid(), type: "rich", html: h }] });
    } else setT({ ...t, mode: "blocks" });
    setView("write");
  };
  const insertMerge = (f: string) => {
    const token = `{{${f}}}`;
    if (focus) {
      const s = focus.selectionStart ?? focus.value.length; const nv = focus.value.slice(0, s) + token + focus.value.slice(focus.selectionEnd ?? s);
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(focus), "value")!.set!; setter.call(focus, nv); focus.dispatchEvent(new Event("input", { bubbles: true }));
    } else { void navigator.clipboard?.writeText(token); toast(`${token} copied — paste it where you need it.`); }
  };
  const dragWidth = (i: number, e: React.PointerEvent, box: HTMLElement) => {
    e.preventDefault(); const parent = box.parentElement!.getBoundingClientRect();
    const move = (ev: PointerEvent) => upd(i, { width: Math.max(10, Math.min(100, Math.round(((ev.clientX - parent.left) / parent.width) * 100))) });
    const up = () => { window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up); };
    window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
  };
  const onDropCanvas = (e: React.DragEvent, at: number) => {
    e.preventDefault(); const type = e.dataTransfer.getData("application/em-block") as Block["type"];
    const b = [...t.blocks];
    if (type) b.splice(at, 0, blank(type));
    else if (dragIdx != null) { const [m] = b.splice(dragIdx, 1); b.splice(at > dragIdx ? at - 1 : at, 0, m); }
    setBlocks(b); setDragIdx(null); setOverIdx(null);
  };
  const styleRow = (b: Block, i: number) => <div className="te-style">
    <span>Width</span><input type="range" min={20} max={100} step={5} value={b.width && b.width <= 100 ? b.width : 100} onChange={(e) => upd(i, { width: Number(e.target.value) })} /><span>{b.width && b.width <= 100 ? b.width : 100}%</span>
    <span>Padding</span><input type="number" min={0} max={60} style={{ width: 56 }} value={b.padding ?? 0} onChange={(e) => upd(i, { padding: Number(e.target.value) })} />
    <span>Align</span><select value={b.align ?? "left"} onChange={(e) => upd(i, { align: e.target.value as "left" })}><option>left</option><option>center</option><option>right</option></select>
    <span>Background</span><input type="color" value={b.bg ?? "#ffffff"} onChange={(e) => upd(i, { bg: e.target.value })} />
  </div>;
  const tf = (val: string, on: (s: string) => void, rows = 3) => <textarea className="em-in" rows={rows} value={val} onFocus={(e) => setFocus(e.currentTarget)} onChange={(e) => on(e.target.value)} />;

  const save = async () => {
    setBusy("save");
    try {
      const r = await emApi<{ template: EmailTemplate }>(`templates/${id}`, { method: "PATCH", body: { name: t.name, subject: t.subject, mode: t.mode, blocks: t.blocks, html: t.html, section: t.section, productId: t.productId, campaignId: t.campaignId, isActive: t.isActive } });
      setT(r.template); setSaved(JSON.stringify(r.template)); toast(warnings.length ? "Saved — check the warnings." : "Template saved.");
    } catch (e) { toast(e instanceof Error ? e.message : "Save failed."); }
    finally { setBusy(""); }
  };
  const back = () => { if (dirty && !confirm("Leave without saving your changes?")) return; onBack(); };
  const duplicate = async () => {
    setBusy("dup");
    try { const r = await emApi(`templates/${id}/duplicate`, { body: {} }); toast(r.message ?? "Copied."); onBack(); }
    catch (e) { toast(e instanceof Error ? e.message : "Copy failed."); setBusy(""); }
  };
  const remove = async () => {
    if (!confirm(`Delete “${t.name}”? This cannot be undone.`)) return;
    setBusy("del");
    try { await emApi(`templates/${id}`, { method: "DELETE" }); toast("Template deleted."); onBack(); }
    catch (e) { toast(e instanceof Error ? e.message : "Delete failed."); setBusy(""); }
  };
  const sendTest = async () => {
    if (dirty) { toast("Save the template first — the test uses the saved version."); return; }
    setBusy("test");
    try { const r = await emApi(`accounts/${testAccount}/test-send`, { body: { templateId: id } }); toast(r.message ?? "Sent."); }
    catch (e) { toast(e instanceof Error ? e.message : "Test failed."); }
    finally { setBusy(""); }
  };
  const testable = state.accounts.filter((a) => a.hasSecret);
  const where = t.section === "product"
    ? `Product · ${state.products.find((p) => p.id === t.productId)?.code ?? "—"}`
    : `Marketing · ${state.campaigns.find((c) => c.id === t.campaignId)?.name ?? "campaign removed"}`;
  const testBar = state.canManageAccounts && testable.length > 0 && <>
    <select className="em-sel" value={testAccount} onChange={(e) => setTestAccount(e.target.value)} title="Send from">
      <option value="">Send test from…</option>{testable.map((a) => <option key={a.id} value={a.id}>{a.email}</option>)}
    </select>
    <button type="button" className="btn sm" disabled={!!busy || !testAccount} title={`Sends this template once to ${state.userEmail}`} onClick={() => void sendTest()}><Icon n="send" s="s" /> {busy === "test" ? "Sending…" : "Send test to me"}</button>
  </>;

  if (!t.canEdit) return <>
    <div className="bar" style={{ flex: "none", flexWrap: "wrap" }}>
      <button type="button" className="btn sm" onClick={onBack}><Icon n="chevl" s="s" /> All templates</button>
      <span className="lbl">{where}</span>
      <span style={{ flex: 1 }} />
      {testBar}
      <button type="button" className="btn red sm" disabled={!!busy} onClick={() => void duplicate()}><Icon n="copy" s="s" /> Duplicate to edit</button>
    </div>
    <div className="sample" style={{ flex: "none", whiteSpace: "normal", display: "block" }}>
      <b>{t.name}</b> was created by <b>{t.ownerName}</b>{t.assignedToMe ? " and assigned to you" : ""}. You can use it in campaigns, or press “Duplicate to edit” to make your own copy. Only {t.ownerName} or an admin can change the original.
    </div>
    <div className="fld" style={{ flex: "none" }}><label>Subject line</label><input value={applyMerge(t.subject, values)} readOnly /></div>
    <DevicePreview html={preview} />
  </>;

  return <>
    <div className="bar" style={{ flex: "none", flexWrap: "wrap" }}>
      <button type="button" className="btn sm" onClick={back}><Icon n="chevl" s="s" /> All templates</button>
      <span className="lbl">{dirty ? "Unsaved changes" : "Saved"}</span>
      <span style={{ flex: 1 }} />
      {testBar}
      {t.canAssign && <button type="button" className="btn sm" disabled={!!busy || dirty} title={dirty ? "Save first" : "Give this template to people below you"} onClick={() => setAssigning(true)}><Icon n="users" s="s" /> Assign{t.assigneeIds.length ? ` (${t.assigneeIds.length})` : ""}</button>}
      <button type="button" className="btn sm" disabled={!!busy} onClick={() => void duplicate()}><Icon n="copy" s="s" /> Duplicate</button>
      <button type="button" className="btn sm ghost" disabled={!!busy} onClick={() => void remove()}><Icon n="x" s="s" /> Delete</button>
      <button type="button" className="btn red sm" disabled={!!busy || !dirty} onClick={() => void save()}><Icon n="check" s="s" /> {busy === "save" ? "Saving…" : "Save"}</button>
    </div>

    <div className="fgrid" style={{ padding: 0, flex: "none" }}>
      <div className="fld"><label>Template name</label><input value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} /></div>
      <div className="fld" style={{ gridColumn: "span 2" }}><label>Subject line</label><input value={t.subject} onFocus={(e) => setFocus(e.currentTarget)} onChange={(e) => setT({ ...t, subject: e.target.value })} /></div>
      <div className="fld"><label>Section</label><select value={t.section} onChange={(e) => {
        const sec = e.target.value as TemplateSection;
        setT(sec === "product" ? { ...t, section: sec, productId: t.productId ?? state.products[0]?.id ?? null, campaignId: null } : { ...t, section: sec, campaignId: state.campaigns.find((c) => c.status !== "archived")?.id ?? null });
      }}><option value="product">Product</option><option value="marketing">Marketing (campaign)</option></select></div>
      {t.section === "product"
        ? <div className="fld"><label>Product</label><select value={t.productId ?? ""} onChange={(e) => setT({ ...t, productId: e.target.value || null })}>
          {state.products.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}</select></div>
        : <div className="fld"><label>Campaign</label><select value={t.campaignId ?? ""} onChange={(e) => setT({ ...t, campaignId: e.target.value || null })}>
          <option value="">Choose…</option>{state.campaigns.filter((c) => c.status !== "archived" || c.id === t.campaignId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>}
      <div className="fld"><label>Status</label><select value={t.isActive ? "1" : "0"} onChange={(e) => setT({ ...t, isActive: e.target.value === "1" })}><option value="1">Active</option><option value="0">Inactive</option></select></div>
      <div className="fld"><label>Created by</label><input value={t.mine ? "You" : t.ownerName} readOnly /></div>
    </div>
    {assigning && <AssignWindow template={t} users={state.assignableUsers} onClose={() => setAssigning(false)} onSaved={(ids) => { setAssigning(false); const next = { ...t, assigneeIds: ids }; setT(next); setSaved(JSON.stringify(next)); }} />}

    <div className="bar" style={{ flex: "none", flexWrap: "wrap" }}>
      <span className="lbl">Editor</span>
      <button type="button" className={`fchip ${v === "write" ? "on" : ""}`} onClick={toWrite}>Write</button>
      <button type="button" className={`fchip ${v === "blocks" ? "on" : ""}`} onClick={() => { setT({ ...t, mode: "blocks" }); setView("blocks"); }}>Drag & drop</button>
      <button type="button" className={`fchip ${v === "html" ? "on" : ""}`} onClick={() => { setT({ ...t, mode: "html", html: t.html || blocksToHtml(t.blocks) }); setView("html"); }}>HTML</button>
      <span className="lbl" style={{ marginLeft: 12 }}>Placeholders</span>
      {mergeFields.map((f) => <button key={f} type="button" className="fchip" onMouseDown={(e) => e.preventDefault()} onClick={() => insertMerge(f)}>{`{{${f}}}`}</button>)}
    </div>
    {warnings.map((w) => <div key={w} className="sample" style={{ flex: "none", whiteSpace: "normal", display: "block" }}>{w}</div>)}

    {v === "write" && t.blocks[0]?.type === "rich" ? <div className="em-split">
      <RichEditor key={t.blocks[0].id} html={t.blocks[0].html} logoUrl={logoUrl} minHeight={460} onChange={(h) => upd(0, { html: h })} />
      <DevicePreview html={preview} />
    </div> : t.mode === "blocks" ? <div className="te">
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span className="em-tip">Drag blocks into the email (or click to add)</span>
        {palette.map((p) => <div key={p.type} className="te-pal" draggable onDragStart={(e) => e.dataTransfer.setData("application/em-block", p.type)} onClick={() => setBlocks([...t.blocks, blank(p.type)])}>{p.label}</div>)}
      </div>
      <div className="te-canvas" onDragOver={(e) => e.preventDefault()} onDrop={(e) => onDropCanvas(e, t.blocks.length)}>
        {t.blocks.length === 0 && <div className="empty">Drop blocks here to build your email.</div>}
        {t.blocks.map((b, i) => <div key={b.id} className={"te-block" + (overIdx === i ? " drag-over" : "")} onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOverIdx(i); }}
          onDrop={(e) => { e.stopPropagation(); onDropCanvas(e, i); }}>
          <header draggable onDragStart={() => setDragIdx(i)}><span>⋮⋮ {b.type}</span><button type="button" className="btn sm ghost" onClick={() => setBlocks(t.blocks.filter((_, j) => j !== i))}><Icon n="x" s="s" /></button></header>
          {b.type === "rich" && <RichEditor key={b.id} html={b.html} logoUrl={logoUrl} onChange={(h) => upd(i, { html: h })} />}
          {(b.type === "heading" || b.type === "text") && tf(b.text, (s) => upd(i, { text: s }), b.type === "text" ? 4 : 1)}
          {b.type === "section" && <><input className="em-in" placeholder="Section title" value={b.title} onFocus={(e) => setFocus(e.currentTarget)} onChange={(e) => upd(i, { title: e.target.value })} />{tf(b.text, (s) => upd(i, { text: s }))}</>}
          {b.type === "button" && <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr auto", gap: 6 }}>
            <input className="em-in" placeholder="Label" value={b.label} onChange={(e) => upd(i, { label: e.target.value })} />
            <input className="em-in" placeholder="https://…" value={b.url} onChange={(e) => upd(i, { url: e.target.value })} />
            <input type="color" title="Button colour" value={b.color ?? "#C8102E"} onChange={(e) => upd(i, { color: e.target.value })} /></div>}
          {b.type === "image" && <><div style={{ display: "flex", gap: 6 }}><input className="em-in" style={{ flex: 1 }} placeholder="Public image URL (https://…)" value={b.url} onChange={(e) => upd(i, { url: e.target.value })} /><button type="button" className="btn sm" onClick={() => upd(i, { url: logoUrl, alt: "Altus", width: 30 })}>Use company logo</button></div>
            {b.url && <div style={{ width: `${b.width && b.width <= 100 ? b.width : 100}%`, position: "relative", marginTop: 6 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={b.url} alt="" style={{ width: "100%", display: "block", borderRadius: 6 }} />
              <span title="Drag to resize" onPointerDown={(e) => dragWidth(i, e, e.currentTarget.parentElement as HTMLElement)} className="te-handle" /></div>}</>}
          {b.type === "spacer" && <input className="em-in" type="number" value={b.height ?? 16} onChange={(e) => upd(i, { height: Number(e.target.value) })} />}
          {b.type !== "spacer" && b.type !== "divider" && styleRow(b, i)}
        </div>)}
      </div>
      <DevicePreview html={preview} />
    </div> : <div className="em-split">
      <textarea className="em-in em-mono" style={{ minHeight: 600 }} value={t.html} onFocus={(e) => setFocus(e.currentTarget)} onChange={(e) => setT({ ...t, html: e.target.value })} placeholder="Paste your HTML email here" />
      <DevicePreview html={preview} />
    </div>}
    <div className="em-tip" style={{ flex: "none" }}>Preview fills placeholders with {sample ? `a real CRM lead (${[sample.firstName, sample.lastName].filter(Boolean).join(" ")}${sample.product ? ` · ${sample.product}` : ""})` : "nothing yet (no lead with an email found)"}. Block mode adds the footer line “If this isn&apos;t relevant, just reply &quot;no&quot;…”.</div>
  </>;
}

/** Give a template to people of a lower rank (admin → marketing manager → marketing executive). */
function AssignWindow({ template, users, onClose, onSaved }: { template: EmailTemplate; users: EmailScreenProps["state"]["assignableUsers"]; onClose: () => void; onSaved: (ids: string[]) => void }) {
  const toast = useToast();
  const [picked, setPicked] = useState<string[]>(template.assigneeIds);
  const [busy, setBusy] = useState(false);
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const save = async () => {
    setBusy(true);
    try { const r = await emApi(`templates/${template.id}/assign`, { method: "PUT", body: { userIds: picked } }); toast(r.message ?? "Saved."); onSaved(picked); }
    catch (e) { toast(e instanceof Error ? e.message : "Could not save."); }
    finally { setBusy(false); }
  };
  return <Win small title={`Assign · ${template.name}`} onClose={onClose}><div className="win-b">
    <div style={{ padding: 14, display: "flex", flexDirection: "column", gap: 6 }}>
      <span className="em-tip">They can use this template in their campaigns and make their own copy. Only you (or an admin) can change it.</span>
      {users.length === 0 && <div className="empty">There is no one below you to assign to yet.</div>}
      {users.map((u) => <label key={u.id} className="em-pick">
        <input type="checkbox" className="cb" checked={picked.includes(u.id)} onChange={() => toggle(u.id)} />
        <b>{u.name}</b><span>{u.role}</span>
      </label>)}
    </div>
    <div style={{ padding: 14, display: "flex", gap: 8, justifyContent: "flex-end" }}>
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy || users.length === 0} onClick={() => void save()}><Icon n="check" s="s" /> {busy ? "Saving…" : "Save"}</button>
    </div>
  </div></Win>;
}
