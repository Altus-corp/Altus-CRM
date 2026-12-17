import { requireUser } from "@/app/lib/auth";
import { createClient } from "@/app/lib/supabase/server";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";

export async function GET(request: Request, context: { params: Promise<{ leadId: string }> }) {
  try {
    const user = await requireUser();
    const { leadId } = await context.params;
    const assignmentId = new URL(request.url).searchParams.get("assignmentId");
    if (!assignmentId) return Response.json({ ok: false, error: "Product assignment is required." }, { status: 400 });
    let supabase = await createClient();
    if (user.roles.includes("sales_manager") && !user.roles.includes("admin")) {
      const admin = createAdminClient();
      const allowedOwnerIds = [user.userId, ...(await getSalesManagerTeamMemberIds(user.userId))];
      const { data: assignment, error: assignmentError } = await admin
        .from("lead_product_assignments")
        .select("id")
        .eq("id", assignmentId)
        .eq("lead_id", leadId)
        .in("assigned_to", allowedOwnerIds)
        .maybeSingle();
      if (assignmentError || !assignment) return Response.json({ ok: false, error: "This lead is not assigned to you or your team." }, { status: 403 });
      supabase = admin;
    }
    let { data, error } = await supabase
      .from("lead_activities")
      .select("id, activity_type, note, follow_up_at, created_at, metadata, created_by, created_by_name, created_by_email, edited_at, edited_by_name")
      .eq("lead_id", leadId)
      .eq("lead_product_assignment_id", assignmentId)
      .order("created_at", { ascending: false })
      .limit(50);
    // The edited_at/edited_by_name columns may not exist yet if the note-editing
    // migration hasn't been run — fall back so activity still loads either way.
    if (error?.code === "42703") {
      const fallback = await supabase
        .from("lead_activities")
        .select("id, activity_type, note, follow_up_at, created_at, metadata, created_by, created_by_name, created_by_email")
        .eq("lead_id", leadId)
        .eq("lead_product_assignment_id", assignmentId)
        .order("created_at", { ascending: false })
        .limit(50);
      data = fallback.data?.map((activity) => ({ ...activity, edited_at: null, edited_by_name: null })) ?? null;
      error = fallback.error;
    }
    if (error) return Response.json({ ok: false, error: error.message }, { status: 400 });
    const actorIds = [...new Set((data ?? []).map((activity) => activity.created_by).filter((id): id is string => Boolean(id)))];
    const { data: profiles } = actorIds.length
      ? await supabase.from("profiles").select("id, first_name, last_name, full_name").in("id", actorIds)
      : { data: [] as { id: string; first_name: string | null; last_name: string | null; full_name: string | null }[] };
    const actors = new Map((profiles ?? []).map((profile) => [profile.id, profile.full_name || [profile.first_name, profile.last_name].filter(Boolean).join(" ") || "CRM user"]));
    const activities = (data ?? []).map((activity) => ({
      ...activity,
      // The snapshot remains available even after the former employee's
      // auth account is deleted and created_by has been set to null.
      actor: activity.created_by_name?.trim()
        || (activity.created_by ? actors.get(activity.created_by) ?? "CRM user" : "Former CRM user"),
    }));

    // When this lead was transferred off a deleted account, its pre-transfer history is hidden
    // from the new owner by default (see lead_history_access_grants, written by deleteUserAccount).
    // Admins always see everything, so they can review and grant access.
    const adminClient = createAdminClient();
    const { data: grants } = await adminClient
      .from("lead_history_access_grants")
      .select("id, restricted_user_id, restricted_before, access_level, range_start, range_end, requested_at")
      .eq("lead_id", leadId);
    const myGrant = (grants ?? []).find((g) => g.restricted_user_id === user.userId);
    const pendingGrant = !user.roles.includes("admin") ? undefined : (grants ?? []).find((g) => g.access_level === "requested");

    let visibleActivities = activities;
    let restriction: Record<string, unknown> | null = null;
    if (myGrant && myGrant.access_level !== "full") {
      const cutoff = new Date(myGrant.restricted_before).getTime();
      const rangeStart = myGrant.range_start ? new Date(myGrant.range_start).getTime() : null;
      const rangeEnd = myGrant.range_end ? new Date(myGrant.range_end).getTime() : null;
      visibleActivities = activities.filter((a) => {
        const at = new Date(a.created_at).getTime();
        if (at >= cutoff) return true; // the new owner's own activity is never hidden
        if (myGrant.access_level === "range" && rangeStart != null && rangeEnd != null) return at >= rangeStart && at <= rangeEnd;
        return false;
      });
      restriction = { scope: "self", status: myGrant.access_level, requestedAt: myGrant.requested_at };
    } else if (pendingGrant) {
      const { data: requester } = await adminClient.from("profiles").select("first_name, last_name, full_name").eq("id", pendingGrant.restricted_user_id).maybeSingle();
      restriction = {
        scope: "admin",
        status: pendingGrant.access_level,
        restrictedUserId: pendingGrant.restricted_user_id,
        restrictedUserName: requester?.full_name || [requester?.first_name, requester?.last_name].filter(Boolean).join(" ") || "A CRM user",
        requestedAt: pendingGrant.requested_at,
      };
    }

    return Response.json({ ok: true, activities: visibleActivities, restriction });
  } catch {
    return Response.json({ ok: false, error: "Unable to load lead activity." }, { status: 401 });
  }
}
