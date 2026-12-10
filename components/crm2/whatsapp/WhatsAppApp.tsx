"use client";
// WhatsApp Marketing — the module shell: account selector, date range, one data load, and the section
// that is currently open. Lives under Marketing in the v2 sidebar and is lazy-loaded from pages.tsx, so
// a user who never opens it pays nothing for it (same approach as Give & Ask).
//
// Account isolation: this component holds ONE selected account id, sends it with every request, and
// clears all rendered data the moment it changes. The server repeats the check for itself
// (app/lib/whatsapp/guard.ts) — the selector is a convenience, never the security boundary.
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { PERIODS } from "@/app/lib/crm2/config";
import * as M from "@/app/lib/crm2/metrics";
import { EMPTY_STATE, type WaAccount, type WaSection, type WaState } from "@/app/lib/whatsapp/types";
import { Icon, Popover, usePop, useToast } from "../ui";
import { AccountsScreen, AddAccountModal } from "./accounts";
import { ChatsScreen } from "./chats";
import { AnalyticsScreen, BillingScreen, CampaignsScreen, ConsentScreen, DashboardScreen, ScheduledScreen, TemplatesScreen } from "./screens";
import "./whatsapp.css";

const ACCOUNT_KEY = "crm2:wa:account";

/** Reads one account's slice of the module. No React state is touched here on purpose — the component's
 * effect owns that, and this stays a plain request that can be awaited from anywhere. */
async function fetchState(accountId: string | null, from: number, to: number): Promise<{ ok: boolean; state?: WaState; error?: string }> {
  try {
    const q = new URLSearchParams({ from: new Date(from).toISOString(), to: new Date(to).toISOString() });
    if (accountId) q.set("accountId", accountId);
    const r = await fetch(`/api/whatsapp/state?${q}`, { cache: "no-store" });
    const j = await r.json() as { ok?: boolean; error?: string; state?: WaState };
    if (!r.ok || !j.ok || !j.state) return { ok: false, error: j.error ?? "WhatsApp Marketing could not be loaded." };
    return { ok: true, state: j.state };
  } catch (e) { return { ok: false, error: e instanceof Error ? e.message : "WhatsApp Marketing could not be loaded." }; }
}
const SECTION_TITLES: Record<WaSection, { label: string; icon: string; sub: string }> = {
  dashboard: { label: "Dashboard", icon: "dash", sub: "Delivery, conversations and spend for this account" },
  accounts: { label: "WhatsApp Accounts", icon: "key", sub: "Connect and manage WhatsApp Business accounts" },
  chats: { label: "Chats", icon: "wa", sub: "Conversations on this account" },
  campaigns: { label: "Campaigns", icon: "megaphone", sub: "Bulk template campaigns" },
  scheduled: { label: "Scheduled Campaigns", icon: "cal", sub: "Queued runs and their execution state" },
  templates: { label: "Templates", icon: "note", sub: "Message templates approved by Meta for this account" },
  consent: { label: "Contacts & Consent", icon: "shield", sub: "Opt-in, opt-out and the suppression list" },
  analytics: { label: "Analytics", icon: "trend", sub: "Delivery and response, from provider events only" },
  billing: { label: "Billing", icon: "receipt", sub: "Messaging spend for this account" },
};

export type WaScreenProps = {
  state: WaState; account: WaAccount | null;
  /** Refetch and show a spinner. Clears the payload, so the current screen unmounts. */
  reload: () => Promise<void>;
  /** Refetch in place, keeping the rendered screen and its local state. For polling. */
  refresh: () => Promise<void>;
  go: (s: WaSection) => void;
};

