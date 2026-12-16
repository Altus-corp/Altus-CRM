import { revalidatePath } from "next/cache";
import { NextRequest } from "next/server";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { notifyLeadAssignment } from "@/app/lib/lead-notifications";
import { authorize, isService, json, loadBoundScope, one, recordApiActivity, text, type LeadService } from "@/app/api/marketplace/_lib/auth";
import { applyCustomDataUpdates } from "@/app/api/marketplace/_lib/custom-fields";

const ENDPOINT = "/api/marketplace/leads/:leadId";
const ELIGIBLE_ROLES = ["sales_executive", "sales_manager", "consultant", "admin"];

async function loadLead(supabase: ReturnType<typeof createAdminClient>, leadId: string) {
  const { data, error } = await supabase
    .from("leads")
    .select("id, lead_number, first_name, last_name, email, phone, custom_data, lead_database, product_id, created_at, updated_at, product:lead_products(id, code, name)")
    .eq("id", leadId)
    .maybeSingle();
  if (error || !data) return null;
  return { ...data, product: one(data.product) };
}

async function loadPrimaryAssignment(supabase: ReturnType<typeof createAdminClient>, leadId: string, productId: string | null) {
  if (!productId) return null;
  const { data } = await supabase
    .from("lead_product_assignments")
    .select("id, assigned_to, stage_id, latest_resolution_id, next_follow_up_at, stage:lead_stages(name), resolution:lead_resolutions(name)")
    .eq("lead_id", leadId)
    .eq("product_id", productId)
    .maybeSingle();
  if (!data) return null;
  return { ...data, stage: one(data.stage), resolution: one(data.resolution) };
}

