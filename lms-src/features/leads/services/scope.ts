import "server-only";
import { sql, type RawBuilder } from "kysely";
import { scopeOf, type Actor } from "@lms/lib/server/auth";
import type { Tx } from "@lms/lib/server/db";

/**
 * Which leads and tasks an actor may see (04 "Demo leads"): Admin everything; a Manager
 * the leads owned by the SEs in their teams; an SE the leads they own or that their
 * Ambassadors introduced. Ambassadors never open lead screens (stage only, via shares).
 * Out-of-scope rows are 404, never 403.
 */
export type LeadScope = { all: true } | { all: false; owners: string[]; introducers: string[] };

export async function leadScope(tx: Tx, actor: Actor): Promise<LeadScope | null> {
  const scope = scopeOf(actor, "demo_leads");
  if (scope === "full") return { all: true };
  if (scope === "none" || scope === "stage_only") return null;
  const owners = new Set<string>([actor.id]);
  if (scope === "team") {
    const r = await sql<{ id: string }>`
      select m.user_id as id from lms.sales_team_members m
      join lms.sales_teams t on t.id = m.team_id where t.manager_id = ${actor.id}`.execute(tx);
    for (const x of r.rows) owners.add(x.id);
  }
  const amb = await sql<{ id: string }>`
    select user_id as id from lms.ambassador_profiles
    where sales_executive_id = any(${[...owners]}::uuid[])`.execute(tx);
  return { all: false, owners: [...owners], introducers: amb.rows.map((x) => x.id) };
}

/** SQL condition on a leads alias, e.g. `inLeadScope(scope, "l")`. */
export function inLeadScope(scope: LeadScope, alias: string): RawBuilder<unknown> {
  if (scope.all) return sql`true`;
  return sql`(${sql.ref(`${alias}.owner_id`)} = any(${scope.owners}::uuid[])
    or ${sql.ref(`${alias}.introducer_id`)} = any(${scope.introducers}::uuid[]))`;
}

/** Tasks: the actor's own, their team's (Manager), or all (Admin). */
export function inTaskScope(scope: LeadScope, alias: string): RawBuilder<unknown> {
  if (scope.all) return sql`true`;
  return sql`${sql.ref(`${alias}.owner_id`)} = any(${scope.owners}::uuid[])`;
}

/** "+91 98•••••678" for lists (R2: cell number masked). */
export function maskMobile(e164: string): string {
  if (e164.length < 8) return e164;
  const cc = e164.startsWith("+91") ? "+91 " : `${e164.slice(0, 3)} `;
  const rest = e164.startsWith("+91") ? e164.slice(3) : e164.slice(3);
  return `${cc}${rest.slice(0, 2)}${"•".repeat(Math.max(0, rest.length - 5))}${rest.slice(-3)}`;
}
