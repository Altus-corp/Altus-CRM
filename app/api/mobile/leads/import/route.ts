import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { importLeadsCsv } from "@/app/dashboard/leads/actions";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

export const maxDuration = 60;

/** Bulk lead upload: an Excel or CSV `file`. importLeadsCsv() is what the web's upload calls, so the rules are the same. */
export async function POST(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return mobileError("Choose an Excel or CSV file to import.");
  const clean = new FormData();
  clean.set("file", file);
  try {
    const { ok, message, imported = 0, skipped = 0, duplicates = 0 } = await importLeadsCsv(clean, markVerifiedMobileUser(user));
    return ok ? mobileJson({ message, imported, skipped, duplicates }) : mobileError(message);
  } catch (e) {
    return mobileError(e instanceof Error ? e.message : "The file could not be imported.", 500);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
