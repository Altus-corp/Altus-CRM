import type { NextRequest } from "next/server";
import { requireMobileUser, type MobileUser } from "@/app/lib/auth-token";
import { resolveOwnedAssignment } from "@/app/lib/crm2/mobileLeads";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { mobileError, mobileJson } from "./respond";

export type Body = Record<string, unknown>;
type Result = { ok: boolean; message: string };
type LeadContext = { params: Promise<{ assignmentId: string }> };

export const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
export const texts = (value: unknown) => (Array.isArray(value) ? value.map(text).filter(Boolean) : []);

/** The named text fields of a request, in the form the CRM's own actions read. */
export function formOf(body: Body, keys: string[], extra: Record<string, string> = {}) {
  const form = new FormData();
  for (const key of keys) form.set(key, typeof body[key] === "string" ? (body[key] as string) : "");
  for (const [key, value] of Object.entries(extra)) form.set(key, value);
  return form;
}

async function answer(run: () => Promise<Result | Response>) {
  try {
    const result = await run();
    if (result instanceof Response) return result;
    return result.ok ? mobileJson({ message: result.message }) : mobileError(result.message);
  } catch (e) {
    return mobileError(e instanceof Error ? e.message : "Something went wrong. Try again.");
  }
}

/** Signs the request in, reads its JSON, and runs one of the CRM's own actions as that person. */
export async function runAction(request: NextRequest, run: (user: MobileUser, body: Body) => Promise<Result | Response>) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  const body = (await request.json().catch(() => null)) as Body | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return mobileError("Invalid request body.");
  return answer(() => run(markVerifiedMobileUser(user), body));
}

export type LeadIds = { leadId: string; assignmentId: string };
async function ownedLead(user: MobileUser, context: LeadContext): Promise<LeadIds | null> {
  const { assignmentId } = await context.params;
  const owned = await resolveOwnedAssignment(user, assignmentId);
  return owned && { leadId: owned.leadId, assignmentId };
}

/** The same for one lead, which must be the person's own (or their team's). */
export function runLeadAction(request: NextRequest, context: LeadContext, run: (user: MobileUser, ids: LeadIds, body: Body) => Promise<Result | Response>) {
  return runAction(request, async (user, body) => {
    const ids = await ownedLead(user, context);
    return ids ? run(user, ids, body) : mobileError("This lead is not available.", 404);
  });
}

export async function readLead(request: NextRequest, context: LeadContext, read: (user: MobileUser, ids: LeadIds) => Promise<Response>) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  const ids = await ownedLead(user, context);
  if (!ids) return mobileError("This lead is not available.", 404);
  return answer(() => read(markVerifiedMobileUser(user), ids));
}
