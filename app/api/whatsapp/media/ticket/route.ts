// A short-lived permission to upload ONE file to the CRM's existing cPanel CDN — the same ticket
// mechanism lead attachments and Give & Ask documents already use (docs/cpanel-cdn-upload.php), so
// WhatsApp media lands in the one media store this CRM has and is not copied into Supabase Storage.
//
// The signing secret never leaves the server: the browser receives only the signature for its own file.
import { createHmac, randomUUID } from "node:crypto";
import { MEDIA_LIMITS, mediaKindFor } from "@/app/lib/whatsapp/config";
import { requireWaAccount, requireWaUser, WaError } from "@/app/lib/whatsapp/guard";

export async function POST(request: Request) {
  try {
    await requireWaUser();
    const body = await request.json() as { accountId?: unknown; mime?: unknown; size?: unknown };
    const account = await requireWaAccount(typeof body.accountId === "string" ? body.accountId : null);
    if (!account) return Response.json({ ok: false, error: "Connect a WhatsApp account first." }, { status: 409 });

    const mime = typeof body.mime === "string" ? body.mime : "";
    const size = Number(body.size ?? 0);
    const limit = mediaKindFor(mime);
    // Meta's own limits, enforced before the file reaches the CDN: an oversized or unsupported file would
    // otherwise be uploaded, stored and only then rejected at send time.
    if (!limit) return Response.json({ ok: false, error: `WhatsApp does not accept ${mime || "that file type"}. Allowed: ${MEDIA_LIMITS.map((m) => m.kind).join(", ")}.` }, { status: 415 });
    if (!size || size > limit.maxBytes) return Response.json({ ok: false, error: `A ${limit.kind} must be ${Math.round(limit.maxBytes / (1024 * 1024))} MB or smaller.` }, { status: 413 });

    const uploadUrl = process.env.CDN_UPLOAD_URL;
    const signingSecret = process.env.CDN_UPLOAD_SIGNING_SECRET;
    if (!uploadUrl || !signingSecret) return Response.json({ ok: false, error: "CDN uploads are not configured yet." }, { status: 503 });
    const parsed = new URL(uploadUrl);
    if (parsed.protocol !== "https:") return Response.json({ ok: false, error: "CDN upload URL must use HTTPS." }, { status: 503 });

    // The receiver checks the HMAC and the UUID shape only, not what the two ids mean (see the Give & Ask
    // ticket route): the account id stands in for "lead_id" and a one-off id for "assignment_id".
    const scopeId = account.id;
    const oneOffId = randomUUID();
    const expires = Math.floor(Date.now() / 1000) + 5 * 60;
    const nonce = randomUUID();
    const signature = createHmac("sha256", signingSecret).update(`${scopeId}|${oneOffId}|${nonce}|${expires}`).digest("hex");
    return Response.json({ ok: true, kind: limit.kind, upload: { url: parsed.toString(), leadId: scopeId, assignmentId: oneOffId, nonce, expires, signature } });
  } catch (e) {
    if (e instanceof WaError) return Response.json({ ok: false, error: e.message }, { status: e.status });
    return Response.json({ ok: false, error: "Unable to prepare the upload." }, { status: 401 });
  }
}
