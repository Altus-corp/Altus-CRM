import "server-only";
import { sql } from "kysely";
import type { z } from "zod";
import { ensurePlanForAmbassador, recalcPlanDates } from "@lms/features/learning/services/plan";
import { renderTemplate } from "@lms/features/messaging/services/templates";
import type { Role } from "@lms/features/authorization/domain/permissions";
import { getEnv } from "@lms/config/env";
import { audit } from "@lms/lib/server/audit";
import type { Actor } from "@lms/lib/server/auth";
import { withSystem, withUser, type Tx } from "@lms/lib/server/db";
import { enqueueMessage } from "@lms/lib/server/outbox/outbox";
import { kickOutbox } from "@lms/lib/server/outbox/kick";
import { adminClient } from "@lms/lib/server/supabase";
import { readCalendar, readSettings } from "@lms/lib/server/settings";
import { addDays, atLocalTime, nextWorkingDay } from "@lms/lib/shared/dates";
import {
  ConflictError,
  NotFoundError,
  RuleViolationError,
  ValidationError,
} from "@lms/lib/shared/errors";
import type { createUserSchema, teamSchema, updateUserSchema } from "../schemas";

/**
 * Users and teams (F3, Admin → Users). Auth accounts live in Supabase Auth; the LMS
 * profile, roles and organisation live in schema lms. Every change is audited.
 */

type CreateUser = z.output<typeof createUserSchema>;
type UpdateUser = z.output<typeof updateUserSchema>;

export type UserListRow = {
  id: string;
  fullName: string;
  email: string;
  mobile: string | null;
  status: "invited" | "active" | "suspended";
  roles: Role[];
  salesExecutiveName: string | null;
  teamName: string | null;
  joinedOn: string | null;
  lastSeenAt: Date | null;
  inviteFailed: boolean;
};

