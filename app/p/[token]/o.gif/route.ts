// 1x1 picture at the end of a "what to send" email: records that the email was opened, so the CRM learns which
// messages get read. Mail apps that block pictures simply don't count.
import { database } from "@mm/lib/db";

const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

export async function GET(_r: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (/^[A-Za-z0-9_-]{8,40}$/.test(token)) await database().query(`update proof_sends set opened_at = coalesce(opened_at, now()) where token = $1`, [token]).catch(() => {});
  return new Response(GIF, { headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, max-age=0" } });
}
