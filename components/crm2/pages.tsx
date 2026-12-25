"use client";
// Sidebars per module + every page. Table pages = filter bar → KPI chips → table (≈80% of the screen).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { ACTIVITY_TARGET_GROUPS, BUCKETS, BUCKET, TONES, MM_PAGES, dashesFor, mmPagePath, primaryRole, type BucketKey, type Tone } from "@/app/lib/crm2/config";
import { indiaToday } from "@/app/lib/lead-event-schedule";
import * as M from "@/app/lib/crm2/metrics";
import type { LeadRow, Workspace } from "@/app/lib/crm2/types";
import { v2LeadList, v2ListMarketplace, v2ListUsers, v2LmsModuleSettings, v2SaveBucket, v2SaveHygieneRule, v2SaveLmsModuleSettings, v2SaveTarget, v2UnassignedLeadsPage, type LeadListCounts, type LeadListQuery, type ListFilterValue } from "@/app/crm/actions";
import { LeadsManagementApi } from "@/components/marketplace/leads-management-api";
import { AdminTeamsPage } from "./teams-board";
import { ReportingSetupPage } from "./reporting-setup-board";
import { AdminColumnsPage, AdminDropdownsPage, AdminLeadConfigPage, AdminProductsPage } from "./lead-config-board";
import { PersonTargetsModal } from "./dashboards";
import { CreateAmbassadorAccountModal } from "@/components/ambassadors/create-ambassador-account-modal";
import { AmbassadorAddModal } from "@/components/ambassadors/ambassador-add-modal";
import { displayProductCode } from "@/app/lib/product-display";
import type { WaSection } from "@/app/lib/whatsapp/types";
import { DEFAULT_ACCESS, lmsPages } from "@/app/lib/lms/config";
import { APP_ROLES, ROLE_LABELS, type AppRole } from "@/app/lib/roles";
import { toggleUserSuspension } from "@/app/dashboard/users/actions";
import { UserModal } from "@/app/dashboard/users/user-modal";
import { EditUserModal } from "@/app/dashboard/users/edit-user-modal";
import { DeleteUserDialog } from "@/app/dashboard/users/delete-user-dialog";
import { UserRolesEditor } from "@/app/dashboard/users/user-roles-editor";
import type { V2ManagedUser } from "@/app/crm/actions";
import { useCrm, type Ctx } from "./context";
import { MarketingManagerFrame } from "./marketing-manager-frame";
import { DataTable, ShareWhatsApp, type Col } from "./DataTable";
import { UserWindow } from "./UserWindow";
import { FilterBar, KpiBar } from "./bars";
import { applyFilters, groupLeadsByProduct, hiddenWithCustom, leadBulk, leadBulkAddValue, leadCard, leadCols, leadEditor, leadFilters, leadKpis, leadTone, useLeadEditor, type FilterDef, type FilterState, type Kpi } from "./leads";
import { Avatar, Icon, Pill, Popover, TableSkeleton, Win, cap, fdt, toneStyle, usePop, useToast } from "./ui";

// Self-contained BNI-style referral module (own Supabase tables, own CSS) — loaded only when its page is
// actually opened, same lazy-loading pattern the module itself already uses for its own sub-views.
const GiveAskApp = dynamic(() => import("@/components/give-ask/GiveAskApp").then((m) => m.GiveAskApp), { ssr: false });
// WhatsApp Marketing — self-contained module under Marketing (own whatsapp_* tables, own /api/whatsapp
// endpoints, own stylesheet). Lazy-loaded for the same reason Give & Ask is: a user who never opens it
// downloads none of it, and /crm's own workspace payload stays untouched.
const WhatsAppApp = dynamic(() => import("@/components/crm2/whatsapp/WhatsAppApp").then((m) => m.WhatsAppApp), { ssr: false });
// LMS — a top-bar module of its own (own lms_* tables, own server actions in app/crm/lms-actions.ts, own
// stylesheet), lazy-loaded the same way so nobody who never opens it downloads it.
const LmsApp = dynamic(() => import("@/components/crm2/lms/LmsApp").then((m) => m.LmsApp), { ssr: false });
/** The LMS sidebar for this viewer: the pages their LMS role may open under the current LMS rules. */
export const lmsNav = (ws: Workspace): NavItem[] => lmsPages(ws.lms.role ?? null, ws.lms.access ?? DEFAULT_ACCESS);
// Sidebar id -> section. The "wa-" prefix keeps these ids clear of Give & Ask's page id.
const WA_SECTIONS: { id: string; label: string; icon: string }[] = [
  { id: "wa-dashboard", label: "Dashboard", icon: "dash" },
  { id: "wa-accounts", label: "WhatsApp Accounts", icon: "key" },
  { id: "wa-chats", label: "Chats", icon: "wa" },
  { id: "wa-campaigns", label: "Campaigns", icon: "megaphone" },
  { id: "wa-scheduled", label: "Scheduled Campaigns", icon: "cal" },
  { id: "wa-templates", label: "Templates", icon: "note" },
  { id: "wa-consent", label: "Contacts & Consent", icon: "shield" },
  { id: "wa-analytics", label: "Analytics", icon: "trend" },
  { id: "wa-billing", label: "Billing", icon: "receipt" },
];

export type NavItem = { id: string; label: string; icon?: string; cnt?: number; group?: string };
export function sidebar(ctx: Ctx, mod: string): NavItem[] {
  const { ws } = ctx; const isAdmin = ws.roles.includes("admin"); const isMgr = isAdmin || ws.roles.includes("sales_manager");
  const isAmbassadorOnly = ws.roles.includes("ambassador") && !ws.roles.some((r) => r === "admin" || r === "sales_executive" || r === "sales_manager" || r === "consultant");
  const canCustomize = isAdmin || ws.roles.includes("sales_manager") || ws.roles.includes("sales_executive");
  const live = ws.rows.filter(M.isLive);
  if (mod === "dashboards") return dashesFor(ws.roles).map((d) => ({ id: d.id, label: d.label, icon: d.icon }));
  // Give and Ask stays exactly where it was; WhatsApp Marketing is added beside it as its own group,
  // which the sidebar already renders as a collapsible section (see Nav in CrmApp.tsx).
  // One Marketing Manager module: Marketing Manager's own pages (they open /marketing-manager), then Give and Ask
  // and every WhatsApp Marketing section exactly as before.
  if (mod === "marketing") return [...MM_PAGES.map((p) => ({ id: p.id, label: p.label, icon: p.icon, group: "Marketing Manager" })), { id: "give-and-ask", label: "Give and Ask", icon: "users" }, ...WA_SECTIONS.map((s) => ({ ...s, group: "WhatsApp Marketing" }))];
  if (mod === "sales") return [
    // These counts come from ws.sidebarCounts, not the rows above: Leads Master, Focused Leads, Uncategorized,
    // Follow-ups, Do Not Call and the product pages all load their own rows from the server now (see
    // lite-routes.ts), so `ws.rows` is empty on them — the badges need their own cheap, always-loaded counts.
    { id: "leads", label: isMgr ? "Leads Master" : "My Leads", icon: "list", cnt: ws.sidebarCounts.total },
    { id: "focus-leads", label: "Focused Leads", icon: "fire", cnt: ws.sidebarCounts.focused },
    ...(isMgr ? [{ id: "team", label: "Team Leads", icon: "users" }] : []),
    // Unassigned Leads is a sales/admin claim-work queue — an Ambassador has nothing to assign, so it never shows for them.
    ...(isAmbassadorOnly ? [] : [{ id: "unassigned", label: "Unassigned Leads", icon: "user", cnt: ws.unassignedCount }]),
    // Admin / Sales Manager / Sales Executive only — their own personal columns + filter combination, saved
    // on this browser (same per-user display-preference idea as DataTable's own column customization).
    ...(canCustomize ? [{ id: "custom-leads", label: "My Customized Leads", icon: "sliders" }] : []),
    ...(isAmbassadorOnly ? [] : [{ id: "uncategorized", label: "Uncategorized", icon: "layers", cnt: ws.sidebarCounts.uncategorized }]),
    { id: "follow-ups", label: "Follow-ups", icon: "cal", cnt: ws.sidebarCounts.followUps },
    { id: "product-ALL", label: "All products", icon: "cards", group: "Products", cnt: ws.sidebarCounts.total },
    ...ws.products.map((p) => ({ id: "product-" + p.code, label: displayProductCode(p.code), group: "Products", cnt: ws.sidebarCounts.byProduct[p.code] ?? 0 })),
    { id: "dnd", label: "Do Not Call", icon: "ban", cnt: ws.sidebarCounts.dnd },
    { id: "calls", label: "Call Log", icon: "phone" }, { id: "activity", label: "Activity Report", icon: "list" },
    // Message Templates is gated to admin/sales_executive/sales_manager on the classic page it links to
    // (app/dashboard/message-templates/page.tsx) — an Ambassador clicking it would just get redirected away.
    ...(isAmbassadorOnly ? [] : [{ id: "classic-templates", label: "Message Templates", icon: "note" }]),
  ];
  if (mod === "ambassadors") return [{ id: "dashboard", label: "Dashboard", icon: "home" }, { id: "mine", label: "My Ambassador", icon: "user", cnt: live.filter((r) => r.product === "AMBASSADOR").length }, { id: "accounts", label: "Ambassador Accounts", icon: "key", cnt: live.filter((r) => r.product === "AMBASSADOR" && !r.ambassadorHasAccount).length }, ...(isAdmin ? [{ id: "all", label: "All Ambassadors", icon: "users", cnt: M.ambassadorIds(ws).length }] : []), { id: "leads", label: "Ambassador Leads", icon: "list", cnt: ws.rows.filter((r) => r.ambassador).length + ws.ambassadorManagedRows.length }, { id: "targets", label: "Targets & Actuals", icon: "target" }, { id: "classic-ambassadors", label: "Ambassador workspace (classic)", icon: "ext" }];
  if (mod === "lms") return lmsNav(ws);
  if (mod === "admin") return [{ id: "targets", label: "Targets Setup", icon: "target" }, { id: "users", label: "Users", icon: "user" }, { id: "team", label: "Teams", icon: "users" }, { id: "marketplace", label: "CRM Marketplace · API", icon: "key" }, { id: "reporting", label: "Reporting Setup", icon: "mail" }];
  if (mod === "control") return [{ id: "buckets", label: "Stage Buckets", icon: "funnel" }, { id: "hygiene", label: "Hygiene Rules", icon: "db" }, { id: "colours", label: "Colour Legend", icon: "palette" }, { id: "leadcfg", label: "Lead Configuration", icon: "sliders" }, { id: "columns", label: "Columns management", icon: "cols" }, { id: "products", label: "Product management", icon: "layers" }, { id: "dropdowns", label: "Dropdown management", icon: "list" }, { id: "classic-smtp", label: "Email (SMTP)", icon: "mail" }];
  return [{ id: "overview", label: "Overview", icon: "info" }];
}
const CLASSIC: Record<string, [string, string]> = {
  "classic-templates": ["/dashboard/message-templates", "Message templates"], "classic-ambassadors": ["/dashboard/my-ambassador", "Ambassador workspace"],
  "classic-smtp": ["/dashboard/settings", "My email (SMTP) settings"],
};

