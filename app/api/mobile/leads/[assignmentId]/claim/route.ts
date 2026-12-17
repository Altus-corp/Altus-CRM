import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { claimUnassignedLeadAssignment } from "@/app/dashboard/leads/actions";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

/** Take a lead nobody has yet. Same action as the web's "Assign to me", so the checks, log and notification are the same. */
export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  const { assignmentId } = await context.params;
  const form = new FormData();
  form.set("assignmentId", assignmentId);
  try {
    const result = await claimUnassignedLeadAssignment(form, markVerifiedMobileUser(user));
    return mobileJson({ message: result.message });
  } catch (e) {
    return mobileError(e instanceof Error ? e.message : "Unable to assign this lead.");
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
