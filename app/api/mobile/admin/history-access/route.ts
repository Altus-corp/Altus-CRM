import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { grantLeadHistoryAccess } from "@/app/dashboard/leads/actions";
import { runAction, text } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

/** Admin only. GET ?leadId= lists who asked to see this lead's earlier activity (the same requests the web's
 * Activity tab shows an admin). */
export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  if (!user.roles.includes("admin")) return mobileError("Only an admin can see history requests.", 403);
  const leadId = request.nextUrl.searchParams.get("leadId") ?? "";
  if (!leadId) return mobileError("Choose a lead.");
  const db = createAdminClient();
  const { data: grants, error } = await db
    .from("lead_history_access_grants")
    .select("restricted_user_id, access_level, requested_at")
    .eq("lead_id", leadId)
    .eq("access_level", "requested");
  if (error) return mobileError("Unable to load history requests.", 500);
  const ids = (grants ?? []).map((g) => String(g.restricted_user_id));
  const { data: people } = ids.length ? await db.from("profiles").select("id, first_name, last_name, full_name").in("id", ids) : { data: [] };
  const nameOf = new Map((people ?? []).map((p) => [String(p.id), p.full_name || [p.first_name, p.last_name].filter(Boolean).join(" ") || "A CRM user"]));
  const requests = (grants ?? []).map((g) => ({ userId: String(g.restricted_user_id), name: nameOf.get(String(g.restricted_user_id)) ?? "A CRM user", requestedAt: g.requested_at as string | null }));
  return mobileJson({ requests });
}

/** Admin only. { leadId, restrictedUserId, level: "full" } or { ..., level: "range", rangeStart, rangeEnd }. */
export async function POST(request: NextRequest) {
  return runAction(request, async (user, body) => {
    if (!user.roles.includes("admin")) return mobileError("Only an admin can grant history access.", 403);
    const leadId = text(body.leadId);
    const restrictedUserId = text(body.restrictedUserId);
    if (!leadId || !restrictedUserId) return mobileError("Choose a request.");
    if (body.level === "full") return grantLeadHistoryAccess(leadId, restrictedUserId, { level: "full" }, user);
    if (body.level === "range") return grantLeadHistoryAccess(leadId, restrictedUserId, { level: "range", rangeStart: text(body.rangeStart), rangeEnd: text(body.rangeEnd) }, user);
    return mobileError("Choose full access or a date range.");
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