/* ---------- generic table page ---------- */
function TablePage<T extends { id: string }>({ pid, rows, filters, kpis, table, trail, persistFilters, initialQ }: { pid: string; rows: T[]; filters: FilterDef<T>[]; kpis?: (rows: T[]) => Kpi<T>[]; table: (rows: T[], q: string) => ReactNode; trail?: ReactNode; persistFilters?: boolean; initialQ?: string; list?: string }) {
  // Opt-in only (My Customized Leads) — every other table page keeps today's behaviour of starting unfiltered
  // on every visit, so this can't change anything for pages that don't ask for it.
  const [f, setF] = useState<FilterState>(() => { if (!persistFilters) return {}; try { return JSON.parse(localStorage.getItem("crm2:f:" + pid) || "null") ?? {}; } catch { return {}; } });
  useEffect(() => { if (!persistFilters) return; try { localStorage.setItem("crm2:f:" + pid, JSON.stringify(f)); } catch { /* ignore */ } }, [persistFilters, pid, f]);
  const [q, setQ] = useState(initialQ ?? ""); const [k, setK] = useState<string | null>(null);
  const after = useMemo(() => applyFilters(rows, filters, f), [rows, filters, f]); const kp = kpis ? kpis(after) : []; const kk = kp.find((x) => x.k === k);
  const shown = kk?.test ? after.filter(kk.test) : after;
  return <><FilterBar defs={filters} rows={rows} state={f} setState={setF} q={q} setQ={setQ} trail={trail} />{kp.length > 0 && <KpiBar kpis={kp} active={k} onPick={setK} />}<div key={pid} style={{ display: "contents" }}>{table(shown, q)}</div></>;
}
/** A leads table page: filters, counts, and the table with its views, columns, bulk actions and export. Also used
 * by Marketing Manager's Leads page (mm-src/components/crm-leads-host.tsx), so both show the same table. */
export function LeadPage({ pid, rows, group, sort, kanbanStages, trail, persistFilters, initialQ, server }: { pid: string; rows: LeadRow[]; group?: string; sort?: { k: string; dir: 1 | -1 }; kanbanStages?: string[]; trail?: ReactNode; persistFilters?: boolean; initialQ?: string; server?: LeadListQuery["list"] }) {
  const ctx = useCrm(); const toast = useToast(); const [wa, setWa] = useState<LeadRow[] | null>(null);
  const cols = useMemo(() => leadCols(ctx.ws, ctx.canEdit, toast), [ctx.ws, ctx.canEdit, toast]); const filters = useMemo(() => leadFilters(ctx.ws), [ctx.ws]);
  const kpis = kanbanStages ? (rs: LeadRow[]): Kpi<LeadRow>[] => [{ k: "all", n: rs.length, label: "Total", tone: "slate" }, ...kanbanStages.map((s, i) => ({ k: "st" + i, n: rs.filter((r) => r.stage === s).length, label: s, tone: (["lav", "sky", "peach", "butter", "mint"] as Tone[])[i % 5], test: (r: LeadRow) => r.stage === s })), { k: "overdue", n: rs.filter((r) => r.nextFollowUp && (M.daysSince(r.nextFollowUp) ?? 0) > 0).length, label: "Overdue follow-ups", tone: "rose", test: (r) => !!r.nextFollowUp && (M.daysSince(r.nextFollowUp) ?? 0) > 0 }] : (rs: LeadRow[]) => leadKpis(ctx.ws, rs);
  const stageCols = kanbanStages?.map((s, i) => ({ k: s, label: s, tone: (["lav", "sky", "peach", "butter", "mint"] as Tone[])[i % 5] }));
  const { onEdit, modal } = useLeadEditor(ctx, toast);
  const List = server ? ServerLeadList : TablePage<LeadRow>;
  return <><List list={server ?? "unassigned"} pid={pid} rows={rows} filters={filters} kpis={kpis} trail={trail} persistFilters={persistFilters} initialQ={initialQ} table={(shown, q) => <DataTable<LeadRow> id={pid} rows={groupLeadsByProduct(shown)} q={q} cols={cols} hidden={hiddenWithCustom(ctx.ws)} group={group ?? null} sort={sort ?? null} frozen={2} views={["table", "kanban", "cards", "calendar"]}
    kanban={stageCols ? { key: (r) => r.stage, cols: stageCols, onMove: (r, s) => { const st = ctx.ws.products.find((p) => p.code === r.product)?.stages.find((x) => x.name === s); if (st) leadEditor(ctx, toast)([r], { k: "stageId", label: "Stage" }, st.id).then(() => ctx.patchRows([r.id], { stage: s, stageId: st.id })); } } : { key: (r) => r.bucket, cols: BUCKETS.map((b) => ({ k: b.key, label: b.label, tone: b.tone })) }}
    calendarKey={(r) => r.nextFollowUp} rowTone={leadTone} onOpen={(r, list) => ctx.openLead(r, list)} onEdit={onEdit} bulk={leadBulk(ctx, toast, setWa)} bulkExtra={leadBulkAddValue(ctx, toast)} dupeKey={(r) => r.phone} exportName={pid} card={leadCard(ctx.ws)}
    detail={{ count: (r) => r.extraContacts, rows: (r) => r.extraRows }} detail2={{ count: (r) => r.extraProducts.length, rows: (r) => r.extraProducts, col: "product" }} />} />
    {wa && <ShareWhatsApp title="Message to selected leads" text="" onClose={() => setWa(null)} />}{modal}</>;
}

/* ---------- a lead list whose filters, search and counts run in the database (plan step 3) ----------
 * Same chips, counts and table as TablePage, but each change asks the server (v2LeadList) for the matching
 * leads: the first 200 come at once (so the page paints fast), then the rest follow in the background in
 * pages of 1,000 (fewer, bigger requests finish sooner without any single query doing more work), up to
 * LIST_MAX — high enough that a list like Unassigned Leads (thousands of rows) still loads in full, while a
 * runaway list still stops instead of loading forever. Counts are for every matching lead, not only the
 * loaded ones. "Data hygiene" (filter and count) still runs over the loaded rows. */
