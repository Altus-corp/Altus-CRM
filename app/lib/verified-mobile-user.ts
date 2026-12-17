import "server-only";
import type { MobileUser } from "@/app/lib/auth-token";

// Everything exported from a "use server" file can be called from a browser with any arguments, so an action
// must not trust a user object just because it was passed in. Only the very object a mobile route registered
// here, after requireMobileUser() checked its token, is accepted; one sent by a client never is.
const verified = new WeakSet<object>();

export function markVerifiedMobileUser(user: MobileUser): MobileUser {
  verified.add(user);
  return user;
}

/** The user when a mobile route verified it, otherwise undefined (the caller then uses the web session). */
export function verifiedMobileUser<T extends object>(user: T | undefined): T | undefined {
  return user && typeof user === "object" && verified.has(user) ? user : undefined;
}
