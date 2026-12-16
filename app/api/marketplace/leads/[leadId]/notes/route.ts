import { revalidatePath } from "next/cache";
import { NextRequest } from "next/server";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { authorize, isLeadOwnedByScope, isService, json, loadBoundScope, recordApiActivity, text, type LeadService } from "@/app/api/marketplace/_lib/auth";

const ENDPOINT = "/api/marketplace/leads/:leadId/notes";

async function loadLeadService(supabase: ReturnType<typeof createAdminClient>, leadId: string) {
  const { data } = await supabase.from("leads").select("id, lead_database").eq("id", leadId).maybeSingle();
  if (!data || !isService(data.lead_database)) return null;
  return data.lead_database as LeadService;
}

async function primaryAssignmentId(supabase: ReturnType<typeof createAdminClient>, leadId: string) {
  const { data } = await supabase.from("lead_product_assignments").select("id").eq("lead_id", leadId).order("created_at", { ascending: true }).limit(1).maybeSingle();
  return data?.id ?? null;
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

  const { data, error } = await supabase
    .from("lead_activities")
    .select("id, activity_type, note, follow_up_at, created_at, metadata, created_by, created_by_name, created_by_email")
    .eq("lead_id", leadId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) return json({ ok: false, error: error.message }, 500);

  await recordApiActivity(supabase, access.key, { endpoint: ENDPOINT, method: "GET", action: "read_activity", service, success: true, statusCode: 200, leadId });
  return json({ ok: true, activities: data ?? [] });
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
    await recordApiActivity(supabase, access.key, { endpoint: ENDPOINT, method: "POST", action: "create_note", service, success: false, statusCode, leadId, details: { error: errorMessage } });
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

  const note = text(body.note, 2000);
  if (!note) return fail(400, "note is required (up to 2,000 characters).");

  const assignmentId = await primaryAssignmentId(supabase, leadId);
  const { data: inserted, error } = await supabase
    .from("lead_activities")
    .insert({ lead_id: leadId, lead_product_assignment_id: assignmentId, activity_type: "note", note, source: "marketplace_api", metadata: { marketplace_api_key_id: access.key.id }, created_by: access.key.created_by })
    .select("id, created_at")
    .single();
  if (error) return fail(500, error.message);

  await recordApiActivity(supabase, access.key, { endpoint: ENDPOINT, method: "POST", action: "create_note", service, success: true, statusCode: 201, leadId });
  revalidatePath("/dashboard/leads");
  return json({ ok: true, message: "Note added.", note: { id: inserted.id, created_at: inserted.created_at } }, 201);
}
