import type { NextRequest } from "next/server";
import { v2SetLeadPhoto } from "@/app/crm/actions";
import { runLeadAction, text } from "@/app/api/mobile/_lib/run";
import { mobileError } from "@/app/api/mobile/_lib/respond";

/** { url } of a photo already uploaded with this lead's upload ticket (../upload). Only our own CDN's addresses are taken. */
export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  return runLeadAction(request, context, (user, { leadId, assignmentId }, body) => {
    const base = process.env.CDN_PUBLIC_BASE_URL?.replace(/\/+$/, "");
    if (!base) return Promise.resolve(mobileError("File uploads are not configured yet.", 503));
    let url: URL;
    try { url = new URL(text(body.url)); } catch { return Promise.resolve(mobileError("Upload the photo first.")); }
    const cdn = new URL(base);
    if (url.protocol !== "https:" || url.origin !== cdn.origin || !url.pathname.startsWith(`${cdn.pathname}/`)) return Promise.resolve(mobileError("The photo must be uploaded through the approved CDN."));
    return v2SetLeadPhoto(leadId, assignmentId, url.toString(), user);
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
