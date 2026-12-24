"use client";
import { useEffect, useRef } from "react";

const FONTS = ["Arial", "Georgia", "Helvetica", "Tahoma", "Times New Roman", "Trebuchet MS", "Verdana", "Courier New"];
const SIZES: [string, string][] = [["1", "Small"], ["3", "Normal"], ["4", "Large"], ["5", "Larger"], ["6", "Huge"]];

/** Gmail/Outlook-style rich text editor (contentEditable + execCommand). Images inside can be resized by dragging their corner. */
export function RichEditor({ html, onChange, logoUrl, minHeight = 160 }: { html: string; onChange: (h: string) => void; logoUrl: string; minHeight?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ref.current && ref.current.innerHTML !== html) ref.current.innerHTML = html; }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const emit = () => ref.current && onChange(ref.current.innerHTML);
  const cmd = (c: string, v?: string) => { ref.current?.focus(); document.execCommand(c, false, v); emit(); };
  const ins = (h: string) => cmd("insertHTML", h);
  const B = ({ c, v, t, title }: { c: string; v?: string; t: string; title: string }) => <button type="button" className="rt-btn" title={title} onMouseDown={(e) => e.preventDefault()} onClick={() => cmd(c, v)}>{t}</button>;
  return <div className="rt">
    <div className="rt-bar" onMouseDown={(e) => { if ((e.target as HTMLElement).tagName === "BUTTON") e.preventDefault(); }}>
      <B c="undo" t="↶" title="Undo" /><B c="redo" t="↷" title="Redo" /><span className="rt-sep" />
      <select className="rt-sel" title="Font" defaultValue="" onChange={(e) => { if (e.target.value) cmd("fontName", e.target.value); e.target.value = ""; }}><option value="">Font</option>{FONTS.map((f) => <option key={f} style={{ fontFamily: f }}>{f}</option>)}</select>
      <select className="rt-sel" title="Size" defaultValue="" onChange={(e) => { if (e.target.value) cmd("fontSize", e.target.value); e.target.value = ""; }}><option value="">Size</option>{SIZES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <select className="rt-sel" title="Style" defaultValue="" onChange={(e) => { if (e.target.value) cmd("formatBlock", e.target.value); e.target.value = ""; }}><option value="">Paragraph</option><option value="h1">Heading 1</option><option value="h2">Heading 2</option><option value="h3">Heading 3</option><option value="p">Normal</option><option value="blockquote">Quote</option></select>
      <span className="rt-sep" />
      <B c="bold" t="B" title="Bold" /><B c="italic" t="I" title="Italic" /><B c="underline" t="U" title="Underline" /><B c="strikeThrough" t="S" title="Strikethrough" />
      <label className="rt-btn" title="Text colour">A<input type="color" onChange={(e) => cmd("foreColor", e.target.value)} /></label>
      <label className="rt-btn" title="Highlight" style={{ background: "#FFF3B0" }}>H<input type="color" defaultValue="#fff3b0" onChange={(e) => cmd("hiliteColor", e.target.value)} /></label>
      <span className="rt-sep" />
      <B c="justifyLeft" t="⯇" title="Align left" /><B c="justifyCenter" t="≡" title="Center" /><B c="justifyRight" t="⯈" title="Align right" /><B c="justifyFull" t="☰" title="Justify" />
      <B c="insertUnorderedList" t="•" title="Bulleted list" /><B c="insertOrderedList" t="1." title="Numbered list" /><B c="outdent" t="⇤" title="Decrease indent" /><B c="indent" t="⇥" title="Increase indent" />
      <span className="rt-sep" />
      <button type="button" className="rt-btn" title="Link" onClick={() => { const u = prompt("Link URL", "https://"); if (u) cmd("createLink", u); }}>🔗</button>
      <B c="unlink" t="⛓̸" title="Remove link" />
      <B c="formatBlock" v="blockquote" t="❝" title="Quote" /><B c="insertHorizontalRule" t="―" title="Divider" />
      <button type="button" className="rt-btn" title="Image" onClick={() => { const u = prompt("Image URL (public https link)", "https://"); if (u) ins(`<img src="${u}" style="max-width:100%;width:60%;height:auto">`); }}>🖼</button>
      <button type="button" className="rt-btn" title="Insert company logo" onClick={() => ins(`<img src="${logoUrl}" alt="Logo" style="width:140px;max-width:100%;height:auto">`)}>Logo</button>
      <button type="button" className="rt-btn" title="Table" onClick={() => { const r = Number(prompt("Rows", "2") || 0), c = Number(prompt("Columns", "2") || 0); if (r && c) ins(`<table style="border-collapse:collapse;width:100%">${Array.from({ length: r }, () => `<tr>${Array.from({ length: c }, () => `<td style="border:1px solid #ddd;padding:8px">&nbsp;</td>`).join("")}</tr>`).join("")}</table><p></p>`); }}>▦</button>
      <button type="button" className="rt-btn" title="Button" onClick={() => { const l = prompt("Button text", "Book a demo"); const u = l && prompt("Button link", "https://"); if (l && u) ins(`<a href="${u}" style="display:inline-block;background:#1F6B45;color:#fff;text-decoration:none;font-weight:600;padding:12px 22px;border-radius:999px">${l}</a>&nbsp;`); }}>Btn</button>
      <B c="removeFormat" t="Tx" title="Clear formatting" />
    </div>
    <div ref={ref} className="rt-area" contentEditable suppressContentEditableWarning style={{ minHeight }} onInput={emit} onBlur={emit}
      onMouseUp={(e) => { const el = e.target as HTMLElement; if (el.tagName === "IMG") { const w = prompt("Image width (% of email width)", (el.style.width || "60%").replace("%", "")); if (w) { el.style.width = w + "%"; emit(); } } }} />
    <div className="small muted">Tip: click an image to set its width. Merge fields like {"{{first_name}}"} work here too.</div>
  </div>;
}
