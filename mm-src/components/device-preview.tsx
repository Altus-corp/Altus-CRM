"use client";
// Email preview used across Marketing Manager and the CRM (template editor, template library, sent emails, the
// CRM's New email window). Shows the email at its real size, not shrunk: Desktop fills the box up to 760px,
// Mobile shows it 375px wide in a phone outline. The frame grows to the email's own height (up to maxHeight,
// then it scrolls inside). Scripts never run in it.
//
// With onEdit, an Edit button lets people change the words right in the email, as it looks, instead of in the
// HTML code, so a typo can't break the design. Links, layout and styles stay as they are; pasting brings plain
// text only.
import { useCallback, useEffect, useRef, useState } from "react";

type Mode = "desktop" | "mobile";
const CSS = `
.dp{display:flex;flex-direction:column;gap:10px;min-width:0}
.dp-bar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dp-seg{display:inline-flex;padding:3px;border-radius:999px;background:#fff;border:1px solid #E8E1CF}
.dp-seg button{border:0;background:none;font:inherit;font-size:12.5px;padding:5px 14px;border-radius:999px;cursor:pointer;color:#6E6A60}
.dp-seg button.on{background:#1F6B45;color:#fff;font-weight:600}
.dp-sp{flex:1}
.dp-edit{display:inline-flex;align-items:center;gap:6px;border:1px solid #E8E1CF;background:#fff;color:#1F6B45;border-radius:999px;padding:6px 16px;font:inherit;font-size:12.5px;font-weight:600;cursor:pointer}
.dp-edit:hover{border-color:#C9A227;background:#FBF1D3;color:#6B520C}
.dp-edit.on{background:#C9A227;border-color:#C9A227;color:#fff}
.dp-stage{border-radius:22px;padding:22px;background:linear-gradient(160deg,#FAF6EC 0%,#F1EADA 100%);border:1px solid #EDE5D2;display:flex;justify-content:center;overflow:hidden}
.dp-stage.editing{box-shadow:0 0 0 3px rgba(201,162,39,.4) inset}
.dp-card{width:100%;max-width:760px;border-radius:16px;overflow:hidden;background:#fff;box-shadow:0 1px 2px rgba(22,37,28,.06),0 18px 40px rgba(22,37,28,.10)}
.dp-card.mobile{width:375px;max-width:100%;border-radius:34px;padding:10px;background:#1E2A22;box-shadow:0 18px 40px rgba(22,37,28,.22)}
.dp-card.mobile iframe{border-radius:26px}
.dp-card iframe{display:block;width:100%;border:0;background:#fff}
.dp-note{font-size:12px;color:#6E6A60;margin:0}
.dp-note b{color:#6B520C}
@media (max-width:640px){.dp-stage{padding:10px;border-radius:16px}}
`;

/** Lets people type into the email in the frame; pasting brings plain text only. */
function makeEditable(doc: Document, changed: () => void) {
  doc.designMode = "on";
  doc.addEventListener("input", changed);
  doc.addEventListener("paste", (e) => { e.preventDefault(); doc.execCommand("insertText", false, e.clipboardData?.getData("text/plain") ?? ""); });
}

function serialize(doc: Document) {
  const dt = doc.doctype ? `<!DOCTYPE ${doc.doctype.name}>\n` : "";
  return dt + doc.documentElement.outerHTML;
}

export function DevicePreview({ html, height, maxHeight = 1400, onEdit, editSource, editHint }: {
  html: string; height?: number; maxHeight?: number;
  /** Turns on the Edit button; gets the whole edited email back after each change. */
  onEdit?: (html: string) => void;
  /** What to edit (defaults to html), e.g. the template with its {{merge_fields}} rather than the filled preview. */
  editSource?: string; editHint?: string;
}) {
  const [mode, setMode] = useState<Mode>("desktop");
  const [editing, setEditing] = useState(false);
  const [frozen, setFrozen] = useState("");
  const [h, setH] = useState(height ?? 520);
  const frame = useRef<HTMLIFrameElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cap = height ? Math.max(height, 360) : maxHeight;

  const measure = useCallback(() => {
    const doc = frame.current?.contentDocument; if (!doc?.documentElement) return;
    setH(Math.min(cap, Math.max(320, doc.documentElement.scrollHeight, doc.body?.scrollHeight ?? 0)));
  }, [cap]);

  const onLoad = () => {
    const doc = frame.current?.contentDocument; if (!doc) return;
    measure();
    doc.querySelectorAll("img").forEach((img) => img.addEventListener("load", measure, { once: true }));
    if (editing && onEdit) {
      makeEditable(doc, () => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => { onEdit(serialize(doc)); measure(); }, 250); });
    }
  };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => { const t = setTimeout(measure, 80); return () => clearTimeout(t); }, [mode, measure, html]);

  const toggleEdit = () => { if (!editing) setFrozen(editSource ?? html); setEditing(!editing); };
  return <div className="dp">
    <style>{CSS}</style>
    <div className="dp-bar">
      <span className="dp-seg" role="tablist" aria-label="Preview size">
        <button type="button" role="tab" aria-selected={mode === "desktop"} className={mode === "desktop" ? "on" : ""} onClick={() => setMode("desktop")}>Desktop</button>
        <button type="button" role="tab" aria-selected={mode === "mobile"} className={mode === "mobile" ? "on" : ""} onClick={() => setMode("mobile")}>Mobile</button>
      </span>
      <span className="dp-sp" />
      {onEdit && <button type="button" className={"dp-edit" + (editing ? " on" : "")} onClick={toggleEdit} aria-pressed={editing}>{editing ? "Done editing" : "Edit"}</button>}
    </div>
    {editing && <p className="dp-note"><b>Editing:</b> {editHint ?? "click any text in the email and type. The design, colours and links stay as they are."}</p>}
    <div className={"dp-stage" + (editing ? " editing" : "")}>
      <div className={"dp-card " + mode}>
        <iframe key={(editing ? "edit-" : "view-") + mode} ref={frame} title="Email preview" srcDoc={editing ? frozen : html} sandbox="allow-same-origin" onLoad={onLoad} style={{ height: h }} />
      </div>
    </div>
  </div>;
}
