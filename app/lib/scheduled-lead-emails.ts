import "server-only";
// Scheduled emails from the CRM's New email window (table public.lead_scheduled_emails). The scheduled run
// (/api/cron/scheduled-emails) calls sendDueScheduledLeadEmails: each due email goes out from the mailbox of the
// person who scheduled it (their My email · SMTP), exactly as if they had pressed Send then, and is logged on the
// lead as an Email activity. A cancelled email is never sent; a failed one keeps its error.
import { createAdminClient } from "@/app/lib/supabase/admin";
import { sendEmailWithUserSmtp } from "@/app/lib/smtp-settings";

type Row = { id: string; lead_id: string; assignment_id: string; user_id: string; to_emails: string[]; cc_emails: string[]; bcc_emails: string[]; subject: string; body_text: string; body_html: string | null; template_key: string | null; attachments: { url: string; name: string }[] };

export async function sendDueScheduledLeadEmails(limit = 25) {
  const db = createAdminClient();
  const { data: due, error } = await db.from("lead_scheduled_emails").select("id").eq("status", "scheduled").lte("send_at", new Date().toISOString()).order("send_at").limit(limit);
  if (error) return { ok: false, message: error.message, sent: 0, failed: 0 };
  let sent = 0, failed = 0;
  for (const { id } of due ?? []) {
    // Claim it first, so two runs at once never send the same email twice.
    const { data: claimed } = await db.from("lead_scheduled_emails").update({ status: "sending" }).eq("id", id).eq("status", "scheduled").select("*").maybeSingle();
    const row = claimed as Row | null; if (!row) continue;
    try {
      await sendEmailWithUserSmtp(row.user_id, { to: row.to_emails, cc: row.cc_emails, bcc: row.bcc_emails, subject: row.subject, text: row.body_text, html: row.body_html ?? undefined,
        attachments: (row.attachments ?? []).map((a) => ({ filename: a.name, path: a.url })) });
      await db.from("lead_scheduled_emails").update({ status: "sent", sent_at: new Date().toISOString(), error: null }).eq("id", id);
      const recipients = [`To: ${row.to_emails.join(", ")}`, row.cc_emails.length ? `Cc: ${row.cc_emails.join(", ")}` : "", row.bcc_emails.length ? `Bcc: ${row.bcc_emails.join(", ")}` : ""].filter(Boolean).join(" · ");
      await db.from("lead_activities").insert({
        lead_id: row.lead_id, lead_product_assignment_id: row.assignment_id, activity_type: "email",
        note: `Scheduled email sent — ${row.subject} (${recipients})`,
        metadata: { channel: "email", direction: "sent", scheduled: true, to: row.to_emails, cc: row.cc_emails, bcc: row.bcc_emails, subject: row.subject, body: row.body_text.slice(0, 5000), template_key: row.template_key },
        created_by: row.user_id,
      });
      sent++;
    } catch (e) {
      await db.from("lead_scheduled_emails").update({ status: "failed", error: e instanceof Error ? e.message.slice(0, 300) : "Send failed" }).eq("id", id);
      failed++;
    }
  }
  return { ok: true, sent, failed, message: `${sent} sent, ${failed} failed.` };
}
