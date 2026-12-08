"use client";
// Left list (search) + right detail: introducer form, documents, gives, asks.
import { useMemo, useState } from "react";
import { removeAllFiles } from "@/app/lib/give-ask/files";
import type { GiveAskStore } from "@/app/lib/give-ask/store";
import type { Introducer } from "@/app/lib/give-ask/types";
import { digits, fullName } from "@/app/lib/give-ask/utils";
import { DocumentsCard } from "./DocumentsCard";
import { AsksCard, GivesCard } from "./GivesAsks";
import { IntroducerForm } from "./IntroducerForm";

type Props = {
  store: GiveAskStore;
  selId: string | null;
  isNew: boolean;
  toast: (m: string) => void;
  onSelect: (id: string) => void;
  onDeleted: () => void;
};

export function IntroducersView({ store, selId, isNew, toast, onSelect, onDeleted }: Props) {
  const [q, setQ] = useState("");
  const { db } = store;
  const sel: Introducer | null = db.introducers.find((i) => i.id === selId) ?? null;

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    const sd = digits(s);
    return db.introducers
      .filter((i) => !s || fullName(i).toLowerCase().includes(s) || (sd && digits(i.cell).includes(sd)))
      .sort((a, b) => fullName(a).localeCompare(fullName(b)));
  }, [db.introducers, q]);

  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

  return (
    <main className="page">
      <aside className="card side">
        <label className="f" htmlFor="ga-search">Introducers ({db.introducers.length})</label>
        <input type="search" id="ga-search" placeholder="Search name or cell no." value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="list">
          {list.length ? list.map((i) => (
            <button key={i.id} type="button" className={`intro ${i.id === selId ? "sel" : ""}`} onClick={() => onSelect(i.id)}>
              <b>{fullName(i)}</b>
              <span className="small">{i.cell}</span>
              <span className="small">{plural(i.gives.length, "give")} · {plural(i.asks.length, "ask")}</span>
            </button>
          )) : <div className="small">{!store.ready ? "Loading introducers…" : db.introducers.length ? "No match." : "No introducers yet."}</div>}
        </div>
        {store.ready && !db.introducers.length && (
          <button type="button" className="btn sm outline" onClick={() => void store.loadDemo()}>Load demo data</button>
        )}
      </aside>

      <section className="content">
        {!isNew && !sel && (
          <div className="card empty">Select an introducer, or click <b>+ Add introducer</b>.</div>
        )}
        {(isNew || sel) && (
          // key resets all local form/draft state when switching introducer or starting a new one
          <div className="content" style={{ flex: "1 1 auto" }} key={sel?.id ?? "new"}>
            <IntroducerForm
              introducer={sel}
              store={store}
              toast={toast}
              onSaved={onSelect}
              onDelete={async () => {
                if (!sel) return;
                const leadN = db.leads.filter((l) => l.introducerId === sel.id).length;
                const msg = `Delete ${fullName(sel)} with ${sel.gives.length} gives, ${sel.asks.length} asks and documents?` + (leadN ? `\n${leadN} CRM lead(s) will stay in the CRM.` : "");
                if (!confirm(msg)) return;
                await removeAllFiles(sel.id, store.supabaseConfigured);
                const r = await store.deleteIntroducer(sel.id);
                if (r.error) { toast(r.error); return; }
                onDeleted();
                toast("Introducer deleted");
              }}
            />
            <DocumentsCard introducer={sel} useSupabase={store.supabaseConfigured} onChanged={store.reload} toast={toast} />
            <div className="two">
              <GivesCard introducer={sel} store={store} toast={toast} />
              <AsksCard introducer={sel} store={store} toast={toast} />
            </div>
          </div>
        )}
      </section>
    </main>
  );
}
