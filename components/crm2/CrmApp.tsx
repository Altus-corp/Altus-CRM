"use client";
// Altus CRM v2 — app shell: module bar (auto-hides after 8 s), retained left menu, title bar, bars, dashboards,
// lead window, mobile bottom nav. Navigation is client-side (data loads once), so any page is ≤ 2 clicks.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DASHES, DEFAULT_DASH, PERIODS, dashesFor, mmPagePath, modulesFor, primaryRole } from "@/app/lib/crm2/config";
import * as M from "@/app/lib/crm2/metrics";
import type { LeadRow, Workspace } from "@/app/lib/crm2/types";
import { refreshWorkspace, v2ClaimLead, v2CreateAmbassadorLead, v2CreateLead, v2LeadRowsFor } from "@/app/crm/actions";
import { isLiteRoute } from "@/app/lib/crm2/lite-routes";
import { signOut } from "@/app/dashboard/actions";
import { CrmCtx, useCrm, type Ctx, type Route } from "./context";
import { TableQCtx } from "./DataTable";
import { DashboardBody, ListWin, type DX } from "./dashboards";
import { FilterBar } from "./bars";
import { LeadWindow } from "./LeadWindow";
import { PageBody, lmsNav, sidebar } from "./pages";
import { useSideMini } from "./side-pref";
import { applyFilters, assignableOpts, canAssignOwner, leadFilters, ownerOpts, type FilterDef, type FilterState, type Kpi } from "./leads";
import { BulkImportLeadsDialog } from "@/components/leads/admin-lead-import";
import { displayProductCode } from "@/app/lib/product-display";
import { SignatureMenuItem } from "@/components/dashboard/signature-menu-item";
import { NextSendHost } from "./NextSend";
import { Avatar, Icon, Pill, Popover, PortalCtx, TableSkeleton, ToastHost, Win, cap, fmt, toneStyle, usePop, useToast } from "./ui";
import { CardReviewStep, CardUploadStep, useCardScanState, type ScannedFields } from "./VisitingCardScan";

export function CrmApp({ initial, initialRoute }: { initial: Workspace; initialRoute: Route }) {
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  // "crm-u" turns on the Marketing Manager look (app/crm/crm-unified.css); look only, nothing else changes.
  return <div className="crm2 crm-u"><PortalCtx.Provider value={portal}><ToastHost><Shell initial={initial} initialRoute={initialRoute} /></ToastHost></PortalCtx.Provider><div ref={setPortal} /></div>;
}