const LIST_MAX = 20000, LIST_PAGE = 200, LIST_PAGE_REST = 1000;
function ServerLeadList({ list, pid, filters, kpis, table, trail, initialQ }: { list: LeadListQuery["list"]; pid: string; rows: LeadRow[]; filters: FilterDef<LeadRow>[]; kpis?: (rows: LeadRow[]) => Kpi<LeadRow>[]; table: (rows: LeadRow[], q: string) => ReactNode; trail?: ReactNode; persistFilters?: boolean; initialQ?: string }) {
  const { ws } = useCrm();
  const [f, setF] = useState<FilterState>({}); const [q, setQ] = useState(initialQ ?? ""); const [k, setK] = useState<string | null>(null);
  const [dq, setDq] = useState(initialQ ?? "");
  useEffect(() => { const t = setTimeout(() => setDq(q), 350); return () => clearTimeout(t); }, [q]);
  const wire = useMemo(() => { const o: Record<string, ListFilterValue> = {}; for (const [key, v] of Object.entries(f)) if (key !== "hyg") o[key] = v instanceof Set ? [...v] : v; return o; }, [f]);
  // A kanban page's stage chips (st0, st1, ...) go to the database by stage name.
  const stageLabel = k && /^st\d+$/.test(k) ? (kpis ? kpis([]) : []).find((x) => x.k === k)?.label ?? "" : null;
  const serverKpi = k && k !== "hyg" ? (stageLabel != null ? "stage:" + stageLabel : k) : null;
  const key = JSON.stringify([ws.generatedAt, list, wire, serverKpi, dq.trim()]);
  const [state, setState] = useState<{ key: string; rows: LeadRow[]; counts: LeadListCounts | null; done: boolean; failed: boolean }>({ key: "", rows: [], counts: null, done: false, failed: false });
  const [shownCounts, setShownCounts] = useState<LeadListCounts | null>(null);
  useEffect(() => {
    let live = true;
    (async () => {
      let offset: number | null = 0; let acc: LeadRow[] = []; let counts: LeadListCounts | null = null;
      while (live && offset != null && acc.length < LIST_MAX) {
        const page: Awaited<ReturnType<typeof v2LeadList>> = await v2LeadList({ list, f: wire, kpi: serverKpi, q: dq, offset, limit: offset === 0 ? LIST_PAGE : LIST_PAGE_REST });
        if (!live) return;
        if (page.counts) { counts = page.counts; if (!serverKpi) setShownCounts(page.counts); }
        acc = [...acc, ...page.rows]; offset = page.next;
        setState({ key, rows: acc, counts, done: offset == null || acc.length >= LIST_MAX, failed: false });
      }
    })().catch(() => { if (live) setState((cur) => ({ ...cur, key, done: true, failed: true })); });
    return () => { live = false; };
  }, [key, list, wire, serverKpi, dq]);
  useEffect(() => {
    const f = (e: Event) => { const { ids, patch } = (e as CustomEvent<{ ids: string[]; patch: Partial<LeadRow> }>).detail; setState((cur) => ({ ...cur, rows: cur.rows.map((r) => (ids.includes(r.id) ? { ...r, ...patch } : r)) })); };
    window.addEventListener("crm2:rows-patched", f); return () => window.removeEventListener("crm2:rows-patched", f);
  }, []);
  const cur = state.key === key ? state : { rows: [] as LeadRow[], counts: null, done: false, failed: false };
  // Choices for each chip come from the CRM's own lists, since only part of the leads is loaded.
  const defs = useMemo(() => filters.map((d): FilterDef<LeadRow> => {
    if (d.k === "product") return { ...d, opts: () => [...ws.products.map((p) => ({ v: p.code, l: displayProductCode(p.code) })), { v: "UNCATEGORIZED", l: displayProductCode("UNCATEGORIZED") }] };
    if (d.k === "stage") return { ...d, opts: () => [...new Set(ws.products.flatMap((p) => p.stages.map((x) => x.name)))].sort().map((v) => ({ v, l: v })) };
    if (d.k === "resolution") return { ...d, opts: () => [...[...new Set(ws.resolutions.map((r) => r.name))].sort().map((v) => ({ v, l: v })), { v: "Not called", l: "Not called" }] };
    if (d.k === "source") return { ...d, opts: () => (shownCounts?.sources ?? []).map((v) => ({ v, l: cap(v) })) };
    if (d.k === "amb") return { ...d, opts: () => [...ws.people.filter((p) => p.roles.includes("ambassador")).map((p) => ({ v: p.name, l: p.name })).sort((a, b) => a.l.localeCompare(b.l)), { v: "None", l: "None" }] };
    return d;
  }), [filters, ws, shownCounts]);
  const hyg = f.hyg instanceof Set && f.hyg.size ? applyFilters(cur.rows, filters.filter((d) => d.k === "hyg"), { hyg: f.hyg }) : cur.rows;
  // The count chips: the same chips as before, with counts for every matching lead from the database.
  const c = shownCounts;
  const kp = (kpis ? kpis(hyg) : []).map((x) => {
    if (!c || x.k === "hyg") return { ...x, test: undefined };
    const n = x.k === "all" ? c.rows : x.k === "overdue" ? c.overdue : x.k === "uncalled" ? c.uncalled : /^st\d+$/.test(x.k) ? c.stages[x.label] ?? 0 : c.buckets[x.k] ?? 0;
    return { ...x, n, test: undefined };
  });
  const kk = kp.find((x) => x.k === k);
  const shown = k === "hyg" ? hyg.filter((r) => ["followup", "negotiation", "closing"].includes(r.bucket) && M.missingFields(ws, r).length > 0) : hyg;
  const total = cur.counts?.rows ?? 0;
  const fmt = (v: number) => v.toLocaleString("en-IN");
  const note = cur.failed ? "Some leads couldn't load. Refresh to try again."
    : !cur.counts && !cur.done ? "Loading…"
    : cur.rows.length < total ? (cur.done ? `Showing the newest ${fmt(cur.rows.length)} of ${fmt(total)}. Use filters or search to narrow it down.` : `Loading ${fmt(cur.rows.length)} of ${fmt(total)}…`) : "";
  // Before the very first page of rows has arrived, show a skeleton table instead of the real (empty) one — an
  // empty table/KPI-bar at 0 would otherwise flash as "no leads match" for a moment on every page load.
  const firstLoad = cur.rows.length === 0 && !cur.counts && !cur.done && !cur.failed;
  return <><FilterBar defs={defs} rows={cur.rows} state={f} setState={setF} q={q} setQ={setQ} trail={<>{trail}{note && <span style={{ color: "var(--muted)", fontSize: 12 }}>{note}</span>}</>} />
    {firstLoad ? <TableSkeleton /> : <>{kp.length > 0 && <KpiBar kpis={kp} active={kk ? k : null} onPick={setK} />}<div key={pid} style={{ display: "contents" }}>{table(shown, "")}</div></>}</>;
}

/* ---------- My Customized Leads: pick the data source, which filters/KPIs show, and which columns show —
   all saved on this browser, same personal-preference idea as the custom dashboard above. ---------- */
type CustomSource = { kind: "none" | "master" | "focus" | "team" | "unassigned" | "ambassador" | "uncategorized" | "dnd" | "product"; product?: string };
const CL_SOURCE_KEY = "crm2:custom-leads-source", CL_FILTERS_KEY = "crm2:custom-leads-filters", CL_KPIS_KEY = "crm2:custom-leads-kpis", CL_TABLE_ID = "sales-custom";
const CL_SOURCES: { v: CustomSource["kind"]; l: string; hint: string }[] = [
  { v: "master", l: "Lead Master", hint: "Every active lead (same as My Leads / Leads Master)" },
  { v: "focus", l: "Focused Leads", hint: "Only today's focused leads" },
  { v: "team", l: "Team Leads", hint: "Every lead that has an owner assigned" },
  { v: "unassigned", l: "Unassigned Leads", hint: "Leads with no sales person yet" },
  { v: "ambassador", l: "Ambassador Leads", hint: "Leads tied to an Ambassador" },
  { v: "product", l: "A specific product", hint: "Only one product's leads" },
  { v: "uncategorized", l: "Uncategorized", hint: "Leads with no product yet" },
  { v: "dnd", l: "Do Not Call", hint: "Lost / DND leads" },
];
/** Unassigned Leads, loaded page by page (newest first) when a page needs them, instead of with the
 * workspace: there can be many thousands. The first 200 come first so the page fills quickly; the rest load in
 * the background, 1,000 at a time (each request repeats the setup queries, so bigger pages finish sooner),
 * up to 20,000. `rows` grows as they arrive. Starts again after a workspace refresh (e.g. once a lead is assigned).
 * Filters, search and counts still run over the loaded rows until they move to the server (plan step 3). */
const UNASSIGNED_MAX = 20000;
function useUnassignedRows(enabled: boolean) {
  const { ws } = useCrm();
  const key = ws.generatedAt;
  const [state, setState] = useState<{ key: string; rows: LeadRow[]; done: boolean; failed: boolean }>({ key: "", rows: [], done: false, failed: false });
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    (async () => {
      let from: number | null = 0; let acc: LeadRow[] = [];
      while (live && from != null && acc.length < UNASSIGNED_MAX) {
        const page: { rows: LeadRow[]; next: number | null } = await v2UnassignedLeadsPage(from, from === 0 ? 200 : 1000);
        if (!live) return;
        acc = [...acc, ...page.rows]; from = page.next;
        setState({ key, rows: acc, done: from == null || acc.length >= UNASSIGNED_MAX, failed: false });
      }
    })().catch(() => { if (live) setState((cur) => ({ ...cur, key, done: true, failed: true })); });
    return () => { live = false; };
  }, [enabled, key]);
  return state.key === key ? state : { key, rows: [] as LeadRow[], done: false, failed: false };
}
function UnassignedLeadsPage() {
  // Filters, search and counts run in the database (plan step 3), so every unassigned lead can be found.
  return <LeadPage pid="sales-unassigned" rows={[]} sort={{ k: "createdAt", dir: -1 }} server="unassigned" />;
}
function rowsForCustomSource(ws: Workspace, live: LeadRow[], src: CustomSource, unassigned: LeadRow[]): LeadRow[] {
  // "none" is the default, un-customized state — blank until the user actually picks a source.
  if (src.kind === "none") return [];
  if (src.kind === "focus") return live.filter((r) => r.focusedOn === indiaToday());
  if (src.kind === "team") return live.filter((r) => !!r.owner);
  if (src.kind === "unassigned") return unassigned;
  if (src.kind === "ambassador") return [...ws.rows.filter((r) => r.ambassador), ...ws.ambassadorManagedRows];
  if (src.kind === "uncategorized") return ws.rows.filter((r) => r.product === "UNCATEGORIZED");
  if (src.kind === "dnd") return ws.rows.filter((r) => !M.isLive(r));
  if (src.kind === "product") return src.product ? live.filter((r) => r.product === src.product) : live.filter((r) => r.product !== "UNCATEGORIZED");
  return live.filter((r) => r.product !== "UNCATEGORIZED");
}
const loadJson = <T,>(key: string, fallback: T): T => { try { const v = JSON.parse(localStorage.getItem(key) || "null"); return v ?? fallback; } catch { return fallback; } };
const saveJson = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ } };

