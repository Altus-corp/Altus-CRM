import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { isAmbassadorWorkspace } from "@/app/lib/roles";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { displayProductCode } from "@/app/lib/product-display";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

// Ambassador Leads for the signed-in Ambassador in the mobile app: the leads they submitted and the ones their
// Junior Ambassadors submitted, 50 a page. Read-only. Same rules as the web's app/dashboard/ambassador-leads/page.tsx.

type Named = { name: string };
type Product = { code: string; name: string };
type Assignment = { assigned_to: string | null; is_active: boolean; is_closed: boolean; product: Product | Product[] | null; stage: Named | Named[] | null; resolution: Named | Named[] | null };
type Lead = { id: string; lead_number: number | null; first_name: string; last_name: string | null; phone: string | null; created_at: string; ambassador_imported_by: string | null; assignments: Assignment[] | null };
type Profile = { id: string; first_name: string | null; last_name: string | null; full_name: string | null };

const PAGE_SIZE = 50;
const one = <T,>(value: T | T[] | null) => (Array.isArray(value) ? value[0] ?? null : value);
const profileName = (profile?: Profile) => (profile ? [profile.first_name, profile.last_name].filter(Boolean).join(" ") || profile.full_name || "Unnamed Ambassador" : "Unknown Ambassador");
const isMissingHierarchyTable = (code: string | undefined) => ["42P01", "PGRST205"].includes(code ?? "");

export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  if (!isAmbassadorWorkspace(user.roles)) return mobileError("This is for Ambassadors.", 403);
  const page = Math.max(1, Number.parseInt(request.nextUrl.searchParams.get("page") ?? "1", 10) || 1);
  const offset = (page - 1) * PAGE_SIZE;
  try {
    const db = createAdminClient();
    const { data: hierarchy, error: hierarchyError } = await db.from("ambassador_hierarchy").select("junior_ambassador_id").eq("senior_ambassador_id", user.userId);
    if (hierarchyError && !isMissingHierarchyTable(hierarchyError.code)) return mobileError("Unable to load the Ambassador leads.", 500);
    const juniorIds = [...new Set((hierarchy ?? []).map((row) => row.junior_ambassador_id as string))];
    const submitterIds = [user.userId, ...juniorIds];

    // One extra row tells whether there is a next page.
    const { data: leadRows, error: leadsError } = await db
      .from("leads")
      .select("id, lead_number, first_name, last_name, phone, created_at, ambassador_imported_by, assignments:lead_product_assignments(assigned_to, is_active, is_closed, product:lead_products(code, name), stage:lead_stages(name), resolution:lead_resolutions(name))")
      .in("ambassador_imported_by", submitterIds)
      .order("created_at", { ascending: false })
      .range(offset, offset + PAGE_SIZE);
    if (leadsError) return mobileError("Unable to load the Ambassador leads.", 500);
    const leads = (leadRows ?? []) as unknown as Lead[];
    const pageLeads = leads.slice(0, PAGE_SIZE);

    const assigneeIds = pageLeads.flatMap((lead) => (lead.assignments ?? []).map((a) => a.assigned_to).filter((id): id is string => Boolean(id)));
    const personIds = [...new Set([...submitterIds, ...assigneeIds])];
    const { data: profileRows, error: profilesError } = await db.from("profiles").select("id, first_name, last_name, full_name").in("id", personIds);
    if (profilesError) return mobileError("Unable to load the Ambassador leads.", 500);
    const profiles = new Map(((profileRows ?? []) as Profile[]).map((p) => [p.id, p]));

    return mobileJson({
      page,
      hasNextPage: leads.length > PAGE_SIZE,
      juniorCount: juniorIds.length,
      leads: pageLeads.map((lead) => {
        const assignment = (lead.assignments ?? []).find((a) => a.is_active && !a.is_closed) ?? (lead.assignments ?? [])[0];
        const product = assignment ? one(assignment.product) : null;
        const submittedBy = lead.ambassador_imported_by ?? user.userId;
        return {
          id: lead.id,
          leadNumber: lead.lead_number ? `L-${lead.lead_number}` : null,
          name: [lead.first_name, lead.last_name].filter(Boolean).join(" ") || "Unnamed Lead",
          phone: lead.phone,
          submittedBy: submittedBy === user.userId ? "You" : profileName(profiles.get(submittedBy)),
          byJunior: submittedBy !== user.userId,
          salesPerson: assignment?.assigned_to ? profileName(profiles.get(assignment.assigned_to)) : "Unassigned",
          product: product?.code ? displayProductCode(product.code) : (product?.name ?? null),
          stage: assignment ? (one(assignment.stage)?.name ?? null) : null,
          resolution: assignment ? (one(assignment.resolution)?.name ?? null) : null,
          submittedOn: lead.created_at,
        };
      }),
    });
  } catch {
    return mobileError("Unable to load the Ambassador leads.", 500);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
