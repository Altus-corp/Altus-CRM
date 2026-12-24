"use client";
// Small building blocks shared by the LMS content screens (learning content, demo video manager):
// the page header, a checkbox, a tag input, status pills, the video/thumbnail box with CDN upload,
// the change history list and CSV export. Styling lives in lms.css.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { cleanMediaUrl, fmtLen, type ContentLogRow } from "@/app/lib/lms/content-types";
import { Icon, Pill, fdt, useToast } from "../ui";
import { frameFromFile, mediaProblem, readVideoLength, uploadLmsMedia } from "./media";

export function PageHead({ title, sub, crumb, children }: { title: ReactNode; sub?: ReactNode; crumb?: ReactNode; children?: ReactNode }) {
  return <div className="lms-head">
    <div>{crumb && <div className="lms-crumb">{crumb}</div>}<h2>{title}</h2>{sub && <p>{sub}</p>}</div>
    <span className="sp" />
    {children && <div className="lms-acts">{children}</div>}
  </div>;
}

export function Check({ on, onChange, label, hint, disabled }: { on: boolean; onChange: (v: boolean) => void; label: ReactNode; hint?: string; disabled?: boolean }) {
  return <label className={`lms-chk ${disabled ? "dis" : ""}`} title={hint}>
    <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    <span className="bx">{on && <Icon n="check" s="s" />}</span><span>{label}</span>
  </label>;
}

export function TagInput({ value, onChange, disabled, max = 12, placeholder = "+ tag" }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean; max?: number; placeholder?: string }) {
  const [text, setText] = useState("");
  const add = () => {
    const t = text.trim().toLowerCase().replace(/\s+/g, " ").slice(0, 30);
    setText("");
    if (t && !value.includes(t) && value.length < max) onChange([...value, t]);
  };
  return <div className="lms-tags">
    {value.map((t) => <span key={t} className="tg">{t}{!disabled && <button type="button" onClick={() => onChange(value.filter((x) => x !== t))} title="Remove"><Icon n="x" s="s" /></button>}</span>)}
    {!disabled && value.length < max && <input value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={add}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1)); }} />}
    {disabled && !value.length && <span className="none">No tags</span>}
  </div>;
}

export function StatusPill({ status }: { status: string }) {
  if (status === "published" || status === "active") return <Pill tone="mint">{status === "active" ? "Active" : "Published"}</Pill>;
  if (status === "draft") return <Pill tone="butter">Draft</Pill>;
  if (status === "hidden") return <Pill tone="slate">Hidden</Pill>;
  return <Pill tone="slate">Archived</Pill>;
}

/** Small dark thumbnail with a play mark, as in the wireframes. */
export function Thumb({ url, onClick }: { url: string | null; onClick?: () => void }) {
  return <span className={`lms-thumb ${onClick ? "click" : ""}`} style={url ? { backgroundImage: `url("${url.replace(/"/g, "%22")}")` } : undefined} onClick={onClick}><Icon n="play" s="s" /></span>;
}

export type Media = { videoUrl: string | null; thumbnailUrl: string | null; durationSec: number | null };

/** The video box of an editor: preview player, upload / replace (to the CDN), paste a CDN link, change
 * the thumbnail. Length is read from the video itself; a thumbnail is taken from the picked file when
 * there is none yet. `onBusy` lets the editor hold Save while a file is still uploading. */
