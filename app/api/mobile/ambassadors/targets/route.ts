import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { isAmbassadorWorkspace } from "@/app/lib/roles";
import { loadWorkspace } from "@/app/lib/crm2/workspace";
import { activityTargets, ambTargets, ambassadorIds } from "@/app/lib/crm2/metrics";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

export const maxDuration = 60;

/** The Ambassadors half of Targets & Actuals, with the web's own sums: ?from=&to= in milliseconds. */
export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  if (isAmbassadorWorkspace(user.roles)) return mobileError("This page is for the sales team.", 403);
  const range = { from: Number(request.nextUrl.searchParams.get("from")), to: Number(request.nextUrl.searchParams.get("to")) };
  if (!(range.from > 0) || !(range.to > range.from)) return mobileError("Choose a period.");
  try {
    const ws = await loadWorkspace(user);
    const activity = activityTargets(ws, ambassadorIds(ws), range, "ambassador");
    const byPerson = new Map(activity.rows.map((r) => [r.id, r.byGroup]));
    return mobileJson({
      ambassadors: ambTargets(ws, range).map((r) => ({
        id: r.id, name: r.person,
        targets: [
          { label: "Demos / meetings / pitches", actual: r.demos, target: r.demosT, gap: r.demosGap },
          { label: "References (leads added)", actual: r.leads, target: r.leadsT, gap: r.leadsGap },
          ...activity.groups.map((g) => { const v = byPerson.get(r.id)?.[g.key]; return { label: g.label, actual: v?.actual ?? 0, target: v?.target ?? 0, gap: v?.gap ?? 0 }; }),
        ],
      })),
    });
  } catch {
    return mobileError("Unable to load the ambassador targets.", 500);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
