import { connection } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { loadWorkspace } from "@/app/lib/crm2/workspace";
import { CrmApp } from "@/components/crm2/CrmApp";

export const instant = false;

// One server load per visit; after that every page/dashboard switch is instant on the client.
export default async function CrmPage({ params }: { params: Promise<{ slug: string[] }> }) {
  await connection();
  const user = await requireUser();
  const { slug } = await params;
  // Every page opens without the lead rows, so the menu and page frame show at once. A lead list asks the
  // database for its own leads; dashboards and other pages then load the full rows in the browser (CrmApp).
  const workspace = await loadWorkspace(user, { lite: true });
  return <CrmApp initial={workspace} initialRoute={{ module: slug[0] ?? "dashboards", page: slug[1] ?? "" }} />;
}
