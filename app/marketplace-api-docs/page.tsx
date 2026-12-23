"use client";

import { useState } from "react";
import { Check, Copy, Link2 } from "lucide-react";
import { mmFeatures } from "@/app/lib/mm-api-features";
import { MarketingManagerApiDocs } from "@/components/marketplace/mm-api-docs";

const BASE = "https://crm.altuscorp.in/api/marketplace";

type Endpoint = {
  id: string;
  method: "GET" | "POST" | "PATCH";
  path: string;
  summary: string;
  auth: string;
  params?: { name: string; type: string; note: string }[];
  body?: { name: string; type: string; note: string }[];
  requestExample?: string;
  responseExample: string;
  errorExamples?: { status: string; body: string }[];
};

const endpoints: { group: string; items: Endpoint[] }[] = [
  {
    group: "Discovery",
    items: [
      {
        id: "config",
        method: "GET",
        path: "/leads/config",
        summary: "Lists the lead services this key can use, plus every active product code and its valid stages.",
        auth: "Any active key (read or write, on any service).",
        responseExample: JSON.stringify({
          ok: true,
          capabilities: ["read_leads", "create_lead", "update_lead", "assign_lead", "manage_contacts", "manage_notes"],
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
        }, null, 2),
      },
      {
        id: "sales-persons",
        method: "GET",
        path: "/sales-persons",
        summary: "Lists active CRM users eligible to be assigned leads (sales executive, sales manager, consultant, admin) — use this to find a valid assigned_to value.",
        auth: "write access on any service. A key bound to a CRM user or role must be Admin or Sales Manager — same rule the dashboard uses for reassignment.",
        responseExample: JSON.stringify({
          ok: true,
          sales_persons: [
            { id: "2f4db0ec-7ac0-4ae6-b17a-8cde6cd6f0f1", name: "Rahul Sharma", email: "rahul@altuscorp.in", roles: ["sales_executive"] },
          ],
        }, null, 2),
        errorExamples: [{ status: "403", body: JSON.stringify({ ok: false, error: "Only an admin or Sales Manager can list sales persons for reassignment." }) }],
      },
    ],
  },
  {
    group: "Leads",
    items: [
      {
        id: "leads-list",
        method: "GET",
        path: "/leads?service=qualified_leads&limit=50&page=1",
        summary: "Lists leads. A plain key must pass service and reads only that service. A key bound to a CRM user or role instead returns exactly that person's (or that role's) own leads across every service — service then narrows the results further, optionally.",
        auth: "Read access to the chosen service, or any bound key.",
        params: [
          { name: "service", type: "string", note: "Required for a plain key. database_leads | reference_leads | qualified_leads | leads | uncategorized_leads." },
          { name: "limit", type: "number", note: "1–100, default 50." },
          { name: "page", type: "number", note: "1-based, default 1." },
        ],
        responseExample: JSON.stringify({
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
        }, null, 2),
      },
      {
        id: "leads-create",
        method: "POST",
        path: "/leads",
        summary: "Creates a new lead. A key bound to one CRM user assigns it to that person automatically, same as them entering it themselves.",
        auth: "Write access to the chosen service, or any bound key.",
        body: [
          { name: "service", type: "string", note: "Required for a plain key; ignored (optional) for a bound key." },
          { name: "first_name", type: "string", note: "Required." },
          { name: "last_name, email, phone", type: "string", note: "Optional." },
          { name: "product_code", type: "string", note: "Optional. Blank or UNCATEGORIZED goes to Uncategorized Leads." },
          { name: "stage_name", type: "string", note: "Optional. Must be an active stage for the product." },
          { name: "external_id", type: "string", note: "Optional. Prevents duplicate submissions from the same key." },
          { name: "custom_data", type: "object", note: "Optional. Any custom lead fields as key/value pairs." },
        ],
        requestExample: JSON.stringify({
          service: "qualified_leads",
          first_name: "Rahul",
          last_name: "Sharma",
          email: "rahul@example.com",
          phone: "9876543210",
          product_code: "BSSO",
          stage_name: "Pre BSSO",
          external_id: "partner-form-1001",
          custom_data: { source: "Partner website", city: "Mumbai" },
        }, null, 2),
        responseExample: JSON.stringify({
          ok: true,
          message: "Lead created.",
          lead: { id: "2f4db0ec-7ac0-4ae6-b17a-8cde6cd6f0f1", lead_number: 123, service: "qualified_leads", product_code: "BSSO", stage_name: "Pre BSSO", created_at: "2026-11-13T10:00:00.000Z" },
        }, null, 2),
        errorExamples: [{ status: "409", body: JSON.stringify({ ok: false, error: "A lead with this external_id was already submitted using this API key.", lead_id: "2f4db0ec-7ac0-4ae6-b17a-8cde6cd6f0f1" }) }],
      },
      {
        id: "lead-get",
        method: "GET",
        path: "/leads/{leadId}",
        summary: "Full detail for one lead: core fields, custom data, product, stage, resolution, assignment, next follow-up.",
        auth: "Read access to the lead's service. A bound key only sees a lead currently within its scope (its own leads, or its role's).",
        responseExample: JSON.stringify({
          ok: true,
          lead: {
            id: "2f4db0ec-7ac0-4ae6-b17a-8cde6cd6f0f1",
            lead_number: 123,
            first_name: "Rahul",
            last_name: "Sharma",
            email: "rahul@example.com",
            phone: "9876543210",
            custom_data: { city: "Mumbai" },
            service: "qualified_leads",
            product: { id: "p1", code: "BSSO", name: "Business Scaleup Shastra Orientation" },
            stage: "Pre BSSO",
            resolution: "Interested",
            next_follow_up_at: "2026-11-20T09:00:00.000Z",
            assigned_to: "2f4db0ec-7ac0-4ae6-b17a-8cde6cd6f0f1",
            assigned_to_name: "Rahul Sharma",
            assignment_id: "a1b2c3d4-0000-0000-0000-000000000000",
            created_at: "2026-11-13T10:00:00.000Z",
            updated_at: "2026-11-13T10:00:00.000Z",
          },
        }, null, 2),
        errorExamples: [{ status: "404", body: JSON.stringify({ ok: false, error: "Lead not found." }) }],
      },
      {
        id: "lead-patch",
        method: "PATCH",
        path: "/leads/{leadId}",
        summary: "Updates any mix of these fields in one call — only the keys you include are changed, each logged as its own activity.",
        auth: "Write access to the lead's service. A bound key can only update leads within its scope; assigned_to additionally requires Admin or Sales Manager.",
        body: [
          { name: "first_name, last_name, email, phone", type: "string", note: "Core identity fields." },
          { name: "custom_data", type: "object", note: "Merged into existing custom fields (incl. BANT: bant_b/a/n/t)." },
          { name: "product_code", type: "string", note: "Moves the lead to a different product." },
          { name: "stage_name", type: "string", note: "Must be active for the lead's (possibly just-changed) product." },
          { name: "resolution_name", type: "string", note: "Call resolution; optionally paired with follow_up_at." },
          { name: "follow_up_at", type: "string (ISO date)", note: "Next follow-up, alone or with resolution_name." },
          { name: "assigned_to", type: "string (user id or email)", note: "Reassigns the lead to an active user with an eligible role." },
        ],
        requestExample: JSON.stringify({ stage_name: "During BSSO", resolution_name: "Interested", follow_up_at: "2026-11-20T09:00:00.000Z", assigned_to: "rahul@altuscorp.in" }, null, 2),
        responseExample: JSON.stringify({ ok: true, message: "Lead updated.", changed: ["stage_updated", "resolution_updated", "assigned"] }, null, 2),
        errorExamples: [{ status: "403", body: JSON.stringify({ ok: false, error: "Only an admin or Sales Manager can reassign leads." }) }],
      },
    ],
  },
  {
    group: "Contacts",
    items: [
      {
        id: "contacts-list",
        method: "GET",
        path: "/leads/{leadId}/contacts",
        summary: "Lists a lead's contacts — the primary contact (the lead itself) plus any secondary contacts.",
        auth: "Read access to the lead's service / bound scope.",
        responseExample: JSON.stringify({
          ok: true,
          contacts: [
            { id: "primary", first_name: "Rahul", last_name: "Sharma", email: "rahul@example.com", phone: "9876543210", designation: "Manager", department_function: "Operations", contact_type: "primary", created_at: "2026-11-13T10:00:00.000Z" },
          ],
        }, null, 2),
      },
      {
        id: "contacts-create",
        method: "POST",
        path: "/leads/{leadId}/contacts",
        summary: "Adds a contact. contact_type \"primary\" promotes it onto the lead and demotes the current primary to secondary; \"secondary\" just adds one.",
        auth: "Write access to the lead's service / bound scope.",
        body: [
          { name: "first_name", type: "string", note: "Required." },
          { name: "last_name, email, phone", type: "string", note: "Optional." },
          { name: "designation, department_function", type: "string", note: "Must match a configured dropdown option, if set." },
          { name: "contact_type", type: "\"primary\" | \"secondary\"", note: "Default secondary." },
        ],
        requestExample: JSON.stringify({ first_name: "Priya", last_name: "Nair", email: "priya@example.com", phone: "9123456780", contact_type: "secondary" }, null, 2),
        responseExample: JSON.stringify({ ok: true, message: "Secondary contact added." }, null, 2),
      },
      {
        id: "contacts-patch",
        method: "PATCH",
        path: "/leads/{leadId}/contacts/{contactId}",
        summary: "Edits a contact (use contactId \"primary\" to edit the lead's own contact), or promotes a secondary contact to primary.",
        auth: "Write access to the lead's service / bound scope.",
        body: [
          { name: "first_name, last_name, email, phone, designation, department_function", type: "string", note: "Any field to update." },
          { name: "make_primary", type: "boolean", note: "true promotes this secondary contact to primary instead of editing fields." },
        ],
        requestExample: JSON.stringify({ make_primary: true }, null, 2),
        responseExample: JSON.stringify({ ok: true, message: "Contact updated." }, null, 2),
      },
    ],
  },
  {
    group: "Notes & activity",
    items: [
      {
        id: "notes-list",
        method: "GET",
        path: "/leads/{leadId}/notes",
        summary: "Returns the lead's activity timeline (up to the latest 100 entries) — calls, stage changes, notes, assignments, everything logged on the lead.",
        auth: "Read access to the lead's service / bound scope.",
        responseExample: JSON.stringify({
          ok: true,
          activities: [
            { id: "e1", activity_type: "note", note: "Follow up next week.", follow_up_at: null, created_at: "2026-11-13T10:05:00.000Z", metadata: {}, created_by: "u1", created_by_name: "Rahul Sharma", created_by_email: "rahul@altuscorp.in" },
          ],
        }, null, 2),
      },
      {
        id: "notes-create",
        method: "POST",
        path: "/leads/{leadId}/notes",
        summary: "Adds a note to the lead's activity timeline — shows up in the Activity tab in the dashboard, tagged as coming from the Marketplace API.",
        auth: "Write access to the lead's service / bound scope.",
        body: [{ name: "note", type: "string", note: "Required, up to 2,000 characters." }],
        requestExample: JSON.stringify({ note: "Spoke with the lead — interested, sending a proposal this week." }, null, 2),
        responseExample: JSON.stringify({ ok: true, message: "Note added.", note: { id: "e2", created_at: "2026-11-13T10:06:00.000Z" } }, null, 2),
      },
    ],
  },
];

