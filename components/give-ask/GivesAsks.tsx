"use client";
// Sections 3 and 4. "+ Add another" (or Enter) saves the draft, clears it and refocuses First name.
import { useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import type { GiveAskStore } from "@/app/lib/give-ask/store";
import type { Draft, Introducer } from "@/app/lib/give-ask/types";
import { fullName } from "@/app/lib/give-ask/utils";

const EMPTY: Draft = { fn: "", ln: "", co: "" };
const describe = (x: Draft) => {
  const n = fullName(x);
  return { title: n || x.co, sub: n ? x.co || "No company" : "Company only" };
};

function DraftRow({ prefix, draft, setDraft, onEnter, disabled, firstRef, children }: {
  prefix: string; draft: Draft; setDraft: (d: Draft) => void; onEnter: () => void; disabled: boolean;
  firstRef: RefObject<HTMLInputElement | null>; children?: ReactNode;
}) {
  const key = (e: KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); onEnter(); } };
  const field = (k: keyof Draft, ph: string, label: string) => (
    <input
      type="text"
      ref={k === "fn" ? firstRef : undefined}
      aria-label={`${prefix} ${label}`}
      placeholder={ph}
      value={draft[k]}
      disabled={disabled}
      onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
      onKeyDown={key}
    />
  );
  return (
    <div className="grid3">
      {field("fn", "First name", "first name")}
      {field("ln", "Last name", "last name")}
      {field("co", "Company name", "company")}
      {children}
    </div>
  );
}

type Props = { introducer: Introducer | null; store: GiveAskStore; toast: (m: string) => void };

export function GivesCard({ introducer, store, toast }: Props) {
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [lead, setLead] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const gives = introducer?.gives ?? [];

  const add = async () => {
    if (!introducer || busy) return;
    setBusy(true);
    const r = await store.addGive(introducer.id, draft, lead);
    setBusy(false);
    if (r.error) { setErr(r.error); first.current?.focus(); return; }
    setDraft(EMPTY); setLead(false); setErr(""); first.current?.focus();
    toast("Give saved" + (r.sent ? " and sent to CRM" : ""));
  };

  return (
    <div className={`card ${introducer ? "" : "locked"}`}>
      <div className="row">
        <h2>3 · Gives</h2>
        <span className="small">{gives.length} saved · {gives.filter((g) => g.lead).length} in CRM</span>
      </div>
      <div className="list">
        {gives.length ? gives.map((g) => {
          const d = describe(g);
          return (
            <div className="item" key={g.id}>
              <div className="who"><b>{d.title}</b><span className="small">{d.sub}</span></div>
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <label className="toggle">
                  <input
                    type="checkbox"
                    checked={g.lead}
                    onChange={async (e) => {
                      const on = e.target.checked;
                      if (!on && !confirm("Remove this lead from the Sales CRM?")) return;
                      const res = await store.setGiveLead(introducer!.id, g.id, on);
                      if (res.error) { toast(res.error); return; }
                      toast(on ? "Sent to Sales CRM" : "Removed from CRM");
                    }}
                  /> Transfer to lead
                </label>
                <button
                  type="button"
                  className="x"
                  aria-label="Delete give"
                  onClick={async () => {
                    if (!confirm("Delete this give?" + (g.lead ? " Its CRM lead will also be removed." : ""))) return;
                    const res = await store.deleteGive(introducer!.id, g.id);
                    if (res.error) toast(res.error);
                  }}
                >×</button>
              </div>
              {g.lead && introducer && <div className="sent">→ Sent to Sales CRM · introducer: {fullName(introducer)}</div>}
            </div>
          );
        }) : <div className="small">No gives yet.</div>}
      </div>
      <div className="draft">
        <div className="small">New give · fill at least one field</div>
        <DraftRow prefix="Give" draft={draft} disabled={!introducer || busy} firstRef={first} onEnter={() => void add()} setDraft={(d) => { setDraft(d); setErr(""); }} />
        <label className="toggle">
          <input type="checkbox" checked={lead} disabled={!introducer || busy} onChange={(e) => setLead(e.target.checked)} /> Transfer to lead on save
        </label>
        <div className="err">{err}</div>
      </div>
      <button type="button" className="btn outline full" disabled={!introducer || busy} onClick={() => void add()}>+ Add another give (saves this one)</button>
    </div>
  );
}

export function AsksCard({ introducer, store, toast }: Props) {
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLInputElement>(null);
  const asks = introducer?.asks ?? [];

  const add = async () => {
    if (!introducer || busy) return;
    setBusy(true);
    const r = await store.addAsk(introducer.id, draft);
    setBusy(false);
    if (r.error) { setErr(r.error); first.current?.focus(); return; }
    setDraft(EMPTY); setErr(""); first.current?.focus();
    toast("Ask saved");
  };

  return (
    <div className={`card ${introducer ? "" : "locked"}`}>
      <div className="row">
        <h2>4 · Asks</h2>
        <span className="small">{asks.length} saved</span>
      </div>
      <div className="list">
        {asks.length ? asks.map((a) => {
          const d = describe(a);
          return (
            <div className="item" key={a.id}>
              <div className="who"><b>{d.title}</b><span className="small">{d.sub}</span></div>
              <button
                type="button"
                className="x"
                aria-label="Delete ask"
                onClick={async () => {
                  if (!confirm("Delete this ask?")) return;
                  const res = await store.deleteAsk(introducer!.id, a.id);
                  if (res.error) toast(res.error);
                }}
              >×</button>
            </div>
          );
        }) : <div className="small">No asks yet.</div>}
      </div>
      <div className="draft">
        <div className="small">New ask · fill at least one field</div>
        <DraftRow prefix="Ask" draft={draft} disabled={!introducer || busy} firstRef={first} onEnter={() => void add()} setDraft={(d) => { setDraft(d); setErr(""); }} />
        <div className="err">{err}</div>
      </div>
      <button type="button" className="btn outline full" disabled={!introducer || busy} onClick={() => void add()}>+ Add another ask (saves this one)</button>
      <div className="small">Asks stay with the introducer and are not sent to the CRM.</div>
    </div>
  );
}
