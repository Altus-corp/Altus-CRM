"use client";
// Email Marketing — module shell under Marketing (own email_* tables, own /api/email endpoints, own
// stylesheet). Lazy-loaded from components/crm2/pages.tsx exactly like WhatsAppApp, so users who never
// open it download none of it. Ready: Accounts, Templates (Product / Marketing), Campaigns (build + dry run).
// Dashboard and Suppression arrive in Phase 5; real sending in Phase 4.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { EmailSection } from "@/app/lib/email/config";
import { EMPTY_STATE, type EmailState } from "@/app/lib/email/types";
import { Icon } from "../ui";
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
    {state && s.installed && <div className="sample" style={{ flex: "none", whiteSpace: "normal", display: "block" }}>
      Master send switch: <b>{s.sendingEnabled ? "ON" : "OFF"}</b>{s.sendingEnabled ? "" : " — no campaign email can be sent. Only “Send test to me” works."}
    </div>}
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
