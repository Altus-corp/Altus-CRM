"use client";
import { mmHref } from "@mm/lib/base";
import { useEffect, useMemo, useState } from "react";
import { useApi } from "@mm/lib/client";
import { PageHeader } from "@mm/components/shell";

type Op = { summary: string; tags: string[]; operationId: string; parameters: { name: string; in: string }[]; requestBody?: { content: { "application/json": { example?: string } } }; "x-approval"?: string; security: unknown[] };
type Spec = { info: { title: string; version: string; description: string }; paths: Record<string, Record<string, Op>> };
type Tool = { name: string; method: string; path: string; group: string; description: string; params: string[]; body: string | null; approval: string | null };
type Tools = { count: number; generated: number; curated: number; tools: Tool[]; curated_tools: { name: string; description: string }[] };
const ORDER = ["Contacts", "Lists & Segments", "Suppression", "Accounts", "Templates", "Campaigns & Workflows", "Email Queue & Sending", "Inbox & Replies", "Social / Buffer", "Dashboards & Activity", "Settings, Approvals & Keys", "Health & System", "Other"];
const METHOD_TONE: Record<string, string> = { get: "pill-blue", post: "pill-green", put: "pill-gold", patch: "pill-purple", delete: "pill-red" };

function Copy({ text }: { text: string }) {
  const [ok, setOk] = useState(false);
  return <button className="btn btn-sm" onClick={() => { void navigator.clipboard?.writeText(text); setOk(true); setTimeout(() => setOk(false), 1200); }}>{ok ? "Copied" : "Copy"}</button>;
}
function bodyExample(hint?: string) {
  if (!hint) return "{}";
  const o: Record<string, unknown> = {};
  for (const raw of hint.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [k, v] = raw.split(":").map((s) => s.trim()); const key = k.replace(/[?\[\]{}]/g, "").replace(/\s.*$/, "");
    if (!/^[a-z_]+$/i.test(key)) continue;
    o[key] = key === "approve" ? true : v === "true" ? true : /ids|channel_ids|tags|contacts|nodes|edges|widgets|layout|attributes/.test(key) ? [] : key.endsWith("_at") ? "2026-12-01T11:30:00+05:30" : "…";
  }
  return JSON.stringify(o);
}