export function WhatsAppApp({ section, onGo }: { section: WaSection; onGo: (s: WaSection) => void }) {
  const toast = useToast();
  const [accountId, setAccountId] = useState<string | null>(() => { try { return localStorage.getItem(ACCOUNT_KEY); } catch { return null; } });
  const [period, setPeriod] = useState("d30");
  const [custom, setCustom] = useState<{ from: string; to: string } | null>(null);
  const [state, setState] = useState<WaState | null>(null);
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  // "Loading" is simply "no payload yet": anything that invalidates the payload (switching account,
  // changing the range, hitting refresh) clears it in its own event handler, so the effect below never
  // has to set state synchronously just to show a spinner.
  const busy = state === null;

  const range = useMemo(() => (custom ? M.customRange(custom.from, custom.to) : M.periodRange(period)), [period, custom]);
  // `gen` is the reload trigger: every caller that wants fresh data clears the payload and bumps it from
  // its own event handler, which keeps the effect below free of synchronous setState (fetchState is a
  // plain function — it touches no React state at all).
  const [gen, setGen] = useState(0);
  useEffect(() => {
    let live = true;
    fetchState(accountId, range.from, range.to).then((r) => {
      if (!live) return;
      if (!r.ok || !r.state) { setState({ ...EMPTY_STATE }); setError(r.error ?? "WhatsApp Marketing could not be loaded."); return; }
      setState(r.state); setError("");
      // The server picks a default account when none was asked for; adopt it so every later request
      // (and every other section) is explicit about which account it is reading.
      if (r.state.accountId && r.state.accountId !== accountId) { setAccountId(r.state.accountId); try { localStorage.setItem(ACCOUNT_KEY, r.state.accountId); } catch { /* ignore */ } }
    });
    return () => { live = false; };
  }, [accountId, range.from, range.to, gen]);

  const load = useCallback(async () => { setState(null); setGen((g) => g + 1); }, []);
  // Same refetch without clearing the payload. Polling must not unmount the screen: doing so would
  // throw away which conversation is open and the thread the user is reading.
  const quietLoad = useCallback(async () => { setGen((g) => g + 1); }, []);
  const pickAccount = (id: string) => {
    if (id === accountId) return;
    setState(null);                       // drop the previous account's rows before the next load
    setAccountId(id); try { localStorage.setItem(ACCOUNT_KEY, id); } catch { /* ignore */ }
  };

  const s = state ?? EMPTY_STATE;
  const account = s.accounts.find((a) => a.id === s.accountId) ?? null;
  const t = SECTION_TITLES[section];
  const screen: ReactNode = (() => {
    const props: WaScreenProps = { state: s, account, reload: load, refresh: quietLoad, go: onGo };
    if (!state) return <div className="empty">Loading…</div>;
    if (!s.installed) return <SetupNotice notice={s.notice} />;
    if (section === "accounts") return <AccountsScreen {...props} onAdd={() => setAdding(true)} />;
    if (!s.accounts.length) return <NoAccounts canAdd={s.canManageAccounts} onAdd={() => setAdding(true)} go={onGo} />;
    if (section === "chats") return <ChatsScreen {...props} />;
    if (section === "campaigns") return <CampaignsScreen {...props} />;
    if (section === "scheduled") return <ScheduledScreen {...props} />;
    if (section === "templates") return <TemplatesScreen {...props} />;
    if (section === "consent") return <ConsentScreen {...props} />;
    if (section === "analytics") return <AnalyticsScreen {...props} periodLabel={periodLabel(period, custom)} />;
    if (section === "billing") return <BillingScreen {...props} />;
    return <DashboardScreen {...props} periodLabel={periodLabel(period, custom)} />;
  })();

  const datedSection = section === "dashboard" || section === "analytics" || section === "billing";
  return <>
    <div className="bar boxed can-hide">
      <AccountPick accounts={s.accounts} current={account} onPick={pickAccount} onAdd={s.canManageAccounts ? () => setAdding(true) : undefined} />
      {datedSection && <PeriodPick value={period} custom={custom} onPick={(k, c) => { setState(null); setCustom(c ?? null); setPeriod(k); }} />}
      <span style={{ flex: 1 }} />
      <button className="sb" title="Refresh" onClick={() => void load()}><Icon n="refresh" s="s" /></button>
    </div>
    {error && <div className="sample" style={{ flex: "none" }}>{error}</div>}
    {!error && state && s.installed && !s.configured && <div className="sample" style={{ flex: "none" }}>{s.notice}</div>}
    {!error && state && s.installed && s.configured && !s.webhookReady && <div className="sample" style={{ flex: "none", whiteSpace: "normal", display: "block" }}>
      Outbound messages work, but nothing inbound will arrive until the webhook is live: set <b>WHATSAPP_APP_SECRET</b> (and <b>WHATSAPP_WEBHOOK_VERIFY_TOKEN</b>), then point Meta at <b>/api/whatsapp/webhook</b>. Until then there are no replies, no delivery receipts and no spend.
    </div>}
    <div className="card grow">
      <div className="card-h">
        <span className="hi" style={{ background: "#EAF7F0", borderColor: "#BFE3CF", color: "#216B45" }}><Icon n={t.icon} /></span>
        <h3>{t.label}</h3>
        <span className="sub">{account ? `${account.name}${account.displayPhoneNumber ? ` · ${account.displayPhoneNumber}` : ""}` : t.sub}</span>
        <span style={{ flex: 1 }} />
        {busy && <span className="lbl">Loading…</span>}
      </div>
      <div className="card-b" style={{ display: "flex", flexDirection: "column", gap: 10, padding: 10 }}>{screen}</div>
    </div>
    {adding && <AddAccountModal onClose={() => setAdding(false)} onSaved={async (id) => { setAdding(false); toast("WhatsApp account connected."); pickAccount(id); await load(); }} />}
  </>;
}

const periodLabel = (key: string, custom: { from: string; to: string } | null) =>
  custom ? `${custom.from} – ${custom.to}` : PERIODS.find((p) => p.key === key)?.label ?? "Last 30 days";

/** The global account selector — present on every section, styled as the same .fchip the Product and
 * Date pickers use, so it reads as part of the CRM's own filter bar. */
