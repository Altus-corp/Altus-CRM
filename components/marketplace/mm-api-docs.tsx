"use client";
// The Marketing Manager part of the CRM's API docs (/marketplace-api-docs#marketing-manager). Same keys as the CRM's
// lead API; each endpoint needs one subscribed feature (app/lib/mm-api-features.ts). The endpoint list comes from
// Marketing Manager's own public openapi.json, so it never falls out of date.
import { useEffect, useMemo, useState } from "react";
import { mmFeatureFor, mmFeatures } from "@/app/lib/mm-api-features";

type Spec = { paths: Record<string, Record<string, { summary: string }>> };
const BASE = "https://crm.altuscorp.in/marketing-manager/api/v1";
const tone: Record<string, string> = { get: "bg-emerald-50 text-emerald-700", post: "bg-blue-50 text-blue-700", put: "bg-amber-50 text-amber-700", patch: "bg-violet-50 text-violet-700", delete: "bg-red-50 text-red-700" };

export function MarketingManagerApiDocs({ CodeBlock }: { CodeBlock: (p: { title?: string; value: string; className?: string }) => React.ReactNode }) {
  const [spec, setSpec] = useState<Spec | null>(null); const [failed, setFailed] = useState(false);
  useEffect(() => { let live = true; fetch("/marketing-manager/api/v1/openapi.json").then((r) => r.ok ? r.json() : Promise.reject()).then((d) => live && setSpec(d)).catch(() => live && setFailed(true)); return () => { live = false; }; }, []);
  const groups = useMemo(() => {
    const byFeature = new Map<string, { method: string; path: string; summary: string }[]>();
    for (const [path, ops] of Object.entries(spec?.paths ?? {})) {
      const rel = path.replace(/^\/api\/v1\/?/, ""); const parts = rel.split("/").filter(Boolean);
      if (parts[0] === "health" || parts[0] === "openapi.json") continue;
      const feature = mmFeatureFor(parts) ?? "any";
      for (const [method, op] of Object.entries(ops)) (byFeature.get(feature) ?? byFeature.set(feature, []).get(feature)!).push({ method, path: "/" + rel, summary: op.summary });
    }
    return mmFeatures.filter((f) => byFeature.has(f.id)).map((f) => ({ feature: f, items: byFeature.get(f.id)! }));
  }, [spec]);
  return <section id="marketing-manager" className="scroll-mt-24 space-y-6">
    <h2 className="text-sm font-extrabold uppercase tracking-wide text-slate-400">Marketing Manager</h2>
    <div className="rounded-2xl border border-slate-200 bg-white p-6">
      <h3 className="text-base font-extrabold text-slate-900">Marketing Manager API</h3>
      <p className="mt-2 text-sm leading-6 text-slate-600">The same API keys work for Marketing Manager. When an admin makes or edits a key in CRM Market Place, they tick the Marketing Manager features it may use. A <b className="text-slate-800">GET</b> needs read access to the endpoint&apos;s feature; anything else needs write. Email sending is off inside the CRM whatever a key allows, and sending, publishing or deleting also need the matching approval switch plus <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[13px]">&quot;approve&quot;: true</code> in the body.</p>
      <p className="mt-3 text-sm leading-6 text-slate-600">Base URL: <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[13px]">{BASE}</code> · <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[13px]">GET /openapi.json</code> describes every endpoint (no key needed).</p>
      <div className="mt-4 grid gap-3 md:grid-cols-2">
        <CodeBlock title="Example" value={`curl -H "Authorization: Bearer $API_KEY" ${BASE}/campaigns`} />
        <CodeBlock title="MCP server (Claude, Cursor and other agents)" value={JSON.stringify({ mcpServers: { "marketing-manager": { command: "node", args: ["/path/to/mcp/server.mjs"], env: { MM_API_URL: BASE, MM_API_KEY: "your CRM API key" } } } }, null, 2)} />
      </div>
    </div>
    {failed && <p className="text-sm font-semibold text-amber-700">The endpoint list couldn&apos;t load just now. It is also at {BASE}/openapi.json.</p>}
    {!spec && !failed && <p className="text-sm text-slate-400">Loading endpoints…</p>}
    {groups.map(({ feature, items }) => <div key={feature.id} id={feature.id} className="scroll-mt-24 overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-5 py-3"><h3 className="text-sm font-extrabold text-slate-900">{feature.label} <span className="ml-1 font-mono text-[11px] font-bold text-slate-400">{feature.id}</span></h3><p className="mt-0.5 text-[11px] text-slate-500">{feature.description} · {items.length} endpoints</p></div>
      <table className="w-full text-left text-xs"><tbody>{items.map((it) => <tr key={it.method + it.path} className="border-t border-slate-100 first:border-0 align-top">
        <td className="w-16 px-5 py-2.5"><span className={`rounded px-1.5 py-0.5 text-[10px] font-extrabold uppercase ${tone[it.method] ?? "bg-slate-100 text-slate-600"}`}>{it.method}</span></td>
        <td className="w-[38%] px-2 py-2.5 font-mono text-[12px] font-bold text-slate-800">{it.path}</td>
        <td className="px-2 py-2.5 pr-5 text-slate-600">{it.summary}</td></tr>)}</tbody></table>
    </div>)}
  </section>;
}
