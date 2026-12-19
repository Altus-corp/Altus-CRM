import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { isAmbassadorWorkspace } from "@/app/lib/roles";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

// For the signed-in Ambassador's own workspace in the mobile app (not app/api/mobile/ambassadors/*, which is the
// sales team's view of their ambassadors). Read-only. Returns only this Ambassador's own details:
// - salesPerson: the same "Sales Person: X" the web header shows (app/lib/ambassador-owner.ts, repeated here
//   because that one reads the cookie session);
// - agreementLink: their signed agreement, as in the web's profile menu (app/lib/crm2/workspace.ts).

type Owner = { first_name: string | null; last_name: string | null; full_name: string | null; phone: string | null };
const ownerName = (owner: Owner) => [owner.first_name, owner.last_name].filter(Boolean).join(" ") || owner.full_name || "CRM user";

async function salesPersonOf(userId: string, email: string): Promise<{ name: string; phone: string | null; found: boolean }> {
  const admin = createAdminClient();
  const { data: sharedLinks, error: sharedLinksError } = await admin.from("lead_channel_partners").select("lead_id").eq("ambassador_id", userId);
  if (!sharedLinksError && sharedLinks?.length) {
    const { data: sharedAssignments, error: sharedAssignmentsError } = await admin
      .from("lead_product_assignments")
      .select("assigned_to")
      .in("lead_id", sharedLinks.map((link) => link.lead_id))
      .eq("is_active", true)
      .not("assigned_to", "is", null);
    const ownerIds = [...new Set((sharedAssignmentsError ? [] : sharedAssignments ?? []).map((a) => a.assigned_to).filter((id): id is string => Boolean(id)))];
    if (ownerIds.length) {
      const { data: owners } = await admin.from("profiles").select("id, first_name, last_name, full_name, phone").in("id", ownerIds);
      if (owners?.length) return { name: (owners as Owner[]).map(ownerName).join(", "), phone: (owners as Owner[]).find((o) => o.phone)?.phone ?? null, found: true };
    }
  }

  if (!email) return { name: "CRM user not assigned", phone: null, found: false };
  // Only the signed-in Ambassador's own email is used, with ILIKE wildcards escaped so it matches literally.
  const literalEmail = email.replace(/[\\%_]/g, (character) => `\\${character}`);
  const { data: assignments, error } = await admin
    .from("lead_product_assignments")
    .select("assigned_to, lead:leads!inner(email), product:lead_products!inner(code)")
    .eq("is_active", true)
    .eq("product.code", "AMBASSADOR")
    .ilike("lead.email", literalEmail);
  if (error) return { name: "CRM user unavailable", phone: null, found: false };
  const ownerIds = [...new Set((assignments ?? []).map((a) => a.assigned_to).filter((id): id is string => Boolean(id)))];
  if (!ownerIds.length) return { name: "CRM user not assigned", phone: null, found: false };
  const { data: owners, error: ownerError } = await admin.from("profiles").select("id, first_name, last_name, full_name, phone").in("id", ownerIds);
  if (ownerError || !owners?.length) return { name: "CRM user unavailable", phone: null, found: false };
  return { name: (owners as Owner[]).map(ownerName).join(", "), phone: (owners as Owner[]).find((o) => o.phone)?.phone ?? null, found: true };
}

export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  if (!isAmbassadorWorkspace(user.roles)) return mobileError("This is for Ambassadors.", 403);
  try {
    const admin = createAdminClient();
    const [salesPerson, { data: agreement }] = await Promise.all([
      salesPersonOf(user.userId, user.email),
      admin
        .from("lead_product_assignments")
        .select("ambassador_signed_agreement_link")
        .eq("ambassador_user_id", user.userId)
        .eq("is_active", true)
        .not("ambassador_signed_agreement_link", "is", null)
        .limit(1)
        .maybeSingle(),
    ]);
    const link = agreement?.ambassador_signed_agreement_link;
    return mobileJson({ salesPerson, agreementLink: typeof link === "string" && link ? link : null });
  } catch {
    return mobileError("Unable to load your details.", 500);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
