import type { NextRequest } from "next/server";
import { v2AddChannelPartners, v2AddProduct } from "@/app/crm/actions";
import { runAction, text, texts } from "@/app/api/mobile/_lib/run";
import { mobileError } from "@/app/api/mobile/_lib/respond";

/**
 * Admin bulk "Add value" on many leads (the web's leads table, components/crm2/leads.tsx):
 * { action: "product", targets: [{ leadId, assignmentId }], productId } — add a product, keeping their existing ones.
 * { action: "partners", targets, ambassadorIds } — link Ambassadors without dropping the ones already linked.
 * Each lead still goes through the web's own per-lead checks.
 */
export async function POST(request: NextRequest) {
  return runAction(request, async (user, body) => {
    if (!user.roles.includes("admin")) return mobileError("Only an admin can do this.", 403);
    const targets = (Array.isArray(body.targets) ? body.targets : [])
      .map((t) => (t && typeof t === "object" ? { leadId: text((t as Record<string, unknown>).leadId), assignmentId: text((t as Record<string, unknown>).assignmentId) } : null))
      .filter((t): t is { leadId: string; assignmentId: string } => !!t && !!t.leadId && !!t.assignmentId);
    if (!targets.length) return mobileError("Nothing selected.");
    if (targets.length > 500) return mobileError("Choose up to 500 leads at a time.");
    if (body.action === "product") return v2AddProduct(targets, text(body.productId), user);
    if (body.action === "partners") return v2AddChannelPartners(targets, texts(body.ambassadorIds), user);
    return mobileError("Unknown bulk action.");
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
