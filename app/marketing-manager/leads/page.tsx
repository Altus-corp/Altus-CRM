import { connection } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { loadWorkspace } from "@/app/lib/crm2/workspace";
import { LeadsPage } from "@mm/components/leads";
import { forLeadTable } from "@mm/lib/lead-data";

export const instant = false;

// The CRM's own leads, loaded with the CRM's own access rules.
export default async function Page() {
  await connection();
  const user = await requireUser();
  // The table asks the database for its leads page by page (v2LeadList), so the lead rows aren't loaded here.
  return <LeadsPage ws={forLeadTable(await loadWorkspace(user, { lite: true }))} />;
}
