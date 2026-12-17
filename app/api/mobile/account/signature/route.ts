import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { v2UploadMySignature } from "@/app/crm/actions";
import { runAction, text } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  const { data, error } = await createAdminClient().from("user_signatures").select("signature_url, designation").eq("user_id", user.userId).maybeSingle();
  if (error) return mobileError("Unable to load your signature.", 500);
  return mobileJson({ url: data?.signature_url ?? null, designation: data?.designation ?? "" });
}

/** Replace it: { image: "data:image/png;base64,…", designation }. */
export async function POST(request: NextRequest) {
  return runAction(request, async (user, body) => {
    const match = /^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(text(body.image).slice(0, 2_000_000));
    if (!match) return mobileError("Choose a PNG or JPG image.");
    const form = new FormData();
    form.set("file", new File([Buffer.from(match[2], "base64")], match[1] === "image/png" ? "signature.png" : "signature.jpg", { type: match[1] }));
    form.set("designation", text(body.designation));
    return v2UploadMySignature(form, user);
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
