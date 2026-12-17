import "server-only";
import nodemailer from "nodemailer";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { REPORT_METRICS, type ReportingSetup } from "@/app/lib/reporting-setup-shared";
import { REPORT_GROUPS } from "@/app/lib/crm2/config";

export { REPORT_METRICS, type ReportingSetup } from "@/app/lib/reporting-setup-shared";

export async function getReportingSetup(): Promise<ReportingSetup> {
  const admin = createAdminClient();
  const { data } = await admin.from("reporting_setup").select("enabled, send_time, roles, metrics, recipient_emails").eq("id", 1).maybeSingle();
  return {
    enabled: !!data?.enabled,
    sendTime: data?.send_time ?? "18:00:00",
    roles: data?.roles ?? ["sales_executive", "sales_manager"],
    metrics: data?.metrics ?? ["calls", "proposals", "meetings", "resolutions"],
    recipientEmails: data?.recipient_emails ?? [],
  };
}

export async function saveReportingSetup(input: ReportingSetup, userId: string): Promise<{ ok: boolean; message: string }> {
  if (!/^\d{2}:\d{2}$/.test(input.sendTime)) return { ok: false, message: "Choose a valid send time." };
  const roles = input.roles.filter((r) => ["sales_executive", "sales_manager", "consultant"].includes(r));
  const metrics = input.metrics.filter((m) => REPORT_METRICS.some((r) => r.key === m));
  const recipientEmails = input.recipientEmails.map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (input.enabled && !recipientEmails.length) return { ok: false, message: "Add at least one recipient email before turning this on." };
  if (recipientEmails.some((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))) return { ok: false, message: "One of the recipient emails is invalid." };
  const admin = createAdminClient();
  const { error } = await admin.from("reporting_setup").upsert({
    id: 1, enabled: input.enabled, send_time: input.sendTime + ":00", roles, metrics, recipient_emails: recipientEmails,
    updated_at: new Date().toISOString(), updated_by: userId,
  });
  return error ? { ok: false, message: error.message } : { ok: true, message: "Reporting setup saved." };
}

const indiaToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const dayBounds = (dateStr: string) => {
  // IST is UTC+5:30 with no DST — a fixed offset is safe here.
  const start = new Date(`${dateStr}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { startIso: start.toISOString(), endIso: end.toISOString() };
};

type PersonRow = { id: string; name: string };
/** Builds today's activity report for the configured roles/metrics — raw Supabase queries (not the client
 * Workspace metrics module, which only ever loads data already scoped to one logged-in viewer) so it can
 * cover every selected rep in one system-level run. */
export async function buildDailyReportHtml(roles: string[], metrics: string[]): Promise<{ subject: string; html: string; text: string }> {
  const admin = createAdminClient();
  const today = indiaToday();
  const { startIso, endIso } = dayBounds(today);
  const dateLabel = new Date(`${today}T00:00:00+05:30`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

  const { data: roleRows } = await admin.from("user_roles").select("user_id, role").in("role", roles.length ? roles : ["sales_executive", "sales_manager"]);
  const repIds = [...new Set((roleRows ?? []).map((r) => r.user_id))];
  const { data: profiles } = repIds.length ? await admin.from("profiles").select("id, first_name, last_name, full_name").in("id", repIds).eq("is_suspended", false) : { data: [] };
  const people: PersonRow[] = (profiles ?? []).map((p) => ({ id: p.id, name: [p.first_name, p.last_name].filter(Boolean).join(" ") || p.full_name || "User" }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const peopleIds = people.map((p) => p.id);

  const sections: { title: string; headerLabel?: string; rows: { name: string; value: number; extra?: string }[]; total: number }[] = [];

  if (metrics.includes("calls") && peopleIds.length) {
    const { data } = await admin.from("lead_call_log").select("user_id, is_connected").in("user_id", peopleIds).gte("called_at", startIso).lt("called_at", endIso);
    const byUser = new Map<string, [number, number]>();
    (data ?? []).forEach((c) => { const k = byUser.get(c.user_id) ?? [0, 0]; k[0]++; if (c.is_connected) k[1]++; byUser.set(c.user_id, k); });
    const rows = people.map((p) => { const [calls, connected] = byUser.get(p.id) ?? [0, 0]; return { name: p.name, value: calls, extra: `${connected} connected` }; });
    sections.push({ title: "Calls made today", rows, total: rows.reduce((s, r) => s + r.value, 0) });
  }
  if (metrics.includes("proposals") && peopleIds.length) {
    const { data } = await admin.from("lead_activities").select("created_by").eq("activity_type", "proposal_sent").in("created_by", peopleIds).gte("created_at", startIso).lt("created_at", endIso);
    const byUser = new Map<string, number>();
    (data ?? []).forEach((a) => byUser.set(a.created_by, (byUser.get(a.created_by) ?? 0) + 1));
    const rows = people.map((p) => ({ name: p.name, value: byUser.get(p.id) ?? 0 }));
    sections.push({ title: "Proposals sent today", rows, total: rows.reduce((s, r) => s + r.value, 0) });
  }
  if (metrics.includes("meetings") && peopleIds.length) {
    const [zoom, meet] = await Promise.all([
      admin.from("lead_zoom_meetings").select("host_user_id").in("host_user_id", peopleIds).gte("created_at", startIso).lt("created_at", endIso),
      admin.from("lead_google_meetings").select("host_user_id").in("host_user_id", peopleIds).gte("created_at", startIso).lt("created_at", endIso),
    ]);
    const byUser = new Map<string, number>();
    [...(zoom.data ?? []), ...(meet.data ?? [])].forEach((m) => byUser.set(m.host_user_id, (byUser.get(m.host_user_id) ?? 0) + 1));
    const rows = people.map((p) => ({ name: p.name, value: byUser.get(p.id) ?? 0 }));
    sections.push({ title: "Meetings scheduled today", rows, total: rows.reduce((s, r) => s + r.value, 0) });
  }
  if (metrics.includes("resolutions")) {
    // Same rows as the Reports dashboard's "Report Cards" (REPORT_GROUPS): each lead whose most recent call
    // today left it on a resolution in that group — i.e. the dashboard's single-day column for today, not a
    // per-person count. (Not scoped to `peopleIds`/`roles` — the dashboard itself isn't either.) "Most recent
    // call" there counts BOTH the raw synced telephony log (lead_call_log) AND a manually logged call
    // (lead_activities activity_type "call", e.g. from the mobile app) — so this must check both too.
    const [{ data: callLogToday }, { data: callActivitiesToday }] = await Promise.all([
      admin.from("lead_call_log").select("lead_product_assignment_id").not("lead_product_assignment_id", "is", null).gte("called_at", startIso).lt("called_at", endIso),
      admin.from("lead_activities").select("lead_product_assignment_id").eq("activity_type", "call").not("lead_product_assignment_id", "is", null).gte("created_at", startIso).lt("created_at", endIso),
    ]);
    const assignmentIds = [...new Set([...(callLogToday ?? []), ...(callActivitiesToday ?? [])].map((c) => c.lead_product_assignment_id).filter((id): id is string => Boolean(id)))];
    const { data: assignments } = assignmentIds.length
      ? await admin.from("lead_product_assignments").select("latest_resolution_id").in("id", assignmentIds).eq("is_active", true)
      : { data: [] as { latest_resolution_id: string | null }[] };
    const resolutionIds = [...new Set((assignments ?? []).map((a) => a.latest_resolution_id).filter((id): id is string => Boolean(id)))];
    const { data: resolutionRows } = resolutionIds.length
      ? await admin.from("lead_resolutions").select("id, name").in("id", resolutionIds)
      : { data: [] as { id: string; name: string }[] };
    const nameById = new Map((resolutionRows ?? []).map((r) => [r.id, r.name]));
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const groupLabelByNorm = new Map(REPORT_GROUPS.flatMap((g) => g.resolutions.map((r) => [norm(r), g.label] as const)));
    const counts = new Map(REPORT_GROUPS.map((g) => [g.label, 0]));
    for (const a of assignments ?? []) {
      const name = a.latest_resolution_id ? nameById.get(a.latest_resolution_id) : null;
      const label = name ? groupLabelByNorm.get(norm(name)) : undefined;
      if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    const rows = REPORT_GROUPS.map((g) => ({ name: g.label, value: counts.get(g.label) ?? 0 }));
    sections.push({ title: `Resolution report cards — ${dateLabel}`, headerLabel: "Report card", rows, total: rows.reduce((s, r) => s + r.value, 0) });
  }

  const subject = `Altus CRM — Daily Activity Report · ${dateLabel}`;
  const tableHtml = (s: (typeof sections)[number]) => `
    <h3 style="margin:18px 0 6px;font-size:15px;">${s.title} <span style="color:#6b7280;font-weight:400;">(total: ${s.total})</span></h3>
    <table style="width:100%;border-collapse:collapse;font-size:13px;">
      <thead><tr style="text-align:left;border-bottom:1px solid #e5e7eb;"><th style="padding:4px 8px;">${s.headerLabel ?? "Person"}</th><th style="padding:4px 8px;">Count</th></tr></thead>
      <tbody>${s.rows.map((r) => `<tr style="border-bottom:1px solid #f3f4f6;"><td style="padding:4px 8px;">${r.name}</td><td style="padding:4px 8px;">${r.value}${r.extra ? ` <span style="color:#6b7280;">(${r.extra})</span>` : ""}</td></tr>`).join("")}</tbody>
    </table>`;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;color:#141414;">
    <h2 style="margin:0 0 4px;">Daily Activity Report</h2>
    <p style="color:#6b7280;margin:0 0 10px;">${dateLabel} · ${people.length} team member${people.length === 1 ? "" : "s"}</p>
    ${sections.length ? sections.map(tableHtml).join("") : "<p>No metrics selected.</p>"}
  </div>`;
  const text = [`Daily Activity Report — ${dateLabel}`, "", ...sections.flatMap((s) => [`${s.title} (team total: ${s.total})`, ...s.rows.map((r) => `  ${r.name}: ${r.value}${r.extra ? ` (${r.extra})` : ""}`), ""])].join("\n");
  return { subject, html, text };
}

function getSystemSmtp() {
  const host = process.env.SMTP_HOST, port = Number(process.env.SMTP_PORT ?? "587"), user = process.env.SMTP_USER, pass = process.env.SMTP_PASS, from = process.env.SMTP_FROM;
  if (!host || !user || !pass || !from) throw new Error("SMTP is not configured.");
  return { host, port, user, pass, from };
}

/** Returns true once actually sent via Resend, false only when no Resend key is configured at all — if the
 * key exists but the request itself fails, this throws instead of silently falling back to SMTP, same rule
 * app/lib/email.ts already uses for the password-reset OTP email. */
async function sendReportEmailViaResend(to: string[], report: { subject: string; html: string; text: string }): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return false;
  const from = process.env.RESEND_FROM ?? process.env.SMTP_FROM;
  if (!from) throw new Error("RESEND_FROM is not configured.");
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from, to, subject: report.subject, html: report.html, text: report.text }),
  });
  if (!response.ok) {
    const details = await response.text().catch(() => "");
    throw new Error(`Resend report delivery failed (${response.status}): ${details || response.statusText}`);
  }
  return true;
}

export async function sendReportEmail(to: string[], report: { subject: string; html: string; text: string }) {
  if (await sendReportEmailViaResend(to, report)) return;
  const smtp = getSystemSmtp();
  const transporter = nodemailer.createTransport({ host: smtp.host, port: smtp.port, secure: smtp.port === 465, auth: { user: smtp.user, pass: smtp.pass } });
  await transporter.sendMail({ from: smtp.from, to, subject: report.subject, text: report.text, html: report.html });
}
