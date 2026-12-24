"use client";
// Demo videos (screens A5–A8). A5 is the library with Gmail-style ticking (header menu, shift-click range,
// the selection survives search and filters) and "Show on my laptop"; A6 is the one send form for one
// prospect, with live Do Not Call / existing-lead checks; A7 is the confirmation with WhatsApp, email and
// copy; A8 is the recipients drawer behind "Times sent". Raw video links are never shown — every link is
// created by a send, so each one is tracked to a named prospect. The server (app/lib/lms/sharing.ts)
// repeats every check.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lmsCheckProspect, lmsDemoLibrary, lmsRecipients, lmsSendDemo, lmsShareEvent } from "@/app/crm/lms-actions";
import { fmtLen } from "@/app/lib/lms/content-types";
import {
  CHANNEL_LABEL, INTERESTS, MAX_SHARE_VIDEOS, RELATIONS, buildShareMessage, feedbackHover, feedbackText, mailUrl, phoneKey, validEmail, validPhone, waUrl,
  type LibVideo, type LibraryView, type ProspectCheck, type Recipient, type ShareChannel, type ShareResult,
} from "@/app/lib/lms/sharing-types";
import { useCrm } from "../context";
import { Icon, Pill, Tiles, Win, fdate, fdt, useToast } from "../ui";
import { Check, PageHead, Thumb, downloadCsv } from "./parts";
import { FeedbackPill, LeadStatePill, NotSetUp, openLeadById } from "./share-parts";

const PAGE = 25;
type Sort = "code" | "most" | "recent" | "name";
type Form = { ids: string[]; inPerson: boolean; key: number };

export function DemoVideosPage() {
  const [view, setView] = useState<Awaited<ReturnType<typeof lmsDemoLibrary>> | null>(null);
  const load = useCallback(() => { lmsDemoLibrary().then(setView); }, []);
  useEffect(() => { let live = true; lmsDemoLibrary().then((v) => { if (live) setView(v); }); return () => { live = false; }; }, []);
  if (!view) return <div className="card grow"><div className="empty">Loading demo videos…</div></div>;
  if (!view.ok) return <div className="card grow"><div className="empty">{view.message ?? "Demo videos could not be loaded."}</div></div>;
  if (!view.ready || !view.data) return <NotSetUp message={view.message} />;
  return <Library data={view.data} reload={load} />;
}

