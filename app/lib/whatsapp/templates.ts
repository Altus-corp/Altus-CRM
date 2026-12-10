import "server-only";
// Template sync: Meta → CRM.
//
// Templates are NOT authored here. Meta owns their approval state, so this module mirrors them per
// account and never pretends a template is sendable when Meta has not approved it. An approval belongs
// to one WABA, which is why whatsapp_templates is unique on (account, name, language) rather than on name.
import { WA } from "./config";
import { accountCredentials } from "./accounts";
import { waDb } from "./db";
import type { WaAccountRow } from "./guard";
import { listTemplates, type MetaTemplate } from "./meta-client";

export type SyncReport = { account: string; added: number; updated: number; total: number; error: string };

const bodyOf = (components: unknown) =>
  String((Array.isArray(components) ? (components as { type?: string; text?: string }[]).find((c) => c.type?.toUpperCase() === "BODY")?.text : "") ?? "");
const countVariables = (body: string) => new Set((body.match(/\{\{\s*\d+\s*\}\}/g) ?? []).map((v) => v.replace(/\D/g, ""))).size;

export async function syncTemplates(account: WaAccountRow): Promise<SyncReport> {
  const report: SyncReport = { account: account.name, added: 0, updated: 0, total: 0, error: "" };
  try {
    const creds = await accountCredentials(account);
    const remote = await listTemplates(creds.wabaId, creds.token);
    report.total = remote.length;
    if (!remote.length) return report;
    const db = waDb();
    const { data: existing } = await db.from(WA.templates).select("id,name,language").eq("whatsapp_account_id", account.id).limit(1000);
    const known = new Set((existing ?? []).map((t) => `${t.name}|${t.language}`));
    const now = new Date().toISOString();
    const rows = remote.map((t: MetaTemplate) => {
      const components = Array.isArray(t.components) ? t.components : [];
      const body = bodyOf(components);
      return {
        whatsapp_account_id: account.id, meta_template_id: t.id ? String(t.id) : null,
        name: String(t.name), language: String(t.language || "en"),
        category: String(t.category || "MARKETING").toUpperCase(),
        status: String(t.status || "PENDING").toUpperCase(),
        components, variable_count: countVariables(body),
        rejection_reason: String(t.rejected_reason ?? "") === "NONE" ? "" : String(t.rejected_reason ?? ""),
        synced_at: now,
      };
    });
    for (const r of rows) { if (known.has(`${r.name}|${r.language}`)) report.updated++; else report.added++; }
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await db.from(WA.templates).upsert(rows.slice(i, i + 200), { onConflict: "whatsapp_account_id,name,language" });
      if (error) throw new Error("Templates could not be saved.");
    }
    return report;
  } catch (e) {
    report.error = e instanceof Error ? e.message : "Template sync failed.";
    return report;
  }
}

/** Every connected account, for the cron tick. A failure on one account never stops the others. */
export async function syncAllTemplates(): Promise<SyncReport[]> {
  const { data } = await waDb().from(WA.accounts).select("*").eq("is_active", true);
  const out: SyncReport[] = [];
  for (const row of (data ?? []) as WaAccountRow[]) out.push(await syncTemplates(row));
  return out;
}
