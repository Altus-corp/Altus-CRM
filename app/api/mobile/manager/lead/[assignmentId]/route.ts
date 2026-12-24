import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { resolveOwnedAssignment } from "@/app/lib/crm2/mobileLeads";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

// A Sales Manager opening one of their team's leads: the activity, meetings, proposals, call summaries and photo the
// app reads for its own leads directly (altus-crm-mobile/src/lib/lead-detail.ts), which row-level security keeps
// from a manager for the rest of the team. Same rows, same shape; the lead must be the manager's or their team's.

type Raw = Record<string, unknown>;
type Read = PromiseLike<{ data: unknown; error: unknown }>;
/** null = could not be read, as the app expects. */
async function read(query: Read): Promise<Raw[] | null> {
  const { data, error } = await query;
  return error ? null : ((data ?? []) as Raw[]);
}

export async function GET(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  if (!user.roles.includes("sales_manager")) return mobileError("This is for a sales manager.", 403);
  const { assignmentId } = await context.params;
  const owned = await resolveOwnedAssignment(user, assignmentId);
  if (!owned) return mobileError("This lead is not available.", 404);
  const { leadId } = owned;
  const db = createAdminClient();

  try {
    const [activity, grants, zoom, meet, proposals, summaries, phone] = await Promise.all([
      read(db.from("lead_activities").select("id, activity_type, note, follow_up_at, created_at, metadata, created_by, created_by_name").eq("lead_product_assignment_id", assignmentId).order("created_at", { ascending: false }).limit(50)),
      read(db.from("lead_history_access_grants").select("restricted_before, access_level, range_start, range_end").eq("lead_id", leadId).eq("restricted_user_id", user.userId)),
      read(db.from("lead_zoom_meetings").select("id, topic, agenda, start_time, duration_minutes, join_url, zoom_meeting_id, password, recording_url, transcript_text, transcript_download_url").eq("lead_id", leadId)),
      read(db.from("lead_google_meetings").select("id, topic, description, start_time, duration_minutes, meet_url, recording_url, transcript_url").eq("lead_id", leadId)),
      read(db.from("lead_proposals").select("id, file_url, file_name, details, approved, created_at").eq("lead_id", leadId).eq("lead_product_assignment_id", assignmentId).order("created_at", { ascending: false })),
      read(db.from("lead_call_transcripts").select("id, altus_call_id, transcript_text, summary, key_points, action_items, sentiment, disposition, language, updated_at").eq("lead_id", leadId).order("updated_at", { ascending: false })),
      read(db.from("leads").select("phone_key").eq("id", leadId)),
    ]);
    const phoneKey = phone?.[0]?.phone_key ? String(phone[0].phone_key) : "";
    const photos = phoneKey ? await read(db.from("lead_photos").select("photo_url").eq("phone_key", phoneKey).limit(1)) : [];
    return mobileJson({ activity, grants, zoom, meet, proposals, summaries, photo: photos?.[0]?.photo_url ? String(photos[0].photo_url) : null });
  } catch {
    return mobileError("Unable to load this lead.", 500);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