function Shell({ initial, initialRoute }: { initial: Workspace; initialRoute: Route }) {
  const toast = useToast();
  const [ws, setWs] = useState(initial); const role = primaryRole(ws.roles);
  // /crm/lms with no page opens this viewer's first LMS page, like /crm/dashboards opens their default dashboard.
  const [route, setRoute] = useState<Route>(() => (initialRoute.module === "lms" && !initialRoute.page ? { module: "lms", page: lmsNav(initial)[0]?.id ?? "" } : initialRoute)); const [product, setProduct] = useState("ALL"); const [period, setPeriod] = useState("today");
  const [lead, setLead] = useState<{ row: LeadRow; list: LeadRow[] } | null>(null); const [listWin, setListWin] = useState<{ title: string; rows: LeadRow[] } | null>(null);
  const [focus, setFocus] = useState(false); const [sheet, setSheet] = useState<null | "modules" | "sections">(null);
  // Side menu closed to icons ("1") or open ("0"), shared with Marketing Manager (mm-src/components/shell.tsx).
  const [sideMini, setSideMini] = useSideMini(false);
  const toggleSide = () => setSideMini(!sideMini);
  const [addMode, setAddMode] = useState<null | "choose" | "scan" | "manual" | "details">(null);
  const [addPrefill, setAddPrefill] = useState<ScannedFields | null>(null);
  const [addDraft, setAddDraft] = useState<AddLeadDraft | null>(null);
  const closeAdd = () => { setAddMode(null); setAddPrefill(null); setAddDraft(null); };
  // An Ambassador may edit the leads they created or are tagged as Channel Partner on — the server actions
  // behind every edit here (getEditableLead in app/dashboard/leads/actions.ts) already allow that; ws.rows
  // for a pure Ambassador viewer is already scoped to just those leads, so this can't expose anyone else's.
  // "Assigned to" stays read-only for them regardless — canAssignOwner (components/crm2/leads.tsx) is still
  // admin/sales-manager only.
  const canEdit = ws.roles.some((r) => r === "admin" || r === "sales_manager" || r === "sales_executive" || r === "consultant" || r === "ambassador");
  const mods = modulesFor(ws.roles, ws.lms);

  const go = useCallback((r: Partial<Route> & { module: string }) => {
    // Marketing Manager is its own full page (/marketing-manager), so its tab goes straight there.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (r.module === "marketing-kpi" || (r.module === "marketing" && !r.page)) { window.location.href = "/marketing-manager"; return; }
    if (r.module === "marketing" && r.page?.startsWith("mm-")) { window.location.href = mmPagePath(r.page); return; }
    const mod = r.module; const first = mod === "dashboards" ? DEFAULT_DASH[role] ?? dashesFor(ws.roles)[0]?.id ?? "ai" : r.page ?? (mod === "lms" ? lmsNav(ws)[0]?.id ?? "" : "");
    const page = r.page ?? first; const next = { module: mod, page };
    setRoute(next); setSheet(null); window.history.pushState(null, "", `/crm/${mod}/${page}`);
  }, [role, ws]);
  // Pressing the browser Back button while the lead drawer is open closes the drawer instead of
  // navigating away — openLead pushes a synthetic history entry for exactly this, and closeLead below
  // pops it again on any other way of closing (X, Escape, backdrop) so Back still works normally afterwards.
  useEffect(() => { const f = () => { if (lead) { setLead(null); return; } const [, , m, p] = location.pathname.split("/"); if (m) setRoute({ module: m, page: p ?? "" }); }; addEventListener("popstate", f); return () => removeEventListener("popstate", f); }, [lead]);
  // A refresh keeps the workspace's kind: without the lead rows while only lead lists have been open.
  const isFull = ws.full !== false;
  const refresh = useCallback(async () => { try { setWs(await refreshWorkspace({ lite: !isFull })); toast("Data refreshed"); } catch { toast("Refresh failed"); } }, [toast, isFull]);
  // The quiet refresh every 5 minutes runs only while this tab is in front: a CRM left open in a background tab
  // used to reload every lead every 5 minutes for nobody. Coming back to the tab after 5 minutes refreshes once.
  useEffect(() => {
    let last = Date.now();
    const tick = () => { if (document.visibilityState !== "visible" || Date.now() - last < 5 * 60_000) return; last = Date.now(); refreshWorkspace({ lite: !isFull }).then(setWs).catch(() => {}); };
    const t = setInterval(tick, 60_000); document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", tick); };
  }, [isFull]);
  // Pages other than the lead lists work over every lead, so they load the rest of the workspace first.
  const [wantFull, setWantFull] = useState(false);
  const ensureFull = useCallback(() => setWantFull(true), []);
  const needFull = !isFull && (wantFull || !isLiteRoute(route.module, route.page));
  useEffect(() => {
    if (!needFull) return; let live = true;
    refreshWorkspace().then((w) => { if (live) setWs(w); }).catch(() => { if (live) toast("Some data couldn't load. Refresh to try again."); });
    return () => { live = false; };
  }, [needFull, toast]);
  // A list that loads its leads from the database (pages.tsx ServerLeadList) keeps its own rows, so it hears
  // about each edit too (event "crm2:rows-patched").
  const patchRows = useCallback((ids: string[], patch: Partial<LeadRow>) => { setWs((w) => ({ ...w, rows: w.rows.map((r) => (ids.includes(r.id) ? { ...r, ...patch } : r)) }));
    const fix = (r: LeadRow) => (ids.includes(r.id) ? { ...r, ...patch } : r);
    setLead((cur) => (cur ? { row: fix(cur.row), list: cur.list.map(fix) } : cur)); window.dispatchEvent(new CustomEvent("crm2:rows-patched", { detail: { ids, patch } })); }, []);
  const openLead = useCallback((row: LeadRow, list?: LeadRow[]) => { history.pushState({ crmLead: true }, "", location.pathname); setLead({ row, list: list ?? [row] }); }, []);
  const closeLead = useCallback(() => { setLead(null); if (history.state?.crmLead) history.back(); }, []);
  const ctx: Ctx = { ws, role, canEdit, product, setProduct, period, setPeriod, route, go, openLead, patchRows, refresh, ensureFull };

  const mod = mods.find((m) => m.id === route.module) ?? mods[0];
  const items = sidebar(ctx, mod.id);
  const isDash = mod.id === "dashboards" || (mod.id === "sales" && route.page === "activity") || (mod.id === "ambassadors" && route.page === "targets");
  const dashId = mod.id === "dashboards" ? (role === "ambassador" && route.page === "hot" ? DEFAULT_DASH.ambassador! : route.page || DEFAULT_DASH[role] || "ai") : route.page === "activity" ? "resolution" : "targets";
  const title = mod.id === "dashboards" ? DASHES.find((d) => d.id === dashId)?.label ?? "Dashboard" : items.find((i) => i.id === route.page)?.label ?? mod.label;
  // Ambassadors can add a new lead from Sales Lead Master / Focused Leads (same v2CreateLead flow as
  // everyone else — it round-robins, it doesn't hand the lead to them), even outside their own edit scope.
  const canAddLead = canEdit || (role === "ambassador" && mod.id === "sales" && (route.page === "leads" || route.page === "focus-leads"));

  return <CrmCtx.Provider value={ctx}><div className={`app ${focus ? "focus" : ""}`}>
    <ModuleBar mods={mods} cur={mod.id} onPick={(id) => { const m = mods.find((x) => x.id === id)!; if (m.ext) window.open(m.ext, "_blank", "noopener"); else go({ module: id }); }} />
    <div className="m-top"><button className="mmod" onClick={() => setSheet("modules")}><Icon n={mod.icon} />{mod.label}<Icon n="chevd" s="s" /></button><span style={{ flex: 1 }} /><button className="btn sm" onClick={() => setSheet("sections")}><Icon n="list" s="s" /> {items.length} sections</button><AccountMenu /></div>
    <div className="body">
      {/* The open/close button sits at the menu's top left; the choice is kept in this browser and shared with
          Marketing Manager's side menu. */}
      <aside className={`side ${sideMini ? "mini" : ""}`}><div className="side-h"><button type="button" className="side-tg" title={sideMini ? "Expand menu" : "Collapse menu"} aria-label={sideMini ? "Expand menu" : "Collapse menu"} aria-expanded={!sideMini} onClick={toggleSide}><Icon n={sideMini ? "menu" : "chevl"} /></button><span className="mark"><Icon n={mod.icon} /></span><b>{mod.label}</b></div>
        <nav className="nav"><Nav items={items} cur={route.page} pick={(id) => go({ module: mod.id, page: id })} /></nav>
        <div className="side-f"><Link className="ni" href="/dashboard"><Icon n="ext" /><span className="nl">Classic CRM</span></Link></div></aside>
      <main className="main">
        <TitleBar title={title} module={mod.label} focus={focus} setFocus={setFocus} onAdd={canAddLead && mod.id !== "admin" && mod.id !== "control" ? () => setAddMode("choose") : undefined} />
        {ws.warnings.length > 0 && <div className="sample" style={{ flex: "none" }}>{ws.warnings.join(" · ")}</div>}
        {/* An open lead shows here, in place of the page (which stays loaded underneath, so its filters and scroll
            are kept), or full screen; see LeadWindow. */}
        <div className="crm-pagebody">{ws.full === false && !isLiteRoute(route.module, route.page) ? <WorkspaceSkeleton /> : isDash ? <DashArea key={dashId} dashId={dashId} lockDash={mod.id !== "dashboards"} onList={(t, r) => setListWin({ title: t, rows: r })} /> : <PageBody mod={mod.id} page={route.page} />}</div>
        {lead && <LeadWindow row={lead.row} list={lead.list} onClose={closeLead} onNav={(row) => setLead({ row, list: lead.list })} />}
        <NextSendHost />
      </main></div>
    <nav className="mnav">{mobileTabs(role).map(([m, p, ic, l]) => <button key={l} className={route.module === m && (!p || route.page === p) ? "on" : ""} onClick={() => (m === "more" ? setSheet("modules") : go({ module: m, page: p || undefined }))}><Icon n={ic} s="l" />{l}</button>)}</nav>
    {canAddLead && <button className="fab" onClick={() => setAddMode("choose")}><Icon n="plus" /></button>}
    {sheet === "modules" && <Win small title="Modules" onClose={() => setSheet(null)}><div className="win-b" style={{ padding: 12 }}><div className="modgrid">{mods.map((m) => <button key={m.id} className={m.id === mod.id ? "on" : ""} onClick={() => (m.ext ? window.open(m.ext, "_blank", "noopener") : go({ module: m.id }))}><Icon n={m.icon} s="l" />{m.label}{m.soon && <span className="soon">SOON</span>}</button>)}</div>
      <div className="install" style={{ marginTop: 14 }}><Icon n="download" /><div><b>Install on your phone</b><div style={{ opacity: 0.75 }}>Open this link in Chrome / Safari → Share → &ldquo;Add to Home Screen&rdquo;.</div></div></div></div></Win>}
    {sheet === "sections" && <Win small title={`${mod.label} · sections`} onClose={() => setSheet(null)}><div className="win-b seclist">{items.map((i) => <button key={i.id} onClick={() => go({ module: mod.id, page: i.id })} style={i.id === route.page ? { color: "var(--red)" } : undefined}><Icon n={i.icon ?? "chevr"} />{i.group ? <span style={{ color: "var(--muted)", fontWeight: 400 }}>{i.group} ›</span> : null}{i.label}{i.cnt != null && <span style={{ marginLeft: "auto", color: "var(--muted)" }}>{fmt(i.cnt)}</span>}</button>)}</div></Win>}
    {listWin && <ListWin title={listWin.title} rows={listWin.rows} onClose={() => setListWin(null)} />}
    {addMode === "choose" && <AddLeadChoose onClose={closeAdd} onManual={() => setAddMode("manual")} onUpload={() => setAddMode("scan")} />}
    {addMode === "scan" && <AddLeadScan onClose={closeAdd} onBack={() => setAddMode("choose")} onApply={(f) => { setAddPrefill(f); setAddMode("manual"); }} />}
    {addMode === "manual" && <AddLead onClose={closeAdd} prefill={addPrefill} initial={addDraft ?? undefined} onMoreDetails={(d) => { setAddDraft(d); setAddMode("details"); }} />}
    {addMode === "details" && addDraft && <AddLeadDetails draft={addDraft} onClose={closeAdd} onBack={() => setAddMode("manual")} />}
  </div></CrmCtx.Provider>;
}

