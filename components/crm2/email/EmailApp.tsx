"use client";
// Email Marketing — module shell under Marketing (own email_* tables, own /api/email endpoints, own
// stylesheet). Lazy-loaded from components/crm2/pages.tsx exactly like WhatsAppApp, so users who never
// open it download none of it. Ready: Accounts, Templates (Product / Marketing), Campaigns (build, dry run,
// schedule / start, progress) and the master send switch. Dashboard and Suppression arrive in Phase 5.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { EmailSection } from "@/app/lib/email/config";
import { EMPTY_STATE, type EmailState, type SendingMode } from "@/app/lib/email/types";
import { Icon, useToast } from "../ui";
import { AccountsScreen } from "./accounts";
import { CampaignsScreen } from "./campaigns";
import { emApi } from "./api";
import { TemplatesScreen } from "./templates";
import "./email.css";

const SECTION_TITLES: Record<EmailSection, { label: string; icon: string; sub: string }> = {
  dashboard: { label: "Dashboard", icon: "dash", sub: "Sent, delivered, opens, clicks, replies, bounces" },
  campaigns: { label: "Campaigns", icon: "megaphone", sub: "Audience from CRM leads and batches, workflow and auto rules" },
  templates: { label: "Templates", icon: "note", sub: "Email templates per product and role" },
  accounts: { label: "Email Accounts", icon: "key", sub: "Gmail sending mailboxes, daily caps and send windows" },
  suppression: { label: "Suppression", icon: "ban", sub: "Bounced, unsubscribed and do-not-email addresses" },
};
const LATER: Partial<Record<EmailSection, string>> = { dashboard: "Phase 5", suppression: "Phase 5" };

export type EmailScreenProps = {
  state: EmailState;
  /** Refetch the module state (keeps the current screen mounted). */
  reload: () => Promise<void>;
  go: (s: EmailSection) => void;
};

export function EmailApp({ section, onGo }: { section: EmailSection; onGo: (s: EmailSection) => void }) {
  const [state, setState] = useState<EmailState | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [gen, setGen] = useState(0);

  // Same shape as WhatsAppApp: the effect owns the fetch; load() just asks for a new one.
  useEffect(() => {
    let live = true;
    emApi<{ state: EmailState }>("state")
      .then((r) => { if (live) { setState(r.state); setError(""); } })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : "Email Marketing could not be loaded."); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [gen]);
  const load = useCallback(async () => { setBusy(true); setGen((g) => g + 1); }, []);

  const s = state ?? EMPTY_STATE;
  const t = SECTION_TITLES[section] ?? SECTION_TITLES.dashboard;
  const screen: ReactNode = (() => {
    if (!state) return error ? null : <div className="empty">Loading…</div>;
    if (!s.installed) return <div className="sample" style={{ whiteSpace: "normal", display: "block" }}>{s.notice}</div>;
    const props: EmailScreenProps = { state: s, reload: load, go: onGo };
    if (section === "accounts") return <AccountsScreen {...props} />;
    if (section === "templates") return <TemplatesScreen {...props} />;
    if (section === "campaigns") return <CampaignsScreen {...props} />;
    return <div className="empty em-soon">
      <Icon n={t.icon} />
      <b>{t.label} arrives in {LATER[section] ?? "a later phase"}</b>
      <span>Ready now: <button type="button" className="btn sm" onClick={() => onGo("campaigns")}>Campaigns</button> <button type="button" className="btn sm" onClick={() => onGo("templates")}>Templates</button> <button type="button" className="btn sm" onClick={() => onGo("accounts")}>Email Accounts</button></span>
    </div>;
  })();

  return <>
    {error && <div className="sample" style={{ flex: "none" }}>{error}</div>}
    {state && s.installed && <SendSwitch state={s} reload={load} />}
    <div className="card grow">
      <div className="card-h">
        <span className="hi em-hi"><Icon n={t.icon} /></span>
        <h3>{t.label}</h3>
        <span className="sub">{t.sub}</span>
        <span style={{ flex: 1 }} />
        {busy && <span className="lbl">Loading…</span>}
        <button className="sb" title="Refresh" onClick={() => void load()}><Icon n="refresh" s="s" /></button>
      </div>
      <div className="card-b em-body">{screen}</div>
    </div>
  </>;
}

const MODE_TEXT: Record<SendingMode, string> = {
  off: "Off — no campaign email is sent. Only “Send test to me” works.",
  test: "Test — campaigns run every step and record everything, but no real email is delivered (send window and gap are skipped so you can watch it move).",
  live: "Live — running campaigns send real emails.",
};

/** Master send switch (admin / marketing manager can change it) + "Run engine now". */
function SendSwitch({ state, reload }: { state: EmailState; reload: () => Promise<void> }) {
  const toast = useToast();
  const [busy, setBusy] = useState("");
  const mode = state.sendingMode;
  const set = async (m: SendingMode) => {
    if (m === mode) return;
    if (m === "live" && !confirm("Turn sending LIVE? Running campaigns will send real emails to leads.")) return;
    setBusy("mode");
    try { const r = await emApi("settings/sending", { method: "PUT", body: { mode: m } }); toast(r.message ?? "Saved."); await reload(); }
    catch (e) { toast(e instanceof Error ? e.message : "Could not change the switch."); }
    finally { setBusy(""); }
  };
  const run = async () => {
    setBusy("run");
    try { const r = await emApi("engine/run", { body: {} }); toast(r.message ?? "Done."); await reload(); }
    catch (e) { toast(e instanceof Error ? e.message : "The engine run failed."); }
    finally { setBusy(""); }
  };
  return <div className="sample" style={{ flex: "none", whiteSpace: "normal", display: "block" }}>
    Master send switch:
    <span className="em-switch">{(["off", "test", "live"] as SendingMode[]).map((m) => <button key={m} type="button" disabled={!state.canManageAccounts || !!busy}
      className={`${m === mode ? "on" : ""} ${m}`} onClick={() => void set(m)}>{m === "off" ? "Off" : m === "test" ? "Test" : "Live"}</button>)}</span>
    {MODE_TEXT[mode]}
    {!state.appUrlSet && <> APP_URL is not set on the server, so templates cannot use {"{{unsubscribe_link}}"}.</>}
    {state.canManageAccounts && mode !== "off" && <button type="button" className="btn sm" style={{ marginLeft: 8 }} disabled={!!busy} onClick={() => void run()}>
      <Icon n="play" s="s" /> {busy === "run" ? "Running…" : "Run engine now"}</button>}
  </div>;
}
