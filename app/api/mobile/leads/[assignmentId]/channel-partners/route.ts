import type { NextRequest } from "next/server";
import { v2LeadChannelPartners } from "@/app/crm/actions";
import { saveLeadChannelPartners } from "@/app/dashboard/leads/actions";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { readLead, runLeadAction, texts } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

type Context = { params: Promise<{ assignmentId: string }> };

/** The lead's Channel Partners and, for those who may pick them, every active Ambassador (as app/api/ambassadors/options). */
export async function GET(request: NextRequest, context: Context) {
  return readLead(request, context, async (user, { leadId }) => {
    const current = await v2LeadChannelPartners(leadId, user);
    const canPick = user.roles.some((role) => ["admin", "sales_manager", "sales_executive"].includes(role));
    if (!canPick) return mobileJson({ ...current, options: [] });
    const admin = createAdminClient();
    const [roles, profiles] = await Promise.all([
      admin.from("user_roles").select("user_id").eq("role", "ambassador"),
      admin.from("profiles").select("id, first_name, last_name, full_name, is_suspended"),
    ]);
    if (roles.error || profiles.error) return mobileError("Ambassador users could not be loaded.", 500);
    const ids = new Set((roles.data ?? []).map((r) => r.user_id));
    const options = (profiles.data ?? [])
      .filter((p) => ids.has(p.id) && !p.is_suspended)
      .map((p) => ({ id: p.id, name: [p.first_name, p.last_name].filter(Boolean).join(" ") || p.full_name || "Unnamed Ambassador" }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return mobileJson({ ...current, options });
  });
}

/** { ambassadorIds } — the complete set, as the web's Channel Partner picker saves it. */
export async function POST(request: NextRequest, context: Context) {
  return runLeadAction(request, context, (user, { leadId, assignmentId }, body) => {
    const form = new FormData();
    form.set("leadId", leadId);
    form.set("assignmentId", assignmentId);
    texts(body.ambassadorIds).forEach((id) => form.append("ambassadorIds", id));
    return saveLeadChannelPartners(form, user);
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
