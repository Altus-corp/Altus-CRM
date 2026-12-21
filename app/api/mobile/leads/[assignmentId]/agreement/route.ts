import type { NextRequest } from "next/server";
import { v2ListSignatories } from "@/app/crm/actions";
import { getAmbassadorAgreementCommission, previewAmbassadorAgreementDigital, uploadAmbassadorAgreementDocument } from "@/app/dashboard/my-ambassador/actions";
import { readLead, runLeadAction, text } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

type Context = { params: Promise<{ assignmentId: string }> };

/** Who can sign as Altus Corp on a Digital agreement, and the commission (Referral Fee %) stored for this Ambassador. */
export async function GET(request: NextRequest, context: Context) {
  return readLead(request, context, async (user, { assignmentId }) => {
    const [signatories, current] = await Promise.all([v2ListSignatories(user), getAmbassadorAgreementCommission(assignmentId, user)]);
    return mobileJson({ signatories, commission: current.ok ? current.commission : "" });
  });
}

/**
 * The web's Agreement upload (components/ambassadors/agreement-doc-upload.tsx):
 * { action: "preview", signatoryId, commission } — generate the Digital agreement PDF for review, with the
 * commission as its Referral Fee %; nothing is saved yet.
 * { action: "save", documentUrl, documentMime, documentSize, commission } — a PDF uploaded through ../upload, or the
 * confirmed preview: marks the agreement Signed, stores the commission and moves the record to Onboarding Ambassador.
 */
export async function POST(request: NextRequest, context: Context) {
  return runLeadAction(request, context, async (user, { assignmentId }, body) => {
    if (body.action === "preview") {
      const result = await previewAmbassadorAgreementDigital(assignmentId, text(body.signatoryId), text(body.commission), user);
      if (!result.ok || !result.documentUrl) return mobileError(result.message);
      return mobileJson({ message: result.message, documentUrl: result.documentUrl, documentMime: result.documentMime ?? "application/pdf", documentSize: result.documentSize ?? 0 });
    }
    if (body.action !== "save") return mobileError("Unknown agreement action.");
    const form = new FormData();
    form.set("assignmentId", assignmentId);
    form.set("documentUrl", text(body.documentUrl));
    form.set("documentMime", text(body.documentMime) || "application/pdf");
    form.set("documentSize", String(Number(body.documentSize) || 0));
    form.set("commission", text(body.commission));
    return uploadAmbassadorAgreementDocument(form, user);
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
