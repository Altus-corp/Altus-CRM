"use client";
import { mmHref } from "@mm/lib/base";
import { openPopup, PopupHost } from "@mm/components/popup";
import type React from "react";
import { useConfig } from "@mm/lib/client";
import Link from "@mm/lib/nav-link";
import { usePathname, useSearchParams } from "@mm/lib/nav";
import { createContext, Suspense, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Icon, type IconName } from "@mm/components/ui";
import { authPost } from "@mm/lib/auth-client";
import { DrillProvider } from "@mm/components/drill";
import { FloatingAgentBot } from "@mm/components/floating-agent-bot";
import { useSideMini } from "@/components/crm2/side-pref";

export type Me = { id: string; username: string; full_name: string | null; role: string; totp_enabled: boolean };
const MeContext = createContext<Me | null>(null);
export const useMe = () => useContext(MeContext);

type Activity = { id: number; kind: string; title: string; created_at: string; source: string };
type Alert = { id: number; kind: string; severity: string; account: string | null; message: string; opened_at: string };
type Mod = { key: string; label: string; icon: IconName; href: string; match: string[]; sub?: { href: string; label: string }[] };
const modules: Mod[] = [
  { key: "home", label: "Home", icon: "dashboard", href: "/", match: ["/", "/activity", "/dashboards"], sub: [{ href: "/", label: "Overview" }, { href: "/activity", label: "Live activity" }, { href: "/dashboards", label: "Dashboards" }] },
  { key: "email", label: "Email", icon: "mail", href: "/campaigns", match: ["/campaigns", "/templates", "/library", "/automation", "/proof", "/inbox", "/contacts", "/leads", "/accounts", "/sending"], sub: [
    { href: "/campaigns", label: "Campaigns" }, { href: "/inbox", label: "Inbox" }, { href: "/sending", label: "Sending" }, { href: "/templates", label: "Templates" }, { href: "/automation", label: "PSO / BSSO automation" }, { href: "/proof", label: "Proof & what to send" }, { href: "/leads", label: "Leads" }, { href: "/accounts", label: "Sending accounts" }] },
  { key: "social", label: "Social", icon: "share", href: "/social", match: ["/social"], sub: [
    { href: "/social?tab=compose", label: "Compose" }, { href: "/social?tab=queue", label: "Buffer posts" }, { href: "/social?tab=sent", label: "Sent" }, { href: "/social?tab=reports", label: "Reporting" }, { href: "/social?tab=calendar", label: "Content calendar" }, { href: "/social?tab=whatsapp", label: "WhatsApp groups" }, { href: "/social?tab=accounts", label: "Accounts" }] },
  { key: "tracker", label: "Tracker", icon: "layers", href: "/batches", match: ["/batches", "/email-log", "/reports", "/do-not-send", "/alerts"], sub: [
    { href: "/batches", label: "Kartik batches" }, { href: "/email-log", label: "Email log" }, { href: "/reports", label: "Daily reports" }, { href: "/do-not-send", label: "DND" }, { href: "/alerts", label: "Alerts" }] },
  { key: "settings", label: "Settings", icon: "settings", href: "/settings", match: ["/settings"] },
];

