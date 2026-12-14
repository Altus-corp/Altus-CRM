import "server-only";
import { sql } from "kysely";
import { z } from "zod";
import {
  FEATURES,
  FEATURE_SCOPES,
  ROLES,
  type Feature,
  type Role,
  type Scope,
} from "@lms/features/authorization/domain/permissions";
import { settingsSchema, type SettingKey, type Settings } from "@lms/config/settings-defaults";
import { audit } from "@lms/lib/server/audit";
import { hasRole, scopeOf, type Actor } from "@lms/lib/server/auth";
import { jsonb, withSystem } from "@lms/lib/server/db";
import { integrationStatuses } from "@lms/lib/server/integrations/status";
import { readSettings } from "@lms/lib/server/settings";
import {
  ForbiddenError,
  NotFoundError,
  RuleViolationError,
  ValidationError,
} from "@lms/lib/shared/errors";

/**
 * Z7 "LMS rules and visibility" (access by role + control rules) and Admin → Configuration
 * (products, lead stages, call resolutions, subjects, tags, working days, holidays, time
 * zone, integration status). Every change is audited with the old and new value.
 */

/** Cells nobody may change (AMB-16); the database refuses them too. */
export const LOCKED: ReadonlyArray<{ role: Role; feature: Feature }> = [
  { role: "ambassador", feature: "staff_learning_columns" },
  { role: "admin", feature: "content_rules" },
];

/** Z7 control rules, grouped as on the screen. Org keys live in Configuration. */
export const RULE_GROUPS: { title: string; keys: SettingKey[] }[] = [
  {
    title: "Learning",
    keys: [
      "learning.up_next_count",
      "learning.watch_threshold_percent",
      "learning.max_playback_rate",
      "learning.unlock_after_faq_pass",
      "learning.show_own_faq_score",
      "learning.show_answers",
      "learning.reminder_cap_per_day",
      "learning.escalate_delay_days",
      "learning.auto_nudge_days",
      "learning.low_faq_escalate_count",
      "learning.path_complete_target_percent",
    ],
  },
  {
    title: "Sharing",
    keys: [
      "shares.link_expiry_days",
      "shares.introducer_credit_days",
      "shares.nudge_after_hours",
      "shares.nudge_interval_days",
    ],
  },
  {
    title: "Follow-up",
    keys: [
      "followups.due_hour",
      "followups.call_requested_hours",
      "followups.escalate_hours",
      "followups.red_after_hours",
      "followups.within_24h_target_percent",
    ],
  },
  {
    title: "Nurture and dashboards",
    keys: [
      "nurture.window_start",
      "nurture.window_end",
      "dashboard.leaderboard_enabled",
      "dashboard.leaderboard_scope",
    ],
  },
  { title: "Privacy", keys: ["privacy.retention_months"] },
];

export const CONFIG_KEYS: SettingKey[] = ["org.timezone", "org.working_days", "help.markdown"];

function rulesAccess(actor: Actor): "view" | "edit" {
  const s = scopeOf(actor, "content_rules");
  if (s === "edit") return "edit";
  if (s === "view") return "view";
  throw new NotFoundError();
}

function requireAdmin(actor: Actor) {
  if (!hasRole(actor, "admin")) throw new NotFoundError();
}

// ───────────────────────────── Z7 · LMS rules ─────────────────────────────

export async function getRules(actor: Actor) {
  const mode = rulesAccess(actor);
  return withSystem(async (tx) => {
    const rows = await tx
      .selectFrom("role_permissions")
      .select(["role", "feature", "scope"])
      .execute();
    const matrix = {} as Record<Feature, Record<Role, Scope>>;
    for (const f of FEATURES) matrix[f] = {} as Record<Role, Scope>;
    for (const r of rows) matrix[r.feature as Feature][r.role as Role] = r.scope as Scope;
    for (const f of FEATURES) for (const role of ROLES) matrix[f][role] ??= "none";
    return { mode, matrix, settings: await readSettings(tx) };
  });
}

export const permissionSchema = z.object({
  role: z.enum(ROLES),
  feature: z.enum(FEATURES),
  scope: z.string(),
});

export async function savePermission(
  actor: Actor,
  input: z.output<typeof permissionSchema>,
  requestId: string,
) {
  if (rulesAccess(actor) !== "edit") throw new ForbiddenError();
  const { role, feature, scope } = input;
  if (!(FEATURE_SCOPES[feature] as readonly string[]).includes(scope))
    throw new ValidationError({ scope: ["Not a choice for this feature."] });
  if (LOCKED.some((l) => l.role === role && l.feature === feature))
    throw new RuleViolationError("LOCKED", "This permission is fixed and can't be changed.");
  return withSystem(async (tx) => {
    const before = await tx
      .selectFrom("role_permissions")
      .select("scope")
      .where("role", "=", role)
      .where("feature", "=", feature)
      .executeTakeFirst();
    await sql`insert into lms.role_permissions (role, feature, scope, updated_by, updated_at)
      values (${role}::lms.lms_role, ${feature}::lms.lms_feature, ${scope}::lms.lms_scope, ${actor.id}, now())
      on conflict (role, feature) do update set scope = excluded.scope,
        updated_by = excluded.updated_by, updated_at = now()`.execute(tx);
    await audit(tx, {
      actor,
      action: "rules.permission",
      entityType: "role_permission",
      entityId: `${role}:${feature}`,
      before: { scope: before?.scope ?? "none" },
      after: { scope },
      requestId,
    });
    return { role, feature, scope };
  });
}

