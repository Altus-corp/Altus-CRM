"use client";

import { Fragment, useState, useTransition } from "react";
import { mmFeatures, type MmFeature } from "@/app/lib/mm-api-features";
import { Copy, Database, KeyRound, Pause, Play, RefreshCw, X } from "lucide-react";
import { createMarketplaceLeadsApiKey, refreshMarketplaceLeadsApiKeys, regenerateMarketplaceLeadsApiKey, setMarketplaceLeadsApiKeyStatus, updateMarketplaceLeadsApiKeyPermissions } from "@/app/dashboard/crm-market-place/actions";

type Service = "database_leads" | "reference_leads" | "qualified_leads" | "leads" | "uncategorized_leads" | MmFeature;
type Access = { read?: boolean; write?: boolean };
type ApiKey = { id: string; name: string; key_prefix: string; key_last4: string; subscriptions: Partial<Record<Service, Access>>; bound_user_id?: string | null; bound_role?: string | null; is_active: boolean; created_at: string; last_used_at: string | null };
export type CrmUser = { id: string; name: string; roles: string[] };

const boundRoleOptions: { id: string; label: string }[] = [
  { id: "sales_executive", label: "Sales Executive" },
  { id: "sales_manager", label: "Sales Manager" },
  { id: "consultant", label: "Consultant" },
  { id: "admin", label: "Admin" },
];
const boundRoleLabel = (role: string) => boundRoleOptions.find((option) => option.id === role)?.label ?? role;
export type ApiActivityLog = { id: string; api_key_name: string | null; method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"; action: string; service: string | null; success: boolean; status_code: number; lead_id: string | null; created_at: string; lead: { lead_number: number | null; first_name: string | null; last_name: string | null } | null };

const services: { id: Service; label: string; description: string; group?: string }[] = [
  { id: "database_leads", label: "Database Leads", description: "General lead database" },
  { id: "reference_leads", label: "Reference Leads", description: "Referral and reference leads" },
  { id: "qualified_leads", label: "Qualified Leads", description: "Qualified inbound leads" },
  { id: "leads", label: "Leads", description: "Standard CRM leads" },
  { id: "uncategorized_leads", label: "Uncategorized Leads", description: "Leads submitted without a product" },
  // Marketing Manager's API (/marketing-manager/api/v1) checks these per call; email sending stays off in the CRM.
  ...mmFeatures.map((f) => ({ id: f.id, label: f.label, description: f.description, group: "Marketing Manager" })),
];
// A heading row above the first service of each group (lead services have none).
const groupHeading = (index: number) => { const g = services[index].group; return g && services[index - 1]?.group !== g ? <div className="border-b border-slate-100 bg-slate-50 px-3 py-1.5 text-[10px] font-extrabold uppercase tracking-wide text-slate-500">{g} <span className="font-semibold normal-case tracking-normal text-slate-400">· email sending stays off</span></div> : null; };

const formattedDate = (value: string | null) => value ? new Intl.DateTimeFormat("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(value)) : "Never";

const marketplaceEndpoint = "https://crm.altuscorp.in/api/marketplace/leads";
const marketplaceConfigEndpoint = "https://crm.altuscorp.in/api/marketplace/leads/config";
const createLeadExample = JSON.stringify({
  service: "qualified_leads",
  first_name: "Rahul",
  last_name: "Sharma",
  email: "rahul@example.com",
  phone: "9876543210",
  product_code: "BSSO",
  stage_name: "Pre BSSO",
  external_id: "partner-form-1001",
  custom_data: { source: "Partner website", city: "Mumbai" },
}, null, 2);
const createLeadResponseExample = JSON.stringify({
  ok: true,
  message: "Lead created.",
  lead: {
    id: "2f4db0ec-7ac0-4ae6-b17a-8cde6cd6f0f1",
    lead_number: 123,
    service: "qualified_leads",
    product_code: "BSSO",
    stage_name: "Pre BSSO",
    created_at: "2026-11-13T10:00:00.000Z",
  },
}, null, 2);
const readLeadsResponseExample = JSON.stringify({
  ok: true,
  service: "qualified_leads",
  page: 1,
  leads: [{
    id: "2f4db0ec-7ac0-4ae6-b17a-8cde6cd6f0f1",
    lead_number: 123,
    first_name: "Rahul",
    last_name: "Sharma",
    email: "rahul@example.com",
    phone: "9876543210",
    custom_data: { source: "Partner website", city: "Mumbai" },
    created_at: "2026-11-13T10:00:00.000Z",
    updated_at: "2026-11-13T10:00:00.000Z",
    product: { code: "BSSO", name: "Business Scaleup Shastra Orientation" },
    stage: { name: "Pre BSSO" },
  }],
}, null, 2);
const configResponseExample = JSON.stringify({
  ok: true,
  services: [
    { id: "qualified_leads", label: "Qualified Leads", read: true, write: true },
    { id: "reference_leads", label: "Reference Leads", read: true, write: false },
  ],
  products: [{
    code: "BSSO",
    name: "Business Scaleup Shastra Orientation",
    stages: [
      { name: "Pre BSSO", position: 1 },
      { name: "During BSSO", position: 2 },
      { name: "Post BSSO", position: 3 },
    ],
  }],
}, null, 2);

export function LeadsManagementApi({ apiKeys, databaseReady, apiActivityLogs, auditReady, crmUsers }: { apiKeys: ApiKey[]; databaseReady: boolean; apiActivityLogs: ApiActivityLog[]; auditReady: boolean; crmUsers: CrmUser[] }) {
  const [isOpen, setIsOpen] = useState(false);
  const [name, setName] = useState("");
  const [subscriptions, setSubscriptions] = useState<Partial<Record<Service, Access>>>({});
  const [keyMode, setKeyMode] = useState<"service" | "user" | "role">("service");
  const [boundUserId, setBoundUserId] = useState("");
  const [boundRole, setBoundRole] = useState("");
  const [editingKey, setEditingKey] = useState<ApiKey | null>(null);
  const [editingSubscriptions, setEditingSubscriptions] = useState<Partial<Record<Service, Access>>>({});
  const [createdKey, setCreatedKey] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [isPending, startTransition] = useTransition();
  const updateAccess = (service: Service, mode: keyof Access, checked: boolean) => setSubscriptions((current) => ({ ...current, [service]: { ...current[service], [mode]: checked } }));
  const createKey = () => startTransition(async () => {
    const result = await createMarketplaceLeadsApiKey({ name, subscriptions, boundUserId: keyMode === "user" ? boundUserId : null, boundRole: keyMode === "role" ? boundRole : null });
    if (!result.ok) { setMessage(result.message); return; }
    setCreatedKey(result.apiKey);
    setMessage("");
    setName("");
    setSubscriptions({});
    setBoundUserId("");
    setBoundRole("");
  });
  const toggleKey = (key: ApiKey) => startTransition(async () => {
    const result = await setMarketplaceLeadsApiKeyStatus(key.id, !key.is_active);
    setMessage(result.message);
  });
  const regenerateKey = (key: ApiKey) => {
    if (!window.confirm(`Regenerate "${key.name}"? The current secret will stop working immediately — anything using it must be updated with the new one.`)) return;
    startTransition(async () => {
      const result = await regenerateMarketplaceLeadsApiKey(key.id);
      if (!result.ok) { setMessage(result.message); return; }
      setCreatedKey(result.apiKey);
      setMessage("");
    });
  };
  const openEdit = (key: ApiKey) => {
    setEditingKey(key);
    setEditingSubscriptions(key.subscriptions ?? {});
    setMessage("");
  };
  const updateEditingAccess = (service: Service, mode: keyof Access, checked: boolean) => setEditingSubscriptions((current) => ({ ...current, [service]: { ...current[service], [mode]: checked } }));
  const savePermissions = () => {
    if (!editingKey) return;
    startTransition(async () => {
      const result = await updateMarketplaceLeadsApiKeyPermissions({ keyId: editingKey.id, subscriptions: editingSubscriptions });
      setMessage(result.message);
      if (result.ok) setEditingKey(null);
    });
  };
  const copy = async (value: string) => { await navigator.clipboard.writeText(value); setMessage("Copied to clipboard."); };
  const dismissCreatedKey = () => {
    setCreatedKey(null);
    startTransition(() => { void refreshMarketplaceLeadsApiKeys(); });
  };

  return <>
    <button type="button" onClick={() => setIsOpen(true)} className="group w-full max-w-md rounded-2xl border border-red-100 bg-white p-5 text-left shadow-[0_5px_18px_rgba(42,55,80,0.05)] transition hover:-translate-y-0.5 hover:border-red-300 hover:shadow-[0_12px_24px_rgba(217,0,0,0.1)]">
      <span className="grid h-11 w-11 place-items-center rounded-xl bg-red-50 text-red-600"><Database className="h-5 w-5" /></span>
      <h2 className="mt-4 text-base font-extrabold text-slate-900">Leads Management</h2>
      <p className="mt-1 text-xs leading-5 text-slate-500">Create scoped API keys for external systems to securely read or submit CRM leads.</p>
      <span className="mt-4 inline-flex items-center gap-1 text-xs font-extrabold text-red-600">Manage API access <span aria-hidden="true">→</span></span>
    </button>

    {isOpen && <div className="fixed inset-0 z-[100] overflow-y-auto bg-slate-950/45 p-4" role="dialog" aria-modal="true" aria-label="Leads Management API"><div className="mx-auto my-6 w-full max-w-5xl rounded-2xl bg-[#f7f8fb] shadow-2xl"><header className="flex items-start justify-between border-b border-slate-200 bg-white px-5 py-4"><div><p className="text-[10px] font-extrabold tracking-[0.12em] text-red-600">CRM MARKET PLACE</p><h2 className="mt-1 text-xl font-extrabold text-slate-900">Leads Management API</h2><p className="mt-1 text-xs text-slate-500">Give external systems only the lead-database access they need.</p></div><button type="button" onClick={() => setIsOpen(false)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" aria-label="Close"><X className="h-5 w-5" /></button></header>
      <div className="grid gap-4 p-5 lg:grid-cols-[390px_1fr]">
        <section className="rounded-xl border border-slate-200 bg-white p-4"><div className="flex items-center gap-2"><KeyRound className="h-4 w-4 text-red-600" /><h3 className="text-sm font-extrabold text-slate-900">Generate API key</h3></div>{!databaseReady && <p role="alert" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">Run the CRM Market Place API database migration before creating keys.</p>}<label className="mt-4 block text-xs font-bold text-slate-700">API name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} placeholder="Example: Partner website" className="mt-1.5 h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400" /></label>
          <div className="mt-4 grid grid-cols-3 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 text-[10.5px] font-extrabold">
            <button type="button" onClick={() => setKeyMode("service")} className={`h-8 rounded-md transition ${keyMode === "service" ? "bg-white text-red-600 shadow-sm" : "text-slate-500"}`}>By service</button>
            <button type="button" onClick={() => setKeyMode("user")} className={`h-8 rounded-md px-1 transition ${keyMode === "user" ? "bg-white text-red-600 shadow-sm" : "text-slate-500"}`}>By CRM user</button>
            <button type="button" onClick={() => setKeyMode("role")} className={`h-8 rounded-md px-1 transition ${keyMode === "role" ? "bg-white text-red-600 shadow-sm" : "text-slate-500"}`}>By role</button>
          </div>
          {keyMode === "user" && <div className="mt-4"><p className="text-xs font-bold text-slate-700">CRM user</p><p className="mt-0.5 text-[10px] leading-4 text-slate-400">This key will get exactly what this person can see and do in the CRM — their own leads, their own role&apos;s permissions. No service toggles needed.</p><select value={boundUserId} onChange={(event) => setBoundUserId(event.target.value)} className="mt-2 h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400"><option value="">Choose a CRM user…</option>{crmUsers.map((user) => <option key={user.id} value={user.id}>{user.name} — {user.roles.join(", ")}</option>)}</select>{!crmUsers.length && <p className="mt-2 text-[10px] text-slate-400">No sales executives, sales managers, consultants, or admins found.</p>}</div>}
          {keyMode === "role" && <div className="mt-4"><p className="text-xs font-bold text-slate-700">Role</p><p className="mt-0.5 text-[10px] leading-4 text-slate-400">Not tied to one person — this key reaches every lead currently assigned to anyone holding this role, across the whole CRM. Reassigning a lead through it only works for Admin or Sales Manager, same as in the dashboard.</p><select value={boundRole} onChange={(event) => setBoundRole(event.target.value)} className="mt-2 h-9 w-full rounded-lg border border-slate-200 px-3 text-sm outline-none focus:border-red-400"><option value="">Choose a role…</option>{boundRoleOptions.map((role) => <option key={role.id} value={role.id}>{role.label}</option>)}</select></div>}
          {keyMode === "service" && <><p className="mt-4 text-xs font-bold text-slate-700">Subscribe services</p><div className="mt-2 overflow-hidden rounded-lg border border-slate-200">{services.map((service, index) => <Fragment key={service.id}>{groupHeading(index)}<div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-b border-slate-100 px-3 py-2.5 last:border-0"><span><span className="block text-xs font-bold text-slate-700">{service.label}</span><span className="text-[10px] text-slate-400">{service.description}</span></span>{(["read", "write"] as const).map((mode) => <label key={mode} className="flex cursor-pointer items-center gap-1 text-[10px] font-bold text-slate-600"><input type="checkbox" checked={Boolean(subscriptions[service.id]?.[mode])} onChange={(event) => updateAccess(service.id, mode, event.target.checked)} className="h-3.5 w-3.5 accent-red-600" />{mode === "read" ? "Read" : "Write"}</label>)}</div></Fragment>)}</div></>}
          <button type="button" disabled={isPending || !databaseReady || !name.trim() || (keyMode === "user" && !boundUserId) || (keyMode === "role" && !boundRole)} onClick={createKey} className="mt-4 h-9 w-full rounded-lg bg-[#d90000] px-4 text-xs font-extrabold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-slate-300">{isPending ? "Generating…" : "Generate key"}</button></section>
        <section className="min-w-0"><div className="rounded-xl border border-slate-200 bg-white p-4"><h3 className="text-sm font-extrabold text-slate-900">Integration endpoint</h3><p className="mt-1 text-xs text-slate-500">Use the key as <code className="rounded bg-slate-100 px-1">Authorization: Bearer YOUR_KEY</code> or <code className="rounded bg-slate-100 px-1">x-api-key</code>.</p><code className="mt-3 block overflow-x-auto rounded-lg bg-slate-950 px-3 py-2 text-xs text-emerald-300">POST /api/marketplace/leads</code><p className="mt-3 text-xs leading-5 text-slate-500">POST requires <code>service</code> and <code>first_name</code>. <code>product_code</code> is optional: a blank or <code>UNCATEGORIZED</code> product goes to Uncategorized Leads. Optional fields: <code>last_name</code>, <code>email</code>, <code>phone</code>, <code>stage_name</code>, <code>external_id</code>, and <code>custom_data</code>. GET reads only the selected <code>service</code>.</p></div>
          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white"><div className="border-b border-slate-200 px-4 py-3"><h3 className="text-sm font-extrabold text-slate-900">API keys</h3><p className="mt-0.5 text-[10px] text-slate-500">Full secrets are shown once, immediately after they are generated or regenerated. Lost a key? Use Regenerate to issue a new one.</p></div><div className="overflow-x-auto"><table className="min-w-[620px] w-full text-left text-xs"><thead className="bg-slate-50 text-[10px] font-extrabold uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2.5">Name</th><th className="px-4 py-2.5">Key</th><th className="px-4 py-2.5">Access</th><th className="px-4 py-2.5">Last used</th><th className="px-4 py-2.5"></th></tr></thead><tbody>{apiKeys.map((key) => { const boundTo = key.bound_user_id ? crmUsers.find((user) => user.id === key.bound_user_id) : null; return <tr key={key.id} className="border-t border-slate-100"><td className="px-4 py-3 font-bold text-slate-800"><span>{key.name}</span><span className={`ml-2 rounded-full px-1.5 py-0.5 text-[9px] ${key.is_active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{key.is_active ? "Active" : "Paused"}</span></td><td className="px-4 py-3 font-mono text-slate-600">{key.key_prefix}••••{key.key_last4}</td><td className="max-w-[210px] px-4 py-3 text-[10px] font-semibold text-slate-600">{key.bound_user_id ? <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2 py-0.5 text-violet-700">Bound to {boundTo?.name ?? "a CRM user"}</span> : key.bound_role ? <span className="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2 py-0.5 text-indigo-700">Role: {boundRoleLabel(key.bound_role)}</span> : services.flatMap((service) => { const access = key.subscriptions[service.id]; return access ? [`${service.label}: ${[access.read && "R", access.write && "W"].filter(Boolean).join("/")}`] : []; }).join(" · ")}</td><td className="px-4 py-3 text-slate-500">{formattedDate(key.last_used_at)}</td><td className="px-4 py-3"><div className="flex items-center gap-1.5"><button type="button" disabled={isPending} onClick={() => toggleKey(key)} className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 px-2 text-[10px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50">{key.is_active ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}{key.is_active ? "Pause" : "Enable"}</button><button type="button" disabled={isPending} onClick={() => regenerateKey(key)} title="Lost the secret? Issue a new one for this key." className="inline-flex h-7 items-center gap-1 rounded border border-slate-200 px-2 text-[10px] font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-50"><RefreshCw className="h-3 w-3" />Regenerate</button></div></td></tr>; })}{!apiKeys.length && <tr><td colSpan={5} className="px-4 py-10 text-center text-sm font-semibold text-slate-400">No API keys have been created.</td></tr>}</tbody></table></div></div>
          <ApiActivityHistory logs={apiActivityLogs} ready={auditReady} />
          <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div><h3 className="text-sm font-extrabold text-slate-900">Existing key permissions</h3><p className="mt-0.5 text-[10px] text-slate-500">Add or remove a key&apos;s service access without changing its secret.</p></div>
            </div>
            <div className="mt-3 space-y-2">
              {apiKeys.map((key) => <div key={`permissions-${key.id}`} className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2"><div className="min-w-0"><p className="truncate text-xs font-bold text-slate-800">{key.name}</p><p className="text-[10px] text-slate-500">{key.key_prefix}••••{key.key_last4}</p></div>{(key.bound_user_id || key.bound_role) ? <span className="shrink-0 text-[10px] font-semibold text-slate-400">Bound to a {key.bound_user_id ? "CRM user" : "role"} — pause and recreate to change</span> : <button type="button" onClick={() => openEdit(key)} disabled={isPending} className="h-8 shrink-0 rounded border border-slate-200 bg-white px-3 text-[10px] font-extrabold text-slate-700 hover:border-red-200 hover:text-red-600 disabled:opacity-50">Edit access</button>}</div>)}
              {!apiKeys.length && <p className="py-3 text-center text-xs font-semibold text-slate-400">Create an API key before editing permissions.</p>}
            </div>
          </div>
          {editingKey && <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-label={`Edit ${editingKey.name} API permissions`}><div className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl"><div className="flex items-start justify-between gap-3"><div><p className="text-[10px] font-extrabold tracking-[0.12em] text-red-600">API KEY ACCESS</p><h2 className="mt-1 text-xl font-extrabold text-slate-900">Edit {editingKey.name}</h2><p className="mt-1 text-xs text-slate-500">The API key itself will not change.</p></div><button type="button" onClick={() => setEditingKey(null)} disabled={isPending} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-50" aria-label="Close"><X className="h-5 w-5" /></button></div><div className="mt-5 max-h-[60vh] overflow-y-auto rounded-lg border border-slate-200">{services.map((service, index) => <Fragment key={service.id}>{groupHeading(index)}<div className="grid grid-cols-[1fr_auto_auto] items-center gap-3 border-b border-slate-100 px-3 py-3 last:border-0"><span><span className="block text-xs font-bold text-slate-700">{service.label}</span><span className="text-[10px] text-slate-400">{service.description}</span></span>{(["read", "write"] as const).map((mode) => <label key={mode} className="flex cursor-pointer items-center gap-1 text-[10px] font-bold text-slate-600"><input type="checkbox" checked={Boolean(editingSubscriptions[service.id]?.[mode])} onChange={(event) => updateEditingAccess(service.id, mode, event.target.checked)} disabled={isPending} className="h-3.5 w-3.5 accent-red-600" />{mode === "read" ? "Read" : "Write"}</label>)}</div></Fragment>)}</div><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setEditingKey(null)} disabled={isPending} className="h-9 rounded-lg border border-slate-200 px-4 text-xs font-extrabold text-slate-600 hover:bg-slate-50 disabled:opacity-50">Cancel</button><button type="button" onClick={savePermissions} disabled={isPending || !Object.values(editingSubscriptions).some((access) => access?.read || access?.write)} className="h-9 rounded-lg bg-[#d90000] px-4 text-xs font-extrabold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:bg-slate-300">{isPending ? "Saving…" : "Save permissions"}</button></div></div></div>}
          <ApiDocumentation copy={copy} />
        </section>
      </div>{message && <p role="status" className="mx-5 mb-5 rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700">{message}</p>}
    </div></div>}
    {createdKey && <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/55 p-4" role="dialog" aria-modal="true" aria-label="Your new API key"><div className="w-full max-w-xl rounded-2xl bg-white p-5 shadow-2xl"><p className="text-[10px] font-extrabold tracking-[0.12em] text-red-600">SAVE THIS NOW</p><h2 className="mt-1 text-xl font-extrabold text-slate-900">Your API key</h2><p className="mt-2 text-sm text-slate-500">For security, this full key will not be displayed again after you close this window. If you lose it later, use Regenerate on that key&apos;s row to get a new one.</p><div className="mt-4 flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3"><code className="min-w-0 flex-1 break-all text-xs font-semibold text-slate-800">{createdKey}</code><button type="button" onClick={() => copy(createdKey)} className="grid h-8 w-8 shrink-0 place-items-center rounded border border-slate-200 bg-white text-slate-600 hover:text-red-600" aria-label="Copy API key"><Copy className="h-4 w-4" /></button></div><button type="button" onClick={dismissCreatedKey} className="mt-5 h-9 w-full rounded-lg bg-[#d90000] text-xs font-extrabold text-white hover:bg-red-700">I have saved this key</button></div></div>}
  </>;
}

function ApiActivityHistory({ logs, ready }: { logs: ApiActivityLog[]; ready: boolean }) {
  if (!ready) {
    return <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800">Run the Marketplace API Activity Log migration to view API request history.</div>;
  }

  return <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white">
    <div className="border-b border-slate-200 px-4 py-3">
      <h3 className="text-sm font-extrabold text-slate-900">API activity</h3>
      <p className="mt-0.5 text-[10px] text-slate-500">Latest 100 Marketplace API requests. Lead submissions show the affected CRM lead.</p>
    </div>
    <div className="overflow-x-auto"><table className="min-w-[720px] w-full text-left text-xs">
      <thead className="bg-slate-50 text-[10px] font-extrabold uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2.5">API name</th><th className="px-4 py-2.5">Action</th><th className="px-4 py-2.5">Service</th><th className="px-4 py-2.5">Result</th><th className="px-4 py-2.5">Lead</th><th className="px-4 py-2.5">Time</th></tr></thead>
      <tbody>{logs.map((log) => {
        const leadName = [log.lead?.first_name, log.lead?.last_name].filter(Boolean).join(" ");
        const leadLabel = log.lead ? `#${log.lead.lead_number ?? "—"}${leadName ? ` · ${leadName}` : ""}` : log.lead_id ? "Lead deleted" : "—";
        return <tr key={log.id} className="border-t border-slate-100"><td className="px-4 py-3 font-bold text-slate-800">{log.api_key_name ?? "Deleted API key"}</td><td className="px-4 py-3 text-slate-600">{log.method} · {log.action.replace(/_/g, " ")}</td><td className="px-4 py-3 text-slate-600">{log.service ?? "—"}</td><td className="px-4 py-3"><span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${log.success ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}>{log.status_code} {log.success ? "Success" : "Failed"}</span></td><td className="px-4 py-3 text-slate-600">{leadLabel}</td><td className="px-4 py-3 text-slate-500">{formattedDate(log.created_at)}</td></tr>;
      })}{!logs.length && <tr><td colSpan={6} className="px-4 py-10 text-center text-sm font-semibold text-slate-400">No Marketplace API requests have been recorded yet.</td></tr>}</tbody>
    </table></div>
  </div>;
}

function ApiDocumentation({ copy }: { copy: (value: string) => Promise<void> }) {
  const getUrl = `${marketplaceEndpoint}?service=qualified_leads&limit=50&page=1`;
  const headers = "Authorization: Bearer YOUR_API_KEY\nContent-Type: application/json";

  return <section className="mt-4 space-y-4 rounded-xl border border-slate-200 bg-white p-4">
    <div className="flex items-start justify-between gap-3">
      <div>
        <p className="text-[10px] font-extrabold tracking-[0.12em] text-red-600">COPY-READY API GUIDE</p>
        <h3 className="mt-1 text-sm font-extrabold text-slate-900">Request URLs, payloads and responses</h3>
        <p className="mt-1 text-xs leading-5 text-slate-500">First call the configuration URL to see the services this key can use, plus every active product code and its valid stages. The key must never be added to browser code or shared publicly.</p>
      </div>
      <a href="/marketplace-api-docs" target="_blank" rel="noopener noreferrer" className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#d90000] px-3 text-[11px] font-extrabold text-white hover:bg-red-700">Open full API docs ↗</a>
    </div>

    <CodeExample title="GET — services, products and stages" value={marketplaceConfigEndpoint} copy={copy} />
    <CodeExample title="Configuration success response — HTTP 200" value={configResponseExample} copy={copy} />

    <div className="grid gap-3 lg:grid-cols-2">
      <CodeExample title="POST — create a lead" value={marketplaceEndpoint} copy={copy} />
      <CodeExample title="GET — read service leads" value={getUrl} copy={copy} />
    </div>

    <CodeExample title="Required request headers" value={headers} copy={copy} />

    <div className="grid gap-3 xl:grid-cols-2">
      <CodeExample title="POST request body" value={createLeadExample} copy={copy} />
      <CodeExample title="POST success response — HTTP 201" value={createLeadResponseExample} copy={copy} />
    </div>

    <CodeExample title="GET success response — HTTP 200" value={readLeadsResponseExample} copy={copy} />

    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-5 text-amber-900">
      <strong>Access rules:</strong> the API key needs <strong>Write</strong> access for the selected POST service and <strong>Read</strong> access for GET. Missing or invalid keys return <code>401</code>; a key without the required service access returns <code>403</code>.
    </div>
  </section>;
}

function CodeExample({ title, value, copy }: { title: string; value: string; copy: (value: string) => Promise<void> }) {
  return <div className="overflow-hidden rounded-lg border border-slate-200 bg-slate-950">
    <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-slate-900 px-3 py-2">
      <p className="text-[10px] font-extrabold text-slate-200">{title}</p>
      <button type="button" onClick={() => copy(value)} className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[10px] font-bold text-slate-200 hover:border-slate-500 hover:bg-slate-800" aria-label={`Copy ${title}`}><Copy className="h-3 w-3" />Copy</button>
    </div>
    <pre className="max-h-80 overflow-auto px-3 py-2 text-[11px] leading-5 text-emerald-300"><code>{value}</code></pre>
  </div>;
}
