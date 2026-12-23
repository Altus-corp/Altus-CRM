import { connection } from "next/server";
import { requireUser } from "@/app/lib/auth";
import { loadWorkspace } from "@/app/lib/crm2/workspace";
import { isLiteRoute } from "@/app/lib/crm2/lite-routes";
import { CrmApp } from "@/components/crm2/CrmApp";

export const instant = false;

// One server load per visit; after that every page/dashboard switch is instant on the client.
export default async function CrmPage({ params }: { params: Promise<{ slug: string[] }> }) {
  await connection();
  const user = await requireUser();
  const { slug } = await params;
  // A lead list loads without the lead rows (it asks the database for its own); other pages load them all.
  const workspace = await loadWorkspace(user, { lite: isLiteRoute(slug[0] ?? "dashboards", slug[1] ?? "") });
  return <CrmApp initial={workspace} initialRoute={{ module: slug[0] ?? "dashboards", page: slug[1] ?? "" }} />;
}
