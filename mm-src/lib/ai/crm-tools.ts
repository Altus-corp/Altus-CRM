import "server-only";
import { z } from "zod";
import { tool, type ToolSet } from "./tool";
import type { PendingConfirmation } from "./tools";
import { TOOL_DEFINITIONS, runTool } from "@/app/lib/ai/tools";
import { WRITE_TOOL_DEFINITIONS, runWriteTool } from "@/app/lib/ai/write-tools";
import type { ToolDefinition } from "@/app/lib/ai/types";
import type { AssistantScope } from "@/app/lib/ai/scope";
import type { AppRole } from "@/app/lib/roles";
import { dashesFor } from "@/app/lib/crm2/config";

// The CRM assistant's lookups and changes (app/lib/ai), given to the one Altus agent. Each runs with the
// viewer's CRM scope, exactly as in the CRM's own assistant. A change is only proposed here: it becomes an
// Allow card, and runs (through the CRM's own server actions and checks) only after the user presses Allow.

type Collector = { actions: string[]; pending: PendingConfirmation[]; navigate: string | null };

/** A zod schema from the CRM tool's JSON-like parameter list. */
function schemaFor(def: ToolDefinition) {
  const required = new Set(def.parameters.required ?? []);
  const shape: Record<string, z.ZodType> = {};
  for (const [key, p] of Object.entries(def.parameters.properties)) {
    let s: z.ZodType = p.enum?.length ? z.enum(p.enum as [string, ...string[]])
      : p.type === "number" || p.type === "integer" ? z.number()
      : p.type === "boolean" ? z.boolean() : z.string();
    if (p.description) s = s.describe(p.description);
    // .nullable() too, not just .optional(): a model asked for an optional field it has no value for often
    // passes null rather than omitting the key outright, and a strict provider (Groq) rejects null against a
    // plain "type": "string" schema with a hard validation error instead of treating it as "not given".
    shape[key] = required.has(key) ? s : s.nullable().optional();
  }
  return z.object(shape);
}

// CRM pages the agent can open (paths under /crm). Lead lists ask the database for their own leads.
const CRM_PAGES: Record<string, { path: string; label: string }> = {
  leads: { path: "/crm/sales/leads", label: "Leads" },
  focused: { path: "/crm/sales/focus-leads", label: "Focused Leads" },
  team: { path: "/crm/sales/team", label: "Team Leads" },
  unassigned: { path: "/crm/sales/unassigned", label: "Unassigned Leads" },
  uncategorized: { path: "/crm/sales/uncategorized", label: "Uncategorized" },
  "follow-ups": { path: "/crm/sales/follow-ups", label: "Follow-ups" },
  dnd: { path: "/crm/sales/dnd", label: "Do Not Call" },
  calls: { path: "/crm/sales/calls", label: "Call Log" },
  activity: { path: "/crm/sales/activity", label: "Activity Report" },
  dashboards: { path: "/crm/dashboards", label: "Dashboards" },
};

export const CRM_TOOL_NOTE = `
Altus CRM (sales):
- The CRM tools (get_*, list_calls_today, search_lead) read the CRM's leads, calls and people. Each only sees what this user can see in the CRM.
- To change a lead (note, stage, resolution, follow-up, assign), use the propose_* tools. They don't change anything: they put an Allow card in front of the user. Say it waits for their Allow, and never say it is done until the card's result says so.
- Use openCrmPage to open a CRM page (leads lists, follow-ups, call log, a dashboard).`;

export function buildCrmTools(scope: AssistantScope, roles: AppRole[], collector: Collector): ToolSet {
  const tools: ToolSet = {};
  for (const def of TOOL_DEFINITIONS) {
    tools[def.name] = tool({
      description: def.description,
      inputSchema: schemaFor(def),
      execute: async (args) => {
        collector.actions.push(`CRM: ${def.name.replace(/_/g, " ")}`);
        return runTool(def.name, args as Record<string, unknown>, scope);
      },
    });
  }
  for (const def of WRITE_TOOL_DEFINITIONS) {
    tools[def.name] = tool({
      description: def.description + " This only proposes the change: the user approves it on an Allow card.",
      inputSchema: schemaFor(def),
      execute: async (args) => {
        const result = await runWriteTool(def.name, args as Record<string, unknown>, scope);
        if (!result) return { error: "Unknown change." };
        if ("error" in result) return result;
        const p = result.pendingAction;
        const pending: PendingConfirmation = {
          id: `confirm-${Date.now()}-${collector.pending.length + 1}`,
          action: "crmChange",
          title: "Confirm CRM change",
          summary: p.summary.replace(/ — confirm\?$/, ""),
          warnings: [],
          payload: p as unknown as Record<string, unknown>,
        };
        collector.pending.push(pending);
        collector.actions.push("⏳ Awaiting your Allow for a CRM change");
        return { status: "PENDING_CONFIRMATION", summary: pending.summary };
      },
    });
  }
  const dashes = dashesFor(roles);
  tools.openCrmPage = tool({
    description: `Open a page of Altus CRM for the user. page: ${Object.entries(CRM_PAGES).map(([k, v]) => `${k} (${v.label})`).join(", ")}. For one dashboard, page "dashboards" with dashboard: ${dashes.map((d) => `${d.id} (${d.label})`).join(", ")}.`,
    inputSchema: z.object({
      page: z.enum(Object.keys(CRM_PAGES) as [string, ...string[]]),
      dashboard: z.string().optional().describe("Dashboard id, only with page dashboards"),
    }),
    execute: async ({ page, dashboard }) => {
      const p = CRM_PAGES[page];
      const dash = page === "dashboards" && dashboard ? dashes.find((d) => d.id === dashboard) : undefined;
      if (page === "dashboards" && dashboard && !dash) return { error: `No dashboard "${dashboard}" for this user. Dashboards: ${dashes.map((d) => d.id).join(", ")}.` };
      collector.navigate = dash ? `${p.path}/${dash.id}` : p.path;
      collector.actions.push(`openPage: ${dash ? dash.label : p.label}`);
      return { opened: dash ? dash.label : p.label };
    },
  });
  return tools;
}
