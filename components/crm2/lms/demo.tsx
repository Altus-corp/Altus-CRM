"use client";
// Demo video manager (screen Z3): every demo video Ambassadors and staff can show and send — its code
// (DV-001…, given by the database and never changed), product, tag, thumbnail, length, the feedback
// form at the end, the nurture series after a send, the templates used to send it, who may send it,
// and whether it is Active or Hidden. Admin edits; a Sales Manager with View access sees it read-only.
import { useEffect, useMemo, useRef, useState } from "react";
import { lmsGetDemoLog, lmsGetDemoVideos, lmsSaveDemoVideo, type LmsDemoView } from "@/app/crm/lms-actions";
import { SEND_SCOPES, demoIssues, fmtLen, type ContentLogRow, type DemoInput, type DemoVideo, type LinkOption } from "@/app/lib/lms/content-types";
import { displayProductLabel } from "@/app/lib/product-display";
import { Icon, Pill, Win, toneStyle, useToast } from "../ui";
import { Check, History, MediaBox, NotReady, PageHead, StatusPill, Thumb, downloadCsv } from "./parts";

type Tab = "all" | "active" | "hidden";
const blank = (): DemoInput => ({ productId: null, title: "", description: "", tag: "", videoUrl: null, thumbnailUrl: null, durationSec: null, feedbackFormId: null, nurtureSeriesId: null, templates: { whatsapp: null, email: null }, sendScope: "everyone", sendUserIds: [], status: "active" });
const inputOf = (v: DemoVideo): DemoInput => ({ productId: v.productId, title: v.title, description: v.description, tag: v.tag, videoUrl: v.videoUrl, thumbnailUrl: v.thumbnailUrl, durationSec: v.durationSec, feedbackFormId: v.feedbackFormId, nurtureSeriesId: v.nurtureSeriesId, templates: { ...v.templates }, sendScope: v.sendScope, sendUserIds: [...v.sendUserIds], status: v.status });

