import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { createUser, deleteUserAccount, exportUserLeadAssignments, getUserDeletionPreview, toggleUserSuspension, updateUser, updateUserRoles } from "@/app/dashboard/users/actions";
import { v2ListUsers } from "@/app/crm/actions";
import { runAction, text, texts, type Body } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

// Admin Panel · Users for the mobile app: the web's own reads and actions (app/dashboard/users/actions.ts and
// v2ListUsers in app/crm/actions.ts), so the checks, emails and messages are exactly the web's.

type State = { error?: string; success?: string };
const done = (state: State) => (state.error ? { ok: false, message: state.error } : { ok: true, message: state.success ?? "Saved." });
const failure = (e: unknown, fallback: string) => mobileError(e instanceof Error ? e.message : fallback);
function form(body: Body, keys: string[], lists: string[] = []) {
  const f = new FormData();
  for (const key of keys) f.set(key, typeof body[key] === "string" ? (body[key] as string) : "");
  for (const key of lists) texts(body[key]).forEach((value) => f.append(key, value));
  return f;
}
const DETAILS = ["firstName", "lastName", "email", "phone", "passwordMode", "password"];

/** Admin only. No query: the users list. ?preview=<id>: what deleting them touches. ?export=<id>: their lead assignments. */
export async function GET(request: NextRequest) {
  const signedIn = await requireMobileUser(request);
  if (!signedIn) return mobileError("Session is invalid or expired.", 401);
  if (!signedIn.roles.includes("admin")) return mobileError("Only an admin can see users.", 403);
  const user = markVerifiedMobileUser(signedIn);
  const params = request.nextUrl.searchParams;
  try {
    const preview = params.get("preview");
    if (preview) return mobileJson({ preview: await getUserDeletionPreview(preview, user) });
    const exported = params.get("export");
    if (exported) return mobileJson({ ...(await exportUserLeadAssignments(exported, user)) });
    return mobileJson({ ...(await v2ListUsers(user)) });
  } catch (e) {
    return failure(e, "Unable to load users.");
  }
}

/** Admin only. { action: "create" | "update" | "roles" | "suspend" | "delete", ... } — the fields the web's forms send. */
export async function POST(request: NextRequest) {
  return runAction(request, async (user, body) => {
    if (!user.roles.includes("admin")) return mobileError("Only an admin can manage users.", 403);
    switch (body.action) {
      case "create":
        return done(await createUser({}, form(body, DETAILS, ["roles"]), user));
      case "update":
        return done(await updateUser({}, form(body, ["userId", ...DETAILS, "tpinMode", "tpin"]), user));
      case "roles":
        return done(await updateUserRoles({}, form(body, ["userId"], ["roles"]), user));
      case "suspend": {
        if (typeof body.suspend !== "boolean") return mobileError("Choose suspend or reactivate.");
        const f = form(body, ["userId"]);
        f.set("suspend", String(body.suspend));
        await toggleUserSuspension(f, user);
        return { ok: true, message: body.suspend ? "User suspended." : "User reactivated." };
      }
      case "delete":
        if (!text(body.userId)) return mobileError("Choose a user.");
        return done(await deleteUserAccount({}, form(body, ["userId", "transferToUserId", "transferAmbassadorToUserId"]), user));
      default:
        return mobileError("Unknown action.");
    }
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
