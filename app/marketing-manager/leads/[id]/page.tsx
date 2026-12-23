import { connection } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { loadWorkspace } from "@/app/lib/crm2/workspace";
import { leadEngagement } from "@mm/lib/lead-engagement";
import { LeadScreenHost } from "@mm/components/lead-screen-host";
import { forLead } from "@mm/lib/lead-data";
// The CRM's own lead components are styled by the CRM's stylesheet (scoped to .crm2); Marketing Manager's
// layout and colours for this page sit on top of it.
import "@/app/crm/crm.css";
import "@mm/styles/lead-screen.css";

export const instant = false;

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const user = await requireUser();
  const { id } = await params;
  // Only this lead goes to the browser (see lead-data.ts), not the whole CRM workspace.
  const { ws, nav } = forLead(await loadWorkspace(user), id);
  const emails = ws.rows.length ? await leadEngagement(ws.rows.flatMap((r) => [r.email, ...(r.extraRows ?? []).map((c) => c.email)]), [id]) : [];
  return <LeadScreenHost initial={ws} leadId={id} nav={nav} emails={emails} />;
}