function CustomLeadsPage() {
  const ctx = useCrm(); const { ws } = ctx; const toast = useToast();
  const live = useMemo(() => ws.rows.filter(M.isLive), [ws.rows]);
  const allFilters = useMemo(() => leadFilters(ws), [ws]);
  const allCols = useMemo(() => leadCols(ws, ctx.canEdit, toast), [ws, ctx.canEdit, toast]);
  const allKpiDefs = useMemo(() => leadKpis(ws, []), [ws]);

  // Blank by default — nothing shows (no rows, no filter chips, no KPI chips) until the user opens
  // Customize and picks a data source; filters/KPIs/columns can be left as every other page's full set once a
  // source is picked, since an empty source list on first visit means "nothing configured yet", not "none wanted".
  const [source, setSource] = useState<CustomSource>(() => loadJson(CL_SOURCE_KEY, { kind: "none" } as CustomSource));
  const [filterKeys, setFilterKeys] = useState<string[]>(() => loadJson(CL_FILTERS_KEY, [] as string[]));
  const [kpiKeys, setKpiKeys] = useState<string[]>(() => loadJson(CL_KPIS_KEY, [] as string[]));
  const [hiddenCols, setHiddenCols] = useState<string[]>(() => { const p = loadJson<{ hidden?: string[] }>("crm2:t:" + CL_TABLE_ID, {}); return Array.isArray(p.hidden) ? p.hidden : []; });
  const [tableGen, setTableGen] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [wa, setWa] = useState<LeadRow[] | null>(null);

  const saveSource = (s: CustomSource) => { setSource(s); saveJson(CL_SOURCE_KEY, s); };
  const saveFilterKeys = (keys: string[]) => { setFilterKeys(keys); saveJson(CL_FILTERS_KEY, keys); };
  const saveKpiKeys = (keys: string[]) => { setKpiKeys(keys); saveJson(CL_KPIS_KEY, keys); };
  // Columns are DataTable's own saved preference (same "crm2:t:<id>" key its own Columns menu writes to) —
  // we edit that same record directly, then remount it (key change) so it re-reads the prefs we just wrote.
  const toggleCol = (k: string) => {
    const next = hiddenCols.includes(k) ? hiddenCols.filter((x) => x !== k) : [...hiddenCols, k];
    setHiddenCols(next);
    const raw = loadJson<Record<string, unknown>>("crm2:t:" + CL_TABLE_ID, {});
    saveJson("crm2:t:" + CL_TABLE_ID, { ...raw, hidden: next });
    setTableGen((g) => g + 1);
  };

  const unassigned = useUnassignedRows(source.kind === "unassigned");
  const rows = useMemo(() => rowsForCustomSource(ws, live, source, unassigned.rows), [ws, live, source, unassigned.rows]);
  const filters = useMemo(() => allFilters.filter((f) => filterKeys.includes(f.k)), [allFilters, filterKeys]);
  const kpis = (rs: LeadRow[]) => leadKpis(ws, rs).filter((k) => kpiKeys.includes(k.k));
  const { onEdit, modal } = useLeadEditor(ctx, toast);
  const sourceLabel = CL_SOURCES.find((s) => s.v === source.kind)?.l ?? "Not configured yet";

  return <>
    <div className="bar" style={{ flex: "none" }}>
      <span className="lbl">Showing: {sourceLabel}{source.kind === "product" && source.product ? ` · ${displayProductCode(source.product)}` : ""}</span>
      <span className="sample" style={{ marginLeft: "auto" }}>Pick your data source, filters, KPIs and columns — saved on this browser.</span>
      <button type="button" className="btn sm" onClick={() => setSettingsOpen(true)}><Icon n="sliders" s="s" /> Customize</button>
    </div>
    {source.kind === "none" ? <Center tone="lav" icon="sliders" title="Nothing set up yet" text="Click Customize above and pick a data source to start building your own view.">
      <button type="button" className="btn red" style={{ marginTop: 8 }} onClick={() => setSettingsOpen(true)}>Customize</button>
    </Center> : <TablePage pid={CL_TABLE_ID} rows={rows} filters={filters} kpis={kpis} persistFilters
      table={(shown, q) => <DataTable<LeadRow> key={tableGen} id={CL_TABLE_ID} rows={groupLeadsByProduct(shown)} q={q} cols={allCols} hidden={[...hiddenWithCustom(ws), ...hiddenCols]} sort={{ k: "score", dir: -1 }} frozen={2} views={["table", "kanban", "cards", "calendar"]}
        kanban={{ key: (r) => r.bucket, cols: BUCKETS.map((b) => ({ k: b.key, label: b.label, tone: b.tone })) }}
        calendarKey={(r) => r.nextFollowUp} rowTone={leadTone} onOpen={(r, list) => ctx.openLead(r, list)} onEdit={onEdit} bulk={leadBulk(ctx, toast, setWa)} bulkExtra={leadBulkAddValue(ctx, toast)} dupeKey={(r) => r.phone} exportName="My customized leads" card={leadCard(ws)}
        detail={{ count: (r) => r.extraContacts, rows: (r) => r.extraRows }} detail2={{ count: (r) => r.extraProducts.length, rows: (r) => r.extraProducts, col: "product" }} />} />}
    {wa && <ShareWhatsApp title="Message to selected leads" text="" onClose={() => setWa(null)} />}{modal}
    {settingsOpen && <CustomLeadsSettings ws={ws} source={source} onSource={saveSource} allFilters={allFilters} filterKeys={filterKeys} onFilterKeys={saveFilterKeys}
      allKpis={allKpiDefs} kpiKeys={kpiKeys} onKpiKeys={saveKpiKeys} allCols={allCols} hiddenCols={hiddenCols} onToggleCol={toggleCol} onClose={() => setSettingsOpen(false)} />}
  </>;
}

