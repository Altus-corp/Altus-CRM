import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { scanVisitingCardImages } from "@/app/lib/visiting-card";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

export const maxDuration = 60;

const MAX_IMAGE = 4 * 1024 * 1024;

/** Reads a visiting card: { front: "data:image/…;base64,…", back?: "…" }. Nothing is saved; the app shows the result to correct.
 * `details` (designation, website, address…) fills the form's other lead fields; older apps ignore it. */
export async function POST(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);

  const body = (await request.json().catch(() => null)) as { front?: unknown; back?: unknown } | null;
  const images = [body?.front, body?.back].filter((image) => !!image);
  if (!images.length) return mobileError("Add a photo of at least one side of the card.");
  if (!images.every((image): image is string => typeof image === "string" && image.length <= MAX_IMAGE && /^data:image\/(jpeg|png|webp);base64,/.test(image)))
    return mobileError("This photo can't be used. Take a new one.");

  const result = await scanVisitingCardImages(images);
  return result.ok ? mobileJson({ fields: result.fields, details: result.details }) : mobileError(result.message);
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
