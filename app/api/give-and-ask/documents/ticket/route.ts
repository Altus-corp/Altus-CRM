import { createHmac, randomUUID } from "node:crypto";
import { requireUser } from "@/app/lib/auth";

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_ROLES = ["admin", "marketing_manager", "marketing_executive"];

// Mints a short-lived upload permission for the same cPanel CDN receiver the lead-attachment flow uses
// (see docs/cpanel-cdn-upload.php, app/api/lead-attachments/ticket/route.ts) — the receiver only checks the
// HMAC signature and UUID shape, not what the ids mean, so Give & Ask reuses it directly: the introducer id
// stands in for "lead_id", and a one-off random id for "assignment_id" (there is no assignment here).
export async function POST(request: Request) {
  try {
    const user = await requireUser();
    if (!user.roles.some((r) => ALLOWED_ROLES.includes(r))) return Response.json({ ok: false, error: "You do not have access to Give & Ask." }, { status: 403 });

    const body = await request.json() as { owner?: unknown };
    const owner = typeof body.owner === "string" ? body.owner : "";
    if (!ID_PATTERN.test(owner)) return Response.json({ ok: false, error: "Invalid document upload request." }, { status: 400 });

    const uploadUrl = process.env.CDN_UPLOAD_URL;
    const signingSecret = process.env.CDN_UPLOAD_SIGNING_SECRET;
    if (!uploadUrl || !signingSecret) return Response.json({ ok: false, error: "CDN uploads are not configured yet." }, { status: 503 });
    const parsedUploadUrl = new URL(uploadUrl);
    if (parsedUploadUrl.protocol !== "https:") return Response.json({ ok: false, error: "CDN upload URL must use HTTPS." }, { status: 503 });

    const dummyAssignmentId = randomUUID();
    const expires = Math.floor(Date.now() / 1000) + 5 * 60;
    const nonce = randomUUID();
    const signature = createHmac("sha256", signingSecret).update(`${owner}|${dummyAssignmentId}|${nonce}|${expires}`).digest("hex");
    return Response.json({ ok: true, upload: { url: parsedUploadUrl.toString(), leadId: owner, assignmentId: dummyAssignmentId, nonce, expires, signature } });
  } catch {
    return Response.json({ ok: false, error: "Unable to prepare the document upload." }, { status: 401 });
  }
}
