import "server-only";
import { createAdminClient } from "@/app/lib/supabase/admin";
import type { ToolDefinition } from "./types";
import type { AssistantScope } from "./scope";

// Write tools never touch the database themselves. Each `propose_*` tool
// below only resolves names into ids and returns a PendingAction describing
// exactly what would change — the actual write happens later, in
// executeConfirmedAction, only once the user has explicitly confirmed it,
// and only by calling the same server actions (and the same permission
// checks) the normal dashboard UI already uses.

export type PendingAction =
  | { type: "add_note"; summary: string; leadId: string; assignmentId: string; note: string }
  | { type: "update_stage"; summary: string; leadId: string; assignmentId: string; stageId: string }
  | { type: "update_resolution"; summary: string; leadId: string; assignmentId: string; resolutionId: string; followUpAt?: string; followUpNote?: string }
  | { type: "set_follow_up"; summary: string; leadId: string; assignmentId: string; followUpAt: string }
  | { type: "assign_lead"; summary: string; leadId: string; assignmentId: string; assigneeId: string; assigneeName: string };

type ProposeResult = { pendingAction: PendingAction } | { error: string };

export const WRITE_TOOL_DEFINITIONS: ToolDefinition[] = [
  {
    name: "propose_add_note",
    description: "Prepares adding a note/activity-log entry to a lead. This only drafts the change for the user to confirm — it does not save anything yet.",
    parameters: { type: "object", properties: { lead_query: { type: "string", description: "Name, phone, or email identifying the lead" }, note: { type: "string", description: "The note text to add" } }, required: ["lead_query", "note"] },
  },
  {
    name: "propose_update_stage",
    description: "Prepares changing a lead's pipeline stage. This only drafts the change for the user to confirm — it does not save anything yet.",
    parameters: { type: "object", properties: { lead_query: { type: "string", description: "Name, phone, or email identifying the lead" }, stage_name: { type: "string", description: "The stage to move the lead to" } }, required: ["lead_query", "stage_name"] },
  },
  {
    name: "propose_update_resolution",
    description: "Prepares changing a lead's call resolution (e.g. Ringing, Call Back, Verbal Yes), optionally with a follow-up date/time. This only drafts the change for the user to confirm — it does not save anything yet.",
    parameters: { type: "object", properties: { lead_query: { type: "string", description: "Name, phone, or email identifying the lead" }, resolution_name: { type: "string", description: "The resolution to set" }, follow_up_at: { type: "string", description: "Optional ISO date/time for the next follow-up, if this resolution needs one" } }, required: ["lead_query", "resolution_name"] },
  },
  {
    name: "propose_set_follow_up",
    description: "Prepares setting/rescheduling a lead's next follow-up date and time. This only drafts the change for the user to confirm — it does not save anything yet.",
    parameters: { type: "object", properties: { lead_query: { type: "string", description: "Name, phone, or email identifying the lead" }, follow_up_at: { type: "string", description: "ISO date/time for the next follow-up" } }, required: ["lead_query", "follow_up_at"] },
  },
  {
    name: "propose_assign_lead",
    description: "Prepares assigning/reassigning a lead to a named sales person. This only drafts the change for the user to confirm — it does not save anything yet. Whether this is actually allowed is checked when the user confirms.",
    parameters: { type: "object", properties: { lead_query: { type: "string", description: "Name, phone, or email identifying the lead" }, assignee_name: { type: "string", description: "Full or partial name of the sales person to assign the lead to" } }, required: ["lead_query", "assignee_name"] },
  },
];

type ResolvedLead = {
  leadId: string;
  assignmentId: string;
  productId: string;
  leadName: string;
  productCode: string;
};
type ResolveOutcome = { ok: true; match: ResolvedLead } | { ok: false; error: string };

