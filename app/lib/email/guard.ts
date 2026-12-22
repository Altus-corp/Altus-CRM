import "server-only";
// The single authorization point for Email Marketing. Every route / action in this module calls
// requireEmailUser() first; the tables themselves deny everything (RLS on, no policy).
import { requireUser } from "@/app/lib/auth";
import type { MobileUser } from "@/app/lib/auth-token";
import { verifiedMobileUser } from "@/app/lib/verified-mobile-user";
import type { AppRole } from "@/app/lib/roles";
import { EMAIL_ADMIN_ROLES, EMAIL_ROLES, emailRank } from "./config";

export type EmailUser = {
  userId: string; email: string; roles: AppRole[]; canManageAccounts: boolean;
  /** Role rank inside this module (admin 3, marketing manager 2, marketing executive 1). */
  rank: number; isAdmin: boolean;
};

export class EmailError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export async function requireEmailUser(presetUser?: MobileUser): Promise<EmailUser> {
  // requireUser() redirects to /login when there is no session; a fetch needs a status instead.
  let user: { userId: string; email: string; roles: readonly string[] };
  const mobile = verifiedMobileUser(presetUser); // presetUser: mobile only
  try { user = mobile ?? await requireUser(); }
  catch { throw new EmailError("Your session has expired. Sign in again.", 401); }
  const roles = user.roles as AppRole[];
  if (!roles.some((r) => (EMAIL_ROLES as readonly string[]).includes(r))) throw new EmailError("You do not have access to Email Marketing.", 403);
  return { userId: user.userId, email: user.email, roles, canManageAccounts: roles.some((r) => (EMAIL_ADMIN_ROLES as readonly string[]).includes(r)), rank: emailRank(roles), isAdmin: roles.includes("admin") };
}

/** For mailbox / master-switch changes: admin and marketing manager only. */
export async function requireEmailAdmin(presetUser?: MobileUser): Promise<EmailUser> {
  const u = await requireEmailUser(presetUser);
  if (!u.canManageAccounts) throw new EmailError("Only an admin or marketing manager can do this.", 403);
  return u;
}
