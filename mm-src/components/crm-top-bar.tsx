"use client";
// The CRM's top bar (its module bar, hidden behind the arrow at the top), shown on Marketing Manager pages too,
// so the rest of Altus CRM is one click away. Same markup, classes and behaviour as ModuleBar in
// components/crm2/CrmApp.tsx (copied rather than imported, so Marketing Manager pages don't load the whole CRM
// app), styled by the CRM's own crm.css inside its .crm2 scope. Picking a module opens that part of the CRM.
import { useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "@/components/crm2/ui";
import type { modulesFor } from "@/app/lib/crm2/config";

type Mods = ReturnType<typeof modulesFor>;

export function CrmTopBar({ mods }: { mods: Mods }) {
  const pick = (id: string) => {
    const m = mods.find((x) => x.id === id);
    if (m?.ext) { window.open(m.ext, "_blank", "noopener"); return; }
    // Marketing Manager (the merged Marketing module) is where this bar is shown, so its tab stays here.
    if (id === "marketing" || id === "marketing-kpi") return;
    // Leaving Marketing Manager for another part of the CRM is a full page load into the CRM app.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = `/crm/${id}`;
  };
  return <div className="crm2 mm-crmbar"><ModuleBar mods={mods} cur="marketing" onPick={pick} /></div>;
}

function ModuleBar({ mods, cur, onPick }: { mods: Mods; cur: string; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false); const hover = useRef(false); const timer = useRef<ReturnType<typeof setTimeout> | null>(null); const [tick, setTick] = useState(0);
  const arm = useCallback(() => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(function close() { if (hover.current) { timer.current = setTimeout(close, 8000); return; } setOpen(false); }, 8000); setTick((t) => t + 1); }, []);
  const show = () => { setOpen(true); arm(); };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return <div className="modbar-wrap"><div className={`modbar ${open ? "open" : ""}`} onMouseEnter={() => (hover.current = true)} onMouseLeave={() => (hover.current = false)}>
    <span className="logo"><Icon n="trend" /> ALTUS</span>{mods.map((m) => <button key={m.id} type="button" className={`mod ${cur === m.id ? "on" : ""}`} onClick={() => { onPick(m.id); setOpen(false); }}><Icon n={m.icon} s="s" />{m.label}{m.soon && <span className="soon">SOON</span>}{m.ext && <Icon n="ext" s="s" />}</button>)}
    {open && <div key={tick} className="modtimer" style={{ width: "100%", animation: "crm2shrink 8s linear forwards" }} />}</div>
    <button type="button" className="modtab" onMouseEnter={() => !open && show()} onClick={() => (open ? setOpen(false) : show())} title="Altus CRM modules (hides after 8 s)"><Icon n={open ? "chevu" : "chevd"} s="s" /></button></div>;
}