export function MediaBox({ value, onChange, disabled, onBusy }: { value: Media; onChange: (m: Media) => void; disabled?: boolean; onBusy?: (b: boolean) => void }) {
  const toast = useToast();
  const vidRef = useRef<HTMLInputElement>(null); const imgRef = useRef<HTMLInputElement>(null);
  const [prog, setProg] = useState<{ what: string; pct: number } | null>(null);
  const [paste, setPaste] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const busy = (b: boolean) => onBusy?.(b);

  const pickVideo = async (file: File | undefined) => {
    if (!file) return;
    const problem = mediaProblem(file, "video");
    if (problem) { toast(problem); return; }
    busy(true);
    try {
      const [len, frame] = await Promise.all([readVideoLength(file), value.thumbnailUrl ? Promise.resolve(null) : frameFromFile(file)]);
      setProg({ what: "video", pct: 0 });
      const videoUrl = await uploadLmsMedia(file, "video", (pct) => setProg({ what: "video", pct }));
      let thumbnailUrl = value.thumbnailUrl;
      if (frame) { setProg({ what: "thumbnail", pct: 0 }); thumbnailUrl = await uploadLmsMedia(frame, "image", (pct) => setProg({ what: "thumbnail", pct })).catch(() => thumbnailUrl); }
      onChange({ videoUrl, thumbnailUrl, durationSec: len });
      toast(len ? `Video uploaded · length ${fmtLen(len)}.` : "Video uploaded, but its length could not be read. Try another file.");
    } catch (e) { toast(e instanceof Error ? e.message : "The video could not be uploaded."); }
    finally { setProg(null); busy(false); if (vidRef.current) vidRef.current.value = ""; }
  };
  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    const problem = mediaProblem(file, "image");
    if (problem) { toast(problem); return; }
    busy(true);
    try {
      setProg({ what: "thumbnail", pct: 0 });
      const thumbnailUrl = await uploadLmsMedia(file, "image", (pct) => setProg({ what: "thumbnail", pct }));
      onChange({ ...value, thumbnailUrl });
      toast("Thumbnail changed.");
    } catch (e) { toast(e instanceof Error ? e.message : "The thumbnail could not be uploaded."); }
    finally { setProg(null); busy(false); if (imgRef.current) imgRef.current.value = ""; }
  };
  const applyLink = async () => {
    let url: string | null;
    try { url = cleanMediaUrl(paste); } catch (e) { toast((e as Error).message); return; }
    if (!url) return;
    setReading(true); busy(true);
    const len = await readVideoLength(url);
    setReading(false); busy(false);
    onChange({ ...value, videoUrl: url, durationSec: len });
    setPaste(null);
    toast(len ? `Link added · length ${fmtLen(len)}.` : "Link added, but the video could not be read from it. Check that it is a direct link to an MP4 or WebM file.");
  };

  return <div className="lms-media">
    <div className="lms-player">
      {value.videoUrl
        ? <video key={value.videoUrl} src={value.videoUrl} poster={value.thumbnailUrl ?? undefined} controls preload="metadata" playsInline />
        : <div className="ph">{value.thumbnailUrl ? <span className="img" style={{ backgroundImage: `url("${value.thumbnailUrl.replace(/"/g, "%22")}")` }} /> : null}<span className="pm"><Icon n="video" s="l" /><span>No video yet</span></span></div>}
    </div>
    <div className="lms-media-acts">
      {!disabled && <>
        <input ref={vidRef} type="file" accept="video/mp4,video/webm,video/quicktime" hidden onChange={(e) => void pickVideo(e.target.files?.[0])} />
        <input ref={imgRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => void pickImage(e.target.files?.[0])} />
        <button type="button" className="btn sm" disabled={!!prog || reading} onClick={() => vidRef.current?.click()}><Icon n="upload" s="s" />{value.videoUrl ? "Replace video" : "Upload video"}</button>
        <button type="button" className="btn sm" disabled={!!prog || reading} onClick={() => imgRef.current?.click()}><Icon n="camera" s="s" />{value.thumbnailUrl ? "Change thumbnail" : "Upload thumbnail"}</button>
        <button type="button" className="btn sm ghost" disabled={!!prog || reading} onClick={() => setPaste(paste == null ? value.videoUrl ?? "" : null)}><Icon n="ext" s="s" />Paste CDN link</button>
      </>}
      <span className="len">Length <b>{fmtLen(value.durationSec)}</b> <span>(read automatically)</span></span>
    </div>
    {prog && <div className="lms-prog"><div><i style={{ width: `${prog.pct}%` }} /></div><span>Uploading {prog.what}… {prog.pct}%</span></div>}
    {reading && <div className="lms-prog"><span>Reading the video at that link…</span></div>}
    {paste != null && !disabled && <div className="lms-paste">
      <input className="lms-in" autoFocus value={paste} placeholder="https://cdn…/video.mp4" onChange={(e) => setPaste(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void applyLink(); if (e.key === "Escape") setPaste(null); }} />
      <button type="button" className="btn sm red" disabled={!paste.trim() || reading} onClick={() => void applyLink()}>Use link</button>
      <button type="button" className="btn sm" onClick={() => setPaste(null)}>Cancel</button>
    </div>}
    {!disabled && <div className="lms-hint">Upload MP4, WebM or MOV up to 100 MB to the CRM&apos;s CDN, or paste a link to a video already on the CDN.</div>}
  </div>;
}

