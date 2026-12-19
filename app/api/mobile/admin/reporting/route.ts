import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { v2GetReportingSetup, v2PreviewReportingReport, v2SaveReportingSetup } from "@/app/crm/actions";
import { runAction, text, texts } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

// Admin Panel · Reporting Setup for the mobile app: the web's own v2GetReportingSetup / v2SaveReportingSetup /
// v2PreviewReportingReport (app/crm/actions.ts).

/** Admin only. No query: the saved setup. ?preview=1&roles=a,b&metrics=c,d: today's email with that choice. */
export async function GET(request: NextRequest) {
  const signedIn = await requireMobileUser(request);
  if (!signedIn) return mobileError("Session is invalid or expired.", 401);
  if (!signedIn.roles.includes("admin")) return mobileError("Only an admin can see reporting.", 403);
  const user = markVerifiedMobileUser(signedIn);
  const params = request.nextUrl.searchParams;
  const list = (key: string) => (params.get(key) ?? "").split(",").map((v) => v.trim()).filter(Boolean);
  try {
    if (params.get("preview")) return mobileJson({ ...(await v2PreviewReportingReport(list("roles"), list("metrics"), user)) });
    return mobileJson({ setup: await v2GetReportingSetup(user) });
  } catch (e) {
    return mobileError(e instanceof Error ? e.message : "Unable to load reporting.");
  }
}

/** Admin only: { enabled, sendTime, roles, metrics, recipientEmails } — saved with the web's own checks. */
export async function POST(request: NextRequest) {
  return runAction(request, async (user, body) => {
    if (!user.roles.includes("admin")) return mobileError("Only an admin can change reporting.", 403);
    if (typeof body.enabled !== "boolean") return mobileError("Choose on or off.");
    return v2SaveReportingSetup({ enabled: body.enabled, sendTime: text(body.sendTime), roles: texts(body.roles), metrics: texts(body.metrics), recipientEmails: texts(body.recipientEmails) }, user);
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
