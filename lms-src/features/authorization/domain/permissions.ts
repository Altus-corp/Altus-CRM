/**
 * Roles, scopes and the Z7 permission matrix (04). Pure: no I/O.
 */

export const ROLES = ["ambassador", "sales_executive", "sales_manager", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  ambassador: "Ambassador",
  sales_executive: "Sales Executive",
  sales_manager: "Sales Manager",
  admin: "Admin",
};

export const FEATURES = [
  "my_learning",
  "staff_learning_columns",
  "change_target_date",
  "demo_send",
  "sent_counters",
  "demo_leads",
  "stop_nurture",
  "meet_transcripts",
  "content_rules",
] as const;
export type Feature = (typeof FEATURES)[number];

export const FEATURE_LABELS: Record<Feature, string> = {
  my_learning: "My learning",
  staff_learning_columns: "Staff learning columns",
  change_target_date: "Change target date",
  demo_send: "Demo videos · send",
  sent_counters: "Sent counters, recipients",
  demo_leads: "Demo leads",
  stop_nurture: "Stop nurture",
  meet_transcripts: "Meet transcripts",
  content_rules: "LMS content and rules",
};

export type Scope =
  | "none"
  | "own"
  | "own_team"
  | "team"
  | "full"
  | "owned"
  | "stage_only"
  | "request"
  | "yes"
  | "view"
  | "edit";

export const SCOPE_LABELS: Record<Scope, string> = {
  none: "None",
  own: "Own",
  own_team: "Own team",
  team: "Team",
  full: "Full",
  owned: "Owned",
  stage_only: "Stage only",
  request: "Request",
  yes: "Yes",
  view: "View",
  edit: "Edit",
};

/** Scopes an Admin may pick per feature in Z7. */
export const FEATURE_SCOPES: Record<Feature, readonly Scope[]> = {
  my_learning: ["none", "own"],
  staff_learning_columns: ["none", "own_team", "team", "full"],
  change_target_date: ["none", "own_team", "team", "full"],
  demo_send: ["none", "yes"],
  sent_counters: ["none", "own", "own_team", "team", "full"],
  demo_leads: ["none", "stage_only", "owned", "team", "full"],
  stop_nurture: ["none", "request", "owned", "team", "full"],
  meet_transcripts: ["none", "owned", "team", "full"],
  content_rules: ["none", "view", "edit"],
};

/** Breadth order, used to take the union of a user's roles (04 §1). */
const RANK: Record<Scope, number> = {
  none: 0,
  request: 1,
  stage_only: 2,
  own: 3,
  owned: 4,
  yes: 4,
  view: 4,
  own_team: 5,
  edit: 6,
  team: 6,
  full: 7,
};

/** Cells that can't be changed (AMB-16). */
export function isLockedCell(role: Role, feature: Feature): boolean {
  return (
    (role === "ambassador" && feature === "staff_learning_columns") ||
    (role === "admin" && feature === "content_rules")
  );
}

export type PermissionRow = { role: Role; feature: Feature; scope: Scope };
export type PermissionMap = Record<Feature, Scope>;

/** Union of the user's roles: the broadest scope per feature wins. */
export function resolvePermissions(
  roles: readonly Role[],
  matrix: readonly PermissionRow[],
): PermissionMap {
  const result = Object.fromEntries(FEATURES.map((f) => [f, "none"])) as PermissionMap;
  for (const row of matrix) {
    if (!roles.includes(row.role)) continue;
    if (RANK[row.scope] > RANK[result[row.feature]]) result[row.feature] = row.scope;
  }
  return result;
}

/** Highest role decides the home dashboard (04 §1). */
export function primaryRole(roles: readonly Role[]): Role {
  for (const role of ["admin", "sales_manager", "sales_executive", "ambassador"] as const) {
    if (roles.includes(role)) return role;
  }
  return "ambassador";
}

export function isStaffRoles(roles: readonly Role[]): boolean {
  return roles.some((r) => r !== "ambassador");
}
