"use client";
// Email Marketing — module shell under Marketing (own email_* tables, own stylesheet). Lazy-loaded from
// components/crm2/pages.tsx exactly like WhatsAppApp, so users who never open it download none of it.
// Phase 1: shell only. Screens (accounts, templates, campaigns, sending, reports) arrive in later phases.
import type { EmailSection } from "@/app/lib/email/config";
import { Icon } from "../ui";
import "./email.css";

const SECTION_TITLES: Record<EmailSection, { label: string; icon: string; sub: string }> = {
  dashboard: { label: "Dashboard", icon: "dash", sub: "Sent, delivered, opens, clicks, replies, bounces" },
  campaigns: { label: "Campaigns", icon: "megaphone", sub: "Audience from CRM leads and batches, workflow and auto rules" },
  templates: { label: "Templates", icon: "note", sub: "Email templates per product and role" },
  accounts: { label: "Email Accounts", icon: "key", sub: "Gmail sending mailboxes, daily caps and send windows" },
  suppression: { label: "Suppression", icon: "ban", sub: "Bounced, unsubscribed and do-not-email addresses" },
};

export function EmailApp({ section }: { section: EmailSection; onGo: (s: EmailSection) => void }) {
  const t = SECTION_TITLES[section] ?? SECTION_TITLES.dashboard;
  return <div className="card grow">
    <div className="card-h">
      <span className="hi em-hi"><Icon n={t.icon} /></span>
      <h3>{t.label}</h3>
      <span className="sub">{t.sub}</span>
    </div>
    <div className="card-b em-body">
      <div className="empty em-soon">
        <Icon n="mail" />
        <b>Email Marketing is being set up</b>
        <span>This screen arrives in a later phase. Nothing is sent from here yet.</span>
      </div>
    </div>
  </div>;
}
