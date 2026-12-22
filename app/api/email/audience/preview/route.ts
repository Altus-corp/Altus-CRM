// How many CRM leads a campaign audience would reach, and the first 20 of them. Read-only.
import { normalizeAudience, resolveAudience } from "@/app/lib/email/audience";
import { requireEmailUser } from "@/app/lib/email/guard";
import { emailJson, readJson } from "@/app/lib/email/http";

export async function POST(request: Request) {
  return emailJson(async () => {
    await requireEmailUser();
    const { productId, audience } = await readJson<{ productId?: string | null; audience?: unknown }>(request);
    return { preview: (await resolveAudience(productId ?? null, normalizeAudience(audience))).preview };
  });
}