/** Stand-in for a page while the rest of the workspace loads behind a "lite" page (see needFull above) — shaped
 * like a typical list page (KPI tiles + a table) so it doesn't flash as a layout jump once the real content lands. */
function WorkspaceSkeleton() {
  return <div aria-hidden="true">
    <div className="skel-kpis">{Array.from({ length: 4 }, (_, i) => <div key={i} className="skel-kpi"><div className="skel" /><div className="skel big" /></div>)}</div>
    <TableSkeleton />
  </div>;
}

/** Grouped nav items (e.g. "Products") collapse into a dropdown — closed by default, auto-opens if it holds the current page. */
function Nav({ items, cur, pick }: { items: ReturnType<typeof sidebar>; cur: string; pick: (id: string) => void }) {
  const curGroup = items.find((i) => i.id === cur)?.group;
  // Explicit clicks on the group header always win over the "auto-open because it holds the current page"
  // default — otherwise, once you're on a page inside the group, curGroup forces it open forever and the
  // header toggle (which only touched the auto-open set) could never actually close it.
  const [override, setOverride] = useState<Map<string, boolean>>(() => new Map());
  const isOpen = (grp: string) => (override.has(grp) ? override.get(grp)! : grp === curGroup);
  const toggle = (grp: string) => setOverride((s) => { const n = new Map(s); n.set(grp, !isOpen(grp)); return n; });
  const out: ReactNode[] = []; let g: string | undefined; let bucket: ReactNode[] = [];
  const flush = () => { if (g) { const grp = g; out.push(<div key={"grp" + grp} className={`grp ${isOpen(grp) ? "" : "closed"}`}><button className="ni grp-h" onClick={() => toggle(grp)}><Icon n="cards" /><span className="nl">{grp}</span><Icon n="chevd" s="s" className="chev" /></button><div className="sub">{bucket}</div></div>); bucket = []; } };
  items.forEach((i) => {
    if (i.group !== g) { flush(); g = i.group; }
    const btn = <button key={i.id} className={`ni ${i.id === cur ? "on" : ""}`} onClick={() => pick(i.id)} title={i.label}>{i.icon && !i.group ? <Icon n={i.icon} /> : null}<span className="nl">{i.label}</span>{i.cnt != null && <span className="cnt">{fmt(i.cnt)}</span>}</button>;
    if (i.group) bucket.push(btn); else out.push(btn);
  });
  flush();
  return <>{out}</>;
}
const mobileTabs = (role: string): [string, string, string, string][] => role === "ambassador" ? [["dashboards", "", "home", "Home"], ["sales", "leads", "list", "Leads"], ["sales", "focus-leads", "fire", "Focused"], ["dashboards", "meetings", "video", "Meetings"], ["more", "", "menu", "More"]] : [["dashboards", "", "home", "Home"], ["sales", "leads", "list", "Leads"], ["sales", "follow-ups", "cal", "Follow-ups"], ["sales", "calls", "phone", "Calls"], ["more", "", "menu", "More"]];

function ModuleBar({ mods, cur, onPick }: { mods: ReturnType<typeof modulesFor>; cur: string; onPick: (id: string) => void }) {
  const [open, setOpen] = useState(false); const hover = useRef(false); const timer = useRef<ReturnType<typeof setTimeout> | null>(null); const [tick, setTick] = useState(0);
  const arm = useCallback(() => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(function close() { if (hover.current) { timer.current = setTimeout(close, 8000); return; } setOpen(false); }, 8000); setTick((t) => t + 1); }, []);
  const show = () => { setOpen(true); arm(); };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return <div className="modbar-wrap"><div className={`modbar ${open ? "open" : ""}`} onMouseEnter={() => (hover.current = true)} onMouseLeave={() => (hover.current = false)}>
    <span className="logo"><Icon n="trend" /> ALTUS</span>{mods.map((m) => <button key={m.id} className={`mod ${cur === m.id ? "on" : ""}`} onClick={() => { onPick(m.id); setOpen(false); }}><Icon n={m.icon} s="s" />{m.label}{m.soon && <span className="soon">SOON</span>}{m.ext && <Icon n="ext" s="s" />}</button>)}
    {open && <div key={tick} className="modtimer" style={{ width: "100%", animation: "crm2shrink 8s linear forwards" }} />}</div>
    <button className="modtab" onMouseEnter={() => !open && show()} onClick={() => (open ? setOpen(false) : show())} title="Modules — hides after 8 s"><Icon n={open ? "chevu" : "chevd"} s="s" /></button></div>;
}