function Library({ data, reload }: { data: LibraryView; reload: () => void }) {
  const toast = useToast();
  const [q, setQ] = useState(""); const [tag, setTag] = useState(""); const [product, setProduct] = useState(""); const [sort, setSort] = useState<Sort>("code");
  const [sel, setSel] = useState<string[]>([]); const [anchor, setAnchor] = useState<string | null>(null);
  const [page, setPage] = useState(1); const [menu, setMenu] = useState(false);
  const [play, setPlay] = useState<LibVideo | null>(null); const [laptop, setLaptop] = useState<LibVideo[] | null>(null);
  const [form, setForm] = useState<Form | null>(null); const [recip, setRecip] = useState<LibVideo | null>(null);
  const byId = useMemo(() => new Map(data.videos.map((v) => [v.id, v])), [data.videos]);
  const counters = data.scope !== "none";

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = data.videos.filter((v) => (!needle || [v.code, v.title, v.description, v.tag, v.productCode].join(" ").toLowerCase().includes(needle)) && (!tag || v.tag === tag) && (!product || v.productCode === product));
    const by: Record<Sort, (a: LibVideo, b: LibVideo) => number> = {
      code: (a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }), most: (a, b) => b.timesSent - a.timesSent || a.code.localeCompare(b.code),
      recent: (a, b) => (b.lastSentAt ?? "").localeCompare(a.lastSentAt ?? "") || a.code.localeCompare(b.code), name: (a, b) => a.title.localeCompare(b.title),
    };
    return [...list].sort(by[sort]);
  }, [data.videos, q, tag, product, sort]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE)); const pg = Math.min(page, pages);
  const pageRows = rows.slice((pg - 1) * PAGE, pg * PAGE);
  const selected = sel.map((id) => byId.get(id)).filter((v): v is LibVideo => !!v);
  const onPage = pageRows.filter((v) => sel.includes(v.id)).length;

  /** Click / shift-click: a shift-click ticks every row between the last clicked row and this one. */
  const tick = (v: LibVideo, shift: boolean) => {
    const ids = rows.map((r) => r.id);
    if (shift && anchor && ids.includes(anchor)) {
      const [a, b] = [ids.indexOf(anchor), ids.indexOf(v.id)].sort((x, y) => x - y);
      const range = ids.slice(a, b + 1);
      setSel((s) => [...s, ...range.filter((id) => !s.includes(id))]);
    } else setSel((s) => (s.includes(v.id) ? s.filter((x) => x !== v.id) : [...s, v.id]));
    setAnchor(v.id);
  };
  const addAll = (list: LibVideo[]) => setSel((s) => [...s, ...list.map((v) => v.id).filter((id) => !s.includes(id))]);
  const openForm = (ids: string[], inPerson = false) => {
    if (!data.canSend) { toast("Sending demo videos is not open for your role."); return; }
    if (ids.length > MAX_SHARE_VIDEOS) { toast(`Send at most ${MAX_SHARE_VIDEOS} videos at a time.`); return; }
    setForm({ ids, inPerson, key: Date.now() });
  };
  const exportCsv = () => downloadCsv("demo-videos", ["Sr. No.", "Video code", "Video name", "Description", "Tag", "Product", "Length", "Last sent on", "No. of times sent"],
    rows.map((v, i) => [i + 1, v.code, v.title, v.description, v.tag, v.productCode, fmtLen(v.durationSec), v.lastSentAt ? fdate(v.lastSentAt) : "", counters ? v.timesSent : ""]));
  const share = async () => {
    const t = data.tiles;
    const text = `Demo videos: ${t.sentMonth} sent this month to ${t.prospectsMonth} prospect${t.prospectsMonth === 1 ? "" : "s"} · ${t.openedProspects} opened · ${t.inProgress} leads in progress.`;
    try { if (navigator.share) { await navigator.share({ title: "Demo videos", text }); return; } await navigator.clipboard.writeText(text); toast("Summary copied — paste it anywhere."); } catch { /* closed */ }
  };
  const t = data.tiles;
  const openedPct = t.prospectsMonth ? Math.round((t.openedProspects / t.prospectsMonth) * 100) : 0;

  return <>
    <PageHead title="Demo videos" sub={data.canSend ? `Show them on your laptop, or send them to anyone. Every send becomes a lead for ${data.sender.isAmbassador ? "you and your Sales Executive" : "you"}.` : "Every demo video, how often it was sent and to whom."}>
      <button className="btn" onClick={exportCsv} disabled={!rows.length}><Icon n="download" s="s" />Export</button>
      {counters && <button className="btn" onClick={() => void share()}><Icon n="send" s="s" />Share</button>}
    </PageHead>

    {counters && <Tiles items={[
      { label: "Sent this month", value: t.sentMonth, sub: `to ${t.prospectsMonth} prospect${t.prospectsMonth === 1 ? "" : "s"}`, tone: "white", icon: "send" },
      { label: "Opened", value: t.openedProspects, sub: t.prospectsMonth ? `${openedPct}% of prospects` : "no sends this month", tone: "white", icon: "play" },
      { label: "Feedback received", value: t.feedback, sub: `${t.hot} hot`, tone: "white", icon: "note" },
      { label: "Leads in progress", value: t.inProgress, sub: `${t.meetings} meeting${t.meetings === 1 ? "" : "s"} booked`, tone: "white", icon: "users" },
      { label: "Won", value: t.won, sub: `from ${t.prospects} prospect${t.prospects === 1 ? "" : "s"} so far`, tone: "white", icon: "trophy" },
    ]} />}

    <div className="card">
      <div className="lms-filters">
        <div className="lms-search" style={{ margin: 0 }}><Icon n="search" s="s" /><input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search code, name, tag…" /></div>
        <select className="lms-in" value={tag} onChange={(e) => { setTag(e.target.value); setPage(1); }}><option value="">All tags</option>{data.tags.map((x) => <option key={x}>{x}</option>)}</select>
        <select className="lms-in" value={product} onChange={(e) => { setProduct(e.target.value); setPage(1); }}><option value="">All products</option>{data.products.map((x) => <option key={x}>{x}</option>)}</select>
        <select className="lms-in" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
          <option value="code">Sort: video code</option>{counters && <option value="most">Sort: most sent</option>}<option value="recent">Sort: last sent by me</option><option value="name">Sort: name</option>
        </select>
      </div>
      {selected.length > 0 && <div className="lms-selbar">
        <b>{selected.length} selected</b>
        <span className="codes">{selected.slice(0, 6).map((v) => v.code).join(", ")}{selected.length > 6 ? ` +${selected.length - 6}` : ""}</span>
        <span style={{ flex: 1 }} />
        <button className="btn sm" onClick={() => setLaptop(selected)}><Icon n="play" s="s" />Show on my laptop</button>
        <button className="btn sm ghost" onClick={() => setSel([])}>Clear</button>
        {data.canSend && <button className="btn sm red" onClick={() => openForm(sel)}><Icon n="send" s="s" />Send {selected.length} video{selected.length === 1 ? "" : "s"}</button>}
      </div>}
      <div className="lms-scroll">
        <table className="lt lms-demo lms-lib">
          <thead><tr>
            <th className="ck"><span className="lms-hck">
              <input type="checkbox" checked={pageRows.length > 0 && onPage === pageRows.length} ref={(el) => { if (el) el.indeterminate = onPage > 0 && onPage < pageRows.length; }}
                onChange={() => (onPage === pageRows.length ? setSel((s) => s.filter((id) => !pageRows.some((v) => v.id === id))) : addAll(pageRows))} aria-label="Select all on this page" />
              <button className="ib" onClick={() => setMenu((m) => !m)} title="Select"><Icon n="chevd" s="s" /></button>
              {menu && <div className="lms-menu" onMouseLeave={() => setMenu(false)}>
                <button onClick={() => { addAll(pageRows); setMenu(false); }}>Select all on this page</button>
                {(tag ? [tag] : data.tags).map((tg) => <button key={tg} onClick={() => { addAll(data.videos.filter((v) => v.tag === tg)); setMenu(false); }}>Select all in tag “{tg}”</button>)}
                <button onClick={() => { setSel([]); setMenu(false); }}>None</button>
              </div>}
            </span></th>
            <th>Sr.</th><th>Video code</th><th>Video name</th><th>Description</th><th>Tag</th><th>Thumbnail</th><th>Video link</th><th>Last sent on</th>{counters && <th>Times sent</th>}
          </tr></thead>
          <tbody>
            {pageRows.map((v, i) => <tr key={v.id} className={sel.includes(v.id) ? "sel" : ""} onClick={(e) => { if (!(e.target as HTMLElement).closest("button,input,.lms-thumb")) tick(v, e.shiftKey); }}>
              <td className="ck"><input type="checkbox" checked={sel.includes(v.id)} onClick={(e) => { e.stopPropagation(); tick(v, e.shiftKey); }} onChange={() => { /* handled on click for shift */ }} aria-label={`Select ${v.code}`} /></td>
              <td className="num">{(pg - 1) * PAGE + i + 1}</td>
              <td className="code">{v.code}</td>
              <td><b>{v.title}</b><div className="h">{fmtLen(v.durationSec)}{v.productCode ? ` · ${v.productCode}` : ""}</div></td>
              <td className="desc">{v.description || "—"}</td>
              <td>{v.tag ? <span className="lms-tagl"><span>{v.tag}</span></span> : "—"}</td>
              <td><Thumb url={v.thumbnailUrl} onClick={() => setPlay(v)} /></td>
              <td className="mut nowrap"><Icon n="key" s="s" /> via Send only</td>
              <td className="num">{v.lastSentAt ? fdate(v.lastSentAt) : "—"}</td>
              {counters && <td className="num"><button className="lnk lms-times" title="Double click to see who received it" onDoubleClick={() => setRecip(v)} onClick={(e) => e.stopPropagation()}>{v.timesSent}</button>
                <button className="ib" title="Who received it" onClick={() => setRecip(v)}><Icon n="ext" s="s" /></button></td>}
            </tr>)}
            {!pageRows.length && <tr><td colSpan={counters ? 10 : 9}><div className="empty">{data.videos.length ? "No video matches these filters." : "No demo videos are open for you yet. The admin adds them in the Demo video manager."}</div></td></tr>}
          </tbody>
        </table>
      </div>
      <div className="foot lms-row"><span>{rows.length} video{rows.length === 1 ? "" : "s"}{sel.length ? ` · ${sel.length} selected (kept while you search or filter)` : ""} · Shift-click ticks a range</span><span style={{ flex: 1 }} />
        {pages > 1 && <><button className="btn sm" disabled={pg <= 1} onClick={() => setPage(pg - 1)}><Icon n="chevl" s="s" /></button><span>Page {pg} of {pages}</span><button className="btn sm" disabled={pg >= pages} onClick={() => setPage(pg + 1)}><Icon n="chevr" s="s" /></button></>}
      </div>
    </div>

    {play && <Win title={`${play.code} · ${play.title}`} onClose={() => setPlay(null)}><div className="win-b lms">
      {play.videoUrl ? <video className="lms-big" src={play.videoUrl} poster={play.thumbnailUrl ?? undefined} controls autoPlay playsInline controlsList="nodownload" disablePictureInPicture onContextMenu={(e) => e.preventDefault()} />
        : <div className="empty">This video has no file yet.</div>}
      {play.description && <p className="mut" style={{ margin: "8px 0 0" }}>{play.description}</p>}
      <div className="lms-row" style={{ marginTop: 12 }}><span style={{ flex: 1 }} />
        <button className="btn" onClick={() => setPlay(null)}>Close</button>
        {data.canSend && <button className="btn red" onClick={() => { const v = play; setPlay(null); openForm([v.id], true); }}><Icon n="user" s="s" />Shown in person</button>}
      </div>
    </div></Win>}

    {laptop && <Laptop videos={laptop} canSend={data.canSend} onClose={() => setLaptop(null)} onSend={(ids) => { setLaptop(null); openForm(ids, true); }} />}

    {form && <SendForm key={form.key} all={data.videos} initial={form.ids} inPerson={form.inPerson} sender={data.sender.name} isAmbassador={data.sender.isAmbassador} expiryDays={data.linkExpiryDays}
      onClose={(sent) => { setForm(null); if (sent) { setSel([]); reload(); } }} onAnother={(ids) => { setForm({ ids, inPerson: false, key: Date.now() }); reload(); }} />}

    {recip && <Recipients video={recip} scope={data.scope} onClose={() => setRecip(null)} />}
  </>;
}

