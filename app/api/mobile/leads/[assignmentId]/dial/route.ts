import type { NextRequest } from "next/server";
import { altusContactsRequest } from "@/app/lib/altus-contacts";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { apiNumber } from "@/app/api/altus-contacts/_helpers";
import { runLeadAction } from "@/app/api/mobile/_lib/run";
import { mobileError } from "@/app/api/mobile/_lib/respond";

/** Call through Altus Contacts, which rings the person's own phone. Writes the same two records as app/api/altus-contacts/dial. */
export async function POST(request: NextRequest, context: { params: Promise<{ assignmentId: string }> }) {
  return runLeadAction(request, context, async (user, ids, body) => {
    if (!user.email) return mobileError("Your CRM account does not have an email address.", 422);
    const number = apiNumber(body.number);
    const { data } = await altusContactsRequest<{ id?: string }>("/dial", { method: "POST", body: JSON.stringify({ user: user.email, number }) });
    const db = createAdminClient();
    if (data?.id) await db.from("altus_contact_requests").insert({ request_id: data.id, user_id: user.userId, kind: "dial" });
    await db.from("lead_activities").insert({
      lead_id: ids.leadId, lead_product_assignment_id: ids.assignmentId, activity_type: "call", created_by: user.userId,
      metadata: { source: "altus_contacts", request_id: data?.id ?? null, dialled_number: number },
    });
    return { ok: true, message: "Altus Contacts is placing the call." };
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
