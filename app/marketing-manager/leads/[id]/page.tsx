import { connection } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { loadWorkspace } from "@/app/lib/crm2/workspace";
import { leadEngagement } from "@mm/lib/lead-engagement";
import { LeadScreenHost } from "@mm/components/lead-screen-host";
// The CRM's own lead components are styled by the CRM's stylesheet (scoped to .crm2); Marketing Manager's
// layout and colours for this page sit on top of it.
import "@/app/crm/crm.css";
import "@mm/styles/lead-screen.css";

export const instant = false;

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const user = await requireUser();
  const { id } = await params;
  const ws = await loadWorkspace(user);
  const rows = ws.rows.filter((r) => r.leadId === id);
  const emails = rows.length ? await leadEngagement(rows.flatMap((r) => [r.email, ...(r.extraRows ?? []).map((c) => c.email)])) : [];
  return <LeadScreenHost initial={ws} leadId={id} emails={emails} />;
}
