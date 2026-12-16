import { requireAdmin } from "@/app/lib/auth";
import { loadMarketplaceAdminData } from "@/app/lib/marketplace-admin";
import { LeadsManagementApi } from "@/components/marketplace/leads-management-api";

export const instant = false;

export default async function CrmMarketPlacePage() {
  await requireAdmin();
  const { apiKeys, databaseReady, apiActivityLogs, auditReady, crmUsers } = await loadMarketplaceAdminData();

  return (
    <section className="mx-auto max-w-[1500px]">
      <p className="text-[10px] font-extrabold tracking-[0.12em] text-red-600">
        ADMIN
      </p>
      <h1 className="mt-0.5 text-[22px] font-extrabold tracking-[-0.04em] text-slate-900">
        CRM Market Place
      </h1>
      <p className="mt-1 text-sm text-slate-500">Manage integrations and API access for your CRM.</p>
      <div className="mt-5"><LeadsManagementApi apiKeys={apiKeys} databaseReady={databaseReady} apiActivityLogs={apiActivityLogs} auditReady={auditReady} crmUsers={crmUsers} /></div>
    </section>
  );
}
