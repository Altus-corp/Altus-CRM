import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { resolveOwnedAssignment } from "@/app/lib/crm2/mobileLeads";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { createLeadNote, updateLeadNote } from "@/app/dashboard/leads/actions";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  const { assignmentId } = await context.params;
  const owned = await resolveOwnedAssignment(user, assignmentId);
  if (!owned) return mobileError("This lead is not available.", 404);

  let body: { note?: unknown; activityId?: unknown };
  try { body = await request.json(); } catch { return mobileError("Invalid request body."); }
  const note = String(body.note ?? "").trim();
  if (!note) return mobileError("Write a note first.");

  // { activityId, note } edits that note instead: the web's updateLeadNote (only notes, up to 2,000 characters).
  if (typeof body.activityId === "string" && body.activityId) {
    const edit = new FormData();
    edit.set("leadId", owned.leadId);
    edit.set("assignmentId", assignmentId);
    edit.set("activityId", body.activityId);
    edit.set("note", note);
    try {
      const result = await updateLeadNote(edit, markVerifiedMobileUser(user));
      return result.ok ? mobileJson({ message: result.message }) : mobileError(result.message);
    } catch (e) {
      return mobileError(e instanceof Error ? e.message : "Could not update the note.", 400);
    }
  }

  const form = new FormData();
  form.set("leadId", owned.leadId);
  form.set("assignmentId", assignmentId);
  form.set("note", note);

  try {
    await createLeadNote(form, user);
    return mobileJson({ message: "Note saved." });
  } catch (e) {
    return mobileError(e instanceof Error ? e.message : "Could not save the note.", 400);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