/** Partial update of settings; each value is checked by its own schema. */
export async function saveSettings(
  actor: Actor,
  values: Record<string, unknown>,
  requestId: string,
  allowed: SettingKey[],
) {
  const fields: Record<string, string[]> = {};
  const parsed: Partial<Settings> = {};
  for (const [key, value] of Object.entries(values)) {
    if (!allowed.includes(key as SettingKey)) {
      fields[key] = ["Can't be changed here."];
      continue;
    }
    const result = settingsSchema.shape[key as SettingKey].safeParse(value);
    if (result.success) (parsed as Record<string, unknown>)[key] = result.data;
    else fields[key] = result.error.issues.map((i) => i.message);
  }
  if (parsed["nurture.window_start"] !== undefined || parsed["nurture.window_end"] !== undefined) {
    const current = await withSystem((tx) => readSettings(tx));
    const start = parsed["nurture.window_start"] ?? current["nurture.window_start"];
    const end = parsed["nurture.window_end"] ?? current["nurture.window_end"];
    if (start >= end) fields["nurture.window_end"] = ["Must be after the start."];
  }
  if (Object.keys(fields).length) throw new ValidationError(fields);
  return withSystem(async (tx) => {
    const current = await readSettings(tx);
    const changed: string[] = [];
    for (const [key, value] of Object.entries(parsed)) {
      const old = current[key as SettingKey];
      if (JSON.stringify(old) === JSON.stringify(value)) continue;
      await tx
        .insertInto("settings")
        .values({ key, value: jsonb(value), updated_by: actor.id })
        .onConflict((oc) =>
          oc
            .column("key")
            .doUpdateSet({ value: jsonb(value), updated_by: actor.id, updated_at: new Date() }),
        )
        .execute();
      await audit(tx, {
        actor,
        action: "settings.update",
        entityType: "setting",
        entityId: key,
        before: { value: old },
        after: { value },
        requestId,
      });
      changed.push(key);
    }
    return { changed };
  });
}

export async function saveRules(actor: Actor, values: Record<string, unknown>, requestId: string) {
  if (rulesAccess(actor) !== "edit") throw new ForbiddenError();
  return saveSettings(
    actor,
    values,
    requestId,
    RULE_GROUPS.flatMap((g) => g.keys),
  );
}

// ───────────────────────────── Configuration ─────────────────────────────

export async function getConfig(actor: Actor) {
  requireAdmin(actor);
  return withSystem(async (tx) => ({
    products: await tx
      .selectFrom("products")
      .select(["id", "code", "name", "active"])
      .orderBy("code")
      .execute(),
    stages: await tx
      .selectFrom("lead_stages as s")
      .leftJoin("products as p", "p.id", "s.product_id")
      .select([
        "s.id",
        "s.label",
        "s.kind",
        "s.position",
        "s.is_initial",
        "s.active",
        "p.code as product",
      ])
      .orderBy("p.code", "asc")
      .orderBy("s.position")
      .execute(),
    resolutions: await tx
      .selectFrom("call_resolutions as r")
      .leftJoin("products as p", "p.id", "r.product_id")
      .select(["r.id", "r.label", "r.effect", "r.position", "r.active", "p.code as product"])
      .orderBy("p.code", "asc")
      .orderBy("r.position")
      .execute(),
    subjects: await tx.selectFrom("subjects").select(["id", "name"]).orderBy("name").execute(),
    tags: await tx.selectFrom("tags").select(["id", "name"]).orderBy("name").execute(),
    holidays: await tx
      .selectFrom("holidays")
      .select([sql<string>`to_char(date, 'YYYY-MM-DD')`.as("date"), "label"])
      .orderBy("date")
      .execute(),
    settings: await readSettings(tx),
    integrations: integrationStatuses(),
  }));
}

const STAGE_KINDS = ["open", "meeting", "won", "lost"] as const;
const EFFECTS = ["none", "meeting", "callback", "not_interested", "dnd", "unreachable"] as const;

export const configSchemas = {
  products: z.object({
    id: z.uuid().optional(),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z][A-Z0-9_]{1,19}$/, "2–20 capitals, digits or _ (starts with a letter)."),
    name: z.string().trim().min(2, "Enter a name.").max(80),
    active: z.boolean().default(true),
  }),
  stages: z.object({
    id: z.uuid().optional(),
    label: z.string().trim().min(2, "Enter a name.").max(60),
    kind: z.enum(STAGE_KINDS),
    active: z.boolean().default(true),
  }),
  resolutions: z.object({
    id: z.uuid().optional(),
    label: z.string().trim().min(2, "Enter a name.").max(60),
    effect: z.enum(EFFECTS),
    active: z.boolean().default(true),
  }),
  subjects: z.object({
    id: z.uuid().optional(),
    name: z.string().trim().min(2, "Enter a name.").max(60),
  }),
  tags: z.object({
    id: z.uuid().optional(),
    name: z.string().trim().min(2, "Enter a name.").max(40),
  }),
  holidays: z.object({
    date: z.iso.date("Pick a date."),
    label: z.string().trim().min(2, "Enter a name.").max(80),
  }),
} as const;