export function DocsPage() {
  const spec = useApi<Spec>("openapi.json", [], -1).data;
  const tools = useApi<Tools>("mcp/tools", [], -1).data;
  const [origin, setOrigin] = useState("http://127.0.0.1:3210");
  useEffect(() => setOrigin(window.location.origin), []);
  const [sec, setSec] = useState("overview"); const [q, setQ] = useState("");
  const groups = useMemo(() => {
    const g = new Map<string, { method: string; path: string; op: Op }[]>();
    for (const [path, ops] of Object.entries(spec?.paths ?? {})) for (const [method, op] of Object.entries(ops)) {
      const t = op.tags[0] ?? "Other"; if (q && !(path + op.summary).toLowerCase().includes(q.toLowerCase())) continue;
      (g.get(t) ?? g.set(t, []).get(t)!).push({ method, path, op });
    }
    return ORDER.filter((k) => g.has(k)).map((k) => [k, g.get(k)!] as const);
  }, [spec, q]);
  const total = Object.values(spec?.paths ?? {}).reduce((n, o) => n + Object.keys(o).length, 0);
  const mcpConfig = JSON.stringify({ mcpServers: { "marketing-manager": { command: "node", args: ["C:\\\\Users\\\\RAKESH DUBEY\\\\Documents\\\\Projects\\\\Marketing Manager\\\\mcp\\\\server.mjs"], env: { MM_API_URL: `${origin}/api/v1`, MM_API_KEY: "…your CRM API key…" } } } }, null, 2);
  return <>
    <PageHeader title="API & MCP docs" description={`Manage everything in Marketing Manager from scripts and agents: ${total} REST endpoints, ${tools?.count ?? "…"} MCP tools.`}>
      <a className="btn btn-sm" href={mmHref("/api/v1/openapi.json")} target="_blank" rel="noreferrer">openapi.json</a>
    </PageHeader>
    <div className="settings-layout docs">
      <nav className="settings-nav">
        <input className="input" placeholder="Search endpoints" value={q} onChange={(e) => { setQ(e.target.value); if (e.target.value && (sec === "overview" || sec === "mcp")) setSec("all"); }} style={{ marginBottom: 8 }} />
        {[["overview", "Overview & auth"], ["all", "All endpoints"], ...groups.map(([g, l]) => [g, `${g} (${l.length})`]), ["mcp", `MCP server (${tools?.count ?? "…"})`]].map(([k, l]) => <button key={k} className={sec === k ? "on" : ""} onClick={() => setSec(k)}>{l}</button>)}
      </nav>
      <div className="stack" style={{ minWidth: 0 }}>
        {sec === "overview" && <div className="card stack docs-overview"><h3>Getting started</h3>
          <p>{spec?.info.description}</p>
          <table className="list-table"><tbody>
            <tr><td><b>Base URL</b></td><td className="mono">{origin}/api/v1</td></tr>
            <tr><td><b>Auth</b></td><td className="mono">Authorization: Bearer &lt;CRM API key&gt;</td></tr>
            <tr><td><b>Keys</b></td><td>Made in the CRM: <b>Admin → CRM Marketplace · API</b>. Each key subscribes to Marketing Manager features, with read (GET) or write (anything else) for each. Write access to Marketing settings can also change approvals, business settings and integrations. Keys are stored hashed and shown once. The same reference is on the CRM&apos;s API docs page.</td></tr>
            <tr><td><b>Approvals</b></td><td>Sending (<span className="mono">allow_send</span>), publishing (<span className="mono">allow_publish</span>) and deleting (<span className="mono">allow_delete</span>) need the switch on in Settings → Approvals <b>and</b> <span className="mono">&quot;approve&quot;: true</span> in the body.</td></tr>
            <tr><td><b>Public</b></td><td className="mono">GET /api/health · GET /api/v1/health · GET /api/v1/openapi.json</td></tr>
            <tr><td><b>Errors</b></td><td>JSON <span className="mono">{"{ \"error\": \"…\" }"}</span> with 400 / 401 / 403 / 404 / 409.</td></tr>
          </tbody></table>
          <div className="code-block"><div className="row between"><b className="small">Example</b><Copy text={`curl -H "Authorization: Bearer $MM_API_KEY" ${origin}/api/v1/engine/status`} /></div>
            <pre>{`curl -H "Authorization: Bearer $MM_API_KEY" ${origin}/api/v1/engine/status`}</pre></div>
        </div>}
        {sec !== "overview" && sec !== "mcp" && groups.filter(([g]) => sec === "all" || sec === g).map(([g, list]) => <div key={g} className="stack"><h2 className="docs-group">{g}</h2>
          {list.map(({ method, path, op }) => {
            const hasBody = method !== "get"; const ex = bodyExample(op.requestBody?.content["application/json"].example);
            const curl = `curl -X ${method.toUpperCase()} "${origin}${path}" \\\n  -H "Authorization: Bearer $MM_API_KEY"${hasBody ? ` \\\n  -H "Content-Type: application/json" \\\n  -d '${ex}'` : ""}`;
            return <div key={method + path} className="card endpoint">
              <div className="row between"><div className="row"><span className={"pill " + (METHOD_TONE[method] ?? "")}>{method.toUpperCase()}</span><span className="mono ep-path">{path}</span>
                {op["x-approval"] && <span className="pill pill-amber">{op["x-approval"] === "privileged" ? "admin / full key" : `needs ${op["x-approval"]}`}</span>}{op.security.length === 0 && <span className="pill">public</span>}</div>
                <span className="mono small muted">MCP: {op.operationId}</span></div>
              <p className="small" style={{ margin: "6px 0" }}>{op.summary}</p>
              {op.parameters.length > 0 && <div className="small muted">Params: {op.parameters.map((p) => `${p.name} (${p.in})`).join(", ")}</div>}
              <div className="code-block"><div className="row between"><b className="small">curl</b><Copy text={curl} /></div><pre>{curl}</pre></div>
            </div>;
          })}</div>)}
        {sec === "mcp" && <div className="stack">
          <div className="card stack"><h3>MCP server</h3>
            <p>The bundled server (<span className="mono">mcp/server.mjs</span>, stdio) exposes {tools?.curated} curated tools with rich schemas plus one generated tool for every REST endpoint ({tools?.generated}), {tools?.count} in total. Tools inherit the key’s permissions and the approval switches.</p>
            <div className="code-block"><div className="row between"><b className="small">Client config (Claude / Cursor / any MCP client)</b><Copy text={mcpConfig} /></div><pre>{mcpConfig}</pre></div>
            <p className="small muted">Generated tool arguments: path parameters by name, <span className="mono">query</span> (object), <span className="mono">body</span> (object) and <span className="mono">approve</span> where an approval applies.</p></div>
          <div className="card"><h3>Curated tools</h3><table className="list-table"><tbody>{(tools?.curated_tools ?? []).map((t) => <tr key={t.name}><td className="mono">{t.name}</td><td className="small">{t.description}</td></tr>)}</tbody></table></div>
          <div className="card"><h3>Generated tools</h3><table className="list-table"><thead><tr><th>Tool</th><th>Endpoint</th><th>Approval</th><th>Description</th></tr></thead><tbody>
            {(tools?.tools ?? []).map((t) => <tr key={t.name}><td className="mono">{t.name}</td><td className="mono small">{t.method} {t.path}</td><td className="small">{t.approval ?? "—"}</td><td className="small">{t.description}</td></tr>)}</tbody></table></div>
        </div>}
      </div>
    </div>
  </>;
}
