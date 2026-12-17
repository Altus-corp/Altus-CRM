import type { NextRequest } from "next/server";
import { requestLeadHistoryAccess } from "@/app/dashboard/leads/actions";
import { runLeadAction } from "@/app/api/mobile/_lib/run";

/** Ask the admins to show what happened on this lead before it was transferred. */
export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  return runLeadAction(request, context, (user, { leadId }) => requestLeadHistoryAccess(leadId, user));
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