async function resolveLeadAssignment(admin: ReturnType<typeof createAdminClient>, query: string, scope: AssistantScope): Promise<ResolveOutcome> {
  const term = query.trim();
  if (!term) return { ok: false, error: "Tell me which lead you mean." };
  const digits = term.replace(/\D/g, "");
  const orFilter = digits.length >= 6
    ? `phone.ilike.%${digits}%`
    : `first_name.ilike.%${term}%,last_name.ilike.%${term}%,email.ilike.%${term}%,phone.ilike.%${term}%`;
  const { data: leads, error } = await admin.from("leads").select("id, first_name, last_name, phone").or(orFilter).limit(5);
  if (error) throw new Error(error.message);
  if (!leads?.length) return { ok: false, error: `No lead matching "${term}" was found.` };
  const leadIds = leads.map((lead) => lead.id);
  const { data: assignments, error: assignmentsError } = await admin
    .from("lead_product_assignments")
    .select("id, lead_id, assigned_to, is_active, product_id, product:lead_products(code)")
    .in("lead_id", leadIds)
    .eq("is_active", true);
  if (assignmentsError) throw new Error(assignmentsError.message);
  const visible = scope.visibleIds
    ? (assignments ?? []).filter((row) => row.assigned_to && scope.visibleIds!.includes(row.assigned_to))
    : (assignments ?? []);
  if (!visible.length) return { ok: false, error: `No lead matching "${term}" was found that you can act on.` };
  const matches = visible.map((row) => {
    const lead = leads.find((l) => l.id === row.lead_id)!;
    const product = Array.isArray(row.product) ? row.product[0] : row.product;
    return {
      leadId: row.lead_id,
      assignmentId: row.id,
      productId: row.product_id,
      leadName: [lead.first_name, lead.last_name].filter(Boolean).join(" ") || "Unnamed lead",
      productCode: product?.code ?? "lead",
    };
  });
  if (matches.length > 1) {
    const options = matches.map((m) => `${m.leadName} (${m.productCode})`).join(", ");
    return { ok: false, error: `That matches more than one lead/product: ${options}. Ask about one specifically.` };
  }
  return { ok: true, match: matches[0] };
}

async function proposeAddNote(admin: ReturnType<typeof createAdminClient>, args: { lead_query: string; note: string }, scope: AssistantScope): Promise<ProposeResult> {
  const note = String(args.note ?? "").trim();
  if (!note) return { error: "Tell me what the note should say." };
  const resolved = await resolveLeadAssignment(admin, args.lead_query, scope);
  if (!resolved.ok) return { error: resolved.error };
  const { match } = resolved;
  return {
    pendingAction: {
      type: "add_note",
      summary: `Add this note to ${match.leadName} (${match.productCode}): "${note}" — confirm?`,
      leadId: match.leadId,
      assignmentId: match.assignmentId,
      note,
    },
  };
}

async function proposeUpdateStage(admin: ReturnType<typeof createAdminClient>, args: { lead_query: string; stage_name: string }, scope: AssistantScope): Promise<ProposeResult> {
  const resolved = await resolveLeadAssignment(admin, args.lead_query, scope);
  if (!resolved.ok) return { error: resolved.error };
  const { match } = resolved;
  const { data: stage } = await admin.from("lead_stages").select("id, name").eq("product_id", match.productId).eq("is_active", true).ilike("name", args.stage_name).maybeSingle();
  if (!stage) return { error: `No stage matching "${args.stage_name}" exists for ${match.leadName}'s product (${match.productCode}).` };
  return {
    pendingAction: {
      type: "update_stage",
      summary: `Change ${match.leadName}'s (${match.productCode}) stage to "${stage.name}" — confirm?`,
      leadId: match.leadId,
      assignmentId: match.assignmentId,
      stageId: stage.id,
    },
  };
}

async function proposeUpdateResolution(admin: ReturnType<typeof createAdminClient>, args: { lead_query: string; resolution_name: string; follow_up_at?: string }, scope: AssistantScope): Promise<ProposeResult> {
  const resolved = await resolveLeadAssignment(admin, args.lead_query, scope);
  if (!resolved.ok) return { error: resolved.error };
  const { match } = resolved;
  const { data: resolution } = await admin.from("lead_resolutions").select("id, name").ilike("name", args.resolution_name).maybeSingle();
  if (!resolution) return { error: `No resolution matching "${args.resolution_name}" exists.` };
  const followUpAt = args.follow_up_at ? String(args.follow_up_at) : undefined;
  const followUpDate = followUpAt ? new Date(followUpAt) : null;
  if (followUpAt && (!followUpDate || Number.isNaN(followUpDate.getTime()))) return { error: "That follow-up date/time isn't valid." };
  return {
    pendingAction: {
      type: "update_resolution",
      summary: `Set ${match.leadName}'s (${match.productCode}) resolution to "${resolution.name}"${followUpDate ? ` with follow-up on ${followUpDate.toLocaleString()}` : ""} — confirm?`,
      leadId: match.leadId,
      assignmentId: match.assignmentId,
      resolutionId: resolution.id,
      followUpAt: followUpDate ? followUpDate.toISOString() : undefined,
    },
  };
}

