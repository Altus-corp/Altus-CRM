"use client";
import { useState, type FormEvent } from "react";
import type { GiveAskStore } from "@/app/lib/give-ask/store";
import type { Introducer } from "@/app/lib/give-ask/types";

type Props = {
  introducer: Introducer | null; // null = creating a new introducer
  store: GiveAskStore;
  toast: (m: string) => void;
  onSaved: (id: string) => void;
  onDelete: () => void;
};

export function IntroducerForm({ introducer, store, toast, onSaved, onDelete }: Props) {
  const [fn, setFn] = useState(introducer?.fn ?? "");
  const [ln, setLn] = useState(introducer?.ln ?? "");
  const [cell, setCell] = useState(introducer?.cell ?? "");
  const [email, setEmail] = useState(introducer?.email ?? "");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const r = await store.saveIntroducer(introducer?.id ?? null, { fn, ln, cell, email });
    setBusy(false);
    if (r.error) { setErr(r.error); return; }
    setErr("");
    toast("Introducer saved");
    if (!introducer && r.id) onSaved(r.id);
  };

  return (
    <form className="card" onSubmit={submit} noValidate>
      <div className="row">
        <h2>1 · Introducer details</h2>
        <span className={`pill ${introducer ? "ok" : "gold"}`}>{introducer ? "Saved" : "New – save to add gives & asks"}</span>
      </div>
      <div className="grid">
        <label className="f">First name *<input type="text" value={fn} onChange={(e) => setFn(e.target.value)} autoComplete="off" autoFocus={!introducer} /></label>
        <label className="f">Last name *<input type="text" value={ln} onChange={(e) => setLn(e.target.value)} autoComplete="off" /></label>
        <label className="f">Cell no. *<input type="tel" value={cell} onChange={(e) => setCell(e.target.value)} placeholder="10-digit mobile" autoComplete="off" /></label>
        <label className="f">Email (optional)<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" /></label>
      </div>
      <div className="err">{err}</div>
      <div className="row" style={{ justifyContent: "flex-end" }}>
        {introducer && <button type="button" className="btn danger sm" disabled={busy} onClick={onDelete}>Delete introducer</button>}
        <button type="submit" className="btn primary" disabled={busy}>{busy ? "Saving…" : "Save introducer"}</button>
      </div>
    </form>
  );
}
