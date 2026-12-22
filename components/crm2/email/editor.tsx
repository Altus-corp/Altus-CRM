"use client";
// Rich text editor + device preview — ported from Marketing-Manager components/rich-editor.tsx and
// device-preview.tsx (contentEditable + execCommand; preview in a sandboxed iframe).
import { useEffect, useRef, useState } from "react";

const FONTS = ["Arial", "Georgia", "Helvetica", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana", "Courier New"];
const SIZES: [string, string][] = [["1", "Small"], ["3", "Normal"], ["4", "Large"], ["5", "Larger"], ["6", "Huge"]];

/** One toolbar button that runs an editor command. */
function B({ run, c, v, t, title }: { run: (c: string, v?: string) => void; c: string; v?: string; t: string; title: string }) {
  return <button type="button" className="rt-btn" title={title} onMouseDown={(e) => e.preventDefault()} onClick={() => run(c, v)}>{t}</button>;
}

export function RichEditor({ html, onChange, logoUrl, minHeight = 160 }: { html: string; onChange: (h: string) => void; logoUrl: string; minHeight?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ref.current && ref.current.innerHTML !== html) ref.current.innerHTML = html; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const emit = () => ref.current && onChange(ref.current.innerHTML);
  const cmd = (c: string, v?: string) => { ref.current?.focus(); document.execCommand(c, false, v); emit(); };
  const ins = (h: string) => cmd("insertHTML", h);
  return <div className="rt">
    <div className="rt-bar" onMouseDown={(e) => { if ((e.target as HTMLElement).tagName === "BUTTON") e.preventDefault(); }}>
      <B run={cmd} c="undo" t="↶" title="Undo" /><B run={cmd} c="redo" t="↷" title="Redo" /><span className="rt-sep" />
      <select className="rt-sel" title="Font" defaultValue="" onChange={(e) => { if (e.target.value) cmd("fontName", e.target.value); e.target.value = ""; }}><option value="">Font</option>{FONTS.map((f) => <option key={f} style={{ fontFamily: f }}>{f}</option>)}</select>
      <select className="rt-sel" title="Size" defaultValue="" onChange={(e) => { if (e.target.value) cmd("fontSize", e.target.value); e.target.value = ""; }}><option value="">Size</option>{SIZES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <select className="rt-sel" title="Style" defaultValue="" onChange={(e) => { if (e.target.value) cmd("formatBlock", e.target.value); e.target.value = ""; }}><option value="">Paragraph</option><option value="h1">Heading 1</option><option value="h2">Heading 2</option><option value="h3">Heading 3</option><option value="p">Normal</option><option value="blockquote">Quote</option></select>
      <span className="rt-sep" />
      <B run={cmd} c="bold" t="B" title="Bold" /><B run={cmd} c="italic" t="I" title="Italic" /><B run={cmd} c="underline" t="U" title="Underline" /><B run={cmd} c="strikeThrough" t="S" title="Strikethrough" />
      <label className="rt-btn" title="Text colour">A<input type="color" onChange={(e) => cmd("foreColor", e.target.value)} /></label>
      <label className="rt-btn" title="Highlight" style={{ background: "#FFF3B0" }}>H<input type="color" defaultValue="#fff3b0" onChange={(e) => cmd("hiliteColor", e.target.value)} /></label>
      <span className="rt-sep" />
      <B run={cmd} c="justifyLeft" t="⯇" title="Align left" /><B run={cmd} c="justifyCenter" t="≡" title="Center" /><B run={cmd} c="justifyRight" t="⯈" title="Align right" /><B run={cmd} c="justifyFull" t="☰" title="Justify" />
      <B run={cmd} c="insertUnorderedList" t="•" title="Bulleted list" /><B run={cmd} c="insertOrderedList" t="1." title="Numbered list" /><B run={cmd} c="outdent" t="⇤" title="Decrease indent" /><B run={cmd} c="indent" t="⇥" title="Increase indent" />
      <span className="rt-sep" />
      <button type="button" className="rt-btn" title="Link" onClick={() => { const u = prompt("Link URL", "https://"); if (u) cmd("createLink", u); }}>🔗</button>
      <B run={cmd} c="unlink" t="⛓̸" title="Remove link" />
      <B run={cmd} c="formatBlock" v="blockquote" t="❝" title="Quote" /><B run={cmd} c="insertHorizontalRule" t="―" title="Divider" />
      <button type="button" className="rt-btn" title="Image" onClick={() => { const u = prompt("Image URL (public https link)", "https://"); if (u) ins(`<img src="${u}" style="max-width:100%;width:60%;height:auto">`); }}>🖼</button>
      <button type="button" className="rt-btn" title="Insert company logo" onClick={() => ins(`<img src="${logoUrl}" alt="Logo" style="width:140px;max-width:100%;height:auto">`)}>Logo</button>
      <button type="button" className="rt-btn" title="Table" onClick={() => { const r = Number(prompt("Rows", "2") || 0), c = Number(prompt("Columns", "2") || 0); if (r && c) ins(`<table style="border-collapse:collapse;width:100%">${Array.from({ length: r }, () => `<tr>${Array.from({ length: c }, () => `<td style="border:1px solid #ddd;padding:8px">&nbsp;</td>`).join("")}</tr>`).join("")}</table><p></p>`); }}>▦</button>
      <button type="button" className="rt-btn" title="Button" onClick={() => { const l = prompt("Button text", "Book a demo"); const u = l && prompt("Button link", "https://"); if (l && u) ins(`<a href="${u}" style="display:inline-block;background:#C8102E;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px">${l}</a>&nbsp;`); }}>Btn</button>
      <B run={cmd} c="removeFormat" t="Tx" title="Clear formatting" />
    </div>
    <div ref={ref} className="rt-area" contentEditable suppressContentEditableWarning style={{ minHeight }} onInput={emit} onBlur={emit}
      onMouseUp={(e) => { const el = e.target as HTMLElement; if (el.tagName === "IMG") { const w = prompt("Image width (% of email width)", (el.style.width || "60%").replace("%", "")); if (w) { el.style.width = w + "%"; emit(); } } }} />
    <div className="em-tip">Tip: click an image to set its width. Placeholders like {"{{first_name}}"} work here too.</div>
  </div>;
}

const sizes = { laptop: { w: 1100, h: 680, label: "Laptop" }, tablet: { w: 768, h: 960, label: "Tablet" }, mobile: { w: 375, h: 720, label: "Mobile" } } as const;
type Dev = keyof typeof sizes;

export function DevicePreview({ html, height = 560 }: { html: string; height?: number }) {
  const [dev, setDev] = useState<Dev>("laptop");
  const box = useRef<HTMLDivElement>(null); const [avail, setAvail] = useState(800);
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setAvail(el.clientWidth - 40)); ro.observe(el); return () => ro.disconnect(); }, []);
  const s = sizes[dev]; const scale = Math.min(1, avail / s.w, height / s.h);
  return <div style={{ display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
    <div style={{ display: "flex", gap: 6, alignItems: "center" }}>{(Object.keys(sizes) as Dev[]).map((d) => <button key={d} type="button" className={`fchip ${dev === d ? "on" : ""}`} onClick={() => setDev(d)}>{sizes[d].label}</button>)}
      <span style={{ color: "var(--muted)", fontSize: 11 }}>{s.w}px wide</span></div>
    <div className="em-stage" ref={box} style={{ height: s.h * scale + 50 }}>
      <div style={{ width: s.w * scale + 24, height: s.h * scale + 24 }}>
        <div className={"em-device " + dev} style={{ transform: `scale(${scale})`, transformOrigin: "top left", width: s.w + 24 }}>
          <iframe title={`${s.label} preview`} srcDoc={html} sandbox="" style={{ width: s.w, height: s.h }} />
        </div>
      </div>
    </div>
  </div>;
}
