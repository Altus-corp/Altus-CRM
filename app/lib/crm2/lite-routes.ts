/** Pages that work without the full lead rows (Workspace.full false): the sales lead lists, which ask the
 * database for their own leads (v2LeadList). Every other page loads the full workspace, as before. */
const LITE_SALES_PAGES = new Set(["leads", "focus-leads", "team", "unassigned", "uncategorized", "follow-ups", "dnd"]);
export const isLiteRoute = (module: string, page: string) => module === "sales" && (LITE_SALES_PAGES.has(page) || page.startsWith("product-"));
