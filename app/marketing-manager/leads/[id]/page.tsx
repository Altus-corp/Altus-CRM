import { connection } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { loadWorkspace } from "@/app/lib/crm2/workspace";
import { LeadDetail } from "@mm/components/leads";

export const instant = false;

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await connection();
  const user = await requireUser();
  const { id } = await params;
  const ws = await loadWorkspace(user);
  return <LeadDetail ws={ws} rows={ws.rows.filter((r) => r.leadId === id)} />;
}
