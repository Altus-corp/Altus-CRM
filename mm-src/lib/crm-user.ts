import "server-only";
import { cache } from "react";
import type { AppRole } from "@/app/lib/roles";
import { createClient } from "@/app/lib/supabase/server";

// Marketing Manager has no login of its own inside the CRM: it uses the CRM sign-in, and the CRM roles
// decide what each person can do in it (same checks as requireUser in app/lib/auth.ts, without redirects,
// so API routes can answer 401/403 instead).

export type MarketingRole = "admin" | "manager" | "agent";

/** CRM role → Marketing Manager role. Anyone without one of these roles can't open Marketing Manager. */
export function marketingRole(roles: readonly AppRole[]): MarketingRole | null {
  if (roles.includes("admin")) return "admin";
  if (roles.includes("marketing_manager")) return "manager";
  if (roles.includes("marketing_executive")) return "agent";
  return null;
}

export type MarketingUser = { id: string; email: string; name: string; role: MarketingRole };
export type MarketingSession = { user: MarketingUser } | { user: null; reason: "signed-out" | "no-access" };

export const getMarketingSession = cache(async (): Promise<MarketingSession> => {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const userId = data?.claims.sub;
  const issuedAt = data?.claims.iat;
  if (typeof userId !== "string") return { user: null, reason: "signed-out" };

  const [{ data: { user } }, { data: profile, error: profileError }, { data: roles, error: rolesError }] = await Promise.all([
    supabase.auth.getUser(),
    supabase.from("profiles").select("is_suspended, first_name, last_name, full_name, password_changed_at").eq("id", userId).single(),
    supabase.from("user_roles").select("role").eq("user_id", userId),
  ]);
  if (!user || user.app_metadata.must_change_password || profileError || !profile || profile.is_suspended) return { user: null, reason: "signed-out" };
  if (profile.password_changed_at && typeof issuedAt === "number" && Math.floor(new Date(profile.password_changed_at).getTime() / 1000) > issuedAt) {
    return { user: null, reason: "signed-out" };
  }
  if (rolesError || !roles?.length) return { user: null, reason: "signed-out" };

  const role = marketingRole(roles.map((item) => item.role as AppRole));
  if (!role) return { user: null, reason: "no-access" };
  const email = user.email?.trim().toLowerCase() ?? "";
  const name = [profile.first_name, profile.last_name].filter(Boolean).join(" ") || profile.full_name?.trim() || user.user_metadata.full_name?.trim() || email.split("@")[0] || "CRM User";
  return { user: { id: userId, email, name, role } };
});