const rail: { href: string; label: string; icon: IconName; match: (p: string) => boolean }[] = [
  { href: "/", label: "Home", icon: "dashboard", match: (p) => p === "/" || p.startsWith("/activity") || p.startsWith("/dashboards") },
  { href: "/campaigns", label: "Campaigns", icon: "flow", match: (p) => p.startsWith("/campaigns") },
  { href: "/leads", label: "Leads", icon: "users", match: (p) => p.startsWith("/leads") || p.startsWith("/contacts") },
  { href: "/inbox", label: "Inbox", icon: "mail", match: (p) => p.startsWith("/inbox") },
  { href: "/templates", label: "Templates", icon: "template", match: (p) => p.startsWith("/templates") || p.startsWith("/library") },
  { href: "/social", label: "Social", icon: "share", match: (p) => p.startsWith("/social") },
  { href: "/batches", label: "Tracker", icon: "layers", match: (p) => ["/batches", "/email-log", "/reports", "/do-not-send", "/alerts"].some((x) => p.startsWith(x)) },
  { href: "/settings", label: "Settings", icon: "settings", match: (p) => p.startsWith("/settings") },
];
// Marketing and Marketing Manager are one module: WhatsApp Marketing (Mayur's) and Give and Ask keep their own
// screens inside the CRM app, so these open there.
const crmRail: { href: string; label: string; icon: IconName }[] = [
  { href: "/crm/marketing/wa-dashboard", label: "WhatsApp", icon: "share" },
  { href: "/crm/marketing/give-and-ask", label: "Give and Ask", icon: "users" },
];
const THEME_KEY = "mm.theme";

const LiveContext = createContext<{ items: Activity[] }>({ items: [] });
export const useLive = () => useContext(LiveContext);
const LAST_READ = "mm.notifications.lastRead";
const LAST_ALERT = "mm.notifications.lastAlert";

function SubNav({ mod, path }: { mod: Mod; path: string }) {
  const sp = useSearchParams();
  if (!mod.sub) return null;
  const on = (href: string) => { const [p, q] = href.split("?"); if (q) return path === p && (sp.get("tab") ?? "compose") === new URLSearchParams(q).get("tab"); return p === "/" ? path === "/" : path.startsWith(p); };
  return <nav className="subnav" aria-label={mod.label}>{mod.sub.map((s) => <Link key={s.href} href={s.href} className={on(s.href) ? "on" : ""}>{s.label}</Link>)}</nav>;
}

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  if (path === "/login") return <>{children}</>;
  return <AppShell>{children}</AppShell>;
}

