import { revalidatePath } from "next/cache";
import { NextRequest } from "next/server";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { authorize, isLeadOwnedByScope, isService, json, loadBoundScope, recordApiActivity, text, type LeadService } from "@/app/api/marketplace/_lib/auth";

const ENDPOINT = "/api/marketplace/leads/:leadId/contacts/:contactId";
const normalize = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");

async function loadLeadService(supabase: ReturnType<typeof createAdminClient>, leadId: string) {
  const { data } = await supabase.from("leads").select("id, lead_database").eq("id", leadId).maybeSingle();
  if (!data || !isService(data.lead_database)) return null;
  return data.lead_database as LeadService;
}

async function primaryAssignmentId(supabase: ReturnType<typeof createAdminClient>, leadId: string) {
  const { data } = await supabase.from("lead_product_assignments").select("id").eq("lead_id", leadId).order("created_at", { ascending: true }).limit(1).maybeSingle();
  return data?.id ?? null;
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ leadId: string; contactId: string }> }) {
  const { leadId, contactId } = await context.params;
  const probe = createAdminClient();
  const service = await loadLeadService(probe, leadId);
  if (!service) return json({ ok: false, error: "Lead not found." }, 404);
  const access = await authorize(request, service, "write");
  if (access.error) return access.error;
  if (!access.key.created_by) return json({ ok: false, error: "This API key no longer has an owning CRM admin. Generate a replacement key." }, 409);
  const supabase = access.supabase;

  const fail = async (statusCode: number, errorMessage: string) => {
    await recordApiActivity(supabase, access.key, { endpoint: ENDPOINT, method: "PATCH", action: "update_contact", service, success: false, statusCode, leadId, details: { error: errorMessage, contact_id: contactId } });
    return json({ ok: false, error: errorMessage }, statusCode);
  };
  const scope = await loadBoundScope(supabase, access.key);
  if (scope && !(await isLeadOwnedByScope(supabase, leadId, scope.ownerIds))) return fail(404, "Lead not found.");

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return fail(400, "Request body must be valid JSON.");
  }

  const assignmentId = await primaryAssignmentId(supabase, leadId);

  if (body.make_primary === true || body.makePrimary === true) {
    if (contactId === "primary") return fail(400, "The primary contact is already primary.");
    const [contactResult, leadResult, fieldsResult] = await Promise.all([
      supabase.from("lead_contacts").select("id, first_name, last_name, email, phone, designation, department_function").eq("id", contactId).eq("lead_id", leadId).maybeSingle(),
      supabase.from("leads").select("first_name, last_name, email, phone, custom_data").eq("id", leadId).single(),
      supabase.from("lead_table_columns").select("field_key, label").eq("source", "custom").eq("field_type", "dropdown"),
    ]);
    if (contactResult.error || !contactResult.data) return fail(404, "That secondary contact is no longer available.");
    if (leadResult.error || !leadResult.data) return fail(404, "This lead is no longer available.");
    const contact = contactResult.data;
    const currentLead = leadResult.data;
    const fields = fieldsResult.data ?? [];
    const designationField = fields.find((field) => normalize(field.label) === "designation");
    const departmentField = fields.find((field) => normalize(field.label) === "departmentfunction");
    const currentCustomData = currentLead.custom_data && typeof currentLead.custom_data === "object" && !Array.isArray(currentLead.custom_data) ? (currentLead.custom_data as Record<string, unknown>) : {};

    const { error: preserveError } = await supabase.from("lead_contacts").insert({
      lead_id: leadId,
      first_name: currentLead.first_name,
      last_name: currentLead.last_name || null,
      email: currentLead.email || null,
      phone: currentLead.phone || null,
      designation: designationField ? String(currentCustomData[designationField.field_key] ?? "") || null : null,
      department_function: departmentField ? String(currentCustomData[departmentField.field_key] ?? "") || null : null,
      contact_type: "secondary",
      created_by: access.key.created_by,
    });
    if (preserveError) return fail(500, preserveError.message);

    const nextCustomData: Record<string, unknown> = { ...currentCustomData };
    if (designationField) nextCustomData[designationField.field_key] = contact.designation || "";
    if (departmentField) nextCustomData[departmentField.field_key] = contact.department_function || "";
    const { error: promoteError } = await supabase.from("leads").update({ first_name: contact.first_name, last_name: contact.last_name || null, email: contact.email || null, phone: contact.phone || currentLead.phone || null, custom_data: nextCustomData, updated_at: new Date().toISOString() }).eq("id", leadId);
    if (promoteError) return fail(500, promoteError.message);

    const { error: removeError } = await supabase.from("lead_contacts").delete().eq("id", contactId).eq("lead_id", leadId);
    if (removeError) return fail(500, removeError.message);

    const previousName = [currentLead.first_name, currentLead.last_name].filter(Boolean).join(" ");
    const primaryName = [contact.first_name, contact.last_name].filter(Boolean).join(" ");
    await supabase.from("lead_activities").insert({ lead_id: leadId, lead_product_assignment_id: assignmentId, activity_type: "contact_promoted", note: `${primaryName} made Primary contact via CRM Market Place API. ${previousName || "Previous lead contact"} moved to Secondary.`, metadata: { promoted_contact_id: contactId, previous_primary_name: previousName || null, marketplace_api_key_id: access.key.id }, created_by: access.key.created_by });

    await recordApiActivity(supabase, access.key, { endpoint: ENDPOINT, method: "PATCH", action: "update_contact", service, success: true, statusCode: 200, leadId, details: { contact_id: contactId, action: "make_primary" } });
    revalidatePath("/dashboard/leads");
    return json({ ok: true, message: `${primaryName} is now the Primary contact. The previous Primary is kept as Secondary.` });
  }

  const firstName = text(body.first_name ?? body.firstName, 120);
  const lastName = text(body.last_name ?? body.lastName, 120);
  const email = text(body.email, 254).toLowerCase();
  const phone = text(body.phone, 20);
  const designation = text(body.designation, 160);
  const departmentFunction = text(body.department_function ?? body.departmentFunction, 160);
  if (!firstName) return fail(400, "first_name is required.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, "Enter a valid email address.");

  const { data: fields, error: fieldsError } = await supabase.from("lead_table_columns").select("field_key, label, source, field_type, options").eq("source", "custom").eq("field_type", "dropdown");
  if (fieldsError) return fail(500, "Contact dropdown configuration could not be loaded.");
  const validateDropdown = (label: string, value: string) => {
    if (!value) return null;
    const column = (fields ?? []).find((field) => normalize(field.label) === label);
    if (!column || !Array.isArray(column.options) || !column.options.includes(value)) return `Choose a valid ${label === "designation" ? "designation" : "department_function"}.`;
    return null;
  };
  const designationError = validateDropdown("designation", designation);
  if (designationError) return fail(400, designationError);
  const departmentError = validateDropdown("departmentfunction", departmentFunction);
  if (departmentError) return fail(400, departmentError);

  if (contactId === "primary") {
    const { data: currentLead, error: currentLeadError } = await supabase.from("leads").select("custom_data").eq("id", leadId).single();
    if (currentLeadError || !currentLead) return fail(404, "This lead is no longer available.");
    const designationField = (fields ?? []).find((field) => normalize(field.label) === "designation");
    const departmentField = (fields ?? []).find((field) => normalize(field.label) === "departmentfunction");
    const currentCustomData = currentLead.custom_data && typeof currentLead.custom_data === "object" && !Array.isArray(currentLead.custom_data) ? (currentLead.custom_data as Record<string, unknown>) : {};
    const nextCustomData: Record<string, unknown> = { ...currentCustomData };
    if (designationField) nextCustomData[designationField.field_key] = designation;
    if (departmentField) nextCustomData[departmentField.field_key] = departmentFunction;
    const { error: updateError } = await supabase.from("leads").update({ first_name: firstName, last_name: lastName || null, email: email || null, phone: phone || null, custom_data: nextCustomData, updated_at: new Date().toISOString() }).eq("id", leadId);
    if (updateError) return fail(500, updateError.message);
  } else {
    const { error: updateError } = await supabase.from("lead_contacts").update({ first_name: firstName, last_name: lastName || null, email: email || null, phone: phone || null, designation: designation || null, department_function: departmentFunction || null, updated_at: new Date().toISOString() }).eq("id", contactId).eq("lead_id", leadId);
    if (updateError) return fail(500, updateError.message);
  }

  const name = [firstName, lastName].filter(Boolean).join(" ");
  await supabase.from("lead_activities").insert({ lead_id: leadId, lead_product_assignment_id: assignmentId, activity_type: "contact_updated", note: `${name}'s contact details were updated via CRM Market Place API.`, metadata: { contact_id: contactId, marketplace_api_key_id: access.key.id }, created_by: access.key.created_by });

  await recordApiActivity(supabase, access.key, { endpoint: ENDPOINT, method: "PATCH", action: "update_contact", service, success: true, statusCode: 200, leadId, details: { contact_id: contactId } });
  revalidatePath("/dashboard/leads");
  return json({ ok: true, message: "Contact updated." });
}
