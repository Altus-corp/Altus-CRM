import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { getSalesManagerTeamMemberIds } from "@/app/lib/sales-manager-team";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

export const maxDuration = 60;

// What a Sales Manager's phone reads that the database's row-level security only lets it read for its own leads.
// The scope is the web's (app/lib/crm2/workspace.ts): the manager and their team for leads and calls; everyone for
// people, targets, meetings, references and the leads ambassadors bring in. The rows come back in the same shape the
// app reads for itself (altus-crm-mobile/src/lib/extras.ts), so it handles them the same way. Read-only.
//   ?part=leads[&leadId=]          the team's active leads, with their custom fields
//   ?part=events&since=&callsFrom= calls, meetings, references and ambassador leads
//   ?part=people                   everyone in the CRM with their roles, and the manager's scope
//   ?part=targets                  everyone's saved targets

type Raw = Record<string, unknown>;
type Page = PromiseLike<{ data: unknown; error: { message: string } | null }>;
const PAGE = 1000;
const LEADS_PAGE = 500;

const LEAD_FIELDS = "lead_number, created_at, updated_at, lead_database, first_name, last_name, phone, email, ambassador_imported_by, channel_partner_ids, custom_data";
const ROW_FIELDS =
  "id, lead_id, assigned_to, assigned_at, updated_at, focused_on, is_new_inbound, latest_resolution_id, ambassador_user_id, next_follow_up_at, conversion_amount, product:lead_products(code), stage:lead_stages(name), resolution:lead_resolutions(name), last:lead_activities(created_at), last_call:lead_activities(created_at)";
const TARGET_FIELDS = "user_id, demos, references_per_week, ambassadors, calls_per_day, meetings, focused_calls, activity_targets, leads";

async function rowsOf(query: Page): Promise<Raw[]> {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as Raw[];
}
async function allRows(page: (from: number, to: number) => Page): Promise<Raw[]> {
  const out: Raw[] = [];
  for (let from = 0; ; from += PAGE) {
    const rows = await rowsOf(page(from, from + PAGE - 1));
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}
const isoParam = (value: string | null) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null);

export async function GET(request: NextRequest) {
  const user = await requireMobileUser(request);
  if (!user) return mobileError("Session is invalid or expired.", 401);
  if (!user.roles.includes("sales_manager")) return mobileError("This is for a sales manager.", 403);
  const params = request.nextUrl.searchParams;
  const part = params.get("part");
  const db = createAdminClient();

  try {
    const scope = [user.userId, ...(await getSalesManagerTeamMemberIds(user.userId))];

    if (part === "leads") {
      const leadId = params.get("leadId");
      const rows: Raw[] = [];
      for (;;) {
        let query = db
          .from("lead_product_assignments")
          .select(`${ROW_FIELDS}, lead:leads!inner(${LEAD_FIELDS})`)
          .eq("is_active", true)
          .in("assigned_to", scope)
          .order("created_at", { referencedTable: "last", ascending: false })
          .limit(1, { referencedTable: "last" })
          .eq("last_call.activity_type", "call")
          .order("created_at", { referencedTable: "last_call", ascending: false })
          .limit(1, { referencedTable: "last_call" });
        if (leadId) query = query.eq("lead_id", leadId);
        const after = rows.at(-1)?.id;
        if (after) query = query.gt("id", String(after));
        const page = await rowsOf(query.order("id").limit(LEADS_PAGE));
        rows.push(...page);
        if (page.length < LEADS_PAGE) break;
      }
      return mobileJson({ scope, rows });
    }

    if (part === "events") {
      const since = isoParam(params.get("since"));
      const callsFrom = isoParam(params.get("callsFrom")) ?? since;
      if (!since || !callsFrom) return mobileError("Choose a period.");
      const meetings = (table: string) =>
        allRows((from, to) => db.from(table).select("id, start_time, created_at, lead_id, host_user_id").gte("start_time", since).order("id").range(from, to));
      const [calls, zoom, meet, references, sent, tagged] = await Promise.all([
        allRows((from, to) =>
          db.from("lead_call_log").select("id, called_at, is_connected, direction, duration_seconds, lead_product_assignment_id, user_id")
            .gte("called_at", callsFrom).in("user_id", scope).order("called_at", { ascending: false }).order("id").range(from, to)),
        meetings("lead_zoom_meetings"),
        meetings("lead_google_meetings"),
        allRows((from, to) =>
          db.from("leads").select("id, created_at, created_by, first_name, last_name").eq("lead_database", "reference_leads").gte("created_at", since).order("id").range(from, to)),
        allRows((from, to) =>
          db.from("leads").select("id, created_at, ambassador_imported_by, first_name, last_name").not("ambassador_imported_by", "is", null).gte("created_at", since).order("id").range(from, to)),
        allRows((from, to) =>
          db.from("lead_channel_partners").select("lead_id, ambassador_id, assigned_at, lead:leads(first_name, last_name)").gte("assigned_at", since).order("lead_id").order("ambassador_id").range(from, to)),
      ]);
      return mobileJson({ scope, calls, zoom, meet, references, sent, tagged });
    }

    if (part === "people") {
      const [profiles, roles] = await Promise.all([
        allRows((from, to) => db.from("profiles").select("id, first_name, last_name, full_name, is_suspended").order("id").range(from, to)),
        allRows((from, to) => db.from("user_roles").select("user_id, role").order("user_id").range(from, to)),
      ]);
      return mobileJson({ scope, profiles, roles });
    }

    if (part === "targets") {
      const targets = await allRows((from, to) => db.from("crm_targets").select(TARGET_FIELDS).order("user_id").range(from, to));
      return mobileJson({ scope, targets });
    }

    return mobileError("Unknown part.");
  } catch {
    return mobileError("Unable to load your team's data.", 500);
  }
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
