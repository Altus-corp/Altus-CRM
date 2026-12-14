import "server-only";
import { redirect } from "next/navigation";
import { after, connection } from "next/server";
import { cache } from "react";
import {
  isStaffRoles,
  primaryRole,
  resolvePermissions,
  type Feature,
  type PermissionMap,
  type PermissionRow,
  type Role,
  type Scope,
} from "@lms/features/authorization/domain/permissions";
import { NotFoundError, SuspendedError, UnauthenticatedError } from "@lms/lib/shared/errors";
import { withSystem, type Actor as DbActor } from "./db";
import { authClient } from "./supabase";

/**
 * Who is calling (04 §6 layer 2). Every service starts from an Actor.
 * The Supabase session (cookie) proves identity; the LMS's own tables decide status,
 * roles and permission scopes, so suspension and role changes apply on the next request.
 */
export type Actor = Omit<DbActor, "roles"> & {
  roles: readonly Role[];
  name: string;
  email: string;
  mobile: string | null;
  primaryRole: Role;
  isStaff: boolean;
  permissions: PermissionMap;
};

type Resolved = { kind: "none" } | { kind: "suspended" } | { kind: "ok"; actor: Actor };

const resolve = cache(async (): Promise<Resolved> => {
  // Everything after sign-in is per request (and reads the clock), never prerendered.
  await connection();
  const supabase = await authClient();
  const { data } = await supabase.auth.getClaims();
  const sub = data?.claims?.sub;
  if (typeof sub !== "string") return { kind: "none" };

  const loaded = await withSystem(async (tx) => {
    const user = await tx
      .selectFrom("users")
      .select(["id", "full_name", "email", "mobile_e164", "status", "last_seen_at"])
      .where("id", "=", sub)
      .executeTakeFirst();
    if (!user) return null;
    const roles = await tx
      .selectFrom("user_roles")
      .select("role")
      .where("user_id", "=", sub)
      .execute();
    const matrix = await tx
      .selectFrom("role_permissions")
      .select(["role", "feature", "scope"])
      .execute();
    return { user, roles: roles.map((r) => r.role as Role), matrix: matrix as PermissionRow[] };
  });
  if (!loaded) return { kind: "none" };
  if (loaded.user.status === "suspended") return { kind: "suspended" };

  const { user, roles } = loaded;
  if (
    user.status === "invited" ||
    !user.last_seen_at ||
    Date.now() - user.last_seen_at.getTime() > 5 * 60_000
  ) {
    // First sign-in activates an invited account; otherwise a cheap "last seen" touch.
    after(() =>
      withSystem((tx) =>
        tx
          .updateTable("users")
          .set((eb) => ({
            last_seen_at: new Date(),
            status: "active",
            activated_at: eb.fn.coalesce("activated_at", eb.val(new Date())),
          }))
          .where("id", "=", user.id)
          .where("status", "<>", "suspended")
          .execute(),
      ),
    );
  }

  return {
    kind: "ok",
    actor: {
      id: user.id,
      roles,
      name: user.full_name,
      email: user.email,
      mobile: user.mobile_e164,
      primaryRole: primaryRole(roles),
      isStaff: isStaffRoles(roles),
      permissions: resolvePermissions(roles, loaded.matrix),
    },
  };
});

/** For API routes: the actor, or a 401/403 error. */
export async function requireActor(): Promise<Actor> {
  const r = await resolve();
  if (r.kind === "none") throw new UnauthenticatedError();
  if (r.kind === "suspended") throw new SuspendedError();
  return r.actor;
}

/** For pages: the actor, or a redirect to sign-in / the suspended page. */
export async function requirePageActor(): Promise<Actor> {
  const r = await resolve();
  if (r.kind === "none") redirect("/login");
  if (r.kind === "suspended") redirect("/suspended");
  return r.actor;
}

export async function currentActorOrNull(): Promise<Actor | null> {
  const r = await resolve();
  return r.kind === "ok" ? r.actor : null;
}

export function hasRole(actor: Actor, ...roles: Role[]): boolean {
  return roles.some((r) => actor.roles.includes(r));
}

/** 404 when the role may not open the resource at all (scope "None" → 404, 04 §2). */
export function requireRole(actor: Actor, ...roles: Role[]): void {
  if (!hasRole(actor, ...roles)) throw new NotFoundError();
}

export function scopeOf(actor: Actor, feature: Feature): Scope {
  return actor.permissions[feature];
}

/** Page variant of requireRole. */
export async function requirePageRole(...roles: Role[]): Promise<Actor> {
  const actor = await requirePageActor();
  if (!hasRole(actor, ...roles)) redirect("/dashboard");
  return actor;
}

/**
 * The Actor for a user id, for background jobs that act on someone's behalf (weekly reports
 * use the recipient's own scope). Null for unknown or suspended users. No session involved.
 */
export async function actorForUser(userId: string): Promise<Actor | null> {
  const loaded = await withSystem(async (tx) => {
    const user = await tx
      .selectFrom("users")
      .select(["id", "full_name", "email", "mobile_e164", "status"])
      .where("id", "=", userId)
      .executeTakeFirst();
    if (!user || user.status === "suspended") return null;
    const roles = await tx
      .selectFrom("user_roles")
      .select("role")
      .where("user_id", "=", userId)
      .execute();
    const matrix = await tx
      .selectFrom("role_permissions")
      .select(["role", "feature", "scope"])
      .execute();
    return { user, roles: roles.map((r) => r.role as Role), matrix: matrix as PermissionRow[] };
  });
  if (!loaded) return null;
  return {
    id: loaded.user.id,
    roles: loaded.roles,
    name: loaded.user.full_name,
    email: loaded.user.email,
    mobile: loaded.user.mobile_e164,
    primaryRole: primaryRole(loaded.roles),
    isStaff: isStaffRoles(loaded.roles),
    permissions: resolvePermissions(loaded.roles, loaded.matrix),
  };
}
