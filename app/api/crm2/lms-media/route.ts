// A short-lived permission to upload ONE LMS video or thumbnail to the CRM's existing cPanel CDN — the
// same signed-ticket mechanism lead attachments and WhatsApp media use (docs/cpanel-cdn-upload.php).
// Only someone who may edit LMS content gets a ticket. The signing secret never leaves the server.
import { createHmac, randomUUID } from "node:crypto";
import { LMS_MEDIA, type LmsMediaKind } from "@/app/lib/lms/content-types";
import { LmsError, requireLevel, requireLmsUser } from "@/app/lib/lms/guard";

export async function POST(request: Request) {
  try {
    const user = await requireLmsUser();
    requireLevel(user, "content_rules", ["edit"], "Only an admin can upload LMS media.");
    const body = await request.json() as { kind?: unknown; mime?: unknown; size?: unknown };
    const kind = body.kind === "image" ? "image" : body.kind === "video" ? "video" : null;
    if (!kind) return Response.json({ ok: false, error: "Unknown media type." }, { status: 400 });
    const rule = LMS_MEDIA[kind as LmsMediaKind];
    const mime = typeof body.mime === "string" ? body.mime : "";
    const size = Number(body.size ?? 0);
    if (!(rule.mimes as readonly string[]).includes(mime)) return Response.json({ ok: false, error: `Use ${rule.label}.` }, { status: 415 });
    if (!size || size > rule.maxBytes) return Response.json({ ok: false, error: `Use ${rule.label}.` }, { status: 413 });

    const uploadUrl = process.env.CDN_UPLOAD_URL;
    const signingSecret = process.env.CDN_UPLOAD_SIGNING_SECRET;
    if (!uploadUrl || !signingSecret) return Response.json({ ok: false, error: "CDN uploads are not configured yet." }, { status: 503 });
    const parsed = new URL(uploadUrl);
    if (parsed.protocol !== "https:") return Response.json({ ok: false, error: "CDN upload URL must use HTTPS." }, { status: 503 });

    // The receiver checks the HMAC and the UUID shape only (see the WhatsApp ticket route): the uploader's
    // id stands in for "lead_id" and a one-off id for "assignment_id". The receiver checks the expiry once the
    // file has arrived and refuses anything more than 10 minutes ahead, so a video gets just under that.
    const scopeId = user.userId;
    const oneOffId = randomUUID();
    const expires = Math.floor(Date.now() / 1000) + (kind === "video" ? 570 : 300);
    const nonce = randomUUID();
    const signature = createHmac("sha256", signingSecret).update(`${scopeId}|${oneOffId}|${nonce}|${expires}`).digest("hex");
    return Response.json({ ok: true, upload: { url: parsed.toString(), leadId: scopeId, assignmentId: oneOffId, nonce, expires, signature } });
  } catch (e) {
    if (e instanceof LmsError) return Response.json({ ok: false, error: e.message }, { status: e.status });
    return Response.json({ ok: false, error: "Unable to prepare the upload." }, { status: 500 });
  }
}
