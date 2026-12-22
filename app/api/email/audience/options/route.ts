// Filter choices for a product's leads: batches (with counts), stages and owners. Read-only.
import { audienceOptions } from "@/app/lib/email/audience";
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson } from "@/app/lib/email/http";

export async function GET(request: Request) {
  return emailJson(async () => {
    await requireEmailUser();
    return { options: await audienceOptions(new URL(request.url).searchParams.get("productId") ?? "") };
  });
}
