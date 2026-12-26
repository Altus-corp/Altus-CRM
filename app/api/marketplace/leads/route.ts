import { revalidatePath } from "next/cache";
import { NextRequest } from "next/server";
import { authorize, authorizeKey, isService, json, loadBoundScope, one, recordApiActivity, text, type LeadService } from "@/app/api/marketplace/_lib/auth";
import { sendMarketplaceLeadAutoReply } from "@mm/lib/lead-auto-reply";

export async function GET(request: NextRequest) {
  const serviceParam = request.nextUrl.searchParams.get("service");
  const limit = Math.min(100, Math.max(1, Number(request.nextUrl.searchParams.get("limit")) || 50));
  const page = Math.max(1, Number(request.nextUrl.searchParams.get("page")) || 1);

  // A key bound to a CRM user or role mirrors that "My Leads" view: every product they're
  // (or anyone with that role is) assigned to, same as the web CRM, not one admin-chosen
  // service with subscriptions.
  const keyed = await authorizeKey(request);
  if (keyed.error) return keyed.error;
  const scope = await loadBoundScope(keyed.supabase, keyed.key);
  if (scope) {
    let query = keyed.supabase.from("lead_product_assignments").select("lead:leads!inner(id, lead_number, first_name, last_name, email, phone, custom_data, created_at, updated_at, lead_database), product:lead_products(code, name), stage:lead_stages(name)").in("assigned_to", scope.ownerIds.length ? scope.ownerIds : ["00000000-0000-0000-0000-000000000000"]).eq("is_active", true).order("assigned_at", { ascending: false }).range((page - 1) * limit, page * limit - 1);
    if (serviceParam) {
      if (!isService(serviceParam)) return json({ ok: false, error: "service must be database_leads, reference_leads, qualified_leads, leads, or uncategorized_leads." }, 400);
      query = query.eq("lead.lead_database", serviceParam);
    }
    const { data, error } = await query;
    if (error) {
      await recordApiActivity(keyed.supabase, keyed.key, { endpoint: "/api/marketplace/leads", method: "GET", action: "read_leads", success: false, statusCode: 500, details: { error: error.message } });
      return json({ ok: false, error: error.message }, 500);
    }
    const leads = (data ?? []).map((row) => { const lead = one(row.lead) as Record<string, unknown> | null; return lead ? { ...lead, product: one(row.product), stage: one(row.stage) } : null; }).filter(Boolean);
    await recordApiActivity(keyed.supabase, keyed.key, { endpoint: "/api/marketplace/leads", method: "GET", action: "read_leads", success: true, statusCode: 200, details: { page, limit, returned_lead_count: leads.length } });
    return json({ ok: true, page, leads });
  }

  if (!isService(serviceParam)) return json({ ok: false, error: "service must be database_leads, reference_leads, qualified_leads, leads, or uncategorized_leads." }, 400);
  const service = serviceParam;
  const access = await authorize(request, service, "read");
  if (access.error) return access.error;
  const { data, error } = await access.supabase.from("leads").select("id, lead_number, first_name, last_name, email, phone, custom_data, created_at, updated_at, product:lead_products(code, name), stage:lead_stages(name)").eq("lead_database", service).order("created_at", { ascending: false }).range((page - 1) * limit, page * limit - 1);
  if (error) {
    await recordApiActivity(access.supabase, access.key, { endpoint: "/api/marketplace/leads", method: "GET", action: "read_leads", service, success: false, statusCode: 500, details: { error: error.message } });
    return json({ ok: false, error: error.message }, 500);
  }
  await recordApiActivity(access.supabase, access.key, { endpoint: "/api/marketplace/leads", method: "GET", action: "read_leads", service, success: true, statusCode: 200, details: { page, limit, returned_lead_count: data?.length ?? 0 } });
  return json({ ok: true, service, page, leads: (data ?? []).map((lead) => ({ ...lead, product: one(lead.product), stage: one(lead.stage) })) });
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try { body = await request.json() as Record<string, unknown>; } catch { return json({ ok: false, error: "Request body must be valid JSON." }, 400); }

  const keyed = await authorizeKey(request);
  if (keyed.error) return keyed.error;
  const scope = await loadBoundScope(keyed.supabase, keyed.key);

  const requestedService = body.service;
  // A bound key doesn't need a caller-chosen service — leads it creates land directly with
  // the CRM user it's bound to, same as that person entering a new lead themselves.
  if (!scope && !isService(requestedService)) return json({ ok: false, error: "service must be database_leads, reference_leads, qualified_leads, leads, or uncategorized_leads." }, 400);
  const service: LeadService = scope ? (isService(requestedService) ? requestedService : "leads") : requestedService as LeadService;
  const access = scope ? keyed : await authorize(request, service, "write");
  if (access.error) return access.error;
  if (!access.key.created_by) return json({ ok: false, error: "This API key no longer has an owning CRM admin. Generate a replacement key." }, 409);
  const firstName = text(body.first_name ?? body.firstName, 120);
  const lastName = text(body.last_name ?? body.lastName, 120);
  const email = text(body.email, 254) || null;
  const phone = text(body.phone, 40) || null;
  // Product is optional. A missing product is retained in Uncategorized
  // instead of rejecting an otherwise valid external lead.
  const submittedProductCode = text(body.product_code ?? body.productCode, 80).toUpperCase();
  const productCode = submittedProductCode || "UNCATEGORIZED";
  const leadDatabase: LeadService = productCode === "UNCATEGORIZED" ? "uncategorized_leads" : service;
  const stageName = text(body.stage_name ?? body.stageName, 120);
  const externalId = text(body.external_id ?? body.externalId, 180);
  const customData = body.custom_data ?? body.customData;
  if (!firstName) {
    await recordApiActivity(access.supabase, access.key, { endpoint: "/api/marketplace/leads", method: "POST", action: "create_lead", service, success: false, statusCode: 400, details: { error: "first_name is required." } });
    return json({ ok: false, error: "first_name is required." }, 400);
  }
  if (customData !== undefined && (!customData || typeof customData !== "object" || Array.isArray(customData))) {
    await recordApiActivity(access.supabase, access.key, { endpoint: "/api/marketplace/leads", method: "POST", action: "create_lead", service, success: false, statusCode: 400, details: { error: "custom_data must be a JSON object.", product_code: productCode, external_id: externalId || null } });
    return json({ ok: false, error: "custom_data must be a JSON object." }, 400);
  }

  const { data: product, error: productError } = await access.supabase.from("lead_products").select("id, code").eq("code", productCode).eq("is_active", true).maybeSingle();
  if (productError || !product) {
    await recordApiActivity(access.supabase, access.key, { endpoint: "/api/marketplace/leads", method: "POST", action: "create_lead", service, success: false, statusCode: 400, externalId: externalId || undefined, details: { error: `Active product ${productCode} was not found.`, product_code: productCode } });
    return json({ ok: false, error: `Active product ${productCode} was not found.` }, 400);
  }
  let stageId: string | null = null;
  if (stageName) {
    const { data: stage } = await access.supabase.from("lead_stages").select("id").eq("product_id", product.id).ilike("name", stageName).eq("is_active", true).maybeSingle();
    if (!stage) {
      await recordApiActivity(access.supabase, access.key, { endpoint: "/api/marketplace/leads", method: "POST", action: "create_lead", service, success: false, statusCode: 400, externalId: externalId || undefined, details: { error: `Stage ${stageName} is not active for ${productCode}.`, product_code: productCode, stage_name: stageName } });
      return json({ ok: false, error: `Stage ${stageName} is not active for ${productCode}.` }, 400);
    }
    stageId = stage.id;
  } else {
    const { data: firstStage } = await access.supabase.from("lead_stages").select("id").eq("product_id", product.id).eq("is_active", true).order("position").limit(1).maybeSingle();
    stageId = firstStage?.id ?? null;
  }
  const externalSource = `crm_marketplace:${access.key.id}`;
  if (externalId) {
    const { data: existing } = await access.supabase.from("leads").select("id").eq("external_source", externalSource).eq("external_id", externalId).maybeSingle();
    if (existing) {
      await recordApiActivity(access.supabase, access.key, { endpoint: "/api/marketplace/leads", method: "POST", action: "create_lead", service, success: false, statusCode: 409, leadId: existing.id, externalId, details: { error: "A lead with this external_id was already submitted using this API key.", product_code: productCode } });
      return json({ ok: false, error: "A lead with this external_id was already submitted using this API key.", lead_id: existing.id }, 409);
    }
  }
  const { data: lead, error: insertError } = await access.supabase.from("leads").insert({ first_name: firstName, last_name: lastName || null, email, phone, product_id: product.id, stage_id: stageId, custom_data: customData ?? {}, created_by: access.key.created_by, lead_database: leadDatabase, external_source: externalSource, external_id: externalId || null }).select("id, lead_number, created_at").single();
  if (insertError) {
    const statusCode = insertError.code === "23505" ? 409 : 500;
    const errorMessage = insertError.code === "23505" ? "A lead with this phone number already exists." : insertError.message;
    await recordApiActivity(access.supabase, access.key, { endpoint: "/api/marketplace/leads", method: "POST", action: "create_lead", service, success: false, statusCode, externalId: externalId || undefined, details: { error: errorMessage, product_code: productCode, stage_name: stageName || null } });
    return json({ ok: false, error: errorMessage }, statusCode);
  }
  const { data: assignment } = await access.supabase.from("lead_product_assignments").select("id").eq("lead_id", lead.id).eq("product_id", product.id).maybeSingle();
  // A key bound to one specific CRM user puts the lead directly with them, same as that
  // person entering it themselves. A role-wide key has no single owner to assign to, so it
  // leaves whatever the normal round-robin assignment landed on.
  if (scope?.singleUserId && assignment?.id) await access.supabase.from("lead_product_assignments").update({ assigned_to: scope.singleUserId, assigned_at: new Date().toISOString() }).eq("id", assignment.id);
  await access.supabase.from("lead_activities").insert({ lead_id: lead.id, lead_product_assignment_id: assignment?.id ?? null, activity_type: "marketplace_api_lead_created", note: `Lead created through CRM Market Place API for ${leadDatabase}.`, metadata: { marketplace_api_key_id: access.key.id, requested_service: service, lead_database: leadDatabase, product_code: product.code, external_id: externalId || null, bound_user_id: scope?.singleUserId ?? null }, created_by: access.key.created_by });
  const customSource = customData && typeof customData === "object" && !Array.isArray(customData) ? String((customData as Record<string, unknown>).source ?? (customData as Record<string, unknown>).lead_source ?? "") : "";
  await sendMarketplaceLeadAutoReply({ leadId: lead.id, assignmentId: assignment?.id ?? null, email, firstName, productCode: product.code, externalSource: customSource || externalSource, createdBy: access.key.created_by }).catch(() => undefined);
  await recordApiActivity(access.supabase, access.key, { endpoint: "/api/marketplace/leads", method: "POST", action: "create_lead", service: leadDatabase, success: true, statusCode: 201, leadId: lead.id, externalId: externalId || undefined, details: { requested_service: service, lead_number: lead.lead_number, product_code: product.code, stage_name: stageName || null, bound_user_id: scope?.singleUserId ?? null } });
  revalidatePath("/dashboard/leads");
  revalidatePath("/dashboard/uncategorized-leads");
  revalidatePath("/dashboard");
  return json({ ok: true, message: "Lead created.", lead: { id: lead.id, lead_number: lead.lead_number, service: leadDatabase, product_code: product.code, stage_name: stageName || null, created_at: lead.created_at } }, 201);
}

