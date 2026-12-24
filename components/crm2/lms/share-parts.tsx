"use client";
// Small pieces shared by Demo videos (demo-library.tsx) and My shares (my-shares.tsx).
import { TEMP_TONE, feedbackText, type LeadState, type ShareFeedback } from "@/app/lib/lms/sharing-types";
import type { Ctx } from "../context";
import { Icon, Pill } from "../ui";

const STATE: Record<LeadState, [string, Parameters<typeof Pill>[0]["tone"]] | null> = {
  new: null, progress: null, meeting: ["Meeting", "sky"], won: ["Won", "mint"], lost: ["Not interested", "rose"],
};
export function LeadStatePill({ state }: { state: LeadState }) {
  const s = STATE[state];
  return s ? <Pill tone={s[1]}>{s[0]}</Pill> : null;
}

/** A prospect's feedback from the watch page: Hot / Warm / Cold, and whether he asked for a call. */
export function FeedbackPill({ f }: { f: ShareFeedback }) {
  return <Pill tone={f.temperature ? TEMP_TONE[f.temperature] : "slate"}>{feedbackText(f)}</Pill>;
}

/** Opens a lead in the CRM's lead window when it is in this viewer's workspace, else in the classic view. */
export function openLeadById(ctx: Ctx, leadId: string) {
  const row = ctx.ws.rows.find((r) => r.leadId === leadId);
  if (row) ctx.openLead(row);
  else window.open(`/dashboard/leads?lead=${encodeURIComponent(leadId)}`, "_blank", "noopener");
}

/** Shown until the migration a screen needs (sharing by default) has been run. */
export function NotSetUp({ message, title = "Demo sharing is not set up yet" }: { message?: string; title?: string }) {
  return <div className="card grow"><div className="empty"><Icon n="db" s="l" /><div style={{ marginTop: 8, fontWeight: 700, color: "var(--ink)" }}>{title}</div>
    <div style={{ marginTop: 4 }}>{message ?? "Run supabase/migrations/20261223_lms_sharing.sql in the Supabase SQL Editor, then refresh."}</div></div></div>;
}
