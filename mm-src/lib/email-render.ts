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

export const mergeFields = ["first_name", "last_name", "full_name", "company", "email", "job_title", "city"];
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
      case "button": return `<p style="margin:8px 0 18px"><a href="${esc(b.url)}" style="display:inline-block;background:${esc(b.color ?? "#1F6B45")};color:#fff;text-decoration:none;font:600 15px Arial,sans-serif;padding:12px 22px;border-radius:999px">${esc(b.label)}</a></p>`;
      case "image": return b.url ? `<p style="margin:0 0 14px"><img src="${esc(b.url)}" alt="${esc(b.alt ?? "")}" width="100%" style="max-width:100%;height:auto;border-radius:8px;display:block"></p>` : "";
      case "divider": return `<hr style="border:0;border-top:1px solid #e6e1d3;margin:18px 0">`;
      case "spacer": return `<div style="height:${b.height ?? 16}px"></div>`;
      case "section": return `<div style="background:${esc(b.bg ?? "#FAF6EC")};border-radius:10px;padding:18px 20px;margin:0 0 16px"><h3 style="margin:0 0 8px;font:600 17px Arial,sans-serif;color:#111">${para(b.title)}</h3><p style="margin:0;font:15px/1.6 Arial,sans-serif;color:#222">${para(b.text)}</p></div>`;
    }
  return "";
}

export function applyMerge(text: string, data: Record<string, string | null | undefined>, keepMissing = true) {
  return text.replace(/\{\{\s*([A-Za-z0-9_]+)\s*(?:\|([^}]*))?\}\}/g, (all, k: string, fb?: string) => {
    const v = data[k] ?? data[k.toLowerCase()] ?? data[k.toUpperCase()];
    return v ? String(v) : fb !== undefined ? fb.trim() : keepMissing ? all : "";
  });
}

// Copy rules: never a price, never BNI.
export function copyWarnings(text: string, rules: { banned_terms?: string[]; block_prices?: boolean } = {}): string[] {
  const w: string[] = [];
  if (rules.block_prices !== false && /₹|\bRs\.?\s?\d|\bINR\s?\d|\$\s?\d/i.test(text)) w.push("Contains a price. Rule: never put a price in an email.");
  for (const t of rules.banned_terms ?? ["BNI"]) if (t && new RegExp(`\\b${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) w.push(`Mentions ${t}. Rule: never mention ${t}.`);
  if (/(free money|act now|100% free|winner|guarantee)/i.test(text)) w.push("Contains spam-trigger wording.");
  return w;
}