/* ---------- Show on my laptop: the ticked videos full screen, one after another ---------- */
function Laptop({ videos, canSend, onClose, onSend }: { videos: LibVideo[]; canSend: boolean; onClose: () => void; onSend: (ids: string[]) => void }) {
  const [i, setI] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  const done = i >= videos.length;
  const v = done ? null : videos[i];
  // Full screen once, when it opens; leaving it (Esc) keeps the overlay until Close.
  useEffect(() => {
    const el = box.current;
    if (el && !document.fullscreenElement) el.requestFullscreen?.().catch(() => { /* the page stays as an overlay */ });
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !document.fullscreenElement) closeRef.current(); };
    document.addEventListener("keydown", k);
    return () => { document.removeEventListener("keydown", k); if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); };
  }, []);
  return <div className="lms-laptop" ref={box}>
    <div className="lt-h"><b>{v ? `${i + 1} of ${videos.length} · ${v.code} · ${v.title}` : "That was every video"}</b><span style={{ flex: 1 }} />
      <button className="btn sm" disabled={i === 0} onClick={() => setI(i - 1)}><Icon n="chevl" s="s" />Previous</button>
      <button className="btn sm" disabled={done} onClick={() => setI(i + 1)}>Next<Icon n="chevr" s="s" /></button>
      <button className="btn sm" onClick={onClose}><Icon n="x" s="s" />Close</button>
    </div>
    {v ? (v.videoUrl ? <video key={v.id} src={v.videoUrl} poster={v.thumbnailUrl ?? undefined} controls autoPlay playsInline controlsList="nodownload" disablePictureInPicture onEnded={() => setI(i + 1)} onContextMenu={(e) => e.preventDefault()} />
      : <div className="lt-end"><p>{v.code} has no video file yet.</p><button className="btn" onClick={() => setI(i + 1)}>Skip</button></div>)
      : <div className="lt-end"><Icon n="check" s="l" /><h3>Like what you saw?</h3><p>Send these {videos.length} video{videos.length === 1 ? "" : "s"} to him so he can watch again — it takes a minute.</p>
        <div className="lms-row" style={{ justifyContent: "center" }}><button className="btn" onClick={() => setI(0)}>Play again</button>{canSend && <button className="btn red" onClick={() => onSend(videos.map((x) => x.id))}><Icon n="send" s="s" />Send to him</button>}</div></div>}
  </div>;
}