const ACTION_LABEL: Record<string, string> = { created: "Added", edited: "Edited", published: "Published", new_version: "New version", archived: "Archived", restored: "Restored", reordered: "Reordered", hidden: "Hidden", activated: "Activated" };
export function History({ log, empty = "Every change will be listed here with who made it and when." }: { log: ContentLogRow[]; empty?: string }) {
  const [show, setShow] = useState(10);
  if (!log.length) return <div className="empty" style={{ padding: 20 }}>{empty}</div>;
  return <div className="lms-hist">
    {log.slice(0, show).map((l) => <div key={l.id} className="hr">
      <span className="ha">{ACTION_LABEL[l.action] ?? l.action}{l.version ? ` · v${l.version}` : ""}</span>
      <span className="hs">{l.summary}</span>
      <span className="hw">{l.byName} · {fdt(l.at)}</span>
    </div>)}
    {log.length > show && <div className="foot"><button className="btn sm" onClick={() => setShow((n) => n + 20)}>Show more</button></div>}
  </div>;
}

/** Downloads rows as a CSV file Excel opens directly (UTF-8 with BOM, quoted cells). */
export function downloadCsv(name: string, header: string[], rows: (string | number | null | undefined)[][]) {
  // A text cell starting with = + - @ is prefixed with ' so a spreadsheet never runs it as a formula.
  const cell = (v: string | number | null | undefined) => {
    let t = v == null ? "" : String(v);
    if (typeof v === "string" && /^[=+\-@]/.test(t)) t = `'${t}`;
    return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
  };
  const csv = "\uFEFF" + [header, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Shown in place of a content screen until its migration has been run. */
export function NotReady({ message }: { message?: string }) {
  return <div className="card grow"><div className="empty"><Icon n="db" s="l" /><div style={{ marginTop: 8, fontWeight: 700, color: "var(--ink)" }}>LMS content is not set up yet</div>
    <div style={{ marginTop: 4 }}>{message ?? "Run supabase/migrations/20261223_lms_content.sql in the Supabase SQL Editor, then refresh."}</div></div></div>;
}

/* ---------- opening another LMS page already filtered (dashboards, phase 8) ---------- */
// A dashboard card opens its list with a filter set (e.g. My shares → Not opened). The filter travels in
// sessionStorage for the one page it is meant for, and is cleared once that page has read it.
const handoffKey = (page: string) => `lms-filter:${page}`;
export function goFiltered(go: (r: { module: string; page: string }) => void, page: string, filter: Record<string, string> = {}) {
  try { sessionStorage.setItem(handoffKey(page), JSON.stringify(filter)); } catch { /* storage off: open unfiltered */ }
  go({ module: "lms", page });
}
/** The filter another screen asked this page to open with ({} when none). */
export function useHandoff(page: string): Record<string, string> {
  const [f] = useState<Record<string, string>>(() => {
    if (typeof window === "undefined") return {};
    try { const v = JSON.parse(sessionStorage.getItem(handoffKey(page)) ?? "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
  });
  useEffect(() => { try { sessionStorage.removeItem(handoffKey(page)); } catch { /* nothing to clear */ } }, [page]);
  return f;
}
/** Shares a short text summary through the phone's share sheet, else copies it. */
export async function shareSummary(title: string, text: string, toast: (m: string) => void) {
  try { if (navigator.share) { await navigator.share({ title, text }); return; } await navigator.clipboard.writeText(text); toast("Summary copied — paste it anywhere."); } catch { /* closed */ }
}
