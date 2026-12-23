import "server-only";
// The single authorization point for the LMS module. Every LMS server action and route resolves its
// caller here: who they are, which LMS role they act as, and what the current rules allow that role.
// The sidebar hiding a page is a convenience; this is the security boundary.
import { requireUser } from "@/app/lib/auth";
import type { MobileUser } from "@/app/lib/auth-token";
import { verifiedMobileUser } from "@/app/lib/verified-mobile-user";
import type { AppRole } from "@/app/lib/roles";
import { accessOf, lmsRoleOf, type LmsFeature, type LmsRole, type LmsSettings } from "./config";
import { loadLmsSettings } from "./settings";

export class LmsError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export type LmsUser = { userId: string; roles: AppRole[]; role: LmsRole; displayName: string; settings: LmsSettings; ready: boolean };

export async function requireLmsUser(presetUser?: MobileUser): Promise<LmsUser> {
  let user: { userId: string; roles: readonly string[]; displayName?: string };
  const mobile = verifiedMobileUser(presetUser); // presetUser: mobile only
  try { user = mobile ?? await requireUser(); }
  catch { throw new LmsError("Your session has expired. Sign in again.", 401); }
  const roles = user.roles as AppRole[];
  const role = lmsRoleOf(roles);
  if (!role) throw new LmsError("You do not have access to the LMS.", 403);
  const { ready, settings } = await loadLmsSettings();
  return { userId: user.userId, roles, role, displayName: user.displayName ?? "", settings, ready };
}

/** The caller's level for one feature, e.g. "none" | "own" | "team" | "full". */
export const levelOf = (u: LmsUser, f: LmsFeature) => accessOf(u.settings.access, u.role, f);

/** Throws unless the caller's level for `f` is one of `allowed`. */
export function requireLevel(u: LmsUser, f: LmsFeature, allowed: string[], message = "You do not have access to this part of the LMS.") {
  if (!allowed.includes(levelOf(u, f))) throw new LmsError(message, 403);
}