/* ---------- A6 send form · A7 sent ---------- */
type Draft = { name: string; phone: string; email: string; company: string; city: string; relation: string; interests: string[]; channel: ShareChannel; consent: boolean; personal: string };
const emptyDraft = (inPerson: boolean): Draft => ({ name: "", phone: "", email: "", company: "", city: "", relation: "", interests: [], channel: inPerson ? "in_person" : "whatsapp", consent: false, personal: "" });

function SendForm({ all, initial, inPerson, sender, isAmbassador, expiryDays, onClose, onAnother }: {
  all: LibVideo[]; initial: string[]; inPerson: boolean; sender: string; isAmbassador: boolean; expiryDays: number;
  onClose: (sent: boolean) => void; onAnother: (ids: string[]) => void;
}) {
  const toast = useToast();
  const [d, setD] = useState<Draft>(() => emptyDraft(inPerson));
  const [ids, setIds] = useState<string[]>(initial);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState<ShareResult | null>(null);
  const [check, setCheck] = useState<{ key: string; data: ProspectCheck | null; message?: string } | null>(null);
  const set = (p: Partial<Draft>) => setD((x) => ({ ...x, ...p }));
  const byId = useMemo(() => new Map(all.map((v) => [v.id, v])), [all]);
  const videos = ids.map((id) => byId.get(id)).filter((v): v is LibVideo => !!v);

  // Live check, half a second after typing stops. The result is kept with the number it was for, so an
  // older answer never shows against a newer number.
  const phoneOk = validPhone(d.phone); const emailOk = !!d.email.trim() && validEmail(d.email);
  const checkKey = phoneOk || emailOk ? `${phoneOk ? phoneKey(d.phone) : ""}|${emailOk ? d.email.trim().toLowerCase() : ""}` : "";
  useEffect(() => {
    if (!checkKey) return;
    let live = true;
    const t = setTimeout(() => { lmsCheckProspect(d.phone, emailOk ? d.email : "").then((r) => { if (live) setCheck({ key: checkKey, data: r.data, message: r.ok ? undefined : r.message }); }); }, 500);
    return () => { live = false; clearTimeout(t); };
  }, [checkKey]); // eslint-disable-line react-hooks/exhaustive-deps -- checkKey already encodes phone and email
  const result = check && check.key === checkKey ? check : null;
  const blocked = !!result?.data?.blocked;

  const problems: string[] = [];
  if (d.name.trim().length < 2) problems.push("full name");
  if (!phoneOk) problems.push("mobile");
  if (d.email.trim() && !emailOk) problems.push("a valid email");
  if (d.channel === "email" && !emailOk) problems.push("email (to send by email)");
  if (!d.consent) problems.push("consent");
  if (!videos.length) problems.push("at least one video");
  const canSend = !problems.length && !!result?.data && !blocked && !busy;

  const preview = buildShareMessage({ prospect: d.name || "Sandeep", sender, personal: d.personal, links: videos.map((v) => ({ title: v.title, url: null })) });
  const submit = async () => {
    setBusy(true); setErr(null);
    const r = await lmsSendDemo({ ...d, videoIds: ids });
    setBusy(false);
    if (!r.ok || !r.data) { setErr(r.message ?? "The videos could not be sent."); return; }
    setSent(r.data);
  };

  if (sent) return <Sent result={sent} expiryDays={expiryDays} isAmbassador={isAmbassador} onClose={() => onClose(true)} onAnother={() => onAnother(ids)} toast={toast} />;

  const remaining = all.filter((v) => !ids.includes(v.id));
  return <Win title={`Send ${videos.length} demo video${videos.length === 1 ? "" : "s"}`} onClose={() => onClose(false)}><div className="win-b lms">
    <p className="mut" style={{ margin: "0 0 10px" }}>One form for one prospect. We create the lead and the links.</p>
    <div className="lms-send">
      <div className="lms-form" style={{ padding: 0 }}>
        <div className="lms-two">
          <div className="fld"><label>Prospect full name *</label><input value={d.name} maxLength={160} onChange={(e) => set({ name: e.target.value })} placeholder="First and last name" autoFocus /></div>
          <div className="fld"><label>Mobile (WhatsApp) *</label><input value={d.phone} maxLength={30} inputMode="tel" onChange={(e) => set({ phone: e.target.value })} placeholder="98201 41234" /></div>
          <div className="fld"><label>Email{d.channel === "email" ? " *" : ""}</label><input value={d.email} maxLength={254} type="email" onChange={(e) => set({ email: e.target.value })} placeholder="name@company.com" /></div>
          <div className="fld"><label>Company name</label><input value={d.company} maxLength={160} onChange={(e) => set({ company: e.target.value })} /></div>
          <div className="fld"><label>City</label><input value={d.city} maxLength={80} onChange={(e) => set({ city: e.target.value })} /></div>
          <div className="fld"><label>How do you know him?</label><select value={d.relation} onChange={(e) => set({ relation: e.target.value })}><option value="">Choose…</option>{RELATIONS.map((x) => <option key={x}>{x}</option>)}</select></div>
        </div>
        <div className="fld"><label>What is he looking for?</label>
          <div className="lms-chips">{INTERESTS.map((x) => <button type="button" key={x} className={d.interests.includes(x) ? "on" : ""} onClick={() => set({ interests: d.interests.includes(x) ? d.interests.filter((y) => y !== x) : [...d.interests, x] })}>{x}</button>)}</div>
        </div>
        <div className="fld"><label>Send by</label>
          <div className="seg">{([...(inPerson ? [["in_person", "Shown in person"]] : []), ["whatsapp", "WhatsApp"], ["email", "Email"], ["link", "Copy link only"]] as [ShareChannel, string][]).map(([k, l]) =>
            <button type="button" key={k} className={d.channel === k ? "on" : ""} onClick={() => set({ channel: k })}>{l}</button>)}</div>
        </div>
        <Check on={d.consent} onChange={(v) => set({ consent: v })} label={<>He agrees to receive follow-up videos and messages from Altus on WhatsApp and email *</>} />
        {!checkKey ? <div className="lms-check mut">Enter the mobile number to check Do Not Call and existing leads.</div>
          : !result ? <div className="lms-check mut">Checking…</div>
          : result.message ? <div className="lms-check bad">{result.message}</div>
          : result.data?.blocked ? <div className="lms-check bad"><Icon n="ban" s="s" /><b>This person asked not to be contacted.</b> Sending is blocked{result.data.blocked === "do_not_call" ? " (Do Not Call list)" : result.data.blocked === "opted_out" ? " (he pressed Stop messages on a demo page)" : " (marked Not interested / DND)"}.</div>
          : result.data?.existing ? <div className="lms-check warn"><Icon n="info" s="s" /><span><b>Already a lead</b> · {result.data.existing.leadNo ? `${result.data.existing.leadNo} · ` : ""}{result.data.existing.name}{result.data.existing.product ? ` · ${result.data.existing.product}` : ""}{result.data.existing.stage ? ` · ${result.data.existing.stage}` : ""}{result.data.existing.ownerName ? ` · owner ${result.data.existing.ownerName}` : ""}. This send is added to that lead — no duplicate.</span></div>
          : <div className="lms-check ok"><Icon n="check" s="s" /><span>Not on DND · Not an existing lead · Lead will go to {result.data?.ownerIsSender ? (isAmbassador ? "you (no Sales Executive is linked to you yet)" : "you") : `${result.data?.ownerName ?? "your Sales Executive"}${isAmbassador ? " (your Sales Executive)" : ""}`}</span></div>}
      </div>
      <div>
        <div className="lms-sub">Videos in this send</div>
        <div className="lms-sendv">{videos.map((v) => <div key={v.id}><Icon n="play" s="s" /><span><b>{v.code}</b> · {v.title}</span><button className="ib" title="Remove" onClick={() => setIds(ids.filter((x) => x !== v.id))}><Icon n="x" s="s" /></button></div>)}
          {!videos.length && <div className="mut">No video picked.</div>}</div>
        {remaining.length > 0 && ids.length < MAX_SHARE_VIDEOS && <select className="lms-in" style={{ width: "100%", marginTop: 6 }} value="" onChange={(e) => e.target.value && setIds([...ids, e.target.value])}>
          <option value="">+ Add more videos</option>{remaining.map((v) => <option key={v.id} value={v.id}>{v.code} · {v.title}</option>)}</select>}
        <div className="lms-sub" style={{ marginTop: 12 }}>Message preview ({d.channel === "email" ? "Email" : "WhatsApp"})</div>
        <pre className="lms-msg">{preview}</pre>
        <div className="fld"><label>Add a personal line (optional)</label><textarea rows={2} maxLength={500} value={d.personal} onChange={(e) => set({ personal: e.target.value })} placeholder="e.g. Great meeting you at the expo!" /></div>
      </div>
    </div>
    {err && <div className="lms-check bad" style={{ marginTop: 10 }}>{err}</div>}
    <div className="lms-row" style={{ marginTop: 12 }}>
      <span className="mut" style={{ fontSize: 11.5 }}>{problems.length ? `Still needed: ${problems.join(", ")}.` : "Fields marked * are required."}</span><span style={{ flex: 1 }} />
      <button className="btn" onClick={() => onClose(false)}>Cancel</button>
      <button className="btn red" disabled={!canSend} onClick={() => void submit()}><Icon n="send" s="s" />{busy ? "Sending…" : result?.data?.existing ? "Add to lead and send" : "Create lead and send"}</button>
    </div>
  </div></Win>;
}