type GlobalLeadHit = { assignmentId: string; leadId: string; name: string; phone: string | null; email: string | null; product: string; isAmbassadorProduct: boolean; assignedToId: string | null; assignedToName: string | null; ambassadorName: string | null };
type CrmPersonHit = { id: string; name: string; roles: string[] };
function TitleBar({ title, module, focus, setFocus, onAdd }: { title: string; module: string; focus: boolean; setFocus: (f: boolean) => void; onAdd?: () => void }) {
  const ctx = useCtx(); const { ws } = ctx; const toast = useToast(); const pop = usePop(); const [q, setQ] = useState("");
  const [hitsFor, setHitsFor] = useState<{ q: string; data: GlobalLeadHit[]; people: CrmPersonHit[] } | null>(null);
  const qTrimmed = q.trim(); const showResults = qTrimmed.length >= 2;
  const leadHits = hitsFor?.q === qTrimmed ? hitsFor.data : null; const searching = showResults && leadHits === null;
  const crmPeople = hitsFor?.q === qTrimmed ? hitsFor.people : [];
  useEffect(() => {
    if (qTrimmed.length < 2) return;
    let live = true;
    const t = setTimeout(() => {
      fetch(`/api/leads/global-search?q=${encodeURIComponent(qTrimmed)}`).then((r) => r.json()).then((j) => { if (live) setHitsFor({ q: qTrimmed, data: j.ok ? j.results : [], people: j.ok ? j.people ?? [] : [] }); }).catch(() => { if (live) setHitsFor({ q: qTrimmed, data: [], people: [] }); });
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [qTrimmed]);
  const other = useMemo(() => { const s = q.trim().toLowerCase(); if (s.length < 2) return null; return { dashes: dashesFor(ws.roles).filter((d) => d.label.toLowerCase().includes(s)), people: ws.people.filter((p) => p.name.toLowerCase().includes(s)).slice(0, 4) }; }, [q, ws]);
  const openHit = async (r: GlobalLeadHit) => { pop.close(); const row = ws.rows.find((x) => x.id === r.assignmentId) ?? (ws.full === false ? (await v2LeadRowsFor(r.leadId).catch(() => [])).find((x) => x.id === r.assignmentId) : undefined); if (row) ctx.openLead(row); else window.open(`/dashboard/leads?lead=${r.leadId}`, "_blank", "noopener"); };
  const claim = async (r: GlobalLeadHit, assigneeId?: string) => {
    const res = await v2ClaimLead(r.assignmentId, assigneeId); toast(res.message);
    if (res.ok) { setHitsFor((cur) => cur ? { ...cur, data: cur.data.map((h) => (h.assignmentId === r.assignmentId ? { ...h, assignedToId: assigneeId ?? ws.me, assignedToName: "You" } : h)) } : cur); ctx.refresh(); }
  };
  const canManagerAssign = canAssignOwner(ws);
  const [bulkOpen, setBulkOpen] = useState(false);
  const isAdmin = ws.roles.includes("admin"); const isManager = ws.roles.includes("sales_manager");
  const canBulkUpload = isAdmin || isManager || ws.roles.some((r) => r === "sales_executive" || r === "consultant");
  // Admin: any sales person. Manager: themselves or their own team (never anyone outside it, enforced
  // again server-side). Executive/consultant: only themselves — the dialog's own "Sales Person is
  // ignored" copy (ownImports) makes that explicit, same as the rest of the CRM already does elsewhere.
  const bulkSalesPeople = isAdmin ? ownerOpts(ws).map((o) => ({ id: o.v, name: o.l }))
    : isManager ? ownerOpts(ws).filter((o) => ws.scope.includes(o.v)).map((o) => ({ id: o.v, name: o.l }))
    : [{ id: ws.me, name: ws.displayName }];
  return <div className="tbar"><span className="crumb"><span className="m">{module}</span><span className="sep">▶</span><span>{title}</span></span><span className="sp" />
    <div className="gsearch" onClick={(e) => pop.open(e.currentTarget, "search")}><Icon n="search" /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search every lead — name, phone, company, people, dashboards…" /></div>
    <button className="ib mob-hide" title={`Refresh data (loaded ${new Date(ws.generatedAt).toLocaleTimeString("en-IN")})`} onClick={() => ctx.refresh()}><Icon n="refresh" /></button>
    {canBulkUpload && <button type="button" className="ib mob-hide" title="Bulk upload leads" onClick={() => setBulkOpen(true)}><Icon n="upload" /></button>}
    {bulkOpen && <BulkImportLeadsDialog open onClose={() => setBulkOpen(false)} ownImports={!isAdmin && !isManager}
      sampleColumns={ws.columns.map((c) => ({ label: c.label, field_key: c.key, source: c.source, field_type: c.fieldType, options: c.options, computed_from: c.computedFrom }))}
      products={ws.products} resolutions={ws.resolutions} salesPeople={bulkSalesPeople} />}
    {onAdd && <button className="btn red mob-hide" onClick={onAdd}><Icon n="plus" s="s" /> Add lead</button>}
    {ws.ambassadorOwner && <AmbassadorOwnerBadge owner={ws.ambassadorOwner} />}
    <button className="ib mob-hide" title="Maximise (focus mode)" onClick={() => { setFocus(!focus); try { if (!focus) document.documentElement.requestFullscreen?.(); else if (document.fullscreenElement) document.exitFullscreen(); } catch {} }}><Icon n={focus ? "min" : "focus"} /></button>
    <AccountMenu />
    {pop.anchor && pop.key === "search" && (showResults || other) && <Popover anchor={pop.anchor} onClose={pop.close} width={460}>
      {showResults && <><div className="ph">Leads — every product, Ambassador &amp; Uncategorized{searching ? " · searching…" : ""}</div>
      {(leadHits ?? []).map((r) => <div key={r.assignmentId} className="pi" style={{ cursor: "default", alignItems: "flex-start" }}>
        <button type="button" onClick={() => openHit(r)} style={{ flex: 1, display: "flex", alignItems: "center", gap: 8, border: 0, background: "none", padding: 0, textAlign: "left", cursor: "pointer" }}>
          <Avatar name={r.name} /><span><b>{r.name}</b><br /><span style={{ color: "var(--muted)", fontSize: 11 }}>{r.assignedToName ? r.assignedToName : "Unassigned"}{r.ambassadorName ? ` · Amb: ${r.ambassadorName}` : ""} · {r.product}</span></span>
        </button>
        {!r.assignedToId && <span style={{ display: "flex", gap: 4, alignItems: "center" }}>
          <button type="button" className="btn sm" onClick={() => claim(r)}>Assign to me</button>
          {canManagerAssign && <select defaultValue="" onChange={(e) => { if (e.target.value) claim(r, e.target.value); }} style={{ height: 26, fontSize: 11, border: "1px solid var(--line)", borderRadius: 6 }}><option value="" disabled>Assign to…</option>{assignableOpts(ws).map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select>}
        </span>}
      </div>)}
      {leadHits !== null && !leadHits.length && !searching && <div className="empty" style={{ padding: "10px 14px" }}>No leads match</div>}
      {crmPeople.length ? <><div className="ph">CRM users — Ambassadors, sales &amp; staff</div>{crmPeople.map((p) => <button key={p.id} className="pi" onClick={() => { pop.close(); if (ws.roles.includes("admin")) ctx.go({ module: "admin", page: "users" }); }}><Avatar name={p.name} photo={M.photoFor(ws, p.id)} /><span><b>{p.name}</b><br /><span style={{ color: "var(--muted)", fontSize: 11 }}>{p.roles.map(cap).join(", ") || "No role"}</span></span></button>)}</> : null}</>}
      {other?.dashes.length ? <><div className="ph">Dashboards</div>{other.dashes.map((d) => <button key={d.id} className="pi" onClick={() => { pop.close(); ctx.go({ module: "dashboards", page: d.id }); }}><Icon n={d.icon} /> {d.label}</button>)}</> : null}
      {other?.people.length ? <><div className="ph">People</div>{other.people.map((p) => <button key={p.id} className="pi" onClick={() => { pop.close(); if (ws.roles.includes("admin")) ctx.go({ module: "admin", page: "users" }); }}><Avatar name={p.name} photo={M.photoFor(ws, p.id)} />{p.name}</button>)}</> : null}
    </Popover>}
  </div>;
}
/** Bell + avatar (with their popovers) — shared so mobile's .m-top row and desktop's .tbar can each show their own copy. */
function AccountMenu() {
  const ctx = useCtx(); const { ws } = ctx; const pop = usePop();
  // Without the lead rows, the counts come worked out from the database (Workspace.bell).
  const overdue = ws.full === false ? { length: ws.bell?.overdue ?? 0 } : ws.rows.filter((r) => M.isLive(r) && r.nextFollowUp && (M.daysSince(r.nextFollowUp) ?? 0) > 0); const fresh = ws.full === false ? { length: ws.bell?.fresh ?? 0 } : ws.rows.filter((r) => r.isNew);
  return <div className="acct">
    <button className="ib" onClick={(e) => pop.open(e.currentTarget, "bell")}><Icon n="bell" />{fresh.length + overdue.length > 0 && <span className="dot">{fresh.length + overdue.length}</span>}</button>
    <button className="avatar" aria-label={ws.displayName} onClick={(e) => pop.open(e.currentTarget, "me")} style={ws.photos[ws.me] ? { backgroundImage: `url(${ws.photos[ws.me]})`, backgroundSize: "cover", backgroundPosition: "center", color: "transparent" } : undefined}>{ws.displayName.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase()}</button>
    {pop.anchor && pop.key === "bell" && <Popover anchor={pop.anchor} onClose={pop.close} width={340} right><div className="ph">Notifications</div>
      <button className="pi" onClick={() => { pop.close(); ctx.go({ module: "sales", page: "follow-ups" }); }}><span className="hi" style={{ ...toneStyle("rose"), width: 26, height: 26, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon n="flag" s="s" /></span>{overdue.length} follow-ups overdue</button>
      <button className="pi" onClick={() => { pop.close(); ctx.go({ module: "sales", page: "leads" }); }}><span className="hi" style={{ ...toneStyle("lav"), width: 26, height: 26, borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center" }}><Icon n="plus" s="s" /></span>{fresh.length} new inbound leads</button>
      <Link className="pi" href="/dashboard">All notifications (classic)</Link></Popover>}
    {pop.anchor && pop.key === "me" && <Popover anchor={pop.anchor} onClose={pop.close} right><div className="ph">{ws.displayName}</div>
      {ctx.role === "ambassador"
        ? ws.myAgreementLink && <a className="pi" href={ws.myAgreementLink} target="_blank" rel="noreferrer"><Icon n="file" /> My Agreement</a>
        : <><SignatureMenuItem className="pi" /><Link className="pi" href="/dashboard/settings"><Icon n="mail" /> My email (SMTP)</Link><Link className="pi" href="/dashboard"><Icon n="ext" /> Back to classic CRM</Link></>}
      <form action={signOut}><button type="submit" className="pi" style={{ width: "100%", border: 0, background: "none", textAlign: "left", cursor: "pointer" }}><Icon n="ext" /> Sign out</button></form>
    </Popover>}
  </div>;
}
/** Mirrors classic CRM's header pill for an Ambassador login — "Sales Person: X" plus a WhatsApp shortcut,
 * so an Ambassador always knows (and can message) who manages their relationship. See getAmbassadorOwner(). */
function AmbassadorOwnerBadge({ owner }: { owner: { label: string; phone: string | null } }) {
  const digits = owner.phone?.replace(/\D/g, "");
  const wa = digits ? `https://wa.me/${digits.length === 10 ? `91${digits}` : digits}` : undefined;
  return <span className="mob-hide" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
    {wa && <a href={wa} target="_blank" rel="noreferrer" className="ib" title="Message Sales Person on WhatsApp" aria-label="Message Sales Person on WhatsApp" style={{ color: "#1DA851" }}><Icon n="wa" s="s" /></a>}
    <Pill tone="rose"><b>Sales Person:</b>&nbsp;{owner.label}</Pill>
  </span>;
}
const useCtx = useCrm;

// Same filter set as Lead Master in the Sales module (owner is left out here — the dashboard already has
// its own dedicated Sales person picker next to the date range; Product rides along in the same scrollable
// chip row via `carouselLead` below instead of its own pinned dropdown).
function dashFilterDefs(ws: Workspace): FilterDef<LeadRow>[] { return leadFilters(ws).filter((d) => d.k !== "owner" && d.k !== "product"); }
// Dashboards whose numbers don't change with the date-range picker (they're either a live snapshot or use
// their own fixed window) — the "Today" chip would do nothing there, so it's hidden to avoid confusion.
const DASH_NO_PERIOD = new Set(["hot", "ageing", "follow-ups", "hygiene", "funnel", "speed", "lost", "my-day", "my-ambassador", "ambassador-overview", "sources"]);
function DashArea({ dashId, lockDash, onList }: { dashId: string; lockDash: boolean; onList: (t: string, r: LeadRow[]) => void }) {
  const ctx = useCtx(); const { ws } = ctx; const [f, setF] = useState<FilterState>({}); const [q, setQ] = useState(""); const [people, setPeople] = useState<Set<string>>(new Set()); const [min, setMin] = useState(false); const [max, setMax] = useState(false);
  const dashes = dashesFor(ws.roles); const d = DASHES.find((x) => x.id === dashId) ?? dashes[0];
  const users = ws.scope.filter((u) => !people.size || people.has(u));
  const allFilterDefs = useMemo(() => dashFilterDefs(ws), [ws]);
  const leads = useMemo(() => { let ls = ws.rows.filter((r) => ctx.product === "ALL" || r.product === ctx.product); if (people.size) ls = ls.filter((r) => r.owner && people.has(r.owner)); return applyFilters(ls, allFilterDefs, f); }, [ws.rows, ctx.product, people, f, allFilterDefs]);
  const range = M.periodRange(ctx.period); const days = M.rangeDays(range); const periodLabel = PERIODS.find((p) => p.key === ctx.period)?.label ?? "Today";
  const x: DX = { ctx, users, leads, range, days, periodLabel, listWin: onList, goDash: (id) => ctx.go({ module: "dashboards", page: id }) };
  const tc = M.callingReport(ws, users, M.periodRange("today")); const tg = M.targets(ws, users, M.periodRange("d7"));
  const kp: Kpi<LeadRow>[] = [{ k: "c", n: tc.reduce((s, r) => s + r.calls, 0), label: "Calls today", tone: "slate" }, { k: "cn", n: tc.reduce((s, r) => s + r.connected, 0), label: "Connected today", tone: "mint" }, { k: "hot", n: leads.filter((l) => l.bucket === "closing" || l.bucket === "negotiation").length, label: "Closing + negotiation", tone: "butter" }, { k: "fu", n: leads.filter((l) => M.isLive(l) && l.nextFollowUp && (M.daysSince(l.nextFollowUp) ?? 0) > 0).length, label: "Overdue follow-ups", tone: "rose" }, { k: "nc", n: leads.filter((l) => l.owner && !l.lastCalledAt && M.isLive(l)).length, label: "Never called", tone: "lav" }, { k: "dm", n: tg.reduce((s, r) => s + r.demos, 0), label: `Demos this week / ${tg.reduce((s, r) => s + r.demosT, 0)}`, tone: "sky" }, { k: "nw", n: leads.filter((l) => M.inDays(l.createdAt, 1)).length, label: "New leads today", tone: "lav" }];
  const idx = dashes.findIndex((q) => q.id === d.id);
  const needsPeriod = !DASH_NO_PERIOD.has(d.id);
  // Date + Sales person ride INSIDE the carousel with the Product pick and every filter chip (see the
  // carouselLead prop below), so the whole row scrolls as one between the ‹ › arrows. They used to sit
  // outside it as the bar's fixed `lead`, which pinned two chips to the left and left only the rest to
  // scroll — on a narrow screen that ate the space the scrolling chips needed.
  const periods = <>{needsPeriod && <PeriodPick value={ctx.period} onChange={ctx.setPeriod} />}<PeoplePick people={people} setPeople={setPeople} /></>;
  // My Customized Dashboard gets to pick which filter chips show up here — every other dashboard keeps
  // today's fixed set. Saved per-browser, same idea as the dashboard-picker itself.
  const isCustom = d.id === "custom";
  const [customFilterKeys, setCustomFilterKeys] = useState<string[] | null>(() => { try { const s = JSON.parse(localStorage.getItem("crm2:custom-dash-filters") || "null"); return Array.isArray(s) ? s : null; } catch { return null; } });
  const visibleFilterDefs = isCustom ? allFilterDefs.filter((fd) => (customFilterKeys ?? ["source"]).includes(fd.k)) : allFilterDefs;
  const toggleCustomFilter = (key: string) => { const base = customFilterKeys ?? ["source"]; const next = base.includes(key) ? base.filter((k) => k !== key) : [...base, key]; setCustomFilterKeys(next); try { localStorage.setItem("crm2:custom-dash-filters", JSON.stringify(next)); } catch { /* ignore */ } };
  const kpiPop = usePop();
  return <TableQCtx.Provider value={q}>
    <FilterBar defs={visibleFilterDefs} rows={ws.rows} state={f} setState={setF} q={q} setQ={setQ} carouselLead={<>{periods}<ProductPick ws={ws} value={ctx.product} onChange={ctx.setProduct} /></>}
      trail={isCustom ? <><button type="button" className="fchip" onClick={(e) => kpiPop.open(e.currentTarget, "custom-kpis")}><Icon n="sliders" s="s" /> Customize</button>
        {kpiPop.anchor && kpiPop.key === "custom-kpis" && <Popover anchor={kpiPop.anchor} onClose={kpiPop.close} width={260} right>
          <div className="ph">Filters</div>
          {allFilterDefs.map((fd) => <label key={fd.k} className="pi"><input type="checkbox" className="cb" checked={(customFilterKeys ?? ["source"]).includes(fd.k)} onChange={() => toggleCustomFilter(fd.k)} /> {fd.label}</label>)}
        </Popover>}</> : undefined} />
    <div className={`card grow ${min ? "min" : ""} ${max ? "maxed" : ""}`}><div className="card-h"><span className="hi" style={toneStyle(d.tone)}><Icon n={d.icon} /></span><h3>{d.label}</h3><span className="sub">{ctx.product === "ALL" ? "All products" : displayProductCode(ctx.product)} · {periodLabel}</span><span style={{ flex: 1 }} />
      {!lockDash && d.id !== "custom" && <><button className="sb" title="Previous" onClick={() => x.goDash(dashes[(idx - 1 + dashes.length) % dashes.length].id)}><Icon n="chevl" s="s" /></button><button className="sb" title="Next" onClick={() => x.goDash(dashes[(idx + 1) % dashes.length].id)}><Icon n="chevr" s="s" /></button></>}
      <a className="sb" title="Share on WhatsApp" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`*${d.label}* · ${periodLabel}\n` + kp.map((k) => `${k.label}: ${k.n}`).join("\n"))}`}><Icon n="wa" s="s" /></a>
      <button className="sb" title="Print" onClick={() => window.print()}><Icon n="print" s="s" /></button>
      <span className="secbtns"><button className="sb" title="Minimise" onClick={() => setMin((v) => !v)}><Icon n="min" s="s" /></button><button className="sb" title="Maximise" onClick={() => setMax((v) => !v)}><Icon n="max" s="s" /></button></span></div>
      <div className="card-b hide-scrollbar" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 10, minWidth: 0 }}><DashboardBody id={d.id} x={x} /></div></div>
  </TableQCtx.Provider>;
}
/** Date filter — defaults to Today; opens a dropdown of calendar-aware ranges (PERIODS, see M.periodRange). */
function PeriodPick({ value, onChange }: { value: string; onChange: (k: string) => void }) {
  const pop = usePop(); const label = PERIODS.find((p) => p.key === value)?.label ?? "Today";
  return <><button className="fchip on" onClick={(e) => pop.open(e.currentTarget, "period")}><Icon n="cal" s="s" />{label}<Icon n="chevd" s="s" /></button>
    {pop.anchor && <Popover anchor={pop.anchor} onClose={pop.close} width={220}><div className="ph">Date</div>
      {PERIODS.map((p) => <button key={p.key} className={`pi ${value === p.key ? "on" : ""}`} onClick={() => { onChange(p.key); pop.close(); }}>{p.label}</button>)}</Popover>}</>;
}
function PeoplePick({ people, setPeople }: { people: Set<string>; setPeople: (s: Set<string>) => void }) {
  const ctx = useCtx(); const pop = usePop(); const opts = ownerOpts(ctx.ws).filter((o) => ctx.ws.scope.includes(o.v));
  if (opts.length < 2) return null;
  return <><button className={`fchip ${people.size ? "on" : ""}`} onClick={(e) => pop.open(e.currentTarget, "p")}><Icon n="user" s="s" />{people.size ? `Sales person (${people.size})` : "Sales person"}<Icon n="chevd" s="s" /></button>
    {pop.anchor && <Popover anchor={pop.anchor} onClose={pop.close} width={240}><div className="ph">Sales person</div>{opts.map((o) => <label key={o.v} className="pi"><input type="checkbox" className="cb" checked={people.has(o.v)} onChange={() => { const n = new Set(people); if (n.has(o.v)) n.delete(o.v); else n.add(o.v); setPeople(n); }} /> {o.l}</label>)}<button className="btn sm" style={{ width: "100%", marginTop: 6 }} onClick={() => setPeople(new Set())}>Clear</button></Popover>}</>;
}
function ProductPick({ ws, value, onChange }: { ws: Workspace; value: string; onChange: (c: string) => void }) {
  const pop = usePop(); const opts = ["ALL", ...ws.products.map((p) => p.code)];
  return <><button className={`fchip ${value !== "ALL" ? "on" : ""}`} onClick={(e) => pop.open(e.currentTarget, "prod")}><Icon n="layers" s="s" />{value === "ALL" ? "Product" : displayProductCode(value)}<Icon n="chevd" s="s" /></button>
    {pop.anchor && <Popover anchor={pop.anchor} onClose={pop.close} width={240}><div className="ph">Product</div>{opts.map((c) => <button key={c} className={`pi ${value === c ? "on" : ""}`} onClick={() => { onChange(c); pop.close(); }}>{c === "ALL" ? "ALL" : displayProductCode(c)}<span className="r">{ws.rows.filter((r) => M.isLive(r) && (c === "ALL" || r.product === c)).length}</span></button>)}</Popover>}</>;
}
export type AddLeadDraft = { v: { firstName: string; lastName: string; phone: string; email: string; companyName: string }; prods: string[]; isAmbassador: boolean; ambassadorId: string };
function AddLead({ onClose, prefill, initial, onMoreDetails }: { onClose: () => void; prefill?: ScannedFields | null; initial?: AddLeadDraft; onMoreDetails: (draft: AddLeadDraft) => void }) {
  const ctx = useCtx(); const toast = useToast();
  // Coming back from "Add more details" re-seeds from whatever was typed there (and re-selects its
  // products) instead of starting the form over — the scanned-card prefill only matters the first time.
  const [v, setV] = useState(initial?.v ?? { firstName: prefill?.firstName ?? "", lastName: prefill?.lastName ?? "", phone: prefill?.phone ?? "", email: prefill?.email ?? "", companyName: prefill?.company ?? "" });
  const [prods, setProds] = useState<string[]>(initial?.prods ?? []); const [busy, setBusy] = useState(false);
  // "Select Ambassador" — who introduced this lead, optional, exactly the field the classic Add lead form has.
  // Only CRM users holding the Ambassador role can be picked (createManualLead re-checks that), and only an
  // admin / Sales Manager / Sales Executive may pick one at all, which is the server's own rule.
  const [ambassadorId, setAmbassadorId] = useState(initial?.ambassadorId ?? "");
  const ambassadors = ctx.ws.people.filter((p) => p.roles.includes("ambassador")).map((p) => ({ id: p.id, name: p.name })).sort((a, b) => a.name.localeCompare(b.name));
  const canPickAmbassador = ctx.ws.roles.some((r) => r === "admin" || r === "sales_manager" || r === "sales_executive");
  const ambassadorProduct = ctx.ws.products.find((p) => p.code === "AMBASSADOR");
  // An Ambassador record isn't combined with other product work (it gets its own stage/resolution
  // routing and moves any existing work off the lead) — so picking it, or picking something else
  // while it's picked, replaces the selection instead of adding to it.
  const pickProduct = (id: string) => setProds((s) => {
    if (s.includes(id)) return s.filter((x) => x !== id);
    if (id === ambassadorProduct?.id || s.includes(ambassadorProduct?.id ?? "")) return [id];
    return [...s, id];
  });
  const isAmbassador = Boolean(ambassadorProduct) && prods[0] === ambassadorProduct!.id;
  // An Ambassador record is created through createOwnAmbassador, which has no "introduced by" of its own.
  const showAmbassadorPick = canPickAmbassador && ambassadors.length > 0 && !isAmbassador;
  const canMoreDetails = Boolean(v.firstName && v.phone) && !isAmbassador;
  return <Win small title="Add lead" onClose={onClose}><div className="win-b"><div className="fgrid">{([["firstName", "First name *"], ["lastName", "Last name"], ["phone", "Cell number *"], ["email", "Email"], ["companyName", "Company"]] as const).map(([k, l]) => <div key={k} className="fld"><label>{l}</label><input value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /></div>)}
      {showAmbassadorPick && <div className="fld"><label>Select Ambassador (optional)</label><select value={ambassadorId} onChange={(e) => setAmbassadorId(e.target.value)}><option value="">No Ambassador selected</option>{ambassadors.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>}</div>
    <div style={{ padding: "0 14px" }}><div className="lbl" style={{ marginBottom: 6 }}>Products</div><div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{ctx.ws.products.map((p) => <button key={p.id} className={`ptab ${prods.includes(p.id) ? "on" : ""}`} onClick={() => pickProduct(p.id)}>{displayProductCode(p.code)}</button>)}</div></div>
    {/* Skips straight to creating the lead — opens the full lead-details slider instead (same fields as an
        existing lead's Overview tab) so the rest can be filled in before the lead is actually saved. Not
        offered for an Ambassador record, which has its own dedicated onboarding flow. */}
    <div style={{ padding: "0 14px" }}><button type="button" className="btn" style={{ width: "100%", justifyContent: "flex-start" }} disabled={!canMoreDetails} title={isAmbassador ? "Not available for an Ambassador record" : undefined} onClick={() => onMoreDetails({ v, prods, isAmbassador, ambassadorId: showAmbassadorPick ? ambassadorId : "" })}><Icon n="edit" s="s" /> Add more details</button></div>
    <div style={{ padding: 14, display: "flex", gap: 8, alignItems: "center" }}><span style={{ color: "var(--muted)", fontSize: 11.5, flex: 1 }}>{isAmbassador ? "Creates an Ambassador record — starts in Pre Sales until signed." : "Uses the existing lead rules: duplicate check, round robin, notifications."}</span><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn red" disabled={busy || !v.firstName || !v.phone} onClick={async () => { setBusy(true); const r = isAmbassador ? await v2CreateAmbassadorLead(v) : await v2CreateLead({ ...v, productIds: prods, ambassadorId: showAmbassadorPick ? ambassadorId : undefined }); setBusy(false); toast(r.message); if (r.ok) { onClose(); ctx.refresh(); } }}><Icon n="check" s="s" /> Save</button></div></div></Win>;
}

/** Opened from "Add more details" on the manual Add Lead form — this is the exact same lead-details
 * screen (LeadWindow) a saved lead opens to, just fed a synthetic, not-yet-created row and its `draft`
 * prop, which redirects every field save into local state and swaps the usual per-field autosave for one
 * Save button that actually creates the lead (see LeadWindow's `draft` handling for what that disables). */
function AddLeadDetails({ draft, onClose, onBack }: { draft: AddLeadDraft; onClose: () => void; onBack: () => void }) {
  const ctx = useCtx(); const toast = useToast();
  const [saving, setSaving] = useState(false);
  const product = ctx.ws.products.find((p) => draft.prods.includes(p.id));
  const stage = product?.stages[0];
  const row: LeadRow = useMemo(() => ({
    id: "draft", leadId: "draft", no: "", name: [draft.v.firstName, draft.v.lastName].filter(Boolean).join(" ") || draft.v.firstName,
    first: draft.v.firstName, last: draft.v.lastName, company: draft.v.companyName, phone: draft.v.phone, email: draft.v.email,
    product: product?.code ?? "", productId: product?.id ?? null, stage: stage?.name ?? "", stageId: stage?.id ?? null,
    resolution: null, resolutionId: null, bucket: "new", owner: ctx.ws.me, assignedAt: null, nextFollowUp: null, lastCalledAt: null, lastActivityAt: null,
    calls: 0, connected: 0, conversionAmount: null, createdAt: new Date().toISOString(), source: "leads", ambassador: null, isNew: true, focusedOn: null,
    ambassadorHasAccount: false, photo: null, agreementLink: null, extraContacts: 0, extraRows: [], extraProducts: [], custom: {},
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), []);
  return <LeadWindow row={row} list={[row]} onClose={onClose} onNav={() => {}} draft={{
    productIds: draft.prods, saving,
    onBack,
    onSave: async (l) => {
      setSaving(true);
      const r = await v2CreateLead({ firstName: l.first, lastName: l.last, phone: l.phone, email: l.email, companyName: l.company, productIds: draft.prods, stageId: l.stageId ?? undefined, customData: l.custom, ambassadorId: draft.ambassadorId || undefined });
      setSaving(false);
      toast(r.message);
      if (r.ok) { onClose(); ctx.refresh(); }
    },
  }} />;
}

/** First step after "+ Add lead": manual entry or upload a visiting card to pre-fill the form instead of
 * typing everything in by hand. (A "Lead template" upload option — for a known lead-capture form/screenshot
 * with fixed field labels — is on hold until a sample template image is available to build reliable parsing
 * against; re-add a chooser step between this and AddLeadScan once that's ready.) */
function AddLeadChoose({ onClose, onManual, onUpload }: { onClose: () => void; onManual: () => void; onUpload: () => void }) {
  return <Win small title="Add lead" onClose={onClose}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
    <p style={{ color: "var(--muted)", fontSize: 12, margin: 0 }}>How would you like to add this lead?</p>
    <button type="button" className="btn" style={{ justifyContent: "flex-start", padding: 14 }} onClick={onManual}><Icon n="edit" s="s" /> Enter details manually</button>
    <button type="button" className="btn" style={{ justifyContent: "flex-start", padding: 14 }} onClick={onUpload}><Icon n="upload" s="s" /> Upload a visiting card</button>
  </div></Win>;
}
function AddLeadScan({ onClose, onBack, onApply }: { onClose: () => void; onBack: () => void; onApply: (f: ScannedFields) => void }) {
  const toast = useToast();
  const scanState = useCardScanState();
  return <Win small title="Scan visiting card" onClose={onClose}><div className="win-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
    {!scanState.result && <CardUploadStep front={scanState.front} back={scanState.back} onFront={scanState.setFront} onBack={scanState.setBack} busy={scanState.busy} onCancel={onBack} onScan={() => scanState.run(toast)} />}
    {scanState.result && <CardReviewStep result={scanState.result} onChange={scanState.setResult} onRescan={() => scanState.setResult(null)} onApply={() => onApply(scanState.result!)} applyLabel="Continue" />}
  </div></Win>;
}
