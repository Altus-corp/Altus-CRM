// Email rendering — ported from Marketing-Manager lib/email-render.ts (blocks → HTML, merge fields, copy
// warnings). Client-safe: used by the template editor's live preview AND by the server when sending, so
// what you preview is exactly what goes out.
export type BlockStyle = { width?: number; padding?: number; align?: "left" | "center" | "right"; bg?: string };
export type Block = BlockStyle & (
  | { id: string; type: "rich"; html: string }
  | { id: string; type: "heading"; text: string; align?: "left" | "center" | "right" }
  | { id: string; type: "text"; text: string; align?: "left" | "center" | "right" }
  | { id: string; type: "button"; label: string; url: string; color?: string }
  | { id: string; type: "image"; url: string; alt?: string; width?: number }
  | { id: string; type: "divider" }
  | { id: string; type: "spacer"; height?: number }
  | { id: string; type: "section"; title: string; text: string; bg?: string });

/** Placeholders a template can use. Same {{ }} format as the CRM's lead templates (app/lib/message-templates.ts),
 * plus the email-only ones. Filled from the CRM lead + its product assignment. */
export const mergeFields = ["first_name", "last_name", "full_name", "email", "product", "batch_date", "unsubscribe_link"] as const;
export const FOOTER = `If this isn't relevant, just reply "no" and I won't reach out again.`;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const para = (s: string) => esc(s).replace(/\n/g, "<br>");

export function blocksToHtml(blocks: Block[], footer: string = FOOTER): string {
  const rows = blocks.map((b) => wrap(b, inner(b))).join("\n");
  return `<!doctype html><html><body style="margin:0;background:#ffffff"><div style="max-width:600px;margin:0 auto;padding:24px">${rows}
<p style="margin:24px 0 0;font:13px/1.5 Arial,sans-serif;color:#666">${esc(footer)}</p></div></body></html>`;
}
function wrap(b: Block, html: string) {
  if (!b.width && !b.padding && !b.bg && !(b.align && b.type !== "heading" && b.type !== "text")) return html;
  const w = b.width && b.width > 100 ? Math.min(100, Math.round(b.width / 6)) : b.width;
  const m = b.align === "center" ? "0 auto" : b.align === "right" ? "0 0 0 auto" : "0";
  return `<div style="width:${w ?? 100}%;margin:${m};padding:${b.padding ?? 0}px;box-sizing:border-box;${b.bg && b.type !== "section" ? `background:${esc(b.bg)};` : ""}${b.align ? `text-align:${b.align};` : ""}">${html}</div>`;
}
function inner(b: Block): string {
  switch (b.type) {
    case "rich": return `<div style="font:15px/1.6 Arial,sans-serif;color:#222;margin:0 0 14px">${b.html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/\son\w+="[^"]*"/gi, "")}</div>`;
    case "heading": return `<h2 style="margin:0 0 12px;font:600 22px/1.3 Arial,sans-serif;color:#111;text-align:${b.align ?? "left"}">${para(b.text)}</h2>`;
    case "text": return `<p style="margin:0 0 14px;font:15px/1.6 Arial,sans-serif;color:#222;text-align:${b.align ?? "left"}">${para(b.text)}</p>`;
    case "button": return `<p style="margin:8px 0 18px"><a href="${esc(b.url)}" style="display:inline-block;background:${esc(b.color ?? "#C8102E")};color:#fff;text-decoration:none;font:600 15px Arial,sans-serif;padding:12px 22px;border-radius:999px">${esc(b.label)}</a></p>`;
    case "image": return b.url ? `<p style="margin:0 0 14px"><img src="${esc(b.url)}" alt="${esc(b.alt ?? "")}" width="100%" style="max-width:100%;height:auto;border-radius:8px;display:block"></p>` : "";
    case "divider": return `<hr style="border:0;border-top:1px solid #e6e1d3;margin:18px 0">`;
    case "spacer": return `<div style="height:${b.height ?? 16}px"></div>`;
    case "section": return `<div style="background:${esc(b.bg ?? "#FAF6EC")};border-radius:10px;padding:18px 20px;margin:0 0 16px"><h3 style="margin:0 0 8px;font:600 17px Arial,sans-serif;color:#111">${para(b.title)}</h3><p style="margin:0;font:15px/1.6 Arial,sans-serif;color:#222">${para(b.text)}</p></div>`;
  }
  return "";
}

/** Fills {{field}} and {{field|fallback}}. Missing values stay as-is (keepMissing) so a preview shows them. */
export function applyMerge(text: string, data: Record<string, string | null | undefined>, keepMissing = true) {
  return text.replace(/\{\{\s*([A-Za-z0-9_]+)\s*(?:\|([^}]*))?\}\}/g, (all, k: string, fb?: string) => {
    const v = data[k] ?? data[k.toLowerCase()] ?? data[k.toUpperCase()];
    return v ? String(v) : fb !== undefined ? fb.trim() : keepMissing ? all : "";
  });
}

/** The full HTML of a template (block mode → generated, html mode → as written). */
export function templateHtml(t: { mode: "blocks" | "html"; blocks: Block[]; html: string }) {
  return t.mode === "html" ? t.html : blocksToHtml(t.blocks);
}

/** Plain-text alternative for the email (simple tag strip). */
export function htmlToText(html: string) {
  return html.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/(p|div|h\d|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n").trim();
}

/** Merge values for one CRM lead. batch_date is the PSO/BSSO batch (lead_product_assignments.scheduled_event_date). */
export function leadMergeValues(l: { firstName: string; lastName?: string | null; email?: string | null; product?: string | null; batchDate?: string | null; unsubscribeLink?: string | null }) {
  const batch = l.batchDate ? new Date(l.batchDate + (l.batchDate.length === 10 ? "T00:00:00" : "")) : null;
  return {
    first_name: l.firstName,
    last_name: l.lastName ?? "",
    full_name: [l.firstName, l.lastName].filter(Boolean).join(" "),
    email: l.email ?? "",
    product: l.product ?? "",
    batch_date: batch && !isNaN(batch.getTime()) ? batch.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "",
    unsubscribe_link: l.unsubscribeLink ?? "",
  };
}

// Copy rules carried over from Marketing-Manager: never a price, never BNI. Warnings only — never blocks a save.
export function copyWarnings(text: string, rules: { banned_terms?: string[]; block_prices?: boolean } = {}): string[] {
  const w: string[] = [];
  if (rules.block_prices !== false && /₹|\bRs\.?\s?\d|\bINR\s?\d|\$\s?\d/i.test(text)) w.push("Contains a price. Rule: never put a price in an email.");
  for (const t of rules.banned_terms ?? ["BNI"]) if (t && new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) w.push(`Mentions ${t}. Rule: never mention ${t}.`);
  if (/(free money|act now|100% free|winner|guarantee)/i.test(text)) w.push("Contains spam-trigger wording.");
  return w;
}
