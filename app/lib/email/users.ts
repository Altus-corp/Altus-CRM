import "server-only";
// Who is who inside Email Marketing: names, roles and module rank, read from the CRM's own
// user_roles + profiles (read-only). Used for template assignment (only to lower ranks) and owner names.
import { ROLE_LABELS, type AppRole } from "@/app/lib/roles";
import { EMAIL_ROLES, emailRank } from "./config";
import { emDb } from "./db";
import type { EmailUser } from "./guard";
import type { EmailUserOption } from "./types";

type Profile = { id: string; full_name: string | null; first_name: string | null; last_name: string | null; is_suspended: boolean | null };
const nameOf = (p: Profile | undefined) => (p ? [p.first_name, p.last_name].filter(Boolean).join(" ") || p.full_name?.trim() || "CRM user" : "CRM user");

/** Display names for any set of user ids (e.g. template / campaign owners). */
export async function userNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((x): x is string => !!x))];
  if (!unique.length) return new Map();
  const { data } = await emDb().from("profiles").select("id, full_name, first_name, last_name, is_suspended").in("id", unique);
  return new Map(((data ?? []) as Profile[]).map((p) => [p.id, nameOf(p)]));
}

/** Every active user who can open Email Marketing, with their module rank. */
export async function moduleUsers(): Promise<EmailUserOption[]> {
  const db = emDb();
  const { data: roleRows } = await db.from("user_roles").select("user_id, role").in("role", EMAIL_ROLES as unknown as string[]);
  const byUser = new Map<string, string[]>();
  for (const r of (roleRows ?? []) as { user_id: string; role: string }[]) byUser.set(r.user_id, [...(byUser.get(r.user_id) ?? []), r.role]);
  if (!byUser.size) return [];
  const { data: profiles } = await db.from("profiles").select("id, full_name, first_name, last_name, is_suspended").in("id", [...byUser.keys()]);
  return ((profiles ?? []) as Profile[]).filter((p) => !p.is_suspended).map((p) => {
    const roles = byUser.get(p.id) ?? [];
    const rank = emailRank(roles);
    const top = (EMAIL_ROLES as readonly string[]).find((r) => roles.includes(r)) ?? roles[0];
    return { id: p.id, name: nameOf(p), role: ROLE_LABELS[top as AppRole] ?? top, rank };
  }).sort((a, b) => b.rank - a.rank || a.name.localeCompare(b.name));
}

/** People this user may assign templates to: active module users of a strictly lower rank. */
export async function assignableUsers(user: EmailUser): Promise<EmailUserOption[]> {
  return (await moduleUsers()).filter((u) => u.id !== user.userId && u.rank < user.rank);
}
