import type { NextRequest } from "next/server";
import { v2ChangeLeadType } from "@/app/crm/actions";
import { runLeadAction, text } from "@/app/api/mobile/_lib/run";

/** Lead Type (admin only — v2ChangeLeadType checks): { leadType: reference_leads | qualified_leads | database_leads | leads }. */
export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  return runLeadAction(request, context, (user, { leadId }, body) => v2ChangeLeadType(leadId, text(body.leadType), user));
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
