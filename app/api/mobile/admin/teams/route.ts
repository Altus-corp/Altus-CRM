import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { deleteTeam, saveTeam } from "@/app/dashboard/team/actions";
import { v2ListTeams, v2MoveTeamMember } from "@/app/crm/actions";
import { runAction, text, texts } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

// Admin Panel · Teams for the mobile app: the web's own v2ListTeams / v2MoveTeamMember and saveTeam / deleteTeam.

const done = (state: { error?: string; success?: string }) => (state.error ? { ok: false, message: state.error } : { ok: true, message: state.success ?? "Saved." });

/** Admin only: people, teams and whether teams are set up — what the web's Teams board reads. */
export async function GET(request: NextRequest) {
  const signedIn = await requireMobileUser(request);
  if (!signedIn) return mobileError("Session is invalid or expired.", 401);
  if (!signedIn.roles.includes("admin")) return mobileError("Only an admin can see teams.", 403);
  try {
    return mobileJson({ ...(await v2ListTeams(markVerifiedMobileUser(signedIn))) });
  } catch (e) {
    return mobileError(e instanceof Error ? e.message : "Unable to load teams.");
  }
}

/** Admin only. { action: "save", teamId?, name, managerId, members } · { action: "delete", teamId } ·
 * { action: "move", personId, fromTeamId, toTeamId } (null = no team). */
export async function POST(request: NextRequest) {
  return runAction(request, async (user, body) => {
    if (!user.roles.includes("admin")) return mobileError("Only an admin can manage teams.", 403);
    if (body.action === "save") {
      const f = new FormData();
      f.set("teamId", text(body.teamId));
      f.set("name", text(body.name));
      f.set("managerId", text(body.managerId));
      texts(body.members).forEach((id) => f.append("members", id));
      return done(await saveTeam({}, f, user));
    }
    if (body.action === "delete") {
      const f = new FormData();
      f.set("teamId", text(body.teamId));
      return done(await deleteTeam({}, f, user));
    }
    if (body.action === "move") {
      const personId = text(body.personId);
      if (!personId) return mobileError("Choose a person.");
      return v2MoveTeamMember(personId, text(body.fromTeamId) || null, text(body.toTeamId) || null, user);
    }
    return mobileError("Unknown action.");
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
