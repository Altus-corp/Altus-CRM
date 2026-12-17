import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { getUserSmtpSettings } from "@/app/lib/smtp-settings";
import { removeSmtpSettings, saveSmtpSettings } from "@/app/dashboard/settings/actions";
import { formOf, runAction } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

export const maxDuration = 60;

/** The person's own outgoing email settings. The password is never sent back. */
export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  const s = await getUserSmtpSettings(user.userId);
  return mobileJson({ settings: s && { host: s.host, port: String(s.port), username: s.username, fromEmail: s.from_email, fromName: s.from_name ?? "" } });
}

/** { action: "remove" }, or the settings to save; an empty password keeps the saved one. They are tested before they are stored. */
export async function POST(request: NextRequest) {
  return runAction(request, (user, body) => (body.action === "remove" ? removeSmtpSettings(user) : saveSmtpSettings(formOf(body, ["host", "port", "username", "fromEmail", "fromName", "password"]), user)));
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
