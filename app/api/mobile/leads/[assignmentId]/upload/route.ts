import { createHmac, randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { runLeadAction } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

/** Permission to upload one file for this lead straight to the CDN. Same ticket as app/api/lead-attachments/ticket. */
export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  return runLeadAction(request, context, async (_user, { leadId, assignmentId }) => {
    const url = process.env.CDN_UPLOAD_URL;
    const secret = process.env.CDN_UPLOAD_SIGNING_SECRET;
    if (!url || !secret || new URL(url).protocol !== "https:") return mobileError("File uploads are not configured yet.", 503);
    const expires = Math.floor(Date.now() / 1000) + 5 * 60;
    const nonce = randomUUID();
    const signature = createHmac("sha256", secret).update(`${leadId}|${assignmentId}|${nonce}|${expires}`).digest("hex");
    return mobileJson({ url: new URL(url).toString(), fields: { lead_id: leadId, assignment_id: assignmentId, nonce, expires: String(expires), signature } });
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
