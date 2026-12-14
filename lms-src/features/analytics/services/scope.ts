import "server-only";
import { sql } from "kysely";
import type { Actor } from "@lms/lib/server/auth";
import { hasRole } from "@lms/lib/server/auth";
import type { Tx } from "@lms/lib/server/db";

/**
 * Who a staff member's dashboards cover (04 §2–4). Dashboards and analytics are aggregate
 * read models that run as the system role, so every query is filtered by one of these.
 */

/** Ambassadors in scope: own (SE), the Manager's teams, or everyone (Admin). */
export async function ambassadorScope(tx: Tx, actor: Actor): Promise<string[]> {
  if (hasRole(actor, "admin")) {
    const r = await sql<{ id: string }>`
      select p.user_id as id from lms.ambassador_profiles p
      join lms.users u on u.id = p.user_id and u.status <> 'suspended'`.execute(tx);
    return r.rows.map((x) => x.id);
  }
  const r = await sql<{ id: string }>`
    select p.user_id as id from lms.ambassador_profiles p
    join lms.users u on u.id = p.user_id and u.status <> 'suspended'
    where p.sales_executive_id = ${actor.id}
       or p.sales_executive_id in (
         select m.user_id from lms.sales_team_members m
         join lms.sales_teams t on t.id = m.team_id where t.manager_id = ${actor.id})`.execute(tx);
  return r.rows.map((x) => x.id);
}

/** Sales Executives in scope (the Manager's teams; all for Admin; self for an SE). */
export async function seScope(tx: Tx, actor: Actor): Promise<string[]> {
  if (hasRole(actor, "admin")) {
    const r = await sql<{ id: string }>`
      select ur.user_id as id from lms.user_roles ur join lms.users u on u.id = ur.user_id
      where ur.role = 'sales_executive' and u.status <> 'suspended'`.execute(tx);
    return r.rows.map((x) => x.id);
  }
  const r = await sql<{ id: string }>`
    select m.user_id as id from lms.sales_team_members m
    join lms.sales_teams t on t.id = m.team_id where t.manager_id = ${actor.id}
    union select ${actor.id}::uuid where exists (
      select 1 from lms.user_roles where user_id = ${actor.id} and role = 'sales_executive')`.execute(
    tx,
  );
  return r.rows.map((x) => x.id);
}

/**
 * Whose demo sends M2 covers (04 §4, AMB-18): Admin all (null), a Manager the team's
 * Ambassadors and Sales Executives, an SE their own Ambassadors. Staff count their own sends.
 */
export async function senderScope(tx: Tx, actor: Actor): Promise<string[] | null> {
  if (hasRole(actor, "admin")) return null;
  const ambassadors = await ambassadorScope(tx, actor);
  const ses = await seScope(tx, actor);
  return [...new Set([...ambassadors, ...ses, actor.id])];
}
