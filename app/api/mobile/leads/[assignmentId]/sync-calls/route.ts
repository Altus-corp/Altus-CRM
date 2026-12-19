import type { NextRequest } from "next/server";
import { syncLeadCallTranscripts } from "@/app/dashboard/leads/actions";
import { runLeadAction } from "@/app/api/mobile/_lib/run";

/** The web's "Sync calls": refresh this lead's calls and transcripts from Altus Contacts. */
export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  return runLeadAction(request, context, (user, { leadId, assignmentId }) => {
    const form = new FormData();
    form.set("leadId", leadId);
    form.set("assignmentId", assignmentId);
    return syncLeadCallTranscripts(form, user);
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
