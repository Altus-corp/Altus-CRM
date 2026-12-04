import "server-only";

import { createAdminClient } from "@/app/lib/supabase/admin";

export async function notifyLeadAssignment({
  userId,
  count,
  source,
}: {
  userId: string;
  count: number;
  source: "manual" | "round_robin";
}) {
  if (!userId || count < 1) return;
  const description =
    source === "round_robin"
      ? "Round robin assigned new leads to you."
      : "An admin assigned new leads to you.";
  const { error } = await createAdminClient()
    .from("crm_notifications")
    .insert({
      user_id: userId,
      notification_type: "lead_assigned",
      title: `${count} lead${count === 1 ? "" : "s"} assigned`,
      body: description,
      href: "/dashboard/leads?view=focused",
      metadata: { count, source },
    });

  // Assignment must still succeed until the notification migration is deployed.
  if (error && error.code !== "42P01" && error.code !== "PGRST205")
    throw new Error(error.message);
}

export async function notifyFreshFormLead({
  userId,
  leadName,
  productCode,
  stageName,
  assignmentId,
}: {
  userId: string;
  leadName: string;
  productCode: string;
  stageName: string;
  assignmentId: string;
}) {
  if (!userId) return;
  const { error } = await createAdminClient()
    .from("crm_notifications")
    .insert({
      user_id: userId,
      notification_type: "fresh_form_lead",
      title: `New ${productCode} lead received`,
      body: `${leadName || "A lead"} has registered and is now in ${stageName}.`,
      href: "/dashboard/leads?view=focused",
      metadata: {
        assignment_id: assignmentId,
        product_code: productCode,
        stage_name: stageName,
        lead_name: leadName,
      },
    });
  if (error && error.code !== "42P01" && error.code !== "PGRST205")
    throw new Error(error.message);
}

export async function notifyPaidPreStageLead({
  userId,
  leadName,
  productCode,
  stageName,
  assignmentId,
}: {
  userId: string;
  leadName: string;
  productCode: string;
  stageName: string;
  assignmentId: string;
}) {
  if (!userId || !/^pre\s*(pso|bsso)$/i.test(stageName.trim())) return;
  const { error } = await createAdminClient()
    .from("crm_notifications")
    .insert({
      user_id: userId,
      notification_type: "pre_paid_lead",
      title: `New ${productCode} paid lead assigned`,
      body: `${leadName || "A lead"} is assigned to you at ${stageName}.`,
      href: "/dashboard/leads?view=focused",
      metadata: {
        assignment_id: assignmentId,
        product_code: productCode,
        stage_name: stageName,
        lead_name: leadName,
      },
    });
  if (error && error.code !== "42P01" && error.code !== "PGRST205")
    throw new Error(error.message);
}

export async function notifyActivityHistoryRequested({
  adminUserIds,
  leadId,
  leadName,
  requestedByName,
}: {
  adminUserIds: string[];
  leadId: string;
  leadName: string;
  requestedByName: string;
}) {
  const ids = [...new Set(adminUserIds)].filter(Boolean);
  if (!ids.length) return;
  const { error } = await createAdminClient()
    .from("crm_notifications")
    .insert(
      ids.map((userId) => ({
        user_id: userId,
        notification_type: "activity_history_requested",
        title: "Activity history requested",
        body: `${requestedByName} asked to see earlier activity on ${leadName || "a transferred lead"}.`,
        href: "/dashboard/leads",
        metadata: { lead_id: leadId, requested_by_name: requestedByName },
      })),
    );
  if (error && error.code !== "42P01" && error.code !== "PGRST205")
    throw new Error(error.message);
}

export async function notifyActivityHistoryGranted({
  userId,
  leadId,
  leadName,
  accessLevel,
}: {
  userId: string;
  leadId: string;
  leadName: string;
  accessLevel: "full" | "range";
}) {
  if (!userId) return;
  const { error } = await createAdminClient()
    .from("crm_notifications")
    .insert({
      user_id: userId,
      notification_type: "activity_history_granted",
      title: "Activity history access granted",
      body: accessLevel === "full"
        ? `You can now see the full earlier activity history on ${leadName || "a lead"}.`
        : `You can now see earlier activity on ${leadName || "a lead"} for the date range an admin chose.`,
      href: "/crm",
      metadata: { lead_id: leadId, access_level: accessLevel },
    });
  if (error && error.code !== "42P01" && error.code !== "PGRST205")
    throw new Error(error.message);
}

export async function notifyLeadMovedToAmbassador({
  userId,
  leadName,
}: {
  userId: string;
  leadName: string;
}) {
  if (!userId) return;
  const { error } = await createAdminClient()
    .from("crm_notifications")
    .insert({
      user_id: userId,
      notification_type: "lead_moved_to_ambassador",
      title: "Lead moved to Ambassador",
      body: `${leadName || "A lead"} is now managed in the Ambassador workspace.`,
      href: "/dashboard/my-ambassador",
      metadata: { lead_name: leadName },
    });

  // The Ambassador move remains valid even before the notifications migration
  // has been deployed in a new environment.
  if (error && error.code !== "42P01" && error.code !== "PGRST205")
    throw new Error(error.message);
}

export async function notifyMeetingRecordingUploaded({
  userId,
  leadName,
  leadId,
  source,
}: {
  userId: string;
  leadName: string;
  leadId: string;
  source: "zoom" | "google_meet";
}) {
  if (!userId) return;
  const platform = source === "zoom" ? "Zoom" : "Google Meet";
  const { error } = await createAdminClient()
    .from("crm_notifications")
    .insert({
      user_id: userId,
      notification_type: "meeting_recording_uploaded",
      title: "Recording uploaded successfully",
      body: `${leadName || "The client"}'s ${platform} meeting recording has been uploaded successfully.`,
      href: "/dashboard/leads?view=focused",
      metadata: { lead_id: leadId, lead_name: leadName, source },
    });

  // The recording stays saved even before the notifications migration has
  // been deployed in a new environment.
  if (error && error.code !== "42P01" && error.code !== "PGRST205")
    throw new Error(error.message);
}
