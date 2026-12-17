import type { NextRequest } from "next/server";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { v2LeadProductAssignments, v2SelectLeadProducts } from "@/app/crm/actions";
import { readLead, runLeadAction, texts } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

type Context = { params: Promise<{ assignmentId: string }> };

/** The lead's products, whoever works on them, and the ones that can be added. */
export async function GET(request: NextRequest, context: Context) {
  return readLead(request, context, async (user, { leadId }) => {
    const [items, all] = await Promise.all([
      v2LeadProductAssignments(leadId, user),
      createAdminClient().from("lead_products").select("id, code").eq("is_active", true).not("code", "in", "(AMBASSADOR,UNCATEGORIZED)").order("code"),
    ]);
    if (all.error) return mobileError("Unable to load the products.", 500);
    return mobileJson({
      current: items.map(({ id, productId, code, stage, resolution, canRemove, isAmbassador }) => ({ assignmentId: id, productId, code, stage, resolution, canRemove, isAmbassador })),
      available: all.data ?? [],
    });
  });
}

/** Save the whole choice: { expected, selected } product ids. `expected` is what the person saw, so that a change made elsewhere isn't overwritten. */
export async function POST(request: NextRequest, context: Context) {
  return runLeadAction(request, context, (user, { leadId, assignmentId }, body) => v2SelectLeadProducts(leadId, assignmentId, texts(body.expected), texts(body.selected), user));
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