export async function GET(request: NextRequest, context: { params: Promise<{ leadId: string }> }) {
  const { leadId } = await context.params;
  const probe = createAdminClient();
  const lead = await loadLead(probe, leadId);
  if (!lead || !isService(lead.lead_database)) return json({ ok: false, error: "Lead not found." }, 404);
  const access = await authorize(request, lead.lead_database, "read");
  if (access.error) return access.error;

  const assignment = await loadPrimaryAssignment(access.supabase, leadId, lead.product_id);
  // A bound key only sees leads currently assigned to its user, or to anyone holding its
  // role — the same "Lead not found" a sales executive would get opening someone else's lead.
  const scope = await loadBoundScope(access.supabase, access.key);
  if (scope && !(assignment?.assigned_to && scope.ownerIds.includes(assignment.assigned_to))) return json({ ok: false, error: "Lead not found." }, 404);
  let assignedToName: string | null = null;
  if (assignment?.assigned_to) {
    const { data: profile } = await access.supabase.from("profiles").select("first_name, last_name, full_name").eq("id", assignment.assigned_to).maybeSingle();
    assignedToName = profile?.full_name || [profile?.first_name, profile?.last_name].filter(Boolean).join(" ") || null;
  }

  await recordApiActivity(access.supabase, access.key, { endpoint: ENDPOINT, method: "GET", action: "read_lead", service: lead.lead_database, success: true, statusCode: 200, leadId });
  return json({
    ok: true,
    lead: {
      id: lead.id,
      lead_number: lead.lead_number,
      first_name: lead.first_name,
      last_name: lead.last_name,
      email: lead.email,
      phone: lead.phone,
      custom_data: lead.custom_data ?? {},
      service: lead.lead_database,
      product: lead.product,
      stage: assignment?.stage?.name ?? null,
      resolution: assignment?.resolution?.name ?? null,
      next_follow_up_at: assignment?.next_follow_up_at ?? null,
      assigned_to: assignment?.assigned_to ?? null,
      assigned_to_name: assignedToName,
      assignment_id: assignment?.id ?? null,
      created_at: lead.created_at,
      updated_at: lead.updated_at,
    },
  });
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ leadId: string }> }) {
  const { leadId } = await context.params;
  const probe = createAdminClient();
  const lead = await loadLead(probe, leadId);
  if (!lead || !isService(lead.lead_database)) return json({ ok: false, error: "Lead not found." }, 404);
  const access = await authorize(request, lead.lead_database, "write");
  if (access.error) return access.error;
  if (!access.key.created_by) return json({ ok: false, error: "This API key no longer has an owning CRM admin. Generate a replacement key." }, 409);
  const supabase = access.supabase;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: "Request body must be valid JSON." }, 400);
  }

  const fail = async (statusCode: number, errorMessage: string) => {
    await recordApiActivity(supabase, access.key, { endpoint: ENDPOINT, method: "PATCH", action: "update_lead", service: lead.lead_database as LeadService, success: false, statusCode, leadId, details: { error: errorMessage } });
    return json({ ok: false, error: errorMessage }, statusCode);
  };

  let assignment = await loadPrimaryAssignment(supabase, leadId, lead.product_id);
  if (!assignment) return fail(409, "This lead has no active product work to update.");
  // Same scoping as GET: a bound key can only update leads currently owned within its scope.
  const scope = await loadBoundScope(supabase, access.key);
  if (scope && !(assignment.assigned_to && scope.ownerIds.includes(assignment.assigned_to))) return fail(404, "Lead not found.");

  const activities: { activity_type: string; note: string; metadata?: Record<string, unknown>; follow_up_at?: string }[] = [];
  const leadUpdate: Record<string, unknown> = {};

  // --- core identity fields ---
  for (const [bodyKey, column] of [["first_name", "first_name"], ["last_name", "last_name"], ["email", "email"], ["phone", "phone"]] as const) {
    if (!(bodyKey in body)) continue;
    const value = text(body[bodyKey], bodyKey === "email" ? 254 : bodyKey === "phone" ? 40 : 120);
    const from = String((lead as Record<string, unknown>)[column] ?? "");
    if (bodyKey === "first_name" && !value) return fail(400, "first_name cannot be empty.");
    if (from !== value) activities.push({ activity_type: "details_updated", note: `Updated ${column.replace("_", " ")} (${from || "—"} → ${value || "—"}).`, metadata: { field: column, from, to: value } });
    leadUpdate[column] = value || null;
  }

  // --- custom_data (including BANT scalars) ---
  if (body.custom_data !== undefined || body.customData !== undefined) {
    const patch = body.custom_data ?? body.customData;
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) return fail(400, "custom_data must be a JSON object.");
    try {
      const { customData, changes } = await applyCustomDataUpdates(supabase, (lead.custom_data ?? {}) as Record<string, unknown>, patch as Record<string, unknown>);
      leadUpdate.custom_data = customData;
      if (changes.length) activities.push({ activity_type: "details_updated", note: `Updated ${changes.map((c) => `${c.label} (${c.from || "—"} → ${c.to || "—"})`).join(", ")}.`, metadata: { changes } });
    } catch (error) {
      return fail(400, error instanceof Error ? error.message : "Invalid custom_data.");
    }
  }

  if (Object.keys(leadUpdate).length) {
    const { error } = await supabase.from("leads").update({ ...leadUpdate, updated_at: new Date().toISOString() }).eq("id", leadId);
    if (error) return fail(500, error.message);
  }

  // --- product move ---
  const productCode = text(body.product_code ?? body.productCode, 80).toUpperCase();
  let activeProductId = lead.product_id;
  if (productCode) {
    if (productCode === "AMBASSADOR") return fail(400, "Ambassador product work must be added through the Ambassador flow, not this API.");
    const { data: product, error: productError } = await supabase.from("lead_products").select("id, code, name").eq("code", productCode).eq("is_active", true).maybeSingle();
    if (productError || !product) return fail(400, `Active product ${productCode} was not found.`);
    const { error } = await supabase.from("lead_product_assignments").update({ product_id: product.id, stage_id: null, latest_resolution_id: null }).eq("id", assignment.id);
    if (error) return fail(500, error.message);
    const nextLeadDatabase: LeadService = product.code.trim().toUpperCase() === "UNCATEGORIZED" ? "uncategorized_leads" : lead.lead_database as LeadService;
    const { error: leadError } = await supabase.from("leads").update({ product_id: product.id, stage_id: null, latest_resolution_id: null, lead_database: nextLeadDatabase }).eq("id", leadId);
    if (leadError) return fail(500, leadError.message);
    activities.push({ activity_type: "product_updated", note: `Product changed to ${product.code || product.name}.`, metadata: { product_id: product.id } });
    activeProductId = product.id;
    assignment = await loadPrimaryAssignment(supabase, leadId, activeProductId);
    if (!assignment) return fail(500, "The product work record could not be reloaded after the product change.");
  }

  // --- stage ---
  const stageName = text(body.stage_name ?? body.stageName, 120);
  if (stageName) {
    const { data: stage } = await supabase.from("lead_stages").select("id, name").eq("product_id", activeProductId).ilike("name", stageName).eq("is_active", true).maybeSingle();
    if (!stage) return fail(400, `Stage ${stageName} is not active for this lead's product.`);
    const { error } = await supabase.from("lead_product_assignments").update({ stage_id: stage.id }).eq("id", assignment.id);
    if (error) return fail(500, error.message);
    activities.push({ activity_type: "stage_updated", note: `Stage changed to ${stage.name}.`, metadata: { stage_id: stage.id, to: stage.name } });
  }

  // --- call resolution (simplified: no streak/auto-release side effects) ---
  const resolutionName = text(body.resolution_name ?? body.resolutionName, 120);
  if (resolutionName) {
    const { data: resolution } = await supabase.from("lead_resolutions").select("id, name").ilike("name", resolutionName).eq("is_active", true).maybeSingle();
    if (!resolution) return fail(400, `Call resolution "${resolutionName}" was not found or is inactive.`);
    const { data: mappings } = await supabase.from("lead_product_resolutions").select("resolution_id").eq("product_id", activeProductId).eq("is_active", true);
    if (mappings?.length && !mappings.some((m) => m.resolution_id === resolution.id)) return fail(400, "Choose a call resolution configured for this lead's product.");
    const update: Record<string, unknown> = { latest_resolution_id: resolution.id };
    const followUpAt = text(body.follow_up_at ?? body.followUpAt, 40);
    if (followUpAt) {
      const followUpDate = new Date(followUpAt);
      if (Number.isNaN(followUpDate.getTime())) return fail(400, "follow_up_at must be a valid ISO date/time.");
      update.next_follow_up_at = followUpDate.toISOString();
    }
    const { error } = await supabase.from("lead_product_assignments").update(update).eq("id", assignment.id);
    if (error) return fail(500, error.message);
    activities.push({ activity_type: "resolution_updated", note: `Call resolution set to ${resolution.name}.`, metadata: { resolution_id: resolution.id }, ...(update.next_follow_up_at ? { follow_up_at: update.next_follow_up_at as string } : {}) });
  } else if (body.next_follow_up_at !== undefined || body.nextFollowUpAt !== undefined) {
    // --- next follow-up alone ---
    const raw = text(body.next_follow_up_at ?? body.nextFollowUpAt, 40);
    const followUpDate = raw ? new Date(raw) : null;
    if (!followUpDate || Number.isNaN(followUpDate.getTime())) return fail(400, "next_follow_up_at must be a valid ISO date/time.");
    const { error } = await supabase.from("lead_product_assignments").update({ next_follow_up_at: followUpDate.toISOString() }).eq("id", assignment.id);
    if (error) return fail(500, error.message);
    activities.push({ activity_type: "follow_up_rescheduled", note: "Follow-up date updated.", follow_up_at: followUpDate.toISOString() });
  }

  // --- sales person assignment ---
  const assigneeRaw = text(body.assigned_to ?? body.assignedTo, 254);
  if (assigneeRaw) {
    // Mirrors manuallyAssignLeads in the dashboard: only an admin or Sales Manager may
    // reassign, so a key bound to a plain sales executive (or a role that isn't one of
    // those two) can't use this field at all.
    if (scope && !scope.canReassign) return fail(403, "Only an admin or Sales Manager can reassign leads.");
    let assigneeId = assigneeRaw;
    if (assigneeRaw.includes("@")) {
      // Email lives on auth.users, not the profiles table — resolve it the same way
      // the rest of the dashboard does (e.g. app/dashboard/lead-settings/actions.ts).
      const { data: authUsers, error: authError } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 });
      if (authError) return fail(500, "Unable to resolve users by email.");
      const match = authUsers.users.find((u) => u.email?.toLowerCase() === assigneeRaw.toLowerCase());
      if (!match) return fail(400, "Choose an active user by id or email.");
      assigneeId = match.id;
    }
    const { data: profile, error: profileError } = await supabase.from("profiles").select("id, is_suspended, first_name, last_name, full_name").eq("id", assigneeId).eq("is_suspended", false).maybeSingle();
    if (profileError || !profile) return fail(400, "Choose an active user by id or email.");
    const { data: roles } = await supabase.from("user_roles").select("role").eq("user_id", profile.id).in("role", ELIGIBLE_ROLES);
    if (!roles?.length) return fail(400, "The chosen user does not hold an eligible sales role (sales_executive, sales_manager, consultant, or admin).");
    const assignedAt = new Date().toISOString();
    const focusedOn = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const { error } = await supabase.from("lead_product_assignments").update({ assigned_to: profile.id, assigned_at: assignedAt, focused_on: focusedOn, assignment_origin: "manual" }).eq("id", assignment.id);
    if (error) return fail(500, error.message);
    const assigneeName = profile.full_name || [profile.first_name, profile.last_name].filter(Boolean).join(" ") || "a sales user";
    activities.push({ activity_type: "assigned", note: `Product work assigned to ${assigneeName}.`, metadata: { assigned_to: profile.id, assigned_to_name: assigneeName, product_id: activeProductId } });
    try { await notifyLeadAssignment({ userId: profile.id, count: 1, source: "manual" }); } catch { /* best-effort notification */ }
  }

  if (activities.length) {
    const { error } = await supabase.from("lead_activities").insert(
      activities.map((activity) => ({
        lead_id: leadId,
        lead_product_assignment_id: assignment!.id,
        activity_type: activity.activity_type,
        note: activity.note,
        follow_up_at: activity.follow_up_at ?? null,
        metadata: { ...(activity.metadata ?? {}), marketplace_api_key_id: access.key.id },
        created_by: access.key.created_by,
      })),
    );
    if (error) return fail(500, error.message);
  }

  await recordApiActivity(supabase, access.key, { endpoint: ENDPOINT, method: "PATCH", action: "update_lead", service: lead.lead_database as LeadService, success: true, statusCode: 200, leadId, details: { changed: activities.map((a) => a.activity_type) } });
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/team-leads");
  revalidatePath("/dashboard/uncategorized-leads");
  return json({ ok: true, message: activities.length ? "Lead updated." : "No changes applied.", changed: activities.map((a) => a.activity_type) });
}