function AccountPick({ accounts, current, onPick, onAdd }: { accounts: WaAccount[]; current: WaAccount | null; onPick: (id: string) => void; onAdd?: () => void }) {
  const pop = usePop();
  const label = current ? `${current.name}${current.displayPhoneNumber ? ` · ${current.displayPhoneNumber}` : ""}` : accounts.length ? "Select account" : "No account connected";
  return <>
    <button className={`fchip ${current ? "on" : ""}`} onClick={(e) => pop.open(e.currentTarget, "wa-acct")}><Icon n="wa" s="s" />{label}<Icon n="chevd" s="s" /></button>
    {pop.anchor && pop.key === "wa-acct" && <Popover anchor={pop.anchor} onClose={pop.close} width={300}>
      <div className="ph">WhatsApp account</div>
      {accounts.length === 0 && <div style={{ padding: "4px 9px 8px", fontSize: 12, color: "var(--muted)" }}>Nothing connected yet.</div>}
      {accounts.map((a) => <button key={a.id} className={`pi ${a.id === current?.id ? "on" : ""}`} onClick={() => { onPick(a.id); pop.close(); }}>
        <span style={{ width: 7, height: 7, borderRadius: 4, flex: "none", background: a.isActive && a.status === "connected" ? "#3FA77A" : a.status === "error" ? "#D9677E" : "#9AA0A6" }} />
        <span style={{ minWidth: 0 }}><b style={{ display: "block" }}>{a.name}</b><span style={{ color: "var(--muted)", fontSize: 11 }}>{a.displayPhoneNumber || a.phoneNumberId}</span></span>
        {a.isDefault && <span className="r">default</span>}
      </button>)}
      {onAdd && <><hr /><button className="pi" onClick={() => { pop.close(); onAdd(); }}><Icon n="plus" s="s" /> Add new account</button></>}
    </Popover>}
  </>;
}

function PeriodPick({ value, custom, onPick }: { value: string; custom: { from: string; to: string } | null; onPick: (key: string, custom?: { from: string; to: string }) => void }) {
  const pop = usePop();
  const [from, setFrom] = useState(custom?.from ?? ""); const [to, setTo] = useState(custom?.to ?? "");
  return <>
    <button className="fchip on" onClick={(e) => pop.open(e.currentTarget, "wa-period")}><Icon n="cal" s="s" />{periodLabel(value, custom)}<Icon n="chevd" s="s" /></button>
    {pop.anchor && pop.key === "wa-period" && <Popover anchor={pop.anchor} onClose={pop.close} width={230}>
      <div className="ph">Date</div>
      <div className="pi" style={{ cursor: "default", flexDirection: "column", alignItems: "stretch", gap: 6 }}>
        <span>Custom range</span>
        <div style={{ display: "flex", gap: 6 }}>
          <input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
          <input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} style={{ flex: 1, minWidth: 0 }} />
        </div>
        <button className="btn red sm" disabled={!from || !to} onClick={() => { onPick("custom", { from, to }); pop.close(); }}>Apply</button>
      </div>
      {PERIODS.filter((p) => ["today", "yesterday", "d7", "d30", "thismonth", "lastmonth"].includes(p.key)).map((p) => <button key={p.key} className={`pi ${!custom && value === p.key ? "on" : ""}`} onClick={() => { onPick(p.key); pop.close(); }}>{p.label}</button>)}
    </Popover>}
  </>;
}

function SetupNotice({ notice }: { notice: string }) {
  return <div className="soonbox"><div className="tile" style={{ background: "#FCF5D9", borderColor: "#F1E3A6", color: "#6E5604", padding: 26, alignItems: "flex-start", gap: 8, maxWidth: 620 }}>
    <span className="tl1"><Icon n="db" s="s" /> Database setup pending</span>
    <span className="tv" style={{ fontSize: 15 }}>WhatsApp Marketing is installed in the app, not yet in the database.</span>
    <span className="ts" style={{ lineHeight: 1.6 }}>{notice || "Run the WhatsApp Marketing migration in Supabase."} Nothing else in the CRM is affected until it runs — the migration only creates new <b>whatsapp_*</b> tables and leaves every existing table untouched.</span>
  </div></div>;
}

function NoAccounts({ canAdd, onAdd, go }: { canAdd: boolean; onAdd: () => void; go: (s: WaSection) => void }) {
  return <div className="soonbox"><div className="tile" style={{ background: "#EAF7F0", borderColor: "#BFE3CF", color: "#216B45", padding: 26, alignItems: "flex-start", gap: 8, maxWidth: 560 }}>
    <span className="tl1"><Icon n="wa" s="s" /> No WhatsApp account connected</span>
    <span className="tv" style={{ fontSize: 15 }}>Connect a WhatsApp Business account to use this module.</span>
    <span className="ts">Every screen here — chats, campaigns, templates, analytics and billing — belongs to one connected account, so there is nothing to show until the first one is added.</span>
    <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
      {canAdd && <button className="btn red sm" onClick={onAdd}><Icon n="plus" s="s" /> Add WhatsApp account</button>}
      <button className="btn sm" onClick={() => go("accounts")}><Icon n="key" s="s" /> Open Accounts</button>
    </div>
  </div></div>;
}
