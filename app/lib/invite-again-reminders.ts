import "server-only";

import { createAdminClient } from "@/app/lib/supabase/admin";

/** Scans for "Invite Again" product work whose follow-up date has arrived and raises a
 * crm_notifications popup (type invite_again_follow_up_due) for whoever it's assigned to, once per
 * date — invite_again_reminder_notified_at marks that it's already been raised for the current date,
 * and is reset to null whenever a fresh Invite Again date is saved
 * (app/dashboard/leads/actions.ts's updateLeadResolutionInline). Run on a schedule by an external
 * cron hitting app/api/cron/invite-again-reminders. */
export async function sendDueInviteAgainReminders() {
  const admin = createAdminClient();
  const { data: resolutions, error: resolutionsError } = await admin
    .from("lead_resolutions")
    .select("id")
    .in("name", ["Invite Again", "invite again", "INVITE AGAIN"]);
  if (resolutionsError) return { ok: false, message: resolutionsError.message };
  const resolutionIds = (resolutions ?? []).map((resolution) => resolution.id);
  if (!resolutionIds.length) return { ok: true, message: "No Invite Again resolution configured.", notified: 0 };

  const { data: due, error: dueError } = await admin
    .from("lead_product_assignments")
    .select("id, lead_id, assigned_to, next_follow_up_at, lead:leads(first_name, last_name)")
    .in("latest_resolution_id", resolutionIds)
    .is("invite_again_reminder_notified_at", null)
    .not("assigned_to", "is", null)
    .not("next_follow_up_at", "is", null)
    .lte("next_follow_up_at", new Date().toISOString())
    .limit(500);
  if (dueError)
    return {
      ok: dueError.code === "42703" || dueError.code === "PGRST204",
      message:
        dueError.code === "42703" || dueError.code === "PGRST204"
          ? "Invite Again reminders are not set up yet. Run the latest database migration first."
          : dueError.message,
      notified: 0,
    };
  if (!due?.length) return { ok: true, message: "Nothing due.", notified: 0 };

  let notified = 0;
  for (const assignment of due) {
    const lead = Array.isArray(assignment.lead) ? assignment.lead[0] : assignment.lead;
    const leadName = [lead?.first_name, lead?.last_name].filter(Boolean).join(" ") || "A lead";
    const { error: notificationError } = await admin.from("crm_notifications").insert({
      user_id: assignment.assigned_to,
      notification_type: "invite_again_follow_up_due",
      title: "Invite Again follow-up is due",
      body: `${leadName} is due a follow-up for Invite Again.`,
      href: "/dashboard/leads?view=focused",
      metadata: { lead_id: assignment.lead_id, assignment_id: assignment.id },
    });
    if (notificationError && notificationError.code !== "42P01" && notificationError.code !== "PGRST205")
      continue;
    const { error: markError } = await admin
      .from("lead_product_assignments")
      .update({ invite_again_reminder_notified_at: new Date().toISOString() })
      .eq("id", assignment.id);
    if (markError) continue;
    notified++;
  }
  return { ok: true, message: `Notified ${notified}.`, notified };
}
