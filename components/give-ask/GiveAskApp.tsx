"use client";
// Give & Ask — top-level shell: header, three views (Introducers / Bulk upload / Sales CRM leads), toast.
import dynamic from "next/dynamic";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { useGiveAskStore, type InitialStoreState } from "@/app/lib/give-ask/store";
import { IntroducersView } from "./IntroducersView";
import "./give-ask.css";

const BulkUploadView = dynamic(() => import("./BulkUploadView").then((m) => m.BulkUploadView), {
  ssr: false,
  loading: () => <main className="page col"><div className="card empty">Loading bulk upload…</div></main>,
});
const CrmLeadsView = dynamic(() => import("./CrmLeadsView").then((m) => m.CrmLeadsView), {
  ssr: false,
  loading: () => <main className="page col"><div className="card empty">Loading Sales CRM leads…</div></main>,
});

type View = "main" | "bulk" | "crm";

export function GiveAskApp({ initial, embedded = false }: { initial?: InitialStoreState; embedded?: boolean }) {
  const store = useGiveAskStore(initial);
  const [view, setView] = useState<View>("main");
  const [selId, setSelId] = useState<string | null>(null);
  const [isNew, setIsNew] = useState(false);
  const [msg, setMsg] = useState("");
  const [show, setShow] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const toast = useCallback((m: string) => {
    setMsg(m);
    setShow(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setShow(false), 2200);
  }, []);

  const tab = (v: View, label: ReactNode) => (
    <button type="button" className={`stab ${view === v ? "on" : ""}`} onClick={() => setView(v)}>{label}</button>
  );

  return (
    <div className={`ga ${embedded ? "embedded" : ""}`}>
      {embedded ? (
        <div className="bar-wrap">
          <div className="bar">
            <nav className="nav">
              {tab("main", "Introducers")}
              {tab("bulk", "Bulk upload")}
              {tab("crm", <>Sales CRM leads <span className="cnt">{store.db.leads.length}</span></>)}
            </nav>
            <div className="bar-right">
              <span className={`pill ${store.supabaseConfigured ? "ok" : "gold"}`}>
                {store.supabaseConfigured ? "Supabase connected" : "Local demo mode (.env not set)"}
              </span>
              <button type="button" className="btn primary" onClick={() => { setView("main"); setSelId(null); setIsNew(true); }}>+ Add introducer</button>
            </div>
          </div>
        </div>
      ) : (
        <header className="head">
          <div>
            <div className="crumb">
              <span className="m">Marketing KPI</span> <span className="sep">▶</span> Give &amp; Ask ·{" "}
              <span className={`pill ${store.supabaseConfigured ? "ok" : "gold"}`}>
                {store.supabaseConfigured ? "Supabase connected" : "Local demo mode (.env not set)"}
              </span>
            </div>
            <h1>Give &amp; Ask</h1>
          </div>
          <nav className="nav">
            {tab("main", "Introducers")}
            {tab("bulk", "Bulk upload")}
            {tab("crm", <>Sales CRM leads <span className="cnt">{store.db.leads.length}</span></>)}
            <button type="button" className="btn primary" onClick={() => { setView("main"); setSelId(null); setIsNew(true); }}>+ Add introducer</button>
          </nav>
        </header>
      )}

      {store.syncError && (
        <div className="page col" style={{ paddingBottom: 0 }}>
          <div className="card" style={{ borderColor: "var(--red)", background: "var(--red-50)", color: "var(--red)", padding: "10px 14px" }}>
            <b>Supabase error:</b> {store.syncError}
          </div>
        </div>
      )}

      {view === "main" && (
        <IntroducersView
          store={store}
          selId={selId}
          isNew={isNew}
          toast={toast}
          onSelect={(id) => { setSelId(id); setIsNew(false); }}
          onDeleted={() => { setSelId(null); setIsNew(false); }}
        />
      )}
      {view === "bulk" && <BulkUploadView store={store} toast={toast} />}
      {view === "crm" && <CrmLeadsView store={store} />}

      <div className={`toast ${show ? "show" : ""}`} role="status">{msg}</div>
    </div>
  );
}
