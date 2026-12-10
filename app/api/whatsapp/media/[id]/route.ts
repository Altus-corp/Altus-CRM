// Streams one attachment of a conversation.
//
// Inbound media lives in Meta's media store, reachable only with the account's access token. Rather than
// copy every inbound image into the CRM's CDN (which would be the duplicate media storage this module is
// required not to create), the bytes are proxied here — so the token stays server-side and the file is
// still only stored once, by Meta.
import { WA } from "@/app/lib/whatsapp/config";
import { isMissingTable, waDb } from "@/app/lib/whatsapp/db";
import { requireWaAccount, requireWaUser, WaError } from "@/app/lib/whatsapp/guard";
import { readInboundMedia } from "@/app/lib/whatsapp/send";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireWaUser();
    const { id } = await params;
    const url = new URL(request.url);
    const account = await requireWaAccount(url.searchParams.get("accountId"), { allowInactive: true });
    if (!account) return new Response("No account.", { status: 409 });
    const { data, error } = await waDb().from(WA.media).select("id,cdn_url,mime_type,file_name,meta_media_id")
      .eq("id", id).eq("whatsapp_account_id", account.id).maybeSingle();
    if (isMissingTable(error)) return new Response("Not installed.", { status: 503 });
    // Scoped to the resolved account: a media id belonging to another account is a 404 here, not a file.
    if (!data) return new Response("Not found.", { status: 404 });
    // Anything the CRM itself uploaded already has a public CDN URL — send the caller there instead of
    // proxying bytes we do not need to touch.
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