function CustomLeadsSettings({ ws, source, onSource, allFilters, filterKeys, onFilterKeys, allKpis, kpiKeys, onKpiKeys, allCols, hiddenCols, onToggleCol, onClose }: {
  ws: Workspace; source: CustomSource; onSource: (s: CustomSource) => void;
  allFilters: FilterDef<LeadRow>[]; filterKeys: string[]; onFilterKeys: (k: string[]) => void;
  allKpis: Kpi<LeadRow>[]; kpiKeys: string[]; onKpiKeys: (k: string[]) => void;
  allCols: Col<LeadRow>[]; hiddenCols: string[]; onToggleCol: (k: string) => void; onClose: () => void;
}) {
  const [tab, setTab] = useState<"source" | "filters" | "kpis" | "columns">("source");
  const toggle = (keys: string[], set: (k: string[]) => void, k: string) => set(keys.includes(k) ? keys.filter((x) => x !== k) : [...keys, k]);
  return <Win small title="Customize My Customized Leads" onClose={onClose}>
    <div className="win-b" style={{ display: "flex", flexDirection: "column" }}>
      <div className="bar" style={{ flex: "none", padding: "0 14px" }}>
        {(["source", "filters", "kpis", "columns"] as const).map((t) => <button key={t} type="button" className={`stab ${tab === t ? "on" : ""}`} onClick={() => setTab(t)}>{t === "source" ? "Data source" : t === "kpis" ? "KPI chips" : cap(t)}</button>)}
      </div>
      <div style={{ padding: 14, overflow: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
        {tab === "source" && <>
          <p style={{ color: "var(--muted)", fontSize: 12, margin: "0 0 4px" }}>Which leads should this page show?</p>
          {CL_SOURCES.map((s) => <label key={s.v} className="pi" style={{ display: "flex", alignItems: "flex-start", gap: 10, cursor: "pointer" }}>
            <input type="radio" name="cl-source" checked={source.kind === s.v} onChange={() => onSource(s.v === "product" ? { kind: "product", product: source.product ?? ws.products[0]?.code } : { kind: s.v })} style={{ marginTop: 3 }} />
            <span><b>{s.l}</b><div style={{ color: "var(--muted)", fontSize: 11.5 }}>{s.hint}</div></span>
          </label>)}
          {source.kind === "product" && <div className="fld" style={{ marginLeft: 24, maxWidth: 260 }}><label>Product</label>
            <select value={source.product ?? ""} onChange={(e) => onSource({ kind: "product", product: e.target.value })}>{ws.products.map((p) => <option key={p.id} value={p.code}>{displayProductCode(p.code)}</option>)}</select>
          </div>}
        </>}
        {tab === "filters" && <>
          <p style={{ color: "var(--muted)", fontSize: 12, margin: "0 0 4px" }}>Which filter chips should show in the filter bar?</p>
          {allFilters.map((f) => <label key={f.k} className="pi" style={{ cursor: "pointer" }}><input type="checkbox" className="cb" checked={filterKeys.includes(f.k)} onChange={() => toggle(filterKeys, onFilterKeys, f.k)} /> {f.label}</label>)}
        </>}
        {tab === "kpis" && <>
          <p style={{ color: "var(--muted)", fontSize: 12, margin: "0 0 4px" }}>Which KPI chips should show above the table?</p>
          {allKpis.map((k) => <label key={k.k} className="pi" style={{ cursor: "pointer" }}><input type="checkbox" className="cb" checked={kpiKeys.includes(k.k)} onChange={() => toggle(kpiKeys, onKpiKeys, k.k)} /> {k.label}</label>)}
        </>}
        {tab === "columns" && <>
          <p style={{ color: "var(--muted)", fontSize: 12, margin: "0 0 4px" }}>Which columns should show in the table? (You can also drag column headers to reorder them.)</p>
          {allCols.map((c) => <label key={c.k} className="pi" style={{ cursor: "pointer" }}><input type="checkbox" className="cb" checked={!hiddenCols.includes(c.k)} onChange={() => onToggleCol(c.k)} /> {c.label}</label>)}
        </>}
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", padding: 14, borderTop: "1px solid var(--line)" }}><button type="button" className="btn red" onClick={onClose}>Done</button></div>
    </div>
  </Win>;
}

/* ---------- page router ---------- */
export function PageBody({ mod, page }: { mod: string; page: string }) {
  const ctx = useCrm(); const { ws } = ctx; const live = ws.rows.filter(M.isLive);
  if (CLASSIC[page]) { const [href, label] = CLASSIC[page]; return <Center tone="slate" icon="ext" title={label} text="This screen is unchanged and keeps working in the classic CRM (same login, same data)."><a className="btn red" href={href}><Icon n="ext" s="s" /> Open {label}</a></Center>; }
  if (mod === "sales") {
    const isAmbassadorView = ws.roles.includes("ambassador") && !ws.roles.some((r) => r === "admin" || r === "sales_executive" || r === "sales_manager" || r === "consultant");
    // Lead lists ask the database for the leads they show (plan step 3). An Ambassador's own few leads still
    // come with the workspace, as before.
    const srv = (list: string) => (isAmbassadorView ? undefined : list);
    if (page === "leads") return <LeadPage pid="sales-leads" rows={isAmbassadorView ? live.filter((r) => r.product !== "UNCATEGORIZED") : []} sort={{ k: "score", dir: -1 }} server={srv("leads")} />;
    if (page === "focus-leads") return <LeadPage pid="sales-focus" rows={isAmbassadorView ? live.filter((r) => r.focusedOn === indiaToday()) : []} sort={{ k: "score", dir: -1 }} server={srv("focus")} />;
    if (page === "team") return <LeadPage pid="sales-team" rows={isAmbassadorView ? live.filter((r) => r.owner) : []} group="owner" server={srv("team")} />;
    if (page === "custom-leads") return <CustomLeadsPage />;
    if (page === "unassigned") {
      const isAmbassadorOnly = ws.roles.includes("ambassador") && !ws.roles.some((r) => r === "admin" || r === "sales_executive" || r === "sales_manager" || r === "consultant");
      return isAmbassadorOnly ? <LeadPage pid="sales-leads" rows={live.filter((r) => r.product !== "UNCATEGORIZED")} sort={{ k: "score", dir: -1 }} /> : <UnassignedLeadsPage />;
    }
    if (page === "uncategorized") {
      const isAmbassadorOnly = ws.roles.includes("ambassador") && !ws.roles.some((r) => r === "admin" || r === "sales_executive" || r === "sales_manager" || r === "consultant");
      return isAmbassadorOnly ? <LeadPage pid="sales-leads" rows={live.filter((r) => r.product !== "UNCATEGORIZED")} sort={{ k: "score", dir: -1 }} /> : <LeadPage pid="sales-uncat" rows={[]} server="uncategorized" />;
    }
    if (page === "follow-ups") return <LeadPage pid="sales-fu" rows={isAmbassadorView ? live.filter((r) => r.nextFollowUp) : []} group="nextFollowUp" sort={{ k: "nextFollowUp", dir: 1 }} server={srv("follow-ups")} />;
    if (page.startsWith("product-")) { const code = page.slice(8); const p = ws.products.find((x) => x.code === code); return <LeadPage key={page} pid={"sales-" + page} rows={isAmbassadorView ? (code === "ALL" ? live : live.filter((r) => r.product === code)) : []} server={srv("product:" + code)} kanbanStages={p?.stages.map((s) => s.name)} />; }
    if (page === "dnd") return <LeadPage pid="sales-dnd" rows={isAmbassadorView ? ws.rows.filter((r) => !M.isLive(r)) : []} group="resolution" server={srv("dnd")} />;
    if (page === "calls") return <CallLog />;
    if (page === "activity") return null; // rendered as the Activity Resolution dashboard by the shell
  }
  if (mod === "ambassadors") {
    if (page === "dashboard") return <AmbassadorDashboardPage />;
    if (page === "mine") return <LeadPage pid="amb-mine" rows={live.filter((r) => r.product === "AMBASSADOR")} sort={{ k: "score", dir: -1 }} trail={<span className="trail-pill">{ws.roles.includes("admin") ? <CreateAmbassadorAccountModal /> : <><AmbassadorAddModal /><CreateAmbassadorAccountModal /></>}</span>} />;
    if (page === "accounts") return <AmbassadorAccountsPage />;
    if (page === "all" && ws.roles.includes("admin")) return <AmbassadorTable />;
    if (page === "leads") return <LeadPage pid="amb-leads" rows={[...ws.rows.filter((r) => r.ambassador), ...ws.ambassadorManagedRows]} group="ambassador" />;
  }
  if (mod === "lms") return <LmsApp page={page || lmsNav(ws)[0]?.id || ""} />;
  if (mod === "marketing" && page === "give-and-ask") return <GiveAskApp embedded />;
  if (mod === "marketing" && page.startsWith("wa-")) return <WhatsAppApp section={page.slice(3) as WaSection} onGo={(s) => ctx.go({ module: "marketing", page: "wa-" + s })} />;
  if (mod === "marketing-kpi" || (mod === "marketing" && (!page || page.startsWith("mm-")))) return <MarketingManagerFrame to={page.startsWith("mm-") ? mmPagePath(page) : undefined} />;
  if (mod === "admin" && page === "targets") return <TargetsSetup />;
  if (mod === "admin" && page === "users") return <AdminUsersPage />;
  if (mod === "admin" && page === "marketplace") return <AdminMarketplacePage />;
  if (mod === "admin" && page === "team") return <AdminTeamsPage />;
  if (mod === "admin" && page === "reporting") return <ReportingSetupPage />;
  if (mod === "control" && page === "buckets") return <BucketsPage />;
  if (mod === "control" && page === "hygiene") return <HygienePage />;
  if (mod === "control" && page === "colours") return <ColoursPage />;
  if (mod === "control" && page === "leadcfg") return <AdminLeadConfigPage />;
  if (mod === "control" && page === "columns") return <AdminColumnsPage />;
  if (mod === "control" && page === "products") return <AdminProductsPage />;
  if (mod === "control" && page === "dropdowns") return <AdminDropdownsPage />;
  if (mod === "control" && page === "lms-access") return <LmsAccessPage />;
  return <Center tone="lav" icon="info" title="Coming soon" text="This module's slot is reserved in the top bar, so the layout will not change when it ships." />;
}
const Center = ({ tone, icon, title, text, children }: { tone: Tone; icon: string; title: string; text: string; children?: ReactNode }) => <div className="soonbox"><div className="tile" style={{ ...toneStyle(tone), padding: 28, alignItems: "center", gap: 10, textAlign: "center" }}><Icon n={icon} s="l" /><span className="tv">{title}</span><span className="ts">{text}</span>{children}</div></div>;

type CallRow = { id: string; t: string; u: string; person: string; out: string; c: string; d: number; lead: string; product: string };
function CallLog() {
  const ctx = useCrm(); const { ws } = ctx;
  const rows: CallRow[] = useMemo(() => { const byA = new Map(ws.rows.map((r) => [r.id, r])); return ws.calls.slice(0, 5000).map((c, i) => { const l = c.a ? byA.get(c.a) : undefined; return { id: "c" + i, t: c.t, u: c.u, person: M.personName(ws, c.u), out: c.out ? "Outgoing" : "Incoming", c: c.c ? "Connected" : "Not connected", d: c.d, lead: l?.name ?? "—", product: l?.product ?? "—" }; }); }, [ws]);
  const filters: FilterDef<CallRow>[] = [{ k: "t", label: "Call date", icon: "cal", get: (r) => r.t, period: true }, { k: "u", label: "Sales person", icon: "user", get: (r) => r.person, opts: (rs) => [...new Set(rs.map((r) => r.person))].sort().map((v) => ({ v, l: v })) }, { k: "dir", label: "Direction", icon: "phone", get: (r) => r.out, opts: () => [{ v: "Outgoing", l: "Outgoing" }, { v: "Incoming", l: "Incoming" }] }, { k: "c", label: "Status", icon: "check", get: (r) => r.c, opts: () => [{ v: "Connected", l: "Connected" }, { v: "Not connected", l: "Not connected" }] }, { k: "p", label: "Product", icon: "cards", get: (r) => r.product, opts: (rs) => [...new Set(rs.map((r) => r.product))].sort().map((v) => ({ v, l: v })) }];
  const kpis = (rs: CallRow[]): Kpi<CallRow>[] => [{ k: "all", n: rs.length, label: "Calls", tone: "slate" }, { k: "c", n: rs.filter((r) => r.c === "Connected").length, label: "Connected", tone: "mint", test: (r) => r.c === "Connected" }, { k: "nc", n: rs.filter((r) => r.c !== "Connected").length, label: "Not connected", tone: "rose", test: (r) => r.c !== "Connected" }, { k: "o", n: rs.filter((r) => r.out === "Outgoing").length, label: "Outgoing", tone: "sky", test: (r) => r.out === "Outgoing" }, { k: "m", n: Math.round(rs.reduce((s, r) => s + r.d, 0) / 60), label: "Talk minutes", tone: "sage" }];
  const cols: Col<CallRow>[] = [{ k: "t", label: "Called at", render: (r) => fdt(r.t), groupVal: (r) => r.t.slice(0, 10) }, { k: "person", label: "Sales person" }, { k: "lead", label: "Lead", group: false }, { k: "product", label: "Product" }, { k: "out", label: "Direction" }, { k: "c", label: "Status", render: (r) => <Pill tone={r.c === "Connected" ? "mint" : "rose"}>{r.c}</Pill> }, { k: "d", label: "Duration (s)", num: true, group: false }];
  return <TablePage pid="calls" rows={rows} filters={filters} kpis={kpis} table={(shown, q) => <DataTable<CallRow> id="sales-calls" rows={shown} q={q} cols={cols} group="t" rowTone={(r) => (r.c === "Connected" ? "mint" : "rose")} exportName="Call log" />} />;
}
/** Ambassador leads (product === AMBASSADOR) with whether each already has a CRM login — same scope as "My
 * Ambassador" (self / own team / everyone, via ws.rows), plus an account-status column and filter so it's
 * easy to find which Ambassadors still need Create Ambassador Account run for them. */
function AmbassadorAccountsPage() {
  const ctx = useCrm(); const toast = useToast(); const { ws } = ctx;
  const [wa, setWa] = useState<LeadRow[] | null>(null);
  const rows = useMemo(() => ws.rows.filter((r) => M.isLive(r) && r.product === "AMBASSADOR"), [ws.rows]);
  const cols = useMemo((): Col<LeadRow>[] => [...leadCols(ws, ctx.canEdit, toast), { k: "acct", label: "Account", group: false, text: (r) => (r.ambassadorHasAccount ? "Has account" : "No account"), render: (r) => <Pill tone={r.ambassadorHasAccount ? "mint" : "rose"}>{r.ambassadorHasAccount ? "Has account" : "No account"}</Pill> }], [ws, ctx.canEdit, toast]);
  const filters = useMemo((): FilterDef<LeadRow>[] => [...leadFilters(ws), { k: "acct", label: "Account", icon: "key", get: (r) => (r.ambassadorHasAccount ? "yes" : "no"), opts: () => [{ v: "no", l: "No account yet" }, { v: "yes", l: "Has account" }] }], [ws]);
  const kpis = (rs: LeadRow[]): Kpi<LeadRow>[] => [{ k: "all", n: rs.length, label: "Ambassadors", tone: "slate" }, { k: "noacct", n: rs.filter((r) => !r.ambassadorHasAccount).length, label: "No account yet", tone: "rose", test: (r) => !r.ambassadorHasAccount }, { k: "acct", n: rs.filter((r) => r.ambassadorHasAccount).length, label: "Has account", tone: "mint", test: (r) => r.ambassadorHasAccount }];
  const { onEdit, modal } = useLeadEditor(ctx, toast);
  return <><TablePage pid="amb-accounts" rows={rows} filters={filters} kpis={kpis} trail={<span className="trail-pill">{ws.roles.includes("admin") ? <CreateAmbassadorAccountModal /> : <><AmbassadorAddModal /><CreateAmbassadorAccountModal /></>}</span>}
    table={(shown, q) => <DataTable<LeadRow> id="amb-accounts" rows={shown} q={q} cols={cols} hidden={hiddenWithCustom(ws)} frozen={2} views={["table", "cards"]} rowTone={leadTone} onOpen={(r, list) => ctx.openLead(r, list)} onEdit={onEdit} bulk={leadBulk(ctx, toast, setWa)} bulkExtra={leadBulkAddValue(ctx, toast)} exportName="Ambassador accounts" card={leadCard(ws)} />} />
    {wa && <ShareWhatsApp title="Message to selected leads" text="" onClose={() => setWa(null)} />}{modal}</>;
}
/** Ambassador Module → Dashboard: Agreement Signed/Waived + Pitched counts among this viewer's Ambassadors
 * (same scope as My Ambassador — self / self+team / everyone, via ws.rows), plus — for admin/manager only —
 * a per-sales-person breakdown of how many Ambassadors each of them has. */
function AmbassadorDashboardPage() {
  const ctx = useCrm(); const toast = useToast(); const { ws } = ctx;
  const [wa, setWa] = useState<LeadRow[] | null>(null);
  const rows = useMemo(() => ws.rows.filter((r) => r.product === "AMBASSADOR"), [ws.rows]);
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const is = (r: LeadRow, label: string) => !!r.resolution && norm(r.resolution) === norm(label);
  const kpis = (rs: LeadRow[]): Kpi<LeadRow>[] => [
    { k: "all", n: rs.length, label: "All Ambassadors", tone: "slate" },
    { k: "signed", n: rs.filter((r) => is(r, "Agreement Signed/ Waived")).length, label: "Agreement Signed/ Waived", tone: "mint", test: (r) => is(r, "Agreement Signed/ Waived") },
    { k: "pitched", n: rs.filter((r) => is(r, "Pitched")).length, label: "Pitched", tone: "aqua", test: (r) => is(r, "Pitched") },
  ];
  const cols = useMemo(() => leadCols(ws, ctx.canEdit, toast), [ws, ctx.canEdit, toast]);
  // Looked up by label, not a hardcoded field_key, since custom column keys carry a random suffix
  // (e.g. "demo_given_8afb13") assigned when the column was created in Control Panel → Columns management.
  const demoCol = ws.columns.find((c) => norm(c.label) === "demogiven");
  const filters = useMemo((): FilterDef<LeadRow>[] => (demoCol ? [{ k: "demo", label: "Demo Given", icon: "video", get: (r) => r.custom[demoCol.key] || "none", opts: () => [{ v: "Yes", l: "Yes" }, { v: "No", l: "No" }, { v: "none", l: "Not set" }] }] : []), [demoCol]);
  const breakdown = useMemo(() => {
    const byOwner = new Map<string, number>();
    rows.forEach((r) => { if (r.owner) byOwner.set(r.owner, (byOwner.get(r.owner) ?? 0) + 1); });
    return [...byOwner.entries()].map(([id, n]) => ({ id, person: M.personName(ws, id), n })).sort((a, b) => b.n - a.n);
  }, [rows, ws]);
  const showBreakdown = ctx.role === "admin" || ctx.role === "sales_manager";
  const [ownerSel, setOwnerSel] = useState<string | null>(null);
  const { onEdit, modal } = useLeadEditor(ctx, toast);
  return <><TablePage pid="amb-dashboard" rows={rows} filters={filters} kpis={kpis}
    trail={showBreakdown ? <AmbassadorsPerPersonPick breakdown={breakdown} value={ownerSel} onChange={setOwnerSel} /> : undefined}
    table={(shown, q) => <DataTable<LeadRow> id="amb-dash-t" rows={ownerSel ? shown.filter((r) => r.owner === ownerSel) : shown} q={q} cols={cols} hidden={hiddenWithCustom(ws)} frozen={2} views={["table", "cards"]} rowTone={leadTone} onOpen={(r, list) => ctx.openLead(r, list)} onEdit={onEdit} bulk={leadBulk(ctx, toast, setWa)} bulkExtra={leadBulkAddValue(ctx, toast)} exportName="Ambassador dashboard" card={leadCard(ws)} detail={{ count: (r) => r.extraContacts, rows: (r) => r.extraRows }} />} />
    {wa && <ShareWhatsApp title="Message to selected leads" text="" onClose={() => setWa(null)} />}{modal}</>;
}
/** "Ambassadors per sales person" as a dropdown chip instead of an always-open panel — pick a person to filter the table to just their Ambassadors. */
function AmbassadorsPerPersonPick({ breakdown, value, onChange }: { breakdown: { id: string; person: string; n: number }[]; value: string | null; onChange: (id: string | null) => void }) {
  const ctx = useCrm(); const pop = usePop(); const sel = breakdown.find((b) => b.id === value);
  return <><button className={`fchip ${value ? "on" : ""}`} onClick={(e) => pop.open(e.currentTarget, "amb-per-person")}><Icon n="users" s="s" />{sel ? `${sel.person} (${sel.n})` : "Ambassadors per sales person"}<Icon n="chevd" s="s" /></button>
    {pop.anchor && <Popover anchor={pop.anchor} onClose={pop.close} width={260}><div className="ph">Ambassadors per sales person</div>
      {breakdown.length === 0 ? <div className="empty" style={{ padding: 10 }}>No ambassadors yet</div> : breakdown.map((b) => <button key={b.id} className={`pi ${value === b.id ? "on" : ""}`} onClick={() => { onChange(value === b.id ? null : b.id); pop.close(); }} style={{ display: "flex", alignItems: "center", gap: 8 }}><Avatar name={b.person} photo={M.photoFor(ctx.ws, b.id)} /><span style={{ flex: 1, textAlign: "left" }}>{b.person}</span><Pill tone="sky">{b.n}</Pill></button>)}
      {value && <button className="btn sm" style={{ width: "100%", marginTop: 6 }} onClick={() => { onChange(null); pop.close(); }}>Clear</button>}</Popover>}</>;
}
type AmbRow = { id: string; name: string; leads30: number; leadsAll: number; hot: number; demos30: number; tLeads: number; tDemos: number };
function AmbassadorTable() {
  const { ws } = useCrm();
  const rows: AmbRow[] = M.ambassadorIds(ws).map((id) => { const own = ws.rows.filter((r) => r.ambassador === id); return { id, name: M.personName(ws, id), leads30: ws.ambLeads.filter((e) => e.u === id && M.inDays(e.t, 30)).length, leadsAll: own.length, hot: own.filter((r) => r.bucket === "closing" || r.bucket === "negotiation").length, demos30: ws.meetings.filter((m) => m.u === id && !m.upcoming && M.inDays(m.t, 30)).length, tLeads: ws.targets[id]?.leads ?? 10, tDemos: ws.targets[id]?.demos ?? 3 }; });
  const cols: Col<AmbRow>[] = [{ k: "name", label: "Ambassador", group: false, render: (r) => <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><Avatar name={r.name} photo={M.photoFor(ws, r.id)} /><b>{r.name}</b></span> }, { k: "leads30", label: "Leads (30 d)", num: true }, { k: "demos30", label: "Demos (30 d)", num: true }, { k: "hot", label: "Leads in negotiation / closing", num: true }, { k: "leadsAll", label: "All leads", num: true }, { k: "tLeads", label: "Target leads / wk", num: true }, { k: "tDemos", label: "Target demos / wk", num: true }];
  const kpis = (rs: AmbRow[]): Kpi<AmbRow>[] => [{ k: "all", n: rs.length, label: "Ambassadors", tone: "slate" }, { k: "z", n: rs.filter((r) => !r.leads30).length, label: "No leads in 30 d", tone: "rose", test: (r) => !r.leads30 }, { k: "h", n: rs.filter((r) => r.hot).length, label: "With hot leads", tone: "mint", test: (r) => r.hot > 0 }];
  return <TablePage pid="amb" rows={rows} filters={[]} kpis={kpis} table={(shown, q) => <DataTable<AmbRow> id="amb-all" rows={shown} q={q} cols={cols} views={["table", "cards"]} exportName="Ambassadors" frozen={1} />} />;
}
type TRow = { id: string; person: string; kind: string; demos: number; references_per_week: number; ambassadors: number; calls_per_day: number; leads: number; pitched: number; proposal: number; delivered: number };
function TargetsSetup() {
  const { ws, refresh } = useCrm(); const toast = useToast(); const [editPerson, setEditPerson] = useState<{ id: string; name: string } | null>(null);
  const activityKeys = new Set(ACTIVITY_TARGET_GROUPS.map((g) => g.key as string));
  const [rows, setRows] = useState<TRow[]>(() => ws.people.filter((p) => p.roles.some((r) => r === "sales_executive" || r === "sales_manager" || r === "consultant" || r === "ambassador")).map((p) => { const t = ws.targets[p.id] ?? {}; return { id: p.id, person: p.name, kind: p.roles.includes("ambassador") ? "Ambassador" : "Sales", demos: t.demos ?? 3, references_per_week: t.references ?? 15, ambassadors: t.ambassadors ?? 3, calls_per_day: t.callsPerDay ?? 60, leads: t.leads ?? 10, pitched: t.activity?.pitched ?? 0, proposal: t.activity?.proposal ?? 0, delivered: t.activity?.delivered ?? 0 }; }));
  const n = (k: keyof TRow, label: string): Col<TRow> => ({ k, label, num: true, group: false, edit: { type: "text" } });
  // References (Sales) and Leads added (Ambassador) are the same real-world thing — a lead attributed to that
  // person — just stored in two different columns depending on role. One column, reading/writing whichever
  // field actually applies to that row's Type, instead of showing both (one of which is always a dead 0/unused).
  const refOrLeads: Col<TRow> = { k: "refOrLeads", label: "References / Leads added per week", num: true, group: false, edit: { type: "text" }, val: (r) => (r.kind === "Ambassador" ? r.leads : r.references_per_week) };
  return <>
    <DataTable<TRow> id="admin-targets" title="Weekly targets — click a number to edit, select rows → Change field, or open a person to set targets in daily, weekly or monthly terms" rows={rows} group="kind" exportName="Targets" frozen={1}
      cols={[{ k: "person", label: "Person", group: false, render: (r) => <button type="button" className="pi" style={{ padding: 0, border: 0, background: "none", textAlign: "left" }} onClick={() => setEditPerson({ id: r.id, name: r.person })} title="Set all targets, in daily/weekly/monthly"><b>{r.person}</b></button> }, { k: "kind", label: "Type" }, refOrLeads, n("calls_per_day", "Calls per day"),
        ...ACTIVITY_TARGET_GROUPS.map((g) => n(g.key as keyof TRow, `${g.label} per week`))]}
      onEdit={async (rs, col, v) => {
        const val = Math.max(0, Math.round(Number(v) || 0));
        const isActivity = activityKeys.has(col.k as string);
        for (const r of rs) {
          const field = col.k === "refOrLeads" ? (r.kind === "Ambassador" ? "leads" : "references_per_week") : col.k;
          const patch = isActivity ? { activity_targets: { ...(ws.targets[r.id]?.activity ?? {}), [col.k]: val } } : { [field]: val };
          const res = await v2SaveTarget(r.id, patch);
          if (!res.ok) return toast(res.message);
        }
        setRows((all) => all.map((x) => { if (!rs.some((r) => r.id === x.id)) return x; const field = col.k === "refOrLeads" ? (x.kind === "Ambassador" ? "leads" : "references_per_week") : col.k; return { ...x, [field]: val }; })); toast(`Saved for ${rs.length}`);
      }} />
    {editPerson && <PersonTargetsModal personId={editPerson.id} personName={editPerson.name} onClose={() => setEditPerson(null)} onSaved={() => refresh()} />}
  </>;
}
const roleTone = (role?: AppRole): Tone => (role === "admin" ? "rose" : role === "sales_manager" ? "sky" : role === "sales_executive" ? "mint" : role === "consultant" ? "aqua" : role === "ambassador" ? "peach" : "lav");
/** First ambassador's name + a "+N" badge — click it to expand the rest of the list below, in place. */
function AmbassadorsCell({ names }: { names: string[] }) {
  const [open, setOpen] = useState(false);
  if (!names.length) return <span style={{ color: "var(--faint)" }}>—</span>;
  return <div>
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>{names[0]}
      {names.length > 1 && <button type="button" className={`exp-badge ${open ? "on" : ""}`} onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }} title={`${names.length - 1} more`}>+{names.length - 1}</button>}
    </span>
    {open && <div style={{ display: "flex", flexDirection: "column", gap: 2, marginTop: 4 }}>{names.slice(1).map((n) => <span key={n} style={{ color: "var(--muted)", fontSize: 11.5 }}>{n}</span>)}</div>}
  </div>;
}
function userCols(transferUsers: { id: string; name: string }[], transferAmbassadors: { id: string; name: string }[]): Col<V2ManagedUser>[] {
  return [
    { k: "name", label: "User", w: 220, group: false, text: (r) => `${r.name} ${r.email}`, render: (r) => <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Avatar name={r.name} /><span><b>{r.name}</b><div style={{ color: "var(--muted)", fontSize: 11.5 }}>{r.email}</div></span></span> },
    { k: "phone", label: "Phone", group: false },
    { k: "roles", label: "Role", text: (r) => r.roles.map((x) => ROLE_LABELS[x]).join(", ") || "No role", groupVal: (r) => ROLE_LABELS[primaryRole(r.roles)] ?? "No role", groupTone: (r) => roleTone(primaryRole(r.roles)), render: (r) => <UserRolesEditor userId={r.id} name={r.name} roles={r.roles} /> },
    { k: "salesPerson", label: "Sales person", text: (r) => r.salesPersonName ?? "", groupVal: (r) => (r.roles.includes("ambassador") ? r.salesPersonName ?? "Unassigned" : "—"), render: (r) => !r.roles.includes("ambassador") ? <span style={{ color: "var(--faint)" }}>—</span> : r.salesPersonName ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}><Avatar name={r.salesPersonName} />{r.salesPersonName}</span> : <span style={{ color: "var(--faint)" }}>Unassigned</span> },
    { k: "ambassadors", label: "Ambassadors assigned", group: false, text: (r) => (r.ambassadorNames ?? []).join(", "), render: (r) => <AmbassadorsCell names={r.ambassadorNames ?? []} /> },
    { k: "status", label: "Status", text: (r) => (r.isSuspended ? "Suspended" : "Active"), groupVal: (r) => (r.isSuspended ? "Suspended" : "Active"), groupTone: (r) => (r.isSuspended ? "rose" : "mint"), render: (r) => <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><Pill tone={r.isSuspended ? "rose" : "mint"}>{r.isSuspended ? "Suspended" : "Active"}</Pill><form action={toggleUserSuspension}><input type="hidden" name="userId" value={r.id} /><input type="hidden" name="suspend" value={String(!r.isSuspended)} /><button className="btn sm">{r.isSuspended ? "Reactivate" : "Suspend"}</button></form></span> },
    { k: "actions", label: "", w: 90, group: false, render: (r) => <span className="cact" onClick={(ev) => ev.stopPropagation()}><EditUserModal user={r} /><DeleteUserDialog user={{ id: r.id, name: r.name, email: r.email }} transferUsers={transferUsers} transferAmbassadors={transferAmbassadors} /></span> },
  ];
}
function userFilters(): FilterDef<V2ManagedUser>[] {
  return [
    { k: "role", label: "Role", icon: "user", get: (r) => primaryRole(r.roles) ?? "none", opts: () => [{ v: "none", l: "No role" }, ...APP_ROLES.map((x) => ({ v: x, l: ROLE_LABELS[x] }))] },
    { k: "status", label: "Status", icon: "info", get: (r) => (r.isSuspended ? "suspended" : "active"), opts: () => [{ v: "active", l: "Active" }, { v: "suspended", l: "Suspended" }] },
  ];
}
const userKpis = (rs: V2ManagedUser[]): Kpi<V2ManagedUser>[] => [
  { k: "all", n: rs.length, label: "Total", tone: "slate" },
  { k: "active", n: rs.filter((r) => !r.isSuspended).length, label: "Active", tone: "mint", test: (r) => !r.isSuspended },
  { k: "suspended", n: rs.filter((r) => r.isSuspended).length, label: "Suspended", tone: "rose", test: (r) => r.isSuspended },
];
/** Same Add / Edit / Suspend / Delete user flows as /dashboard/users, embedded here (same server actions, no backend changes) — filter bar + KPI chips + table match the rest of the v2 UI. */
function AdminUsersPage() {
  const [data, setData] = useState<{ users: V2ManagedUser[]; transferUsers: { id: string; name: string }[]; transferAmbassadors: { id: string; name: string }[] } | null>(null);
  const [error, setError] = useState(""); const [gen, setGen] = useState(0);
  const [f, setF] = useState<FilterState>({}); const [q, setQ] = useState(""); const [k, setK] = useState<string | null>(null);
  const [opened, setOpened] = useState<V2ManagedUser | null>(null);
  useEffect(() => { let live = true; v2ListUsers().then((d) => live && setData(d)).catch((e) => live && setError(e instanceof Error ? e.message : "Unable to load users.")); return () => { live = false; }; }, [gen]);
  if (error) return <Center tone="rose" icon="info" title="Could not load users" text={error} />;
  if (!data) return <div className="empty">Loading users…</div>;
  const filters = userFilters(); const after = applyFilters(data.users, filters, f); const kp = userKpis(after); const kk = kp.find((x) => x.k === k);
  const shown = kk?.test ? after.filter(kk.test) : after;
  return <>
    <FilterBar defs={filters} rows={data.users} state={f} setState={setF} q={q} setQ={setQ} lead={<><button className="btn" onClick={() => setGen((g) => g + 1)} title="Reload — a created/edited/suspended/deleted user doesn't appear until refreshed"><Icon n="refresh" s="s" /></button><UserModal /></>} />
    <KpiBar kpis={kp} active={k} onPick={setK} />
    <DataTable<V2ManagedUser> id="admin-users" rows={shown} q={q} cols={userCols(data.transferUsers, data.transferAmbassadors)} frozen={1} views={["table", "cards"]} exportName="Users" onOpen={(r) => setOpened(r)} />
    {opened && <UserWindow user={opened} onClose={() => { setOpened(null); setGen((g) => g + 1); }} />}
  </>;
}
/** Same Leads Management API key UI as /dashboard/crm-market-place, embedded here (same server actions, no backend changes). */
function AdminMarketplacePage() {
  const [data, setData] = useState<Awaited<ReturnType<typeof v2ListMarketplace>> | null>(null);
  const [error, setError] = useState(""); const [gen, setGen] = useState(0);
  useEffect(() => { let live = true; v2ListMarketplace().then((d) => live && setData(d)).catch((e) => live && setError(e instanceof Error ? e.message : "Unable to load the marketplace.")); return () => { live = false; }; }, [gen]);
  if (error) return <Center tone="rose" icon="info" title="Could not load CRM Marketplace" text={error} />;
  if (!data) return <div className="empty">Loading…</div>;
  return <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
    <div style={{ display: "flex", justifyContent: "flex-end" }}><button className="btn" onClick={() => setGen((g) => g + 1)} title="Reload — a created/paused/edited key doesn't appear here until you refresh"><Icon n="refresh" s="s" /> Refresh</button></div>
    <LeadsManagementApi apiKeys={data.apiKeys} databaseReady={data.databaseReady} apiActivityLogs={data.apiActivityLogs} auditReady={data.auditReady} crmUsers={data.crmUsers} />
  </div>;
}
type BRow = { id: string; name: string; bucket: BucketKey; leads: number };
function BucketsPage() {
  const { ws, patchRows } = useCrm(); const toast = useToast(); const [rows, setRows] = useState<BRow[]>(() => ws.resolutions.map((r) => ({ id: r.id, name: r.name, bucket: r.bucket, leads: ws.rows.filter((x) => x.resolutionId === r.id).length })));
  return <DataTable<BRow> id="ctrl-buckets" title="Which call resolution counts as Closing / Negotiation / Follow-up / Approach / Lost" rows={rows} group="bucket" views={["table", "kanban"]} exportName="Stage buckets"
    kanban={{ key: (r) => r.bucket, cols: BUCKETS.map((b) => ({ k: b.key, label: b.label, tone: b.tone })), onMove: async (r, k) => { const res = await v2SaveBucket(r.id, k); toast(res.message); if (res.ok) setRows((a) => a.map((x) => (x.id === r.id ? { ...x, bucket: k as BucketKey } : x))); } }}
    cols={[{ k: "name", label: "Resolution", group: false, render: (r) => <Pill tone={BUCKET[r.bucket].tone}>{r.name}</Pill> }, { k: "bucket", label: "Bucket", text: (r) => BUCKET[r.bucket].label, groupVal: (r) => BUCKET[r.bucket].label, groupTone: (r) => BUCKET[r.bucket].tone, render: (r) => <Pill tone={BUCKET[r.bucket].tone}>{BUCKET[r.bucket].label}</Pill>, edit: { options: BUCKETS.map((b) => ({ v: b.key, l: b.label, tone: b.tone })) } }, { k: "leads", label: "Leads now", num: true }]}
    onEdit={async (rs, _c, v) => { for (const r of rs) { const res = await v2SaveBucket(r.id, v); if (!res.ok) return toast(res.message); } setRows((a) => a.map((x) => (rs.some((r) => r.id === x.id) ? { ...x, bucket: v as BucketKey } : x))); ws.rows.filter((x) => rs.some((r) => r.id === x.resolutionId)).forEach((x) => patchRows([x.id], { bucket: v as BucketKey })); toast("Saved — dashboards updated"); }} />;
}
type HRow = { id: string; label: string; from: string; weight: number; empty: number };
function HygienePage() {
  const { ws } = useCrm(); const toast = useToast(); const fields = [{ key: "email", label: "Email" }, ...ws.columns.filter((c) => c.source === "custom")];
  const [rows, setRows] = useState<HRow[]>(() => fields.map((f) => { const h = ws.hygiene.find((x) => x.key === f.key); return { id: f.key, label: f.label, from: h ? h.fromBucket : "off", weight: h?.weight ?? 1, empty: ws.rows.filter((r) => ["followup", "negotiation", "closing"].includes(r.bucket) && !M.hygieneFieldValue(ws, r, f.key)).length }; }));
  return <DataTable<HRow> id="ctrl-hygiene" title="Fields that must be filled — and from which stage (default: once follow-up starts)" rows={rows} exportName="Hygiene rules"
    cols={[{ k: "label", label: "Field", group: false }, { k: "from", label: "Required from", render: (r) => (r.from === "off" ? <span style={{ color: "var(--faint)" }}>Not tracked</span> : <Pill tone="aqua">{BUCKET[r.from as BucketKey]?.label}</Pill>), edit: { options: [{ v: "off", l: "Not tracked" }, ...(["approach", "followup", "negotiation", "closing"] as BucketKey[]).map((b) => ({ v: b, l: BUCKET[b].label }))] } }, { k: "weight", label: "Importance (1–3)", num: true, edit: { options: [1, 2, 3].map((v) => ({ v: String(v), l: String(v) })) } }, { k: "empty", label: "Leads missing it now", num: true }]}
    onEdit={async (rs, col, v) => { for (const r of rs) { const next = { ...r, [col.k]: col.k === "weight" ? Number(v) : v }; const res = await v2SaveHygieneRule({ field_key: r.id, label: r.label, from_bucket: next.from === "off" ? "followup" : next.from, weight: next.weight, is_active: next.from !== "off" }); if (!res.ok) return toast(res.message); } setRows((a) => a.map((x) => (rs.some((r) => r.id === x.id) ? { ...x, [col.k]: col.k === "weight" ? Number(v) : v } : x))); toast("Saved — refresh to recalculate dashboards"); }} />;
}
function ColoursPage() {
  return <div className="card grow"><div className="card-b" style={{ padding: 14 }}><div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill,minmax(250px,1fr))", gap: 10 }}>{(Object.keys(TONES) as Tone[]).map((k) => <div key={k} className="tile" style={toneStyle(k)}><span className="tl1"><i style={{ width: 12, height: 12, borderRadius: 4, background: TONES[k].mk, display: "inline-block" }} />{TONES[k].name}</span><span className="tv" style={{ fontSize: 15 }}>{TONES[k].means}</span></div>)}</div>
    <h4 style={{ margin: "18px 0 8px" }}>Priority stages</h4><div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{BUCKETS.map((b) => <Pill key={b.key} tone={b.tone}>{b.label}</Pill>)}</div>
    <h4 style={{ margin: "18px 0 8px" }}>Chrome</h4><p style={{ color: "var(--muted)" }}>Altus red = active / primary actions · black = text · grey = secondary · white = surfaces. Pastels are only used for meaning.</p></div></div>;
}

