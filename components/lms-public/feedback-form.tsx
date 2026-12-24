"use client";
// The feedback form a prospect sees after a demo video (LMS C1). The same component draws the admin's
// preview in the feedback form builder (Z4), so what the admin previews is exactly what is shown.
import { useState } from "react";
import type { FbAnswers, PublicForm } from "@/app/lib/lms/feedback-types";
import "./watch.css";

export function FeedbackFormView({ form, onSubmit, preview = false }: {
  form: PublicForm; preview?: boolean;
  /** Returns an error message, or null when saved. */
  onSubmit: (answers: FbAnswers, call: boolean) => Promise<string | null>;
}) {
  const [a, setA] = useState<FbAnswers>({});
  const [busy, setBusy] = useState<"call" | "send" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = (id: string, v: number | string | string[]) => setA((x) => ({ ...x, [id]: v }));
  const missing = form.questions.filter((q) => q.required && (a[q.id] == null || a[q.id] === "" || (Array.isArray(a[q.id]) && !(a[q.id] as string[]).length)));
  const any = form.questions.some((q) => { const v = a[q.id]; return v != null && v !== "" && !(Array.isArray(v) && !v.length); });

  const send = async (call: boolean) => {
    if (missing.length) { setErr(`Please answer: ${missing.map((q) => q.label).join(", ")}.`); return; }
    if (!call && !any) { setErr("Please answer at least one question."); return; }
    setBusy(call ? "call" : "send"); setErr(null);
    const e = await onSubmit(a, call);
    setBusy(null);
    if (e) setErr(e);
  };

  return <div className="dw-form">
    <h3>{form.questions.length ? "What did you think?" : "Want to talk to Altus?"}</h3>
    {!form.questions.length && <p className="dw-mut">Press the button and someone from Altus will call you.</p>}
    {form.questions.map((q) => <div key={q.id} className="dw-q">
      <label>{q.label}{q.required && <span className="req"> *</span>}</label>
      {q.kind === "rating" && <div className="dw-stars" role="radiogroup" aria-label={q.label}>
        {[1, 2, 3, 4, 5].map((n) => <button type="button" key={n} aria-label={`${n} star${n === 1 ? "" : "s"}`} className={Number(a[q.id] ?? 0) >= n ? "on" : ""} onClick={() => set(q.id, n)}>★</button>)}
      </div>}
      {q.kind === "single" && <div className="dw-chips">{q.options.map((o) => <button type="button" key={o.id} className={a[q.id] === o.id ? "on" : ""} onClick={() => set(q.id, o.id)}>{o.text}</button>)}</div>}
      {q.kind === "multi" && <div className="dw-chips">{q.options.map((o) => { const cur = (a[q.id] as string[] | undefined) ?? []; const on = cur.includes(o.id);
        return <button type="button" key={o.id} className={on ? "on" : ""} onClick={() => set(q.id, on ? cur.filter((x) => x !== o.id) : [...cur, o.id])}>{o.text}</button>; })}</div>}
      {q.kind === "dropdown" && <select value={String(a[q.id] ?? "")} onChange={(e) => set(q.id, e.target.value)}><option value="">Choose…</option>{q.options.map((o) => <option key={o.id} value={o.id}>{o.text}</option>)}</select>}
      {q.kind === "text" && <textarea rows={3} maxLength={1000} value={String(a[q.id] ?? "")} onChange={(e) => set(q.id, e.target.value)} placeholder="Type here…" />}
    </div>)}
    {err && <div className="dw-err">{err}</div>}
    <div className="dw-acts">
      {form.hasCall && <button type="button" className="dw-btn red" disabled={!!busy} onClick={() => void send(true)}>{busy === "call" ? "Sending…" : form.callLabel}</button>}
      {form.questions.length > 0 && <button type="button" className="dw-btn" disabled={!!busy} onClick={() => void send(false)}>{busy === "send" ? "Sending…" : form.hasCall ? "Just send feedback" : "Send feedback"}</button>}
    </div>
    {preview && <p className="dw-mut" style={{ textAlign: "center" }}>Preview — nothing is saved.</p>}
  </div>;
}