export async function listUsers(
  actor: Actor,
  filter: { q?: string; role?: Role; status?: string },
) {
  return withUser(actor, async (tx) => {
    let query = tx
      .selectFrom("users as u")
      .leftJoin("ambassador_profiles as ap", "ap.user_id", "u.id")
      .leftJoin("users as se", "se.id", "ap.sales_executive_id")
      .leftJoin("sales_team_members as tm", "tm.user_id", "u.id")
      .leftJoin("sales_teams as t", "t.id", "tm.team_id")
      .select((eb) => [
        "u.id",
        "u.full_name",
        "u.email",
        "u.mobile_e164",
        "u.status",
        "u.last_seen_at",
        "se.full_name as se_name",
        "t.name as team_name",
        sql<string | null>`to_char(ap.joined_on, 'YYYY-MM-DD')`.as("joined_on"),
        eb
          .selectFrom("user_roles as r")
          .select(sql<Role[]>`coalesce(array_agg(r.role::text order by r.role), '{}')`.as("roles"))
          .whereRef("r.user_id", "=", "u.id")
          .as("roles"),
      ])
      .orderBy("u.full_name");
    if (filter.q) {
      const q = `%${filter.q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      query = query.where((eb) =>
        eb.or([eb("u.full_name", "ilike", q), eb(sql`u.email::text`, "ilike", q)]),
      );
    }
    if (
      filter.status === "invited" ||
      filter.status === "active" ||
      filter.status === "suspended"
    ) {
      query = query.where("u.status", "=", filter.status);
    }
    if (filter.role) {
      const role = filter.role;
      query = query.where((eb) =>
        eb.exists(
          eb
            .selectFrom("user_roles as r2")
            .select("r2.user_id")
            .whereRef("r2.user_id", "=", "u.id")
            .where("r2.role", "=", role),
        ),
      );
    }
    const rows = await query.execute();
    // The outbox is system-only (no grant to authenticated): look up failed invites for the
    // users RLS already let this actor see.
    const ids = rows.map((r) => r.id);
    const failed = new Set(
      ids.length === 0
        ? []
        : (
            await withSystem((sys) =>
              sys
                .selectFrom("outbound_messages")
                .select("related_id")
                .distinct()
                .where("related_type", "=", "user_invite")
                .where("status", "=", "failed")
                .where("related_id", "in", ids)
                .execute(),
            )
          ).map((m) => m.related_id),
    );
    return rows.map((r): UserListRow => ({
      id: r.id,
      fullName: r.full_name,
      email: r.email,
      mobile: r.mobile_e164,
      status: r.status,
      roles: (r.roles ?? []) as Role[],
      salesExecutiveName: r.se_name,
      teamName: r.team_name,
      joinedOn: r.joined_on,
      lastSeenAt: r.last_seen_at,
      inviteFailed: failed.has(r.id),
    }));
  });
}

export async function getUserDetail(actor: Actor, userId: string) {
  return withUser(actor, async (tx) => {
    const user = await tx
      .selectFrom("users as u")
      .leftJoin("ambassador_profiles as ap", "ap.user_id", "u.id")
      .leftJoin("sales_team_members as tm", "tm.user_id", "u.id")
      .select([
        "u.id",
        "u.full_name",
        "u.email",
        "u.mobile_e164",
        "u.status",
        "u.suspended_reason",
        "u.created_at",
        "u.last_seen_at",
        "ap.sales_executive_id",
        sql<string | null>`to_char(ap.joined_on, 'YYYY-MM-DD')`.as("joined_on"),
        sql<string | null>`to_char(ap.agreement_signed_on, 'YYYY-MM-DD')`.as("agreement_signed_on"),
        "ap.city",
        "ap.region",
        "tm.team_id",
      ])
      .where("u.id", "=", userId)
      .executeTakeFirst();
    if (!user) throw new NotFoundError("User not found.");
    const roles = await tx
      .selectFrom("user_roles")
      .select("role")
      .where("user_id", "=", userId)
      .execute();
    return { ...user, roles: roles.map((r) => r.role as Role) };
  });
}

/** People to choose from in the Admin forms. */
export async function listOrgOptions(actor: Actor) {
  return withUser(actor, async (tx) => {
    const ses = await tx
      .selectFrom("users as u")
      .innerJoin("user_roles as r", "r.user_id", "u.id")
      .select(["u.id", "u.full_name"])
      .where("r.role", "=", "sales_executive")
      .where("u.status", "<>", "suspended")
      .orderBy("u.full_name")
      .execute();
    const managers = await tx
      .selectFrom("users as u")
      .innerJoin("user_roles as r", "r.user_id", "u.id")
      .select(["u.id", "u.full_name"])
      .where("r.role", "=", "sales_manager")
      .where("u.status", "<>", "suspended")
      .orderBy("u.full_name")
      .execute();
    const teams = await tx
      .selectFrom("sales_teams as t")
      .innerJoin("users as m", "m.id", "t.manager_id")
      .select((eb) => [
        "t.id",
        "t.name",
        "t.manager_id",
        "m.full_name as manager_name",
        eb
          .selectFrom("sales_team_members as tm")
          .select(eb.fn.countAll<string>().as("n"))
          .whereRef("tm.team_id", "=", "t.id")
          .as("members"),
      ])
      .orderBy("t.name")
      .execute();
    return {
      salesExecutives: ses.map((s) => ({ id: s.id, name: s.full_name })),
      managers: managers.map((m) => ({ id: m.id, name: m.full_name })),
      teams: teams.map((t) => ({
        id: t.id,
        name: t.name,
        managerId: t.manager_id,
        managerName: t.manager_name,
        members: Number(t.members ?? 0),
      })),
    };
  });
}

/** A one-time set-password link (Supabase recovery token, verified at /auth/confirm). */
export async function createPasswordLink(email: string): Promise<string> {
  const { data, error } = await adminClient().auth.admin.generateLink({ type: "recovery", email });
  if (error || !data.properties?.hashed_token) {
    throw new RuleViolationError("LINK_FAILED", "Could not create a sign-in link. Try again.");
  }
  const url = new URL("/auth/confirm", getEnv().APP_URL);
  url.searchParams.set("token_hash", data.properties.hashed_token);
  url.searchParams.set("type", "recovery");
  return url.toString();
}

async function queueLoginEmail(
  tx: Tx,
  user: { id: string; email: string; fullName: string },
  link: string,
  purpose: "login_invite" | "password_reset",
  createdBy: string | null,
) {
  const msg = await renderTemplate(tx, purpose, "email", { name: user.fullName, link });
  await enqueueMessage(tx, {
    channel: "email",
    to: user.email,
    ...(msg.subject ? { subject: msg.subject } : {}),
    body: msg.body,
    templateId: msg.templateId,
    relatedType: purpose === "login_invite" ? "user_invite" : "password_reset",
    relatedId: user.id,
    ...(createdBy ? { createdBy } : {}),
    redactAfterSend: true,
    idempotencyKey: `${purpose}:${user.id}:${Date.now()}`,
  });
}

async function assertSalesExecutive(tx: Tx, id: string) {
  const ok = await tx
    .selectFrom("user_roles")
    .select("user_id")
    .where("user_id", "=", id)
    .where("role", "=", "sales_executive")
    .executeTakeFirst();
  if (!ok)
    throw new ValidationError({ salesExecutiveId: ["This person is not a Sales Executive."] });
}

/**
 * F3.03–F3.06: create the account, profile and roles; for an Ambassador also the learning
 * plan and a welcome-call task for the SE (AMB-13); then queue the set-password email.
 * Returns the set-password link so the Admin can also share it by WhatsApp.
 */
export async function createUser(actor: Actor, input: CreateUser, requestId: string) {
  const admin = adminClient();
  const created = await admin.auth.admin.createUser({
    email: input.email,
    email_confirm: true,
    user_metadata: { full_name: input.fullName },
  });
  if (created.error || !created.data.user) {
    if (created.error?.message.toLowerCase().includes("already")) {
      throw new ValidationError({ email: ["A user with this email already exists."] });
    }
    throw new RuleViolationError("AUTH_ERROR", "Could not create the sign-in account. Try again.");
  }
  const authId = created.data.user.id;

  try {
    await withSystem(async (tx) => {
      const settings = await readSettings(tx);
      if (input.mobile) {
        const taken = await tx
          .selectFrom("users")
          .select("id")
          .where("mobile_e164", "=", input.mobile)
          .executeTakeFirst();
        if (taken) throw new ValidationError({ mobile: ["Another user has this mobile number."] });
      }
      await tx
        .insertInto("users")
        .values({
          id: authId,
          full_name: input.fullName,
          email: input.email,
          mobile_e164: input.mobile,
          status: "invited",
          invited_at: new Date(),
          created_by: actor.id,
        })
        .execute();
      await tx
        .insertInto("user_roles")
        .values(input.roles.map((role) => ({ user_id: authId, role, granted_by: actor.id })))
        .execute();

      if (input.roles.includes("sales_executive") && input.teamId) {
        await tx
          .insertInto("sales_team_members")
          .values({ team_id: input.teamId, user_id: authId })
          .execute();
      }
      if (input.roles.includes("ambassador") && input.salesExecutiveId && input.joinedOn) {
        await assertSalesExecutive(tx, input.salesExecutiveId);
        await tx
          .insertInto("ambassador_profiles")
          .values({
            user_id: authId,
            joined_on: input.joinedOn,
            agreement_signed_on: input.agreementSignedOn ?? null,
            sales_executive_id: input.salesExecutiveId,
            city: input.city || null,
            region: input.region || null,
          })
          .execute();
        await ensurePlanForAmbassador(tx, authId);
        const cal = await readCalendar(tx, settings);
        const due = atLocalTime(
          nextWorkingDay(atLocalTime(addDays(input.joinedOn, 0), "09:00", cal.tz), cal),
          `${String(settings["followups.due_hour"]).padStart(2, "0")}:00`,
          cal.tz,
        );
        await tx
          .insertInto("tasks")
          .values({
            kind: "welcome_call",
            title: `Welcome call: ${input.fullName}`,
            details:
              "New Ambassador. Introduce yourself, explain My learning and set target dates if needed.",
            ambassador_id: authId,
            owner_id: input.salesExecutiveId,
            due_at: due,
            source_type: "user",
            source_id: authId,
          })
          .execute();
      }
      await audit(tx, {
        actor,
        action: "user.create",
        entityType: "user",
        entityId: authId,
        after: { ...input, email: input.email },
        requestId,
      });
    });
  } catch (error) {
    // Compensate: don't leave an Auth account without an LMS profile.
    await admin.auth.admin.deleteUser(authId).catch(() => undefined);
    if (isUniqueViolation(error))
      throw new ValidationError({ email: ["A user with this email already exists."] });
    throw error;
  }

  const link = await createPasswordLink(input.email);
  if (input.sendInvite) {
    await withSystem((tx) =>
      queueLoginEmail(
        tx,
        { id: authId, email: input.email, fullName: input.fullName },
        link,
        "login_invite",
        actor.id,
      ),
    );
    kickOutbox();
  }
  return { id: authId, link };
}

export async function resendInvite(actor: Actor, userId: string, requestId: string) {
  const user = await withSystem((tx) =>
    tx
      .selectFrom("users")
      .select(["id", "email", "full_name", "status"])
      .where("id", "=", userId)
      .executeTakeFirst(),
  );
  if (!user) throw new NotFoundError("User not found.");
  if (user.status === "suspended")
    throw new RuleViolationError("SUSPENDED", "Reactivate the user first.");
  const link = await createPasswordLink(user.email);
  await withSystem(async (tx) => {
    await queueLoginEmail(
      tx,
      { id: user.id, email: user.email, fullName: user.full_name },
      link,
      "login_invite",
      actor.id,
    );
    await audit(tx, {
      actor,
      action: "user.resend_login",
      entityType: "user",
      entityId: user.id,
      requestId,
    });
  });
  kickOutbox();
  return { link };
}

/** Self-service reset (always answers the same way, so it can't reveal accounts). */
export async function requestPasswordReset(email: string): Promise<void> {
  const user = await withSystem((tx) =>
    tx
      .selectFrom("users")
      .select(["id", "email", "full_name", "status"])
      .where("email", "=", email)
      .executeTakeFirst(),
  );
  if (!user || user.status === "suspended") return;
  const link = await createPasswordLink(user.email);
  await withSystem((tx) =>
    queueLoginEmail(
      tx,
      { id: user.id, email: user.email, fullName: user.full_name },
      link,
      "password_reset",
      null,
    ),
  );
  kickOutbox();
}

export async function updateUser(
  actor: Actor,
  userId: string,
  input: UpdateUser,
  requestId: string,
) {
  await withSystem(async (tx) => {
    const before = await tx
      .selectFrom("users")
      .selectAll()
      .where("id", "=", userId)
      .forUpdate()
      .executeTakeFirst();
    if (!before) throw new NotFoundError("User not found.");
    const beforeRoles = (
      await tx.selectFrom("user_roles").select("role").where("user_id", "=", userId).execute()
    ).map((r) => r.role as Role);
    const beforeProfile = await tx
      .selectFrom("ambassador_profiles")
      .selectAll()
      .where("user_id", "=", userId)
      .executeTakeFirst();

    if (input.roles) {
      if (userId === actor.id && !input.roles.includes("admin") && beforeRoles.includes("admin")) {
        throw new RuleViolationError("SELF_LOCKOUT", "You can't remove your own Admin role.");
      }
      if (beforeRoles.includes("sales_executive") && !input.roles.includes("sales_executive")) {
        const ambassadors = await tx
          .selectFrom("ambassador_profiles")
          .select("user_id")
          .where("sales_executive_id", "=", userId)
          .executeTakeFirst();
        if (ambassadors) {
          throw new RuleViolationError(
            "HAS_AMBASSADORS",
            "Move this Sales Executive's Ambassadors to someone else before removing the role.",
          );
        }
      }
      if (
        input.roles.includes("ambassador") &&
        !beforeProfile &&
        !(input.salesExecutiveId && input.joinedOn)
      ) {
        throw new ValidationError({
          salesExecutiveId: ["Pick the Sales Executive and joining date."],
        });
      }
      await tx
        .deleteFrom("user_roles")
        .where("user_id", "=", userId)
        .where("role", "not in", input.roles)
        .execute();
      await tx
        .insertInto("user_roles")
        .values(input.roles.map((role) => ({ user_id: userId, role, granted_by: actor.id })))
        .onConflict((oc) => oc.columns(["user_id", "role"]).doNothing())
        .execute();
    }
    const roles = input.roles ?? beforeRoles;

    const userPatch: Record<string, unknown> = {};
    if (input.fullName !== undefined) userPatch.full_name = input.fullName;
    if (input.mobile !== undefined) userPatch.mobile_e164 = input.mobile;
    if (Object.keys(userPatch).length) {
      await tx.updateTable("users").set(userPatch).where("id", "=", userId).execute();
    }

    if (roles.includes("ambassador")) {
      const se = input.salesExecutiveId ?? beforeProfile?.sales_executive_id;
      if (input.salesExecutiveId) await assertSalesExecutive(tx, input.salesExecutiveId);
      if (beforeProfile) {
        const patch: Record<string, unknown> = {};
        if (input.salesExecutiveId) patch.sales_executive_id = input.salesExecutiveId;
        if (input.joinedOn) patch.joined_on = input.joinedOn;
        if (input.agreementSignedOn !== undefined)
          patch.agreement_signed_on = input.agreementSignedOn;
        if (input.city !== undefined) patch.city = input.city || null;
        if (input.region !== undefined) patch.region = input.region || null;
        if (Object.keys(patch).length) {
          await tx
            .updateTable("ambassador_profiles")
            .set(patch)
            .where("user_id", "=", userId)
            .execute();
        }
        if (input.joinedOn) await recalcPlanDates(tx, userId);
        if (input.salesExecutiveId && input.salesExecutiveId !== beforeProfile.sales_executive_id) {
          // Assumption 2: reassignment moves open coaching/welcome tasks; history stays.
          await tx
            .updateTable("tasks")
            .set({ owner_id: input.salesExecutiveId })
            .where("ambassador_id", "=", userId)
            .where("lead_id", "is", null)
            .where("status", "in", ["open", "in_progress"])
            .execute();
        }
      } else if (se && input.joinedOn) {
        await tx
          .insertInto("ambassador_profiles")
          .values({
            user_id: userId,
            sales_executive_id: se,
            joined_on: input.joinedOn,
            agreement_signed_on: input.agreementSignedOn ?? null,
            city: input.city || null,
            region: input.region || null,
          })
          .execute();
        await ensurePlanForAmbassador(tx, userId);
      }
    }

    if (input.teamId !== undefined) {
      await tx.deleteFrom("sales_team_members").where("user_id", "=", userId).execute();
      if (input.teamId && roles.includes("sales_executive")) {
        await tx
          .insertInto("sales_team_members")
          .values({ team_id: input.teamId, user_id: userId })
          .execute();
      }
    }

    await audit(tx, {
      actor,
      action:
        input.roles && input.roles.join() !== beforeRoles.join()
          ? "user.roles_change"
          : "user.update",
      entityType: "user",
      entityId: userId,
      before: {
        full_name: before.full_name,
        mobile: before.mobile_e164,
        roles: beforeRoles,
        profile: beforeProfile ?? null,
      },
      after: input,
      requestId,
    });
  });
}

export async function setSuspended(
  actor: Actor,
  userId: string,
  suspend: boolean,
  reason: string | null,
  requestId: string,
) {
  if (userId === actor.id)
    throw new RuleViolationError("SELF_LOCKOUT", "You can't suspend yourself.");
  await withSystem(async (tx) => {
    const user = await tx
      .selectFrom("users")
      .select(["id", "status"])
      .where("id", "=", userId)
      .forUpdate()
      .executeTakeFirst();
    if (!user) throw new NotFoundError("User not found.");
    await tx
      .updateTable("users")
      .set(
        suspend
          ? { status: "suspended", suspended_at: new Date(), suspended_reason: reason }
          : { status: "active", suspended_at: null, suspended_reason: null },
      )
      .where("id", "=", userId)
      .execute();
    await audit(tx, {
      actor,
      action: suspend ? "user.suspend" : "user.reactivate",
      entityType: "user",
      entityId: userId,
      before: { status: user.status },
      after: { status: suspend ? "suspended" : "active", reason },
      requestId,
    });
  });
  // Ban at the Auth level too, so the session can't be refreshed (05 §9).
  const { error } = await adminClient().auth.admin.updateUserById(userId, {
    ban_duration: suspend ? "876000h" : "none",
  });
  if (error)
    throw new RuleViolationError(
      "AUTH_ERROR",
      "Saved, but the sign-in ban could not be updated. Try again.",
    );
}

export async function createTeam(
  actor: Actor,
  input: z.output<typeof teamSchema>,
  requestId: string,
) {
  return withSystem(async (tx) => {
    const isManager = await tx
      .selectFrom("user_roles")
      .select("user_id")
      .where("user_id", "=", input.managerId)
      .where("role", "=", "sales_manager")
      .executeTakeFirst();
    if (!isManager)
      throw new ValidationError({ managerId: ["This person is not a Sales Manager."] });
    const existing = await tx
      .selectFrom("sales_teams")
      .select("id")
      .where("name", "=", input.name)
      .executeTakeFirst();
    if (existing) throw new ConflictError("A team with this name already exists.");
    const team = await tx
      .insertInto("sales_teams")
      .values({ name: input.name, manager_id: input.managerId })
      .returning("id")
      .executeTakeFirstOrThrow();
    await audit(tx, {
      actor,
      action: "team.create",
      entityType: "team",
      entityId: team.id,
      after: input,
      requestId,
    });
    return team;
  });
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code: string }).code === "23505"
  );
}
