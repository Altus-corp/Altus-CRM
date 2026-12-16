import { revalidatePath } from "next/cache";
import { NextRequest } from "next/server";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { authorize, isLeadOwnedByScope, isService, json, loadBoundScope, recordApiActivity, text, type LeadService } from "@/app/api/marketplace/_lib/auth";

const ENDPOINT = "/api/marketplace/leads/:leadId/contacts";
const normalize = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");

async function loadLeadService(supabase: ReturnType<typeof createAdminClient>, leadId: string) {
  const { data } = await supabase.from("leads").select("id, lead_database").eq("id", leadId).maybeSingle();
  if (!data || !isService(data.lead_database)) return null;
  return data.lead_database as LeadService;
}

export async function GET(request: NextRequest, context: { params: Promise<{ leadId: string }> }) {
  const { leadId } = await context.params;
  const probe = createAdminClient();
  const service = await loadLeadService(probe, leadId);
  if (!service) return json({ ok: false, error: "Lead not found." }, 404);
  const access = await authorize(request, service, "read");
  if (access.error) return access.error;
  const supabase = access.supabase;
  const scope = await loadBoundScope(supabase, access.key);
  if (scope && !(await isLeadOwnedByScope(supabase, leadId, scope.ownerIds))) return json({ ok: false, error: "Lead not found." }, 404);

  const [{ data: contacts, error }, { data: lead, error: leadError }, { data: fields }] = await Promise.all([
    supabase.from("lead_contacts").select("id, first_name, last_name, email, phone, designation, department_function, contact_type, created_at").eq("lead_id", leadId).order("created_at", { ascending: true }),
    supabase.from("leads").select("first_name, last_name, email, phone, custom_data, created_at").eq("id", leadId).single(),
    supabase.from("lead_table_columns").select("field_key, label").eq("source", "custom").eq("field_type", "dropdown"),
  ]);
  if (error || leadError || !lead) return json({ ok: false, error: "Contacts are not available for this lead." }, 400);
  const customData = lead.custom_data && typeof lead.custom_data === "object" && !Array.isArray(lead.custom_data) ? (lead.custom_data as Record<string, unknown>) : {};
  const designationKey = (fields ?? []).find((field) => normalize(field.label) === "designation")?.field_key;
  const departmentKey = (fields ?? []).find((field) => normalize(field.label) === "departmentfunction")?.field_key;
  const primary = {
    id: "primary",
    first_name: lead.first_name,
    last_name: lead.last_name,
    email: lead.email,
    phone: lead.phone,
    designation: designationKey ? String(customData[designationKey] ?? "") || null : null,
    department_function: departmentKey ? String(customData[departmentKey] ?? "") || null : null,
    contact_type: "primary" as const,
    created_at: lead.created_at,
  };

  await recordApiActivity(supabase, access.key, { endpoint: ENDPOINT, method: "GET", action: "read_contacts", service, success: true, statusCode: 200, leadId });
  return json({ ok: true, contacts: [primary, ...(contacts ?? [])] });
}

export async function POST(request: NextRequest, context: { params: Promise<{ leadId: string }> }) {
  const { leadId } = await context.params;
  const probe = createAdminClient();
  const service = await loadLeadService(probe, leadId);
  if (!service) return json({ ok: false, error: "Lead not found." }, 404);
  const access = await authorize(request, service, "write");
  if (access.error) return access.error;
  if (!access.key.created_by) return json({ ok: false, error: "This API key no longer has an owning CRM admin. Generate a replacement key." }, 409);
  const supabase = access.supabase;

  const fail = async (statusCode: number, errorMessage: string) => {
    await recordApiActivity(supabase, access.key, { endpoint: ENDPOINT, method: "POST", action: "create_contact", service, success: false, statusCode, leadId, details: { error: errorMessage } });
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

  const firstName = text(body.first_name ?? body.firstName, 120);
  const lastName = text(body.last_name ?? body.lastName, 120);
  const email = text(body.email, 254).toLowerCase();
  const phone = text(body.phone, 20);
  const designation = text(body.designation, 160);
  const departmentFunction = text(body.department_function ?? body.departmentFunction, 160);
  const contactType = text(body.contact_type ?? body.contactType, 20) || "secondary";
  if (!firstName) return fail(400, "first_name is required.");
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, "Enter a valid email address.");
  if (!["primary", "secondary"].includes(contactType)) return fail(400, "contact_type must be primary or secondary.");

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

  if (contactType === "primary") {
    const { data: currentLead, error: currentLeadError } = await supabase.from("leads").select("first_name, last_name, email, phone, custom_data").eq("id", leadId).single();
    if (currentLeadError || !currentLead) return fail(404, "This lead is no longer available.");
    const designationField = (fields ?? []).find((field) => normalize(field.label) === "designation");
    const departmentField = (fields ?? []).find((field) => normalize(field.label) === "departmentfunction");
    const currentCustomData = currentLead.custom_data && typeof currentLead.custom_data === "object" && !Array.isArray(currentLead.custom_data) ? (currentLead.custom_data as Record<string, unknown>) : {};
    const { error: oldContactError } = await supabase.from("lead_contacts").insert({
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
    if (oldContactError) return fail(500, oldContactError.message);
    const nextCustomData: Record<string, unknown> = { ...currentCustomData };
    if (designationField) nextCustomData[designationField.field_key] = designation;
    if (departmentField) nextCustomData[departmentField.field_key] = departmentFunction;
    const { error: promoteError } = await supabase.from("leads").update({ first_name: firstName, last_name: lastName || null, email: email || null, phone: phone || currentLead.phone || null, custom_data: nextCustomData, updated_at: new Date().toISOString() }).eq("id", leadId);
    if (promoteError) return fail(500, promoteError.message);
    const { error: demoteError } = await supabase.from("lead_contacts").update({ contact_type: "secondary", updated_at: new Date().toISOString() }).eq("lead_id", leadId).eq("contact_type", "primary");
    if (demoteError) return fail(500, demoteError.message);
  } else {
    const { error } = await supabase.from("lead_contacts").insert({ lead_id: leadId, first_name: firstName, last_name: lastName || null, email: email || null, phone: phone || null, designation: designation || null, department_function: departmentFunction || null, contact_type: "secondary", created_by: access.key.created_by });
    if (error) return fail(500, error.message);
  }

  const { data: assignment } = await supabase.from("lead_product_assignments").select("id, product_id").eq("lead_id", leadId).order("created_at", { ascending: true }).limit(1).maybeSingle();
  const name = [firstName, lastName].filter(Boolean).join(" ");
  await supabase.from("lead_activities").insert({
    lead_id: leadId,
    lead_product_assignment_id: assignment?.id ?? null,
    activity_type: "contact_added",
    note: contactType === "primary" ? `${name} promoted to the lead's Primary contact via CRM Market Place API; the previous lead contact was saved as Secondary.` : `${name} added as Secondary contact via CRM Market Place API.`,
    metadata: { contact_type: contactType, designation: designation || null, department_function: departmentFunction || null, marketplace_api_key_id: access.key.id },
    created_by: access.key.created_by,
  });

  await recordApiActivity(supabase, access.key, { endpoint: ENDPOINT, method: "POST", action: "create_contact", service, success: true, statusCode: 201, leadId, details: { contact_type: contactType } });
  revalidatePath("/dashboard/leads");
  return json({ ok: true, message: contactType === "primary" ? "Primary contact updated; previous lead contact moved to Secondary." : "Secondary contact added." }, 201);
}
