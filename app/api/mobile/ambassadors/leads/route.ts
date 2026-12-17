import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { isAmbassadorWorkspace } from "@/app/lib/roles";
import { loadWorkspace } from "@/app/lib/crm2/workspace";
import { personName } from "@/app/lib/crm2/metrics";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

export const maxDuration = 60;

/** Ambassador Leads exactly as on the web: the person's own, and their ambassadors' leads that other people work on. */
export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  if (isAmbassadorWorkspace(user.roles)) return mobileError("This list is for the sales team.", 403);
  try {
    const ws = await loadWorkspace(user);
    const seen = new Set<string>();
    const rows = [...ws.rows.filter((r) => r.ambassador), ...ws.ambassadorManagedRows].filter((r) => !seen.has(r.id) && seen.add(r.id));
    return mobileJson({
      leads: rows.map((r) => ({
        assignmentId: r.id, leadId: r.leadId, name: r.name, company: r.company, phone: r.phone, email: r.email, product: r.product, isAmbassador: false,
        stage: r.stage || null, resolution: r.resolution, assignedToId: r.owner, assignedToName: r.owner ? personName(ws, r.owner) : null, ambassadorName: r.ambassador ? personName(ws, r.ambassador) : null,
      })),
    });
  } catch {
    return mobileError("Unable to load the ambassador leads.", 500);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
