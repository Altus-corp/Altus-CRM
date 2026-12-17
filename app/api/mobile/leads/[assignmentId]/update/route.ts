import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { resolveOwnedAssignment } from "@/app/lib/crm2/mobileLeads";
import { updateLeadDetails, updateLeadStageInline } from "@/app/dashboard/leads/actions";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

const MAX_FIELDS = 10;
const MAX_LENGTH = 5000;

/** Edit a lead from the mobile app: { stage: "<stage name>" } or { values: [{ key, value }] }.
 * Saving goes through the same actions as the web, so validation and the activity log are the same. */
export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  const { assignmentId } = await context.params;
  const owned = await resolveOwnedAssignment(user, assignmentId);
  if (!owned) return mobileError("This lead is not available.", 404);

  let body: { stage?: unknown; values?: unknown } | null;
  try { body = await request.json(); } catch { return mobileError("Invalid request body."); }

  const form = new FormData();
  form.set("leadId", owned.leadId);
  form.set("assignmentId", assignmentId);

  try {
    if (typeof body?.stage === "string") {
      const db = createAdminClient();
      const { data: assignment } = await db.from("lead_product_assignments").select("product_id").eq("id", assignmentId).maybeSingle();
      const { data: stages } = assignment?.product_id
        ? await db.from("lead_stages").select("id").eq("product_id", assignment.product_id).eq("name", body.stage).eq("is_active", true).limit(1)
        : { data: null };
      if (!stages?.length) return mobileError("Choose a stage for this lead's product.");
      form.set("stageId", String(stages[0].id));
      await updateLeadStageInline(form, user);
      return mobileJson({ message: "Stage updated." });
    }

    const values: unknown[] = Array.isArray(body?.values) ? body.values : [];
    const valid = values.every((item) => {
      const field = item as { key?: unknown; value?: unknown } | null;
      return typeof field?.key === "string" && typeof field.value === "string" && field.value.length <= MAX_LENGTH;
    });
    if (!values.length || values.length > MAX_FIELDS || !valid) return mobileError("Nothing valid to update.");
    form.set("values", JSON.stringify(values));
    await updateLeadDetails(form, markVerifiedMobileUser(user));
    return mobileJson({ message: "Lead updated." });
  } catch (e) {
    return mobileError(e instanceof Error ? e.message : "Could not update this lead.", 400);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
