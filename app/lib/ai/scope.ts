import "server-only";
import type { AppRole } from "@/app/lib/roles";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";

// What the assistant is allowed to see for one viewer. Every read-only tool
// in tools.ts is restricted to this before it ever runs a query — an admin's
// scope is unrestricted, everyone else's is exactly what they'd see in their
// own CRM views (their own leads, or their own + their team's for a Sales
// Manager).
export type AssistantScope = {
  userId: string;
  isAdmin: boolean;
  // null = no restriction (admin). Otherwise the only user ids whose leads,
  // calls, or performance this viewer may ask about.
  visibleIds: string[] | null;
  description: string;
};

export async function buildAssistantScope(userId: string, roles: AppRole[]): Promise<AssistantScope> {
  if (roles.includes("admin")) return { userId, isAdmin: true, visibleIds: null, description: "an admin — can see the whole CRM" };
  if (roles.includes("sales_manager")) {
    const teamIds = await getSalesManagerTeamMemberIds(userId);
    return { userId, isAdmin: false, visibleIds: [...new Set([userId, ...teamIds])], description: "a Sales Manager — can see their own leads and their team's" };
  }
  return { userId, isAdmin: false, visibleIds: [userId], description: "can only see their own leads" };
}

// Narrows a list of candidate user ids (e.g. matched by name) down to the
// ones this viewer is actually allowed to see. Returns the untouched list
// for an admin.
export function restrictIds(ids: string[], scope: AssistantScope): string[] {
  if (!scope.visibleIds) return ids;
  const allowed = new Set(scope.visibleIds);
  return ids.filter((id) => allowed.has(id));
}
