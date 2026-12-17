import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

const MAX_LEADS = 200;
const MAX_RESULTS = 40;
type Name = { first_name: string | null; last_name: string | null; full_name?: string | null };
const nameOf = (p: Name | undefined) => (p ? [p.first_name, p.last_name].filter(Boolean).join(" ") || p.full_name || "" : "");

/** Search every lead in the CRM, whoever it belongs to, like the web's search (app/api/leads/global-search). Finding a
 * lead gives no right to change it. The database does the matching, on name, company, email, phone and lead number. */
export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  const query = (request.nextUrl.searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 100);
  if (query.length < 2) return mobileJson({ results: [] });

  const db = createAdminClient();
  let search = db
    .from("leads")
    .select("id, first_name, last_name, email, phone, custom_data, ambassador_imported_by, assignments:lead_product_assignments!inner(id, assigned_to, is_ambassador, product:lead_products(code))")
    .eq("assignments.is_active", true);

  const digits = query.replace(/\D/g, "");
  const leadNumber = /^l-?(\d{1,9})$/.exec(query)?.[1];
  if (leadNumber) search = search.eq("lead_number", Number(leadNumber));
  else if (digits.length >= 4 && /^[\d\s()+.-]+$/.test(query)) search = search.ilike("phone_key", `%${digits.slice(-10)}%`);
  else {
    // Letters and digits only (and what emails need), so that nothing typed can change the filter itself.
    const words = query.split(/\s+/).map((word) => word.replace(/[^\p{L}\p{M}\p{N}@.'&-]/gu, "")).filter(Boolean).slice(0, 6);
    if (!words.length) return mobileJson({ results: [] });
    for (const word of words) search = search.or(["first_name", "last_name", "email", "phone", "custom_data->>company_name"].map((field) => `${field}.ilike."*${word}*"`).join(","));
  }
  const { data, error } = await search.order("created_at", { ascending: false }).limit(MAX_LEADS);
  if (error) return mobileError("Unable to search the leads.", 500);

  // The lead's own name first, then everything else.
  const found = (data ?? [])
    .map((lead) => {
      const name = nameOf(lead) || "Unnamed lead";
      const lower = name.toLowerCase();
      return { lead, name, rank: lower.startsWith(query) ? 0 : lower.includes(query) ? 1 : 2 };
    })
    .sort((a, b) => a.rank - b.rank)
    .flatMap(({ lead, name }) => lead.assignments.map((assignment) => ({ lead, name, assignment })))
    .slice(0, MAX_RESULTS);

  const ownerIds = found.map((f) => f.assignment.assigned_to as string | null);
  const importerIds = found.map((f) => f.lead.ambassador_imported_by as string | null);
  const peopleIds = [...new Set([...ownerIds, ...importerIds])].filter((id): id is string => !!id);
  const importers = importerIds.filter((id): id is string => !!id);
  const [{ data: people }, { data: ambassadorRoles }] = await Promise.all([
    peopleIds.length ? db.from("profiles").select("id, first_name, last_name, full_name").in("id", peopleIds) : Promise.resolve({ data: [] }),
    importers.length ? db.from("user_roles").select("user_id").eq("role", "ambassador").in("user_id", importers) : Promise.resolve({ data: [] }),
  ]);
  const ambassadors = new Set((ambassadorRoles ?? []).map((r) => r.user_id as string));
  const names = new Map((people ?? []).map((p) => [p.id as string, nameOf(p)]));

  return mobileJson({
    results: found.map(({ lead, name, assignment }) => {
      const product = Array.isArray(assignment.product) ? assignment.product[0] : assignment.product;
      const company = (lead.custom_data as Record<string, unknown> | null)?.company_name;
      return {
        assignmentId: assignment.id, leadId: lead.id, name,
        company: typeof company === "string" ? company : "", phone: lead.phone ?? "", email: lead.email ?? "",
        product: product?.code ?? "UNCATEGORIZED", isAmbassador: !!assignment.is_ambassador,
        assignedToId: assignment.assigned_to ?? null,
        assignedToName: assignment.assigned_to ? names.get(assignment.assigned_to) || "CRM user" : null,
        ambassadorName: ambassadors.has(lead.ambassador_imported_by) ? names.get(lead.ambassador_imported_by) || null : null,
      };
    }),
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
