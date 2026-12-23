// Marketing Manager features a CRM API key can subscribe to (Admin → CRM Marketplace · API), next to the CRM's own
// lead services. A key's `subscriptions` holds { [feature]: { read, write } } for both; Marketing Manager's API
// (/marketing-manager/api/v1/*, mm-src/lib/api/v1.ts) checks the feature for each call: GET needs read, anything
// else needs write. Email sending stays off inside the CRM whatever a key allows (mm-src/lib/guard.ts).

export const mmFeatures = [
  { id: "mm_campaigns", label: "Campaigns", description: "Campaigns, sequences, segments, sending engine status" },
  { id: "mm_templates", label: "Templates", description: "Email templates" },
  { id: "mm_lists", label: "Lists and DND", description: "Lists, tags and the do-not-send list" },
  { id: "mm_leads", label: "Marketing leads", description: "Leads as Marketing Manager shows them" },
  { id: "mm_results", label: "Email results", description: "Sent emails, opens, clicks, replies, alerts, activity" },
  { id: "mm_social", label: "Social and Buffer", description: "Buffer posts, content calendar, WhatsApp groups, media" },
  { id: "mm_tracker", label: "Tracker and reports", description: "Campaign Tracker sync and Kartik re-imports" },
  { id: "mm_dashboards", label: "Dashboards", description: "Marketing dashboards" },
  { id: "mm_settings", label: "Marketing settings", description: "Sending accounts, settings, approvals, database tools" },
  { id: "mm_ai", label: "AI and MCP", description: "AI answers and the MCP server" },
] as const;
export type MmFeature = (typeof mmFeatures)[number]["id"];
export const isMmFeature = (value: string): value is MmFeature => mmFeatures.some((f) => f.id === value);

const AREAS: Record<string, MmFeature> = {
  campaigns: "mm_campaigns", engine: "mm_campaigns", send: "mm_campaigns", sends: "mm_campaigns", segments: "mm_campaigns",
  templates: "mm_templates",
  lists: "mm_lists", tags: "mm_lists", suppression: "mm_lists",
  contacts: "mm_leads",
  messages: "mm_results", events: "mm_results", inbox: "mm_results", "inbox-check": "mm_results", metrics: "mm_results", stats: "mm_results",
  activity: "mm_results", alerts: "mm_results", overview: "mm_results", "reply-keywords": "mm_results", drill: "mm_results",
  social: "mm_social", buffer: "mm_social", media: "mm_social",
  dashboards: "mm_dashboards",
  settings: "mm_settings", accounts: "mm_settings", dns: "mm_settings", admin: "mm_settings",
  ai: "mm_ai", mcp: "mm_ai",
};

/** The feature a Marketing Manager API path needs (path parts after /api/v1/). null = open to any valid key
 *  (the endpoint list). Unknown areas need Marketing settings, the most guarded feature. */
export function mmFeatureFor(parts: string[]): MmFeature | null {
  const area = parts[0] ?? "";
  if (!area) return null;
  if (area === "admin" && /^(tracker-export|tracker-sync|reimport)$/.test(parts[1] ?? "")) return "mm_tracker";
  return AREAS[area] ?? "mm_settings";
}
