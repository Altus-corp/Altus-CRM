import type { NextRequest } from "next/server";
import { claimUnassignedLeadAssignment, manuallyAssignLeads } from "@/app/dashboard/leads/actions";
import { runAction, text, texts } from "@/app/api/mobile/_lib/run";
import { mobileError } from "@/app/api/mobile/_lib/respond";

const UNASSIGNED_POOL_VALUE = "__unassigned_pool__";
const MAX = 500;
const failure = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

/** Admin, or a sales manager for their own team. { action: "reassign", assignmentIds, assigneeId } moves leads to another
 * sales person, { action: "pool", assignmentIds } returns them to the unassigned pool (admin only), and
 * { action: "assign", assignmentIds, assigneeId } gives unassigned leads to someone. These are the web's own actions, so
 * the checks (a manager only within their team) and the activity log are the same. */
export async function POST(request: NextRequest) {
  return runAction(request, async (user, body) => {
    if (!user.roles.includes("admin") && !user.roles.includes("sales_manager")) return mobileError("Only an admin or a sales manager can do this.", 403);
    const ids = [...new Set(texts(body.assignmentIds))];
    const assigneeId = text(body.assigneeId);
    if (!ids.length || ids.length > MAX) return mobileError(`Choose between 1 and ${MAX} leads.`);

    if (body.action === "reassign" || body.action === "pool") {
      const to = body.action === "pool" ? UNASSIGNED_POOL_VALUE : assigneeId;
      if (!to) return mobileError("Choose a sales person.");
      let done = 0;
      for (let i = 0; i < ids.length; i += 100) {
        const form = new FormData();
        form.set("assigneeId", to);
        ids.slice(i, i + 100).forEach((id) => form.append("assignmentId", id));
        try {
          await manuallyAssignLeads(form, user);
        } catch (e) {
          return { ok: false, message: done ? `${done} done, then: ${failure(e)}` : failure(e) };
        }
        done += Math.min(100, ids.length - i);
      }
      return { ok: true, message: body.action === "pool" ? `Returned ${done} to the unassigned pool.` : `Reassigned ${done}.` };
    }

    if (body.action === "assign") {
      if (!assigneeId) return mobileError("Choose a sales person.");
      let done = 0;
      let last = "";
      for (const id of ids) {
        const form = new FormData();
        form.set("assignmentId", id);
        form.set("assigneeId", assigneeId);
        try {
          await claimUnassignedLeadAssignment(form, user);
          done++;
        } catch (e) {
          last = failure(e);
        }
      }
      if (!done) return { ok: false, message: last || "Unable to assign these leads." };
      return { ok: true, message: done === ids.length ? `Assigned ${done}.` : `Assigned ${done} of ${ids.length}. ${last}` };
    }

    return mobileError("Unknown action.");
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
