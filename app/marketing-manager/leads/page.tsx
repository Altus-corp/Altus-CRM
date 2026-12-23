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
  return <LeadsPage ws={forLeadTable(await loadWorkspace(user))} />;
}
