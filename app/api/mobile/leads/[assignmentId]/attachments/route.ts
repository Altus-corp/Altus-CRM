import type { NextRequest } from "next/server";
import { createLeadNoteWithAttachment } from "@/app/dashboard/leads/actions";
import { formOf, runLeadAction, text, type Body } from "@/app/api/mobile/_lib/run";

/** Save an uploaded file (see ../upload) on the lead: { file: { url, name, mime, size }, note }. */
export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  return runLeadAction(request, context, (user, ids, body) => {
    const file = (body.file ?? {}) as Body;
    return createLeadNoteWithAttachment(formOf(body, ["note"], {
      ...ids, attachmentUrl: text(file.url), attachmentName: text(file.name), attachmentMime: text(file.mime), attachmentSize: String(Number(file.size) || 0),
    }), user);
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
