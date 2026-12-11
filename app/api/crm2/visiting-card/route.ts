// Altus CRM v2 — visiting card scan for the Add Contact tab. OCR logic itself (engine selection, field
// heuristics) lives in app/lib/visiting-card.ts, shared with the WhatsApp staff bot's own card-scan flow.
import { requireUser } from "@/app/lib/auth";
import { scanVisitingCardImages } from "@/app/lib/visiting-card";

export const maxDuration = 60;

type CardImage = { dataUrl: string };
type Body = { front?: CardImage; back?: CardImage };

export async function POST(request: Request) {
  await requireUser();

  const body = (await request.json().catch(() => null)) as Body | null;
  const images = [body?.front?.dataUrl, body?.back?.dataUrl].filter((v): v is string => !!v);
  if (!images.length) return Response.json({ ok: false, message: "Upload at least one side of the card." });

  const result = await scanVisitingCardImages(images);
  return Response.json(result);
}