const headerExample = "Authorization: Bearer YOUR_API_KEY\nContent-Type: application/json";

const errorTable = [
  { status: "401", meaning: "Missing, invalid, or paused API key." },
  { status: "403", meaning: "The key doesn't have the required access (service permission, or a bound key outside its scope / role rule)." },
  { status: "404", meaning: "Lead, contact, or resource not found — or outside a bound key's scope." },
  { status: "409", meaning: "A conflict: duplicate external_id, phone number already exists, or the key's owning admin/bound user no longer exists." },
  { status: "500", meaning: "Unexpected server error." },
];

export default function MarketplaceApiDocsPage() {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const copyPageLink = async () => {
    await navigator.clipboard.writeText(typeof window !== "undefined" ? window.location.href : "");
    setCopiedUrl(true);
    setTimeout(() => setCopiedUrl(false), 1800);
  };

  return (
    <div className="min-h-screen bg-[#f5f7fb]">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-4 px-6 py-4">
          <div>
            <p className="text-[10px] font-extrabold tracking-[0.16em] text-red-600">ALTUS CRM</p>
            <h1 className="mt-0.5 text-lg font-extrabold tracking-[-0.02em] text-slate-900">Marketplace Leads and Marketing Manager API — Reference</h1>
          </div>
          <button type="button" onClick={copyPageLink} className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-extrabold text-slate-700 hover:border-red-200 hover:text-red-600">
            {copiedUrl ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Link2 className="h-3.5 w-3.5" />}
            {copiedUrl ? "Link copied" : "Copy page link"}
          </button>
        </div>
      </header>

      <div className="mx-auto grid max-w-[1200px] gap-6 px-6 py-8 lg:grid-cols-[220px_1fr]">
        <nav className="hidden lg:block">
          <div className="sticky top-24 space-y-5">
            {endpoints.map((group) => (
              <div key={group.group}>
                <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-400">{group.group}</p>
                <ul className="mt-2 space-y-1">
                  {group.items.map((item) => (
                    <li key={item.id}>
                      <a href={`#${item.id}`} className="block rounded-md px-2 py-1 text-xs font-bold text-slate-600 hover:bg-white hover:text-red-600">{item.path.split("?")[0]}</a>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <a href="#errors" className="block rounded-md px-2 py-1 text-xs font-bold text-slate-600 hover:bg-white hover:text-red-600">Error responses</a>
            <div>
              <p className="text-[10px] font-extrabold uppercase tracking-wide text-slate-400">Marketing Manager</p>
              <ul className="mt-2 space-y-1">
                <li><a href="#marketing-manager" className="block rounded-md px-2 py-1 text-xs font-bold text-slate-600 hover:bg-white hover:text-red-600">Overview and keys</a></li>
                {mmFeatures.map((f) => <li key={f.id}><a href={`#${f.id}`} className="block rounded-md px-2 py-1 text-xs font-bold text-slate-600 hover:bg-white hover:text-red-600">{f.label}</a></li>)}
              </ul>
            </div>
          </div>
        </nav>

        <main className="min-w-0 space-y-8">
          <section className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-extrabold text-slate-900">Authentication</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">Every request needs an API key, generated by a CRM admin from CRM Market Place. Send it as either header:</p>
            <CodeBlock value={headerExample} />
            <p className="mt-3 text-sm leading-6 text-slate-600">A key is one of three kinds, chosen when it&apos;s created:</p>
            <ul className="mt-2 space-y-1.5 text-sm leading-6 text-slate-600">
              <li>• <b className="text-slate-800">By service</b> — scoped to read/write on specific lead services (database_leads, reference_leads, qualified_leads, leads, uncategorized_leads).</li>
              <li>• <b className="text-slate-800">Bound to a CRM user</b> — mirrors exactly what that person can see and do: their own assigned leads, their own role&apos;s permissions.</li>
              <li>• <b className="text-slate-800">Bound to a role</b> — reaches every lead currently assigned to anyone holding that role, CRM-wide.</li>
            </ul>
            <p className="mt-3 text-sm leading-6 text-slate-600">Base URL: <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[13px]">{BASE}</code> — every path below is relative to it.</p>
          </section>

          {endpoints.map((group) => (
            <section key={group.group} className="space-y-6">
              <h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-400">{group.group}</h2>
              {group.items.map((item) => <EndpointCard key={item.id} item={item} />)}
            </section>
          ))}

          <section id="errors" className="rounded-2xl border border-slate-200 bg-white p-6">
            <h2 className="text-base font-extrabold text-slate-900">Error responses</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">Every failed request returns <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[13px]">{"{ ok: false, error: \"...\" }"}</code> with one of these status codes.</p>
            <div className="mt-4 overflow-hidden rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-extrabold uppercase tracking-wide text-slate-500"><tr><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">Meaning</th></tr></thead>
                <tbody>{errorTable.map((row) => <tr key={row.status} className="border-t border-slate-100"><td className="px-4 py-3 font-mono font-bold text-red-600">{row.status}</td><td className="px-4 py-3 text-slate-600">{row.meaning}</td></tr>)}</tbody>
              </table>
            </div>
          </section>

          <MarketingManagerApiDocs CodeBlock={CodeBlock} />
        </main>
      </div>
    </div>
  );
}

function EndpointCard({ item }: { item: Endpoint }) {
  const methodColor = item.method === "GET" ? "bg-emerald-50 text-emerald-700" : item.method === "POST" ? "bg-blue-50 text-blue-700" : "bg-amber-50 text-amber-700";
  return <div id={item.id} className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-6">
    <div className="flex flex-wrap items-center gap-2">
      <span className={`rounded px-2 py-0.5 text-[11px] font-extrabold ${methodColor}`}>{item.method}</span>
      <code className="text-sm font-bold text-slate-800">{item.path}</code>
    </div>
    <p className="mt-2.5 text-sm leading-6 text-slate-600">{item.summary}</p>
    <p className="mt-2 text-xs font-semibold text-slate-400">Access: {item.auth}</p>

    {item.params && <ParamTable title="Query parameters" rows={item.params} />}
    {item.body && <ParamTable title="Request body" rows={item.body} />}

    <div className="mt-4 grid gap-3 md:grid-cols-2">
      {item.requestExample && <CodeBlock title="Request body" value={item.requestExample} />}
      <CodeBlock title={`Response — ${item.method === "POST" ? "201" : "200"}`} value={item.responseExample} />
    </div>
    {item.errorExamples?.map((err, i) => <CodeBlock key={i} title={`Error response — ${err.status}`} value={err.body} className="mt-3" />)}
  </div>;
}

function ParamTable({ title, rows }: { title: string; rows: { name: string; type: string; note: string }[] }) {
  return <div className="mt-4">
    <p className="text-[11px] font-extrabold uppercase tracking-wide text-slate-400">{title}</p>
    <div className="mt-2 overflow-hidden rounded-lg border border-slate-200">
      <table className="w-full text-left text-xs">
        <thead className="bg-slate-50 text-[10px] font-extrabold uppercase tracking-wide text-slate-500"><tr><th className="px-3 py-2">Name</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Notes</th></tr></thead>
        <tbody>{rows.map((row) => <tr key={row.name} className="border-t border-slate-100"><td className="px-3 py-2 font-mono font-bold text-slate-700">{row.name}</td><td className="px-3 py-2 text-slate-500">{row.type}</td><td className="px-3 py-2 text-slate-600">{row.note}</td></tr>)}</tbody>
      </table>
    </div>
  </div>;
}

function CodeBlock({ title, value, className = "" }: { title?: string; value: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => { await navigator.clipboard.writeText(value); setCopied(true); setTimeout(() => setCopied(false), 1500); };
  return <div className={`overflow-hidden rounded-lg border border-slate-200 bg-slate-950 ${className}`}>
    <div className="flex items-center justify-between gap-3 border-b border-white/10 bg-slate-900 px-3 py-2">
      <p className="text-[10px] font-extrabold text-slate-200">{title ?? "Example"}</p>
      <button type="button" onClick={copy} className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[10px] font-bold text-slate-200 hover:border-slate-500 hover:bg-slate-800">
        {copied ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
    <pre className="max-h-96 overflow-auto px-3 py-2 text-[11px] leading-5 text-emerald-300"><code>{value}</code></pre>
  </div>;
}
