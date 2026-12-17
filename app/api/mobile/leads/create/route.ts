import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { createManualLead } from "@/app/dashboard/leads/actions";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

// The same roles createManualLead() lets pick an Ambassador for a new lead.
const CAN_PICK_AMBASSADOR = ["admin", "sales_manager", "sales_executive"];
const MAX_LENGTH = 5000;
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** What the mobile Add lead form offers: products with their stages, and the Ambassadors to choose from. */
export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  const db = createAdminClient();
  const canPick = user.roles.some((role) => CAN_PICK_AMBASSADOR.includes(role));
  const [products, stages, roles] = await Promise.all([
    // Ambassador records have their own form and rules (createManualLead refuses this product).
    db.from("lead_products").select("id, code").eq("is_active", true).neq("code", "AMBASSADOR").order("code"),
    db.from("lead_stages").select("id, product_id, name").eq("is_active", true).order("position"),
    canPick ? db.from("user_roles").select("user_id").eq("role", "ambassador") : Promise.resolve({ data: [], error: null }),
  ]);
  if (products.error || stages.error || roles.error) return mobileError("Unable to load the form.", 500);

  const ids = (roles.data ?? []).map((row) => row.user_id as string);
  const ambassadors: { id: string; name: string }[] = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from("profiles").select("id, first_name, last_name, full_name").in("id", ids.slice(i, i + 100)).eq("is_suspended", false);
    if (error) return mobileError("Unable to load the form.", 500);
    for (const p of data ?? []) ambassadors.push({ id: p.id, name: [p.first_name, p.last_name].filter(Boolean).join(" ") || p.full_name || "User" });
  }
  ambassadors.sort((a, b) => a.name.localeCompare(b.name));

  return mobileJson({
    products: (products.data ?? []).map((p) => ({ id: p.id, code: p.code, stages: (stages.data ?? []).filter((s) => s.product_id === p.id).map((s) => ({ id: s.id, name: s.name })) })),
    ambassadors,
  });
}

/** Add a lead. createManualLead() is what the web's form calls too, so the checks, routing and activity log are the same. */
export async function POST(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);

  let body: Record<string, unknown> | null;
  try { body = await request.json(); } catch { return mobileError("Invalid request body."); }
  const firstName = text(body?.firstName);
  const phone = text(body?.phone);
  const productIds = Array.isArray(body?.productIds) ? body.productIds.map(text).filter(Boolean) : [];
  // The web's form doesn't offer Save without these either.
  if (!firstName || !phone) return mobileError("Enter a first name and a cell number.");
  if (!productIds.length) return mobileError("Choose at least one product.");

  const form = new FormData();
  form.set("firstName", firstName);
  form.set("phone", phone);
  for (const key of ["lastName", "email", "companyName", "stageId", "ambassadorId"]) form.set(key, text(body?.[key]));
  productIds.forEach((id) => form.append("productId", id));

  const custom = Object.entries((body?.customData && typeof body.customData === "object" ? body.customData : {}) as Record<string, unknown>)
    .map(([key, value]) => [key, text(value)] as const)
    .filter(([, value]) => value);
  if (custom.length) {
    // Only fields that are set up in the CRM and filled in by hand.
    const { data: columns, error } = await createAdminClient().from("lead_table_columns").select("field_key, computed_from").eq("source", "custom");
    if (error) return mobileError("Unable to check the lead's details. Try again.", 500);
    const allowed = new Set((columns ?? []).filter((c) => !c.computed_from?.length).map((c) => c.field_key as string));
    if (custom.some(([key, value]) => !allowed.has(key) || value.length > MAX_LENGTH)) return mobileError("Some of the lead's details are not valid.");
    form.set("customData", JSON.stringify(Object.fromEntries(custom)));
  }

  try {
    const result = await createManualLead(form, user);
    return result.ok ? mobileJson({ message: result.message }) : mobileError(result.message);
  } catch (e) {
    return mobileError(e instanceof Error ? e.message : "Could not add the lead.", 500);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
