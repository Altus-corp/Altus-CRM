import { NextRequest } from "next/server";
import { authorizeAnyService, json, loadBoundScope, recordApiActivity } from "@/app/api/marketplace/_lib/auth";

const ENDPOINT = "/api/marketplace/sales-persons";
const ELIGIBLE_ROLES = ["sales_executive", "sales_manager", "consultant", "admin"];

export async function GET(request: NextRequest) {
  const access = await authorizeAnyService(request, "write");
  if (access.error) return access.error;
  const supabase = access.supabase;
  // Only a bound admin/Sales Manager can see who to reassign to — same as the dashboard,
  // where a plain sales executive has no "reassign" action at all.
  const scope = await loadBoundScope(supabase, access.key);
  if (scope && !scope.canReassign) return json({ ok: false, error: "Only an admin or Sales Manager can list sales persons for reassignment." }, 403);

  const { data: roles, error: rolesError } = await supabase.from("user_roles").select("user_id, role").in("role", ELIGIBLE_ROLES);
  if (rolesError) return json({ ok: false, error: rolesError.message }, 500);
  const userIds = [...new Set((roles ?? []).map((row) => row.user_id))];
  if (!userIds.length) return json({ ok: true, sales_persons: [] });

  const { data: profiles, error: profilesError } = await supabase.from("profiles").select("id, first_name, last_name, full_name").eq("is_suspended", false).in("id", userIds);
  if (profilesError) return json({ ok: false, error: profilesError.message }, 500);

  // Email lives on auth.users, not the profiles table.
  const { data: authUsers, error: authError } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
  if (authError) return json({ ok: false, error: "Unable to resolve user emails." }, 500);
  const emailById = new Map(authUsers.users.map((u) => [u.id, u.email ?? null]));

  const rolesByUser = new Map<string, string[]>();
  for (const row of roles ?? []) rolesByUser.set(row.user_id, [...(rolesByUser.get(row.user_id) ?? []), row.role]);

  const salesPersons = (profiles ?? []).map((profile) => ({
    id: profile.id,
    name: profile.full_name || [profile.first_name, profile.last_name].filter(Boolean).join(" ") || emailById.get(profile.id) || "CRM user",
    email: emailById.get(profile.id) ?? null,
    roles: rolesByUser.get(profile.id) ?? [],
  }));

  await recordApiActivity(supabase, access.key, { endpoint: ENDPOINT, method: "GET", action: "read_sales_persons", success: true, statusCode: 200, details: { returned_count: salesPersons.length } });
  return json({ ok: true, sales_persons: salesPersons });
}