function Sent({ result: r, expiryDays, isAmbassador, onClose, onAnother, toast }: { result: ShareResult; expiryDays: number; isAmbassador: boolean; onClose: () => void; onAnother: () => void; toast: (m: string) => void }) {
  const log = (kind: "whatsapp" | "email" | "copy") => { void lmsShareEvent(r.shareId, kind); };
  const copy = async () => { try { await navigator.clipboard.writeText(r.message); log("copy"); toast("Message with all links copied."); } catch { toast("Copy was blocked by the browser."); } };
  const due = r.followUpAt ? new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(r.followUpAt)) : null;
  return <Win title="Sent" onClose={onClose}><div className="win-b lms">
    <div className="lms-sent">
      <span className="ok"><Icon n="check" s="l" /></span>
      <div><h3>Sent to {r.prospect}</h3>
        <p className="mut">{r.created ? `Lead ${r.leadNo ? `${r.leadNo} ` : ""}created` : `Added to existing lead${r.leadNo ? ` ${r.leadNo}` : ""}`}{r.stage ? ` · ${r.stage}` : ""}{r.ownerName ? ` · ${r.ownerName}${due ? ` will follow up by ${due}` : " owns this lead"}` : ""}</p></div>
    </div>
    <div className="lms-row" style={{ margin: "12px 0" }}>
      <a className={`btn ${r.channel === "whatsapp" || r.channel === "in_person" ? "red" : ""}`} href={waUrl(r.phone, r.message)} target="_blank" rel="noopener noreferrer" onClick={() => log("whatsapp")}><Icon n="wa" s="s" />Open WhatsApp</a>
      {r.email ? <a className={`btn ${r.channel === "email" ? "red" : ""}`} href={mailUrl(r.email, r.subject, r.message)} onClick={() => log("email")}><Icon n="mail" s="s" />Open email</a>
        : <button className="btn" disabled title="No email was entered"><Icon n="mail" s="s" />Open email</button>}
      <button className={`btn ${r.channel === "link" ? "red" : ""}`} onClick={() => void copy()}><Icon n="copy" s="s" />Copy all links</button>
      <button className="btn" onClick={onAnother}><Icon n="user" s="s" />Send to another person</button>
    </div>
    <div className="lms-sub">Links created</div>
    <table className="lt"><thead><tr><th>Video</th><th>Tracked link</th><th>Status</th></tr></thead><tbody>
      {r.links.map((l) => <tr key={l.code}><td><b>{l.code}</b> · {l.title}</td><td className="mut">{l.url.replace(/^https?:\/\//, "").slice(0, 34)}…</td><td><Pill tone="mint">Created</Pill></td></tr>)}
    </tbody></table>
    <div className="lms-sub" style={{ marginTop: 12 }}>What happens next</div>
    <ul className="lms-next">
      {r.ownerName && <li><b>Now</b> · {r.created ? `${r.ownerName} gets this lead${due ? ` with a follow-up due ${due}` : ""}` : `${r.ownerName} sees this send on the lead`}.</li>}
      <li><b>When {r.prospect.split(" ")[0]} opens a link</b> · you see Opened and Watch % in {isAmbassador ? "My shares" : "Demo shares"}.</li>
      <li><b>Links</b> · each one works for {expiryDays} day{expiryDays === 1 ? "" : "s"} and is tracked to {r.prospect.split(" ")[0]} only.</li>
    </ul>
  </div></Win>;
}

/* ---------- A8 · who received one video ---------- */
function Recipients({ video, scope, onClose }: { video: LibVideo; scope: string; onClose: () => void }) {
  const ctx = useCrm();
  const [rows, setRows] = useState<Recipient[] | null>(null); const [msg, setMsg] = useState<string | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => { let live = true; lmsRecipients(video.id).then((r) => { if (!live) return; setRows(r.data); if (!r.ok) setMsg(r.message ?? null); }); return () => { live = false; }; }, [video.id]);
  const showSender = scope !== "own";
  const needle = q.trim().toLowerCase();
  const list = (rows ?? []).filter((r) => !needle || [r.prospect, r.company, r.senderName ?? "", r.stage ?? ""].join(" ").toLowerCase().includes(needle));
  const people = new Set((rows ?? []).map((r) => r.prospect.toLowerCase())).size;
  const exportCsv = () => downloadCsv(`${video.code}-recipients`, ["Person", "Company", "Sent on", "Via", "Opened", "Watch %", "Feedback", "Answers", "Stage", ...(showSender ? ["Sent by"] : [])],
    list.map((r) => [r.prospect, r.company, fdt(r.sentAt), CHANNEL_LABEL[r.channel], r.opened ? "Opened" : "Not opened", r.opened ? `${r.watchPct}%` : "", feedbackText(r.feedback), feedbackHover(r.feedback).replace(/\n/g, " · "), r.stage ?? "", ...(showSender ? [r.senderName ?? ""] : [])]));
  return <Win drawer title={`${video.code} · ${video.title}`} onClose={onClose}><div className="win-b lms">
    <p className="mut" style={{ margin: "0 0 8px" }}>{rows ? `Sent ${rows.length} time${rows.length === 1 ? "" : "s"} to ${people} ${people === 1 ? "person" : "people"}` : "Loading…"}</p>
    <div className="lms-row"><div className="lms-search in" style={{ flex: 1 }}><Icon n="search" s="s" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search person…" /></div>
      <button className="btn sm" onClick={exportCsv} disabled={!list.length}><Icon n="download" s="s" />Export</button></div>
    {msg && <div className="lms-check bad">{msg}</div>}
    <div className="lms-scroll"><table className="lt"><thead><tr><th>Person</th><th>Sent on</th><th>Via</th><th>Opened</th><th>Watch %</th><th>Feedback</th><th>Stage</th>{showSender && <th>Sent by</th>}</tr></thead><tbody>
      {list.map((r) => <tr key={r.id} className={r.leadId ? "click" : ""} onClick={() => r.leadId && openLeadById(ctx, r.leadId)}>
        <td><b>{r.prospect}</b>{r.company && <div className="h">{r.company}</div>}</td>
        <td className="num">{fdt(r.sentAt)}</td><td>{CHANNEL_LABEL[r.channel]}</td>
        <td>{r.opened ? <Pill tone="mint">Opened</Pill> : <Pill tone="slate">Not opened</Pill>}</td>
        <td className="num">{r.opened ? `${r.watchPct}%` : "—"}</td>
        <td title={feedbackHover(r.feedback)}>{r.feedback ? <FeedbackPill f={r.feedback} /> : "—"}</td>
        <td>{r.stage ?? "—"} <LeadStatePill state={r.state} /></td>
        {showSender && <td>{r.senderName ?? "—"}</td>}
      </tr>)}
      {rows && !list.length && <tr><td colSpan={showSender ? 8 : 7}><div className="empty">{rows.length ? "Nobody matches that search." : "Not sent to anyone yet."}</div></td></tr>}
    </tbody></table></div>
    <p className="mut" style={{ fontSize: 11.5, marginTop: 8 }}>{scope === "own" ? "You see the people you sent it to, and their lead stage." : "Click a person to open the lead."} Hover a feedback to see the answers.</p>
  </div></Win>;
}
