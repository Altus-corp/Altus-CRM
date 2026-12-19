import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { isAmbassadorWorkspace } from "@/app/lib/roles";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

// My Ambassadors for the signed-in Ambassador in the mobile app: the Junior Ambassadors who joined through
// their referral leads. Read-only, and only this Ambassador's own juniors. Same rules as the web's
// app/dashboard/senior-ambassadors/page.tsx (ambassador_hierarchy, else rebuilt from the original Channel
// Partner referral). Profiles have no email column, so a junior's email comes from their own login.

type Profile = { id: string; first_name: string | null; last_name: string | null; full_name: string | null; phone: string | null };
type LeadContact = { first_name: string | null; last_name: string | null; phone: string | null; email: string | null };
type Junior = { id: string; name: string; phone: string | null; email: string | null; linkedAt: string };

const one = <T,>(value: T | T[] | null) => (Array.isArray(value) ? value[0] ?? null : value);
const displayName = (profile?: Profile) =>
  profile ? [profile.first_name, profile.last_name].filter(Boolean).join(" ") || profile.full_name || "Unnamed Ambassador" : "Unavailable Ambassador";
const isMissingHierarchyTable = (code: string | undefined) => ["42P01", "PGRST205"].includes(code ?? "");

export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  if (!isAmbassadorWorkspace(user.roles)) return mobileError("This is for Ambassadors.", 403);
  try {
    const db = createAdminClient();
    const { data: hierarchy, error } = await db
      .from("ambassador_hierarchy")
      .select("junior_ambassador_id, created_at")
      .eq("senior_ambassador_id", user.userId)
      .order("updated_at", { ascending: false });
    if (error && !isMissingHierarchyTable(error.code)) return mobileError("Unable to load your Junior Ambassadors.", 500);

    let juniors: Junior[];
    if (hierarchy?.length) {
      const ids = [...new Set(hierarchy.map((row) => row.junior_ambassador_id as string))];
      const { data: profiles, error: profilesError } = await db.from("profiles").select("id, first_name, last_name, full_name, phone").in("id", ids);
      if (profilesError) return mobileError("Unable to load your Junior Ambassadors.", 500);
      const byId = new Map(((profiles ?? []) as Profile[]).map((p) => [p.id, p]));
      const emails = await Promise.all(ids.map(async (id) => [id, (await db.auth.admin.getUserById(id)).data.user?.email ?? null] as const));
      const emailById = new Map(emails);
      juniors = hierarchy.map((row) => {
        const id = row.junior_ambassador_id as string;
        const profile = byId.get(id);
        return { id, name: displayName(profile), phone: profile?.phone ?? null, email: emailById.get(id) ?? null, linkedAt: row.created_at as string };
      });
    } else {
      // Older records can predate ambassador_hierarchy: rebuild from the Channel Partner referral, as the web does.
      const { data: assignments, error: assignmentsError } = await db
        .from("lead_product_assignments")
        .select("id, lead_id, updated_at, lead:leads(first_name, last_name, phone, email)")
        .eq("is_ambassador", true)
        .eq("is_active", true)
        .order("updated_at", { ascending: false })
        .limit(500);
      if (assignmentsError) return mobileError("Unable to load your Junior Ambassadors.", 500);
      const records = assignments ?? [];
      const leadIds = [...new Set(records.map((r) => r.lead_id as string))];
      const [{ data: partners, error: partnersError }, { data: selections, error: selectionsError }] = leadIds.length
        ? await Promise.all([
            db.from("lead_channel_partners").select("lead_id, ambassador_id, assigned_at").in("lead_id", leadIds).order("assigned_at", { ascending: false, nullsFirst: false }),
            db.from("lead_senior_ambassadors").select("lead_id, senior_ambassador_id").in("lead_id", leadIds),
          ])
        : [{ data: [], error: null }, { data: [], error: null }];
      if (partnersError || (selectionsError && !isMissingHierarchyTable(selectionsError.code))) return mobileError("Unable to load your Junior Ambassadors.", 500);
      const seniorByLead = new Map<string, string>();
      for (const p of partners ?? []) if (!seniorByLead.has(p.lead_id as string)) seniorByLead.set(p.lead_id as string, p.ambassador_id as string);
      const selectedByLead = new Map((selections ?? []).map((s) => [s.lead_id as string, s.senior_ambassador_id as string]));
      juniors = records.flatMap((record) => {
        const seniorId = selectedByLead.get(record.lead_id as string) ?? seniorByLead.get(record.lead_id as string);
        const lead = one(record.lead as LeadContact | LeadContact[] | null);
        if (seniorId !== user.userId || !lead) return [];
        return [{ id: record.id as string, name: [lead.first_name, lead.last_name].filter(Boolean).join(" ") || "Unnamed Ambassador", phone: lead.phone, email: lead.email, linkedAt: record.updated_at as string }];
      });
    }
    return mobileJson({ juniors });
  } catch {
    return mobileError("Unable to load your Junior Ambassadors.", 500);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