export function DemoManagerPage() {
  const toast = useToast();
  const [view, setView] = useState<LmsDemoView | null>(null);
  const [gen, setGen] = useState(0);
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<{ id: string | null; input: DemoInput; saved: string } | null>(null);
  const [logState, setLogState] = useState<{ id: string; log: ContentLogRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [tried, setTried] = useState(false);
  const [watch, setWatch] = useState<DemoVideo | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => { let live = true; lmsGetDemoVideos().then((v) => { if (live) setView(v); }); return () => { live = false; }; }, [gen]);
  useEffect(() => {
    const id = editing?.id;
    if (!id) return;
    let live = true; lmsGetDemoLog(id).then((r) => { if (live) setLogState({ id, log: r.log }); });
    return () => { live = false; };
  }, [editing?.id, gen]);

  const data = view?.data ?? null;
  const productById = useMemo(() => new Map((data?.products ?? []).map((p) => [p.id, p])), [data]);
  if (!view) return <div className="card grow"><div className="empty">Loading demo videos…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Demo videos could not be loaded."}</div></div>;
  if (!view.ready || !data) return <NotReady message={view.message} />;
  const canEdit = view.canEdit;

  const nameIn = (items: LinkOption[], id: string | null) => (id ? items.find((x) => x.id === id)?.name ?? "—" : "—");
  const productName = (id: string | null) => { const p = id ? productById.get(id) : null; return p ? displayProductLabel(p) : "—"; };
  const source = tab === "all" ? data.videos : data.videos.filter((v) => v.status === tab);
  const needle = q.trim().toLowerCase();
  const list = needle ? source.filter((v) => [v.code, v.title, v.description, v.tag, productName(v.productId)].join(" ").toLowerCase().includes(needle)) : source;

  const dirty = editing ? JSON.stringify(editing.input) !== editing.saved : false;
  const open = (v: DemoVideo | null) => {
    if (editing && dirty && !confirm("Discard the changes to the demo video you are editing?")) return;
    const input = v ? inputOf(v) : blank();
    setEditing({ id: v?.id ?? null, input, saved: JSON.stringify(input) }); setTried(false);
    setTimeout(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const close = () => { if (dirty && !confirm("Discard your changes?")) return; setEditing(null); };
  const set = <K extends keyof DemoInput>(k: K, v: DemoInput[K]) => setEditing((e) => e && ({ ...e, input: { ...e.input, [k]: v } }));
  const save = async () => {
    if (!editing) return;
    setTried(true);
    const issues = demoIssues(editing.input);
    if (issues.length) { toast(issues[0]); return; }
    setBusy(true);
    const r = await lmsSaveDemoVideo(editing.id, editing.input);
    setBusy(false); toast(r.message);
    if (!r.ok) return;
    setEditing({ id: r.id ?? editing.id, input: editing.input, saved: JSON.stringify(editing.input) }); setTried(false);
    setGen((g) => g + 1);
  };

  const exportCsv = () => downloadCsv("lms-demo-videos", ["Code", "Video name", "Description", "Tag", "Product", "Length", "Feedback form", "Nurture series", "Who can send", "Status", "Sent", "Video link"],
    data.videos.map((v) => [v.code, v.title, v.description, v.tag, productName(v.productId), fmtLen(v.durationSec), nameIn(data.forms.items, v.feedbackFormId), nameIn(data.series.items, v.nurtureSeriesId), SEND_SCOPES.find((s) => s.v === v.sendScope)?.l ?? v.sendScope, v.status, v.sent, v.videoUrl ?? ""]));

  const log = editing?.id && logState?.id === editing.id ? logState.log : null;
  const cur = editing?.id ? data.videos.find((v) => v.id === editing.id) ?? null : null;
  const e = editing?.input;
  const issues = e && tried ? demoIssues(e) : [];
  const editable = canEdit;
  return <>
    <PageHead title="Demo video manager" sub={<>Videos Ambassadors can show and send. Each has a feedback form and a nurture series.{canEdit ? "" : " You have view access only."}</>}>
      <button className="btn" onClick={exportCsv} disabled={!data.videos.length}><Icon n="download" s="s" />Export</button>
      {canEdit && <button className="btn red" onClick={() => open(null)}><Icon n="plus" s="s" />Add demo video</button>}
    </PageHead>

    <div className="card">
      <div className="tabs">
        {([["all", "All", data.videos.length], ["active", "Active", data.videos.filter((v) => v.status === "active").length], ["hidden", "Hidden", data.videos.filter((v) => v.status === "hidden").length]] as [Tab, string, number][]).map(([k, l, c]) =>
          <button key={k} className={`tab ${tab === k ? "on" : ""}`} onClick={() => setTab(k)}>{l} <span className="lms-cnt">{c}</span></button>)}
        <span style={{ flex: 1 }} />
        <div className="lms-search"><Icon n="search" s="s" /><input value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="Search code, name, tag or product" /></div>
      </div>
      {list.length ? <div className="lms-scroll"><table className="lt lms-demo">
        <thead><tr><th>Code</th><th>Video name</th><th>Description</th><th>Tag</th><th>Product</th><th>Thumbnail</th><th>Length</th><th>Feedback form</th><th>Nurture series</th><th>Status</th><th title="Times this video has been sent">Sent</th><th /></tr></thead>
        <tbody>{list.map((v) => <tr key={v.id} className={editing?.id === v.id ? "sel" : ""}>
          <td className="code">{v.code}</td>
          <td><b>{v.title}</b></td>
          <td className="desc">{v.description || <span className="mut">—</span>}</td>
          <td>{v.tag ? <span className="lms-tagl"><span>{v.tag}</span></span> : <span className="mut">—</span>}</td>
          <td style={{ whiteSpace: "nowrap" }}>{productName(v.productId)}</td>
          <td><Thumb url={v.thumbnailUrl} onClick={v.videoUrl ? () => setWatch(v) : undefined} /></td>
          <td className="num">{fmtLen(v.durationSec)}</td>
          <td>{nameIn(data.forms.items, v.feedbackFormId)}</td>
          <td>{nameIn(data.series.items, v.nurtureSeriesId)}</td>
          <td><StatusPill status={v.status} /></td>
          <td className="num">{v.sent}</td>
          <td style={{ textAlign: "right" }}><button className="btn sm" onClick={() => open(v)}>{canEdit ? "Edit" : "View"}</button></td>
        </tr>)}</tbody>
      </table></div>
        : <div className="empty"><Icon n="play" s="l" /><div style={{ marginTop: 8 }}>{needle ? "No demo video matches that search." : data.videos.length ? "Nothing here." : canEdit ? "No demo videos yet. Add the first one — it gets the code DV-001." : "No demo videos yet."}</div></div>}
      <div className="foot">The code is numbered automatically and never changes, so renaming a video never breaks links or analytics. Hidden videos leave the demo library, but links already sent keep working until they expire.</div>
    </div>

    {editing && e && <div ref={formRef} className="lms-grid2 lms-edit">
      <div className="card">
        <div className="card-h"><span className="hi" style={toneStyle("sky")}><Icon n="play" /></span><h3>{editing.id ? `${cur?.code ?? ""} · ${canEdit ? "edit" : "view"} demo video` : "Add demo video"}</h3>
          {dirty && editable && <span className="chg" style={{ marginLeft: 8 }}><Icon n="edit" s="s" />Unsaved</span>}
          <span style={{ flex: 1 }} /><button className="ib" onClick={close} title="Close"><Icon n="x" /></button></div>
        <div className="card-b lms-form">
          <div className="lms-f2">
            <div className="fld"><label>Video code</label><input disabled value={cur ? cur.code : `${data.nextCode} (automatic)`} /></div>
            <div className={`fld ${tried && !e.productId ? "miss" : ""}`}><label>Product</label>
              <select disabled={!editable} value={e.productId ?? ""} onChange={(ev) => set("productId", ev.target.value || null)}>
                <option value="">Pick a product</option>
                {data.products.map((p) => <option key={p.id} value={p.id}>{displayProductLabel(p)} · {p.name}</option>)}
                {e.productId && !productById.has(e.productId) && <option value={e.productId}>Product no longer active</option>}
              </select></div>
          </div>
          <div className="lms-f2">
            <div className={`fld ${tried && !e.title.trim() ? "miss" : ""}`}><label>Video name</label><input disabled={!editable} maxLength={160} value={e.title} placeholder="e.g. Owner's cockpit on mobile" onChange={(ev) => set("title", ev.target.value)} /></div>
            <div className="fld"><label>Tag</label><input disabled={!editable} maxLength={40} list="lms-demo-tags" value={e.tag} placeholder="e.g. Altus OS, Case study" onChange={(ev) => set("tag", ev.target.value)} />
              <datalist id="lms-demo-tags">{data.tags.map((t) => <option key={t} value={t} />)}</datalist></div>
          </div>
          <div className="fld"><label>Description</label><input disabled={!editable} maxLength={500} value={e.description} placeholder="One line the Ambassador sees in the library" onChange={(ev) => set("description", ev.target.value)} /></div>
          <MediaBox value={{ videoUrl: e.videoUrl, thumbnailUrl: e.thumbnailUrl, durationSec: e.durationSec }} disabled={!editable} onBusy={setUploading}
            onChange={(m) => setEditing((x) => x && ({ ...x, input: { ...x.input, ...m } }))} />
        </div>
      </div>

      <div className="card">
        <div className="card-h"><span className="hi" style={toneStyle("lav")}><Icon n="layers" /></span><h3>Links to</h3></div>
        <div className="card-b lms-form">
          <LinkPick label="Feedback form at the end" value={e.feedbackFormId} options={data.forms} none="No feedback form" empty="No feedback forms yet — they are built under Feedback forms." disabled={!editable} onChange={(v) => set("feedbackFormId", v)} />
          <LinkPick label="Nurture series after send" value={e.nurtureSeriesId} options={data.series} none="No nurture series" empty="No nurture series yet — they are built under Nurture series." disabled={!editable} onChange={(v) => set("nurtureSeriesId", v)} />
          <div className="lms-f2">
            <LinkPick label="WhatsApp template" value={e.templates.whatsapp} options={{ ready: data.templates.ready, items: data.templates.items.filter((t) => !t.channel || t.channel === "whatsapp") }} none="Default demo message" empty="No message templates yet — default demo message is used." disabled={!editable} onChange={(v) => set("templates", { ...e.templates, whatsapp: v })} />
            <LinkPick label="Email template" value={e.templates.email} options={{ ready: data.templates.ready, items: data.templates.items.filter((t) => !t.channel || t.channel === "email") }} none="Default demo email" empty="No message templates yet — default demo email is used." disabled={!editable} onChange={(v) => set("templates", { ...e.templates, email: v })} />
          </div>
          <div className="fld"><label>Who can send</label>
            <select disabled={!editable} value={e.sendScope} onChange={(ev) => set("sendScope", ev.target.value as DemoInput["sendScope"])}>{SEND_SCOPES.map((s) => <option key={s.v} value={s.v}>{s.l}</option>)}</select></div>
          {e.sendScope === "selected" && <PeoplePick people={data.people} value={e.sendUserIds} disabled={!editable} bad={tried && !e.sendUserIds.length} onChange={(ids) => set("sendUserIds", ids)} />}
          <div className="fld"><label>Status</label>
            <span className="seg" style={{ marginTop: 2 }}>
              <button type="button" className={e.status === "active" ? "on" : ""} disabled={!editable} onClick={() => set("status", "active")}>Active</button>
              <button type="button" className={e.status === "hidden" ? "on" : ""} disabled={!editable} onClick={() => set("status", "hidden")}>Hidden</button>
            </span>
            <div className="lms-hint">{e.status === "active" ? "Shown in the demo library to everyone under \"Who can send\"." : "Not in the library. Links already sent keep working until they expire."}</div></div>
          {issues.length > 0 && <div className="lms-issues"><ul>{issues.map((p) => <li key={p}>{p}</li>)}</ul></div>}
          {editable && <div className="lms-row">
            <button className="btn" onClick={close}>Cancel</button>
            <span style={{ flex: 1 }} />
            <button className="btn red" disabled={busy || uploading || (!!editing.id && !dirty)} onClick={() => void save()}><Icon n="check" s="s" />{busy ? "Saving…" : e.status === "active" ? "Save and publish" : "Save as hidden"}</button>
          </div>}
          {uploading && <div className="lms-hint" style={{ textAlign: "right" }}>Saving is held until the upload finishes.</div>}
        </div>
      </div>
    </div>}

    {editing?.id && <div className="card">
      <div className="card-h"><span className="hi" style={toneStyle("slate")}><Icon n="clock" /></span><h3>History · {cur?.code}</h3><span className="sub">Every change, with who and when</span></div>
      {log ? <History log={log} /> : <div className="empty" style={{ padding: 20 }}>Loading…</div>}
    </div>}

    {watch && <Win title={<>{watch.code} · {watch.title}</>} onClose={() => setWatch(null)}><div className="win-b lms">
      <div className="lms-player"><video src={watch.videoUrl ?? undefined} poster={watch.thumbnailUrl ?? undefined} controls autoPlay playsInline /></div>
      <div className="pv-h" style={{ marginTop: 8 }}><StatusPill status={watch.status} /><span className="mut">{productName(watch.productId)} · {fmtLen(watch.durationSec)} · sent {watch.sent} time{watch.sent === 1 ? "" : "s"}</span></div>
      {watch.description && <p className="mut" style={{ margin: "6px 0 0" }}>{watch.description}</p>}
    </div></Win>}
  </>;
}

/** A "Links to" picker. Until the phase that builds those items has data, it says so plainly. */
function LinkPick({ label, value, options, none, empty, disabled, onChange }: { label: string; value: string | null; options: { ready: boolean; items: LinkOption[] }; none: string; empty: string; disabled: boolean; onChange: (v: string | null) => void }) {
  const has = options.items.length > 0;
  return <div className="fld"><label>{label}</label>
    <select disabled={disabled || (!has && !value)} value={value ?? ""} onChange={(ev) => onChange(ev.target.value || null)}>
      <option value="">{none}</option>
      {options.items.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
      {value && !options.items.some((o) => o.id === value) && <option value={value}>No longer available</option>}
    </select>
    {!has && <div className="lms-hint">{empty}</div>}
  </div>;
}

function PeoplePick({ people, value, disabled, bad, onChange }: { people: { id: string; name: string; kind: "ambassador" | "staff" }[]; value: string[]; disabled: boolean; bad: boolean; onChange: (ids: string[]) => void }) {
  const [q, setQ] = useState("");
  const sel = new Set(value);
  const needle = q.trim().toLowerCase();
  const shown = needle ? people.filter((p) => p.name.toLowerCase().includes(needle)) : people;
  const toggle = (id: string) => onChange(sel.has(id) ? value.filter((x) => x !== id) : [...value, id]);
  return <div className={`fld ${bad ? "miss" : ""}`}><label>People who can send · {value.length} picked</label>
    <div className="lms-search in"><Icon n="search" s="s" /><input value={q} onChange={(ev) => setQ(ev.target.value)} placeholder="Search people" /></div>
    <div className="lms-people">
      {(["ambassador", "staff"] as const).map((k) => {
        const group = shown.filter((p) => p.kind === k);
        if (!group.length) return null;
        return <div key={k}><div className="rg-h">{k === "ambassador" ? "Ambassadors" : "Staff"}</div>
          {group.map((p) => <Check key={p.id} on={sel.has(p.id)} disabled={disabled} onChange={() => toggle(p.id)} label={p.name} />)}</div>;
      })}
      {!shown.length && <div className="mut" style={{ padding: 8 }}>No one matches.</div>}
    </div>
    {value.some((id) => !people.some((p) => p.id === id)) && <div className="lms-hint"><Pill tone="butter">Some picked people are no longer active</Pill></div>}
  </div>;
}