function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => { authPost<Me>("me", undefined, "GET").then(setMe).catch(() => {}); }, []);
  const logout = async () => { try { await authPost("logout"); } finally { window.location.assign(mmHref("/login")); } };
  const [items, setItems] = useState<Activity[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [toasts, setToasts] = useState<Activity[]>([]);
  const [bell, setBell] = useState(false);
  const [lastRead, setLastRead] = useState<number>(0);
  const [lastAlert, setLastAlert] = useState<number>(0);
  const last = useRef<number | null>(null);
  const initialized = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLDivElement>(null);
  const [dark, setDark] = useState(false);
  useEffect(() => { setDark(document.documentElement.dataset.theme === "dark"); }, []);
  const toggleTheme = () => { const next = !dark; setDark(next); if (next) document.documentElement.dataset.theme = "dark"; else delete document.documentElement.dataset.theme; try { localStorage.setItem(THEME_KEY, next ? "dark" : "light"); } catch { /* private mode */ } };
  const [search, setSearch] = useState(false); const [term, setTerm] = useState("");
  // Side menu open (icons with names) or closed (icons only). One choice for Marketing Manager and the CRM, kept in
  // this browser; closed until the person opens it.
  const [sideMini, setSideMini] = useSideMini(false); // open by default, as in the CRM
  const sideOpen = !sideMini;
  const toggleSide = () => setSideMini(!sideMini);
  useEffect(() => { setLastRead(Number(localStorage.getItem(LAST_READ) ?? 0)); setLastAlert(Number(localStorage.getItem(LAST_ALERT) ?? 0)); }, []);
  useEffect(() => {
    let stop = false;
    async function poll() {
      try {
        const r = await fetch(`/api/v1/activity?since=${last.current ?? 0}&limit=50`, { cache: "no-store" });
        if (!r.ok) return;
        const rows = await r.json() as Activity[];
        const first = !initialized.current;
        initialized.current = true;
        if (stop || !rows.length) { if (last.current === null) last.current = 0; return; }
        last.current = Math.max(...rows.map((x) => x.id));
        setItems((prev) => [...rows, ...prev].slice(0, 200));
        if (!first) { setToasts((t) => [...rows.slice(0, 3), ...t].slice(0, 4)); }
      } catch { /* offline */ }
    }
    async function pollAlerts() { try { const r = await fetch("/api/v1/alerts", { cache: "no-store" }); if (r.ok && !stop) setAlerts(await r.json()); } catch { /* offline */ } }
    void poll(); void pollAlerts();
    const t = setInterval(poll, 5000); const t2 = setInterval(pollAlerts, 60000);
    return () => { stop = true; clearInterval(t); clearInterval(t2); };
  }, []);
  useEffect(() => { if (!toasts.length) return; const t = setTimeout(() => setToasts((x) => x.slice(0, -1)), 6000); return () => clearTimeout(t); }, [toasts]);
  useEffect(() => { if (!bell) return; const h = (e: MouseEvent) => { if (panel.current && !panel.current.contains(e.target as Node)) setBell(false); }; document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h); }, [bell]);
  useEffect(() => { if (!search) return; const h = (e: MouseEvent) => { if (searchRef.current && !searchRef.current.contains(e.target as Node)) setSearch(false); }; document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h); }, [search]);
  const mod = modules.find((m) => m.match.some((p) => (p === "/" ? path === "/" || path === "/activity" : path.startsWith(p)))) ?? modules[0];
  const cfg = useConfig();
  // Back: to the previous page (inside Marketing Manager or the CRM screen it was opened from); with no
  // history to go back to, to the CRM.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  const goBack = () => { if (window.history.length > 1) window.history.back(); else window.location.href = "/crm"; };
  const unread = items.filter((i) => i.id > lastRead).length;
  const newAlerts = alerts.filter((a) => a.id > lastAlert).length;
  const badge = unread + newAlerts;
  // "Mark all read" clears the badge for both live events and alerts already seen; open alerts stay listed until resolved.
  const markRead = () => { const top = Math.max(lastRead, items[0]?.id ?? 0); const topA = Math.max(lastAlert, ...alerts.map((a) => a.id)); localStorage.setItem(LAST_READ, String(top)); localStorage.setItem(LAST_ALERT, String(topA)); setLastRead(top); setLastAlert(topA); };
  return <MeContext.Provider value={me}><LiveContext.Provider value={{ items }}>
    <div className={"top-layout" + (sideOpen ? " side-open" : "")} style={{ ["--mm-green" as string]: cfg.brand_accent, ["--mm-gold" as string]: cfg.brand_gold } as React.CSSProperties}>
      <DrillProvider>
      {/* The side menu holds everything: open/close, back, every page, quick post, live, search, notifications,
          theme, settings and sign out. There is no top bar; each module's own pages are in the row above the page. */}
      <nav className={"rd-rail" + (sideOpen ? " open" : "")} aria-label="Main">
        <div className="rd-head">
          <button type="button" className="rd-it rd-railtg" data-tip={sideOpen ? undefined : "Expand menu"} aria-label={sideOpen ? "Collapse menu" : "Expand menu"} aria-expanded={sideOpen} onClick={toggleSide}><Icon name={sideOpen ? "chevronLeft" : "menu"} size={18} /></button>
          {sideOpen && <Link className="rd-brand" href="/" title={cfg.company_name}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="brand-logo" src="/marketing-manager/altus-logo.png" alt={cfg.company_name} />
            <strong>Marketing Manager</strong>
          </Link>}
        </div>
        {/* Phone header's brand (always shown there; the side menu's own brand shows only when it's open). */}
        <Link className="rd-brand mm-pbrand" href="/" title={cfg.company_name}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="brand-logo" src="/marketing-manager/altus-logo.png" alt="" />
          <strong>Marketing Manager</strong>
        </Link>
        <button type="button" className="rd-it rd-pg" data-tip={sideOpen ? undefined : "Back"} aria-label="Back" onClick={goBack}><Icon name="chevronLeft" size={18} /><span className="rd-rl">Back</span></button>
        {rail.map((r) => <Link key={r.href} href={r.href} data-tip={sideOpen ? undefined : r.label} aria-label={r.label} className={"rd-it rd-pg" + (r.match(path) ? " on" : "")} aria-current={r.match(path) ? "page" : undefined}><Icon name={r.icon} size={18} /><span className="rd-rl">{r.label}</span></Link>)}
        {crmRail.map((r) => <a key={r.href} href={r.href} data-tip={sideOpen ? undefined : r.label} aria-label={r.label} className="rd-it rd-pg"><Icon name={r.icon} size={18} /><span className="rd-rl">{r.label}</span></a>)}
        <Link href="/social?tab=compose" className="rd-it rd-pg" data-tip={sideOpen ? undefined : "Quick post"} aria-label="Quick post" title="Post to any Buffer channel"><Icon name="plus" size={18} /><span className="rd-rl">Quick post</span></Link>
        <Link href="/activity" className="rd-it rd-live rd-pg" data-tip={sideOpen ? undefined : "Live" + (items[0] ? ": " + items[0].title : "")} aria-label="Live activity"><span className="live-dot" /><span className="rd-rl">Live</span></Link>
        <span className="rd-sp" />
        <div className="bell-wrap" ref={searchRef}>
          <button type="button" className="rd-it" data-tip={sideOpen ? undefined : "Search contacts"} aria-label="Search contacts" onClick={() => setSearch((v) => !v)}><Icon name="search" size={18} /><span className="rd-rl">Search</span></button>
          {search && <form className="search-pop" onSubmit={(e) => { e.preventDefault(); const q = term.trim(); setSearch(false); window.location.assign(mmHref(q ? "/leads?q=" + encodeURIComponent(q) : "/leads")); }}>
            <Icon name="search" size={15} /><input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search contacts by name, email or company…" aria-label="Search contacts" />
            <button className="btn btn-sm btn-dark" type="submit">Search</button>
          </form>}
        </div>
        <div className="bell-wrap" ref={panel}>
          <button type="button" className="rd-it" data-tip={sideOpen ? undefined : "Notifications"} aria-label={`Notifications, ${badge} unread`} onClick={() => setBell((b) => !b)}>
            <Icon name="bell" size={18} /><span className="rd-rl">Notifications</span>{badge > 0 && <span className="bell-count">{badge > 99 ? "99+" : badge}</span>}
          </button>
          {bell && <div className="bell-panel" role="dialog" aria-label="Notifications">
            <div className="bell-head"><b>Notifications</b><button className="btn btn-sm" onClick={markRead} disabled={!badge}>Mark all read</button></div>
            {alerts.length > 0 && <><div className="bell-section">Open alerts · {alerts.length}</div>
              {alerts.slice(0, 5).map((a) => <Link key={"a" + a.id} href={`/alerts/${a.id}`} className="bell-item" onClick={(e) => { e.preventDefault(); setBell(false); openPopup("alert", String(a.id)); }}>
                <span className={"dot " + (a.severity === "critical" ? "error" : "bounce")} /><div><div>{a.message}{a.account ? ` · ${a.account}` : ""}</div><small>{fmtIst(a.opened_at)}</small></div></Link>)}</>}
            <div className="bell-section">Live events{unread ? ` · ${unread} new` : ""}</div>
            {items.length === 0 && <div className="bell-empty">No events yet. They appear here after each Kartik sync or API event.</div>}
            {items.slice(0, 12).map((i) => <Link key={i.id} href="/activity" className={"bell-item" + (i.id > lastRead ? " unread" : "")} onClick={() => setBell(false)}>
              <span className={"dot " + i.kind} /><div><div>{i.title}</div><small>{fmtIst(i.created_at)} · {i.source}</small></div></Link>)}
            <div className="bell-foot"><Link href="/activity" onClick={() => setBell(false)}>All activity</Link><Link href="/alerts" onClick={() => setBell(false)}>All alerts</Link></div>
          </div>}
        </div>
        <button type="button" className="rd-it rd-pg" data-tip={sideOpen ? undefined : dark ? "Switch to light mode" : "Switch to dark mode"} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"} aria-pressed={dark} onClick={toggleTheme}><Icon name={dark ? "sun" : "moon"} size={18} /><span className="rd-rl">{dark ? "Light mode" : "Dark mode"}</span></button>
        <Link href="/settings" className="rd-it rd-me" data-tip={sideOpen ? undefined : me ? (me.full_name || me.username) + " · Settings" : "Settings"} aria-label="Your settings"><span className="avatar">{(me?.full_name || me?.username || "R").slice(0, 1).toUpperCase()}</span><span className="rd-rl">{me ? (me.full_name || me.username) : "Settings"}</span></Link>
        <button type="button" className="rd-it rd-logout rd-pg" data-tip={sideOpen ? undefined : me ? "Sign out " + (me.full_name || me.username) : "Sign out"} aria-label="Sign out" onClick={logout}><Icon name="logout" size={18} /><span className="rd-rl">Sign out</span></button>
      </nav>
      <div className="rd-frame">
        {mod.sub && <Suspense fallback={<nav className="subnav" />}><SubNav mod={mod} path={path} /></Suspense>}
        <main id="main-content" className="main-content">{children}</main>
      </div>
      <MobileTabBar key={path} path={path} dark={dark} toggleTheme={toggleTheme} logout={logout} />
      <div className="toasts" aria-live="polite">
        {toasts.map((t) => <div key={t.id} className="toast"><span className={"dot " + t.kind} /><div><b>{t.kind === "send" ? "Sent" : t.kind === "reply" ? "Reply" : t.kind === "bounce" ? "Bounce" : "Update"}</b> · {t.title}</div></div>)}
      </div>
      </DrillProvider>
    </div>
    <PopupHost />
    <Suspense fallback={null}><FloatingAgentBot /></Suspense>
  </LiveContext.Provider></MeContext.Provider>;
}
// Phone layout (800px or less): the side menu shrinks to a header (logo, search, notifications, you) and the
// pages move to this bottom tab bar, with the main pages as tabs, a centre + for new work and More for the rest.
// Same pages and links as the side menu; mobile.css hides this bar on wider screens.
const tabs: { href: string; label: string; icon: IconName; match: (p: string) => boolean }[] = [
  { href: "/", label: "Home", icon: "dashboard", match: (p) => p === "/" || p.startsWith("/activity") || p.startsWith("/dashboards") },
  { href: "/inbox", label: "Inbox", icon: "mail", match: (p) => p.startsWith("/inbox") },
  { href: "/campaigns", label: "Campaigns", icon: "flow", match: (p) => p.startsWith("/campaigns") },
];
const moreLinks: { href: string; label: string; icon: IconName; crm?: boolean }[] = [
  { href: "/leads", label: "Leads", icon: "users" },
  { href: "/templates", label: "Email templates", icon: "template" },
  { href: "/automation", label: "PSO / BSSO automation", icon: "bolt" },
  { href: "/proof", label: "Proof & what to send", icon: "sparkle" },
  { href: "/sending", label: "Sending", icon: "paperplane" },
  { href: "/accounts", label: "Sending accounts", icon: "key" },
  { href: "/social", label: "Social", icon: "share" },
  { href: "/batches", label: "Tracker", icon: "layers" },
  { href: "/reports", label: "Daily reports", icon: "chart" },
  { href: "/do-not-send", label: "DND", icon: "ban" },
  { href: "/settings", label: "Settings", icon: "settings" },
  ...crmRail.map((r) => ({ ...r, crm: true })),
];
const newLinks: { href: string; label: string; note: string; icon: IconName }[] = [
  { href: "/campaigns", label: "New campaign", note: "Plan a sequence of emails", icon: "flow" },
  { href: "/templates", label: "New email template", note: "Write or paste a design", icon: "template" },
  { href: "/templates?tab=library", label: "Pick from the template library", note: "Ready emails for every stage", icon: "book" },
  { href: "/social?tab=compose", label: "Quick post", note: "Post to any Buffer channel", icon: "share" },
];
function MobileTabBar({ path, dark, toggleTheme, logout }: { path: string; dark: boolean; toggleTheme: () => void; logout: () => void }) {
  const [sheet, setSheet] = useState<"" | "new" | "more">("");
  const moreOn = !tabs.some((t) => t.match(path));
  return <>
    <nav className="mm-tabbar" aria-label="Main">
      {tabs.slice(0, 2).map((t) => <Link key={t.href} href={t.href} className={t.match(path) ? "on" : ""} aria-current={t.match(path) ? "page" : undefined}><Icon name={t.icon} size={20} /><span>{t.label}</span></Link>)}
      <button type="button" className="mm-fab" aria-label="Create something new" aria-expanded={sheet === "new"} onClick={() => setSheet(sheet === "new" ? "" : "new")}><Icon name="plus" size={22} /></button>
      {tabs.slice(2).map((t) => <Link key={t.href} href={t.href} className={t.match(path) ? "on" : ""} aria-current={t.match(path) ? "page" : undefined}><Icon name={t.icon} size={20} /><span>{t.label}</span></Link>)}
      <button type="button" className={moreOn ? "on" : ""} aria-expanded={sheet === "more"} onClick={() => setSheet(sheet === "more" ? "" : "more")}><Icon name="menu" size={20} /><span>More</span></button>
    </nav>
    {sheet && <div className="mm-sheet-back" onClick={() => setSheet("")}>
      <div className="mm-sheet" role="dialog" aria-label={sheet === "new" ? "Create" : "More pages"} onClick={(e) => e.stopPropagation()}>
        <span className="mm-sheet-grab" />
        {sheet === "new" ? <>
          <b className="mm-sheet-t">Create</b>
          {newLinks.map((l) => <Link key={l.label} href={l.href} className="mm-sheet-row"><span className="mm-sheet-ic"><Icon name={l.icon} size={18} /></span><span><b>{l.label}</b><small>{l.note}</small></span></Link>)}
        </> : <>
          <b className="mm-sheet-t">More</b>
          <div className="mm-sheet-grid">
            {moreLinks.map((l) => l.crm
              ? <a key={l.href} href={l.href}><span className="mm-sheet-ic"><Icon name={l.icon} size={18} /></span>{l.label}</a>
              : <Link key={l.href} href={l.href} className={path.startsWith(l.href) ? "on" : ""}><span className="mm-sheet-ic"><Icon name={l.icon} size={18} /></span>{l.label}</Link>)}
            <button type="button" onClick={toggleTheme}><span className="mm-sheet-ic"><Icon name={dark ? "sun" : "moon"} size={18} /></span>{dark ? "Light mode" : "Dark mode"}</button>
            <button type="button" onClick={logout}><span className="mm-sheet-ic"><Icon name="logout" size={18} /></span>Sign out</button>
          </div>
        </>}
      </div>
    </div>}
  </>;
}
function fmtIst(s: string) { return new Date(s).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + " IST"; }

export function PageHeader({ title, description, children }: { title: string; description?: string; children?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{children && <div className="row">{children}</div>}</div>;
}
export function Avatar({ name, color }: { name: string; color?: string }) {
  const ini = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join("") || "?";
  const hues = ["#1F6B45", "#C9A227", "#3B6EA8", "#8A5CC2", "#C2563F", "#2E8A5C"]; const h = color ?? hues[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % hues.length];
  return <span className="avatar-sm" style={{ background: h }}>{ini}</span>;
}