async function proposeSetFollowUp(admin: ReturnType<typeof createAdminClient>, args: { lead_query: string; follow_up_at: string }, scope: AssistantScope): Promise<ProposeResult> {
  const followUpDate = new Date(String(args.follow_up_at ?? ""));
  if (Number.isNaN(followUpDate.getTime())) return { error: "That follow-up date/time isn't valid." };
  const resolved = await resolveLeadAssignment(admin, args.lead_query, scope);
  if (!resolved.ok) return { error: resolved.error };
  const { match } = resolved;
  return {
    pendingAction: {
      type: "set_follow_up",
      summary: `Set ${match.leadName}'s (${match.productCode}) next follow-up to ${followUpDate.toLocaleString()} — confirm?`,
      leadId: match.leadId,
      assignmentId: match.assignmentId,
      followUpAt: followUpDate.toISOString(),
    },
  };
}

async function proposeAssignLead(admin: ReturnType<typeof createAdminClient>, args: { lead_query: string; assignee_name: string }, scope: AssistantScope): Promise<ProposeResult> {
  const resolved = await resolveLeadAssignment(admin, args.lead_query, scope);
  if (!resolved.ok) return { error: resolved.error };
  const { match } = resolved;
  const { data: profiles } = await admin.from("profiles").select("id, first_name, last_name, full_name, is_suspended").or(`full_name.ilike.%${args.assignee_name}%,first_name.ilike.%${args.assignee_name}%,last_name.ilike.%${args.assignee_name}%`);
  const active = (profiles ?? []).filter((p) => !p.is_suspended);
  if (!active.length) return { error: `No active user matching "${args.assignee_name}" was found.` };
  if (active.length > 1) return { error: `More than one user matches "${args.assignee_name}" — be more specific.` };
  const assignee = active[0];
  const assigneeName = [assignee.first_name, assignee.last_name].filter(Boolean).join(" ") || assignee.full_name || "that user";
  return {
    pendingAction: {
      type: "assign_lead",
      summary: `Assign ${match.leadName} (${match.productCode}) to ${assigneeName} — confirm?`,
      leadId: match.leadId,
      assignmentId: match.assignmentId,
      assigneeId: assignee.id,
      assigneeName,
    },
  };
}

export async function runWriteTool(name: string, args: Record<string, unknown>, scope: AssistantScope): Promise<ProposeResult | null> {
  const admin = createAdminClient();
  switch (name) {
    case "propose_add_note": return proposeAddNote(admin, args as { lead_query: string; note: string }, scope);
    case "propose_update_stage": return proposeUpdateStage(admin, args as { lead_query: string; stage_name: string }, scope);
    case "propose_update_resolution": return proposeUpdateResolution(admin, args as { lead_query: string; resolution_name: string; follow_up_at?: string }, scope);
    case "propose_set_follow_up": return proposeSetFollowUp(admin, args as { lead_query: string; follow_up_at: string }, scope);
    case "propose_assign_lead": return proposeAssignLead(admin, args as { lead_query: string; assignee_name: string }, scope);
    default: return null;
  }
}

export function isWriteToolName(name: string): boolean {
  return WRITE_TOOL_DEFINITIONS.some((tool) => tool.name === name);
}

// Runs only once the user has pressed Confirm — reuses the exact same
// server actions (and their permission checks) the dashboard UI calls, so a
// user can never do more through the assistant than they could by clicking
// through the lead detail panel themselves.
export async function executeConfirmedAction(action: PendingAction): Promise<string> {
  const actions = await import("@/app/dashboard/leads/actions");
  const formData = new FormData();
  formData.set("leadId", action.leadId);
  formData.set("assignmentId", action.assignmentId);
  switch (action.type) {
    case "add_note":
      formData.set("note", action.note);
      await actions.createLeadNote(formData, undefined, "assistant");
      return `Noted on ${action.summary.replace(/ — confirm\?$/, "")}.`;
    case "update_stage":
      formData.set("stageId", action.stageId);
      await actions.updateLeadStageInline(formData);
      return `Done — ${action.summary.replace(/ — confirm\?$/, "")}.`;
    case "update_resolution":
      formData.set("resolutionId", action.resolutionId);
      if (action.followUpAt) formData.set("followUpAt", action.followUpAt);
      await actions.updateLeadResolutionInline(formData, undefined, "assistant");
      return `Done — ${action.summary.replace(/ — confirm\?$/, "")}.`;
    case "set_follow_up":
      formData.set("followUpAt", action.followUpAt);
      await actions.updateLeadFollowUp(formData);
      return `Done — ${action.summary.replace(/ — confirm\?$/, "")}.`;
    case "assign_lead":
      formData.set("assigneeId", action.assigneeId);
      formData.append("assignmentId", action.assignmentId);
      await actions.manuallyAssignLeads(formData);
      return `Done — ${action.summary.replace(/ — confirm\?$/, "")}.`;
    default:
      throw new Error("Unknown action.");
  }
}
