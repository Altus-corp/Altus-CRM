// Editable business settings (DB: app_settings 'config'). Defaults = the real values in use on 30 Nov 2026.
import type { Sql } from "@mm/lib/db";
import { getSetting, setSetting } from "@mm/lib/app";
import { configDefaults, type AppConfig } from "@mm/lib/config-defaults";
export { configDefaults, configMeta, type AppConfig } from "@mm/lib/config-defaults";

export async function getConfig(db: Sql): Promise<AppConfig> {
  const saved = await getSetting<Partial<AppConfig>>(db, "config", {});
  return { ...configDefaults, ...saved };
}
export async function saveConfig(db: Sql, patch: Record<string, unknown>) {
  const cur = await getConfig(db); const next: Record<string, unknown> = { ...cur };
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in configDefaults)) continue;
    const d = (configDefaults as Record<string, unknown>)[k];
    if (Array.isArray(d)) next[k] = (Array.isArray(v) ? v : String(v).split(",")).map((x) => (typeof d[0] === "number" ? Number(x) : String(x).trim())).filter((x) => x !== "" && !(typeof x === "number" && isNaN(x)));
    else if (typeof d === "number") { const n = Number(v); if (Number.isFinite(n)) next[k] = n; }
    else if (typeof d === "boolean") next[k] = v === true || v === "true";
    else next[k] = String(v ?? "").slice(0, 4000);
  }
  await setSetting(db, "config", next); return next as AppConfig;
}
