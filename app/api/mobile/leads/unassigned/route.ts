import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { isAmbassadorWorkspace } from "@/app/lib/roles";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

const PAGE = 50;
const one = <T>(value: T | T[] | null) => (Array.isArray(value) ? value[0] : value) ?? null;

/** Active leads nobody has yet, newest first, as on the web's Unassigned Leads page (loadWorkspace's unassignedRows). */
export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  if (isAmbassadorWorkspace(user.roles)) return mobileJson({ leads: [], total: 0, nextCursor: null });

  const cursor = Math.max(Math.floor(Number(request.nextUrl.searchParams.get("cursor")) || 0), 0);
  const { data, error, count } = await createAdminClient()
    .from("lead_product_assignments")
    .select("id, lead_id, is_ambassador, product:lead_products(code), stage:lead_stages(name), resolution:lead_resolutions(name), lead:leads!inner(first_name, last_name, phone, email, created_at, lead_database, custom_data)", { count: "exact" })
    .eq("is_active", true)
    .is("assigned_to", null)
    .order("created_at", { ascending: false })
    .order("id")
    .range(cursor, cursor + PAGE - 1);
  if (error) return mobileError("Unable to load the unassigned leads.", 500);

  const leads = (data ?? []).map((row) => {
    const lead = one(row.lead);
    const company = (lead?.custom_data as Record<string, unknown> | null)?.company_name;
    return {
      assignmentId: row.id, leadId: row.lead_id, name: [lead?.first_name, lead?.last_name].filter(Boolean).join(" "),
      company: typeof company === "string" ? company : "", phone: lead?.phone ?? "", email: lead?.email ?? "",
      product: one(row.product)?.code ?? "UNCATEGORIZED", stage: one(row.stage)?.name ?? null, resolution: one(row.resolution)?.name ?? null,
      source: String(lead?.lead_database ?? "").replace(/_/g, " "), createdAt: lead?.created_at ?? null, isAmbassador: !!row.is_ambassador,
    };
  });
  return mobileJson({ leads, total: count ?? leads.length, nextCursor: leads.length === PAGE ? cursor + PAGE : null });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
