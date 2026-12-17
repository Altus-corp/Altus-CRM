import type { NextRequest } from "next/server";
import { createLeadProposal, logLeadProposalWhatsAppShare, sendLeadProposalEmail } from "@/app/dashboard/leads/actions";
import { formOf, runLeadAction, text, texts, type Body } from "@/app/api/mobile/_lib/run";
import { mobileError } from "@/app/api/mobile/_lib/respond";

export const maxDuration = 60;

/** Upload a proposal, email an approved one, or note that it was shared on WhatsApp. Approving stays with the admins, on the web. */
export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  return runLeadAction(request, context, async (user, ids, body) => {
    if (body.action === "create") {
      const file = (body.file ?? {}) as Body;
      return createLeadProposal(formOf(body, ["details"], { ...ids, fileUrl: text(file.url), fileName: text(file.name), fileMime: text(file.mime), fileSize: String(Number(file.size) || 0) }), user);
    }
    if (body.action === "email") {
      const form = formOf(body, ["proposalId", "subject", "body"], { ...ids, extraAttachments: JSON.stringify(Array.isArray(body.files) ? body.files : []) });
      for (const key of ["to", "cc", "bcc"]) texts(body[key]).forEach((address) => form.append(key, address));
      return sendLeadProposalEmail(form, user);
    }
    if (body.action === "whatsapp") return logLeadProposalWhatsAppShare(formOf(body, ["proposalId", "contactLabel"], ids), user);
    return mobileError("Unknown proposal action.");
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