export type ConfigKind = keyof typeof configSchemas;
export const CONFIG_KINDS = Object.keys(configSchemas) as ConfigKind[];

/** Adds or edits one configuration row. Existing rows are never deleted (history uses them). */
export async function saveConfig(actor: Actor, kind: ConfigKind, raw: unknown, requestId: string) {
  requireAdmin(actor);
  const result = configSchemas[kind].safeParse(raw);
  if (!result.success) {
    const fields: Record<string, string[]> = {};
    for (const i of result.error.issues) (fields[i.path.join(".") || "_"] ??= []).push(i.message);
    throw new ValidationError(fields);
  }
  const input = result.data as Record<string, unknown> & { id?: string };
  return withSystem(async (tx) => {
    let id: string;
    let before: unknown = null;
    switch (kind) {
      case "products":
      case "subjects":
      case "tags": {
        const table = kind;
        const values =
          kind === "products"
            ? {
                code: input.code as string,
                name: input.name as string,
                active: input.active as boolean,
              }
            : { name: input.name as string };
        if (input.id) {
          before = await tx
            .selectFrom(table)
            .selectAll()
            .where("id", "=", input.id)
            .executeTakeFirst();
          if (!before) throw new NotFoundError();
          await tx.updateTable(table).set(values).where("id", "=", input.id).execute();
          id = input.id;
        } else {
          id = (await tx.insertInto(table).values(values).returning("id").executeTakeFirstOrThrow())
            .id;
        }
        break;
      }
      case "stages":
      case "resolutions": {
        const table = kind === "stages" ? "lead_stages" : "call_resolutions";
        const values =
          kind === "stages"
            ? {
                label: input.label as string,
                kind: input.kind as (typeof STAGE_KINDS)[number],
                active: input.active as boolean,
              }
            : {
                label: input.label as string,
                effect: input.effect as (typeof EFFECTS)[number],
                active: input.active as boolean,
              };
        if (input.id) {
          before = await tx
            .selectFrom(table)
            .selectAll()
            .where("id", "=", input.id)
            .executeTakeFirst();
          if (!before) throw new NotFoundError();
          if (kind === "stages" && (before as { is_initial: boolean }).is_initial && !input.active)
            throw new RuleViolationError(
              "INITIAL_STAGE",
              "The first stage of new leads can't be turned off.",
            );
          await tx.updateTable(table).set(values).where("id", "=", input.id).execute();
          id = input.id;
        } else {
          const next = await sql<{ n: number }>`select coalesce(max(position), 0)::int + 1 as n
            from ${sql.table(`lms.${table}`)} where product_id is null`.execute(tx);
          id = (
            await tx
              .insertInto(table)
              .values({ ...values, position: next.rows[0]!.n })
              .returning("id")
              .executeTakeFirstOrThrow()
          ).id;
        }
        break;
      }
      case "holidays": {
        const date = input.date as string;
        before =
          (await tx
            .selectFrom("holidays")
            .selectAll()
            .where("date", "=", date)
            .executeTakeFirst()) ?? null;
        await tx
          .insertInto("holidays")
          .values({ date, label: input.label as string })
          .onConflict((oc) => oc.column("date").doUpdateSet({ label: input.label as string }))
          .execute();
        id = date;
        break;
      }
    }
    await audit(tx, {
      actor,
      action: `config.${kind}`,
      entityType: kind,
      entityId: id,
      before,
      after: input,
      requestId,
    });
    return { id };
  });
}

export async function removeHoliday(actor: Actor, date: string, requestId: string) {
  requireAdmin(actor);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new NotFoundError();
  return withSystem(async (tx) => {
    const row = await tx
      .deleteFrom("holidays")
      .where("date", "=", date)
      .returningAll()
      .executeTakeFirst();
    if (!row) throw new NotFoundError();
    await audit(tx, {
      actor,
      action: "config.holidays.remove",
      entityType: "holidays",
      entityId: date,
      before: row,
      requestId,
    });
    return { ok: true };
  });
}

export async function saveOrgSettings(
  actor: Actor,
  values: Record<string, unknown>,
  requestId: string,
) {
  requireAdmin(actor);
  if (typeof values["org.timezone"] === "string") {
    try {
      new Intl.DateTimeFormat("en", { timeZone: values["org.timezone"] });
    } catch {
      throw new ValidationError({ "org.timezone": ["Not a known time zone."] });
    }
  }
  return saveSettings(actor, values, requestId, CONFIG_KEYS);
}
