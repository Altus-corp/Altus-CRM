import type { NextRequest } from "next/server";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { createLeadContact, makeLeadContactPrimary, sendEmailToLeadContact, updateLeadContact } from "@/app/dashboard/leads/actions";
import { formOf, readLead, runLeadAction } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

type Context = { params: Promise<{ assignmentId: string }> };
const plain = (value: string) => value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
const PERSON = ["firstName", "lastName", "email", "phone", "designation", "departmentFunction"];

/** The lead's contacts, as on the web (app/api/leads/[leadId]/contacts), and the choices of its two dropdowns. */
export async function GET(request: NextRequest, context: Context) {
  return readLead(request, context, async (_user, { leadId }) => {
    const db = createAdminClient();
    const [contacts, lead, fields] = await Promise.all([
      db.from("lead_contacts").select("id, first_name, last_name, email, phone, designation, department_function").eq("lead_id", leadId).order("created_at"),
      db.from("leads").select("first_name, last_name, email, phone, custom_data").eq("id", leadId).single(),
      db.from("lead_table_columns").select("field_key, label, options").eq("source", "custom").eq("field_type", "dropdown"),
    ]);
    if (contacts.error || lead.error || fields.error) return mobileError("Unable to load the contacts.", 500);
    const field = (name: string) => fields.data.find((f) => plain(f.label) === name);
    const custom = (lead.data.custom_data ?? {}) as Record<string, unknown>;
    const stored = (name: string) => String(custom[field(name)?.field_key ?? ""] ?? "");
    const options = (name: string) => { const list = field(name)?.options; return Array.isArray(list) ? list.map(String) : []; };
    return mobileJson({
      // The lead itself is the primary contact; updateLeadContact() knows it by this id.
      contacts: [{ ...lead.data, id: `lead-${leadId}`, designation: stored("designation"), department_function: stored("departmentfunction") }, ...contacts.data].map((c, i) => ({
        id: String(c.id), primary: i === 0, firstName: c.first_name ?? "", lastName: c.last_name ?? "", email: c.email ?? "", phone: c.phone ?? "",
        designation: c.designation ?? "", departmentFunction: c.department_function ?? "",
      })),
      designations: options("designation"),
      departments: options("departmentfunction"),
    });
  });
}

export async function POST(request: NextRequest, context: Context) {
  return runLeadAction(request, context, async (user, ids, body) => {
    switch (body.action) {
      case "add": return createLeadContact(formOf(body, PERSON, { ...ids, contactType: body.primary === true ? "primary" : "secondary" }), user);
      case "update": return updateLeadContact(formOf(body, [...PERSON, "contactId"], ids), user);
      case "primary": return makeLeadContactPrimary(formOf(body, ["contactId"], ids), user);
      case "email": return sendEmailToLeadContact(formOf(body, ["to", "subject", "body"], ids), user);
      default: return mobileError("Unknown contact action.");
    }
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
