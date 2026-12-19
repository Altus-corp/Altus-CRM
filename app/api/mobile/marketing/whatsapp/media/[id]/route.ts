// One attachment of a WhatsApp conversation for the mobile app — same as app/api/whatsapp/media/[id]:
// a customer's file is read from Meta with the account's token (which stays here), the CRM's own uploads
// redirect to their CDN link.
import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { WA } from "@/app/lib/whatsapp/config";
import { isMissingTable, waDb } from "@/app/lib/whatsapp/db";
import { requireWaAccount, requireWaUser, WaError } from "@/app/lib/whatsapp/guard";
import { readInboundMedia } from "@/app/lib/whatsapp/send";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const signedIn = await requireMobileUser(request);
  if (!signedIn) return new Response("Session is invalid or expired.", { status: 401 });
  try {
    await requireWaUser(markVerifiedMobileUser(signedIn));
    const { id } = await params;
    const account = await requireWaAccount(request.nextUrl.searchParams.get("accountId"), { allowInactive: true });
    if (!account) return new Response("No account.", { status: 409 });
    const { data, error } = await waDb().from(WA.media).select("id,cdn_url,mime_type,file_name,meta_media_id")
      .eq("id", id).eq("whatsapp_account_id", account.id).maybeSingle();
    if (isMissingTable(error)) return new Response("Not installed.", { status: 503 });
    if (!data) return new Response("Not found.", { status: 404 });
    if (data.cdn_url) return Response.redirect(String(data.cdn_url), 302);
    if (!data.meta_media_id) return new Response("Not found.", { status: 404 });
    const file = await readInboundMedia(account, String(data.meta_media_id));
    return new Response(file.body, {
      headers: {
        "Content-Type": file.mime || String(data.mime_type) || "application/octet-stream",
        "Content-Disposition": `inline; filename="${String(data.file_name || "attachment").replace(/[^\w.\- ]+/g, "_")}"`,
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch (e) {
    if (e instanceof WaError) return new Response(e.message, { status: e.status });
    return new Response("That attachment could not be loaded.", { status: 502 });
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