/** Who sees the "LMS" sidebar entry and where it links — the LMS itself is a separate standalone app
 * (its own database and sign-in), so this page only ever sets a link, never LMS data. */
function LmsAccessPage() {
  const toast = useToast();
  const { refresh } = useCrm();
  const [data, setData] = useState<Awaited<ReturnType<typeof v2LmsModuleSettings>> | null>(null);
  const [roles, setRoles] = useState<AppRole[]>([]);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [gen, setGen] = useState(0);
  useEffect(() => { let live = true; v2LmsModuleSettings().then((d) => { if (!live) return; setData(d); setRoles(d.enabledRoles); setUrl(d.url); }); return () => { live = false; }; }, [gen]);
  if (!data) return <div className="card grow"><div className="card-b" style={{ padding: 14 }}>Loading…</div></div>;
  if (!data.ready) return <div className="card grow"><div className="card-b" style={{ padding: 14 }}>LMS access is not set up yet. Run 20261214_add_lms_module_settings.sql in the Supabase SQL Editor.</div></div>;
  const toggle = (r: AppRole) => setRoles((rs) => (rs.includes(r) ? rs.filter((x) => x !== r) : [...rs, r]));
  const save = () => {
    setBusy(true);
    const form = new FormData();
    roles.forEach((r) => form.append("role", r));
    form.set("url", url);
    // The sidebar reads ws.lms from the Workspace this whole app was loaded with, resolved once at
    // load time — saving here alone wouldn't move it, so the global workspace is reloaded too (not
    // just this page's own local copy), the same way every other save in this file does.
    v2SaveLmsModuleSettings(form).then(async (r) => { setBusy(false); toast(r.message); if (r.ok) { setGen((g) => g + 1); await refresh(); } });
  };
  return <div className="card grow"><div className="card-b" style={{ padding: 14, display: "flex", flexDirection: "column", gap: 14, maxWidth: 520 }}>
    <div className="fld"><label>LMS URL</label><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://learn.altuscorp.in" /></div>
    <div>
      <label style={{ display: "block", marginBottom: 6 }}>Who sees the LMS entry in the sidebar</label>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {APP_ROLES.map((r) => <label key={r} style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><input type="checkbox" checked={roles.includes(r)} onChange={() => toggle(r)} /> {ROLE_LABELS[r]}</label>)}
      </div>
    </div>
    <div><button type="button" className="btn red" disabled={busy} onClick={save}>{busy ? "Saving…" : "Save"}</button></div>
  </div></div>;
}
