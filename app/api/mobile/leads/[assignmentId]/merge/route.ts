import type { NextRequest } from "next/server";
import { mergeLeads, resyncMergedLeadHistory, searchLeadMergeCandidates } from "@/app/dashboard/leads/actions";
import { readLead, runLeadAction, text } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

type Context = { params: Promise<{ assignmentId: string }> };

/** Leads this one can be merged with: ?q= name, phone or email (2+ characters). Same search as the web's Merge window. */
export async function GET(request: NextRequest, context: Context) {
  return readLead(request, context, async (user, { leadId }) =>
    mobileJson({ results: await searchLeadMergeCandidates(leadId, request.nextUrl.searchParams.get("q") ?? "", user) }));
}

/**
 * { action: "merge", otherLeadId, keep: "this" | "other" } — the kept lead stays the primary record, as on the web.
 * { action: "resync" } — combine a merged lead's split history into one timeline.
 * mergeLeads / resyncMergedLeadHistory check that the person may merge both leads.
 */
export async function POST(request: NextRequest, context: Context) {
  return runLeadAction(request, context, async (user, { leadId }, body) => {
    if (body.action === "resync") return resyncMergedLeadHistory(leadId, user);
    if (body.action !== "merge") return mobileError("Unknown merge action.");
    const other = text(body.otherLeadId);
    const keepThis = body.keep !== "other";
    const form = new FormData();
    form.set("primaryLeadId", keepThis ? leadId : other);
    form.set("absorbedLeadId", keepThis ? other : leadId);
    return mergeLeads(form, user);
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
