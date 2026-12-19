import type { NextRequest } from "next/server";
import { requireMobileUser } from "@/app/lib/auth-token";
import { markVerifiedMobileUser } from "@/app/lib/verified-mobile-user";
import { createAdminClient } from "@/app/lib/supabase/admin";
import { LEAD_ADDRESS_FIELD_DEFINITIONS, leadAddressFieldKeyForColumn } from "@/app/lib/lead-address-fields";
import { DEFAULT_RESOLUTION_BUCKETS, type BucketKey } from "@/app/lib/crm2/config";
import {
  v2LeadColumns, v2LeadConfigDefaults, v2LeadDropdowns, v2LeadProducts, v2LmsModuleSettings, v2SaveBucket, v2SaveHygieneRule, v2SaveLmsModuleSettings,
} from "@/app/crm/actions";
import {
  createLeadFullNameColumn, createLeadProduct, createLeadResolution, createLeadStage, createLeadTableColumn, createStageDropdown, createStageDropdownOption,
  deleteLeadProduct, deleteLeadProductResolution, deleteLeadStage, deleteLeadTableColumn, deleteStageDropdown, deleteStageDropdownOption, editLeadTableColumn,
  getLeadProductUsage, renameStageDropdown, reorderLeadTableColumns, runRoundRobinForToday, updateLeadDatabasePriority, updateLeadStage, updateLeadTableColumn,
  updateLeadTableColumnRequired, updateQualifiedLeadDistribution, updateRoundRobinSchedule, updateRoundRobinWeeklyTargets,
} from "@/app/dashboard/lead-settings/actions";
import { runAction, text, texts } from "@/app/api/mobile/_lib/run";
import { mobileError, mobileJson } from "@/app/api/mobile/_lib/respond";

type Raw = Record<string, unknown>;
const s = (v: unknown) => (v == null ? "" : String(v));

/** Stage Buckets: every active resolution and the bucket it counts as — same rule as app/lib/crm2/workspace.ts. */
async function buckets() {
  const db = createAdminClient();
  const [{ data: rows }, overrides] = await Promise.all([
    db.from("lead_resolutions").select("id, name, is_active").eq("is_active", true),
    db.from("crm_resolution_buckets").select("resolution_id, bucket"),
  ]);
  const byId = new Map((overrides.data ?? []).map((b: Raw) => [s(b.resolution_id), b.bucket as BucketKey]));
  return {
    resolutions: (rows ?? []).map((r: Raw) => ({ id: s(r.id), name: s(r.name), bucket: byId.get(s(r.id)) ?? DEFAULT_RESOLUTION_BUCKETS[s(r.name).trim().toLowerCase()] ?? "approach" })),
    ready: !overrides.error,
  };
}

/** Hygiene Rules: Email plus every custom column (and the address fields), with the rules the dashboards use —
 * the active rules, or the workspace's defaults when none are saved (same as app/lib/crm2/workspace.ts). */
async function hygiene() {
  const db = createAdminClient();
  const [{ data: colRows }, rules] = await Promise.all([
    db.from("lead_table_columns").select("field_key, label, source").order("position"),
    db.from("crm_hygiene_rules").select("field_key, label, from_bucket, weight, is_active").eq("is_active", true),
  ]);
  const columns = (colRows ?? []).map((c: Raw) => ({ key: s(c.field_key), label: s(c.label), source: s(c.source) }));
  const address = new Set(columns.map((c) => leadAddressFieldKeyForColumn({ field_key: c.key, label: c.label })).filter(Boolean));
  for (const field of LEAD_ADDRESS_FIELD_DEFINITIONS) if (!address.has(field.field_key)) columns.push({ key: field.field_key, label: field.label, source: "custom" });
  const custom = columns.filter((c) => c.source === "custom");
  const active = rules.data?.length
    ? rules.data.map((h: Raw) => ({ key: s(h.field_key), fromBucket: s(h.from_bucket) || "followup", weight: Number(h.weight) || 1 }))
    : [{ key: "email", fromBucket: "followup", weight: 2 }, ...custom.slice(0, 12).map((c) => ({ key: c.key, fromBucket: "followup", weight: 1 }))];
  return { fields: [{ key: "email", label: "Email" }, ...custom.map(({ key, label }) => ({ key, label }))], rules: active, ready: !rules.error };
}

/** Control Panel reads (admin only): ?part=buckets | hygiene | leadcfg | columns | products | usage&productId= | dropdowns | lms */
export async function GET(request: NextRequest) {
  const signedIn = await requireMobileUser(request);
  if (!signedIn) return mobileError("Session is invalid or expired.", 401);
  if (!signedIn.roles.includes("admin")) return mobileError("Only an admin can open the Control Panel.", 403);
  const user = markVerifiedMobileUser(signedIn);
  const params = request.nextUrl.searchParams;
  try {
    switch (params.get("part")) {
      case "buckets": return mobileJson(await buckets());
      case "hygiene": return mobileJson(await hygiene());
      case "leadcfg": return mobileJson(await v2LeadConfigDefaults(user));
      case "columns": return mobileJson(await v2LeadColumns(user));
      case "products": return mobileJson(await v2LeadProducts(user));
      case "usage": return mobileJson({ usage: await getLeadProductUsage(s(params.get("productId")), user) });
      case "dropdowns": return mobileJson(await v2LeadDropdowns(user));
      case "lms": return mobileJson(await v2LmsModuleSettings(user));
      default: return mobileError("Unknown Control Panel page.");
    }
  } catch (e) {
    return mobileError(e instanceof Error ? e.message : "Unable to load the Control Panel.");
  }
}

// The web's Control Panel forms, by name: each gets the same form fields the web's form sends.
const FORMS = {
  updateLeadDatabasePriority, updateRoundRobinWeeklyTargets, updateRoundRobinSchedule,
  createLeadProduct, deleteLeadProduct, createLeadStage, createLeadResolution, deleteLeadStage, updateLeadStage, deleteLeadProductResolution,
  updateLeadTableColumn, updateLeadTableColumnRequired, editLeadTableColumn, reorderLeadTableColumns, deleteLeadTableColumn, createLeadTableColumn, createLeadFullNameColumn,
  createStageDropdown, renameStageDropdown, deleteStageDropdown, createStageDropdownOption, deleteStageDropdownOption,
} as const;
type FormName = keyof typeof FORMS;

/**
 * Control Panel saves (admin only — every action checks it again):
 * { action: "bucket", resolutionId, bucket } · { action: "hygiene", fieldKey, label, fromBucket, weight, isActive }
 * { action: "lms", roles, url } · { action: "distribution", entries: [{ userId, weight, position }] } · { action: "run-round-robin" }
 * { action: "form", name, fields: { key: text | text[] } } — one of the web's Lead Configuration / Columns / Products / Dropdowns forms.
 */
export async function POST(request: NextRequest) {
  return runAction(request, async (user, body) => {
    if (!user.roles.includes("admin")) return mobileError("Only an admin can do this.", 403);
    if (body.action === "bucket") return v2SaveBucket(text(body.resolutionId), text(body.bucket), user);
    if (body.action === "hygiene")
      return v2SaveHygieneRule({ field_key: text(body.fieldKey), label: text(body.label), from_bucket: text(body.fromBucket) || "followup", weight: Number(body.weight) || 1, is_active: body.isActive === true }, user);
    if (body.action === "lms") {
      const form = new FormData();
      texts(body.roles).forEach((role) => form.append("role", role));
      form.set("url", text(body.url));
      return v2SaveLmsModuleSettings(form, user);
    }
    if (body.action === "run-round-robin") {
      const result = await runRoundRobinForToday(user);
      return result.ok ? mobileJson({ ...result }) : mobileError(result.message);
    }
    if (body.action === "distribution") {
      const entries = (Array.isArray(body.entries) ? body.entries : []).map((e) => {
        const row = (e && typeof e === "object" ? e : {}) as Raw;
        return { userId: text(row.userId), weight: Number(row.weight), position: Number(row.position) };
      });
      await updateQualifiedLeadDistribution(entries, user);
      return { ok: true, message: "Distribution saved." };
    }
    if (body.action !== "form") return mobileError("Unknown Control Panel action.");
    const name = text(body.name);
    if (!Object.hasOwn(FORMS, name)) return mobileError("Unknown Control Panel form.");
    const form = new FormData();
    const fields = (body.fields && typeof body.fields === "object" && !Array.isArray(body.fields) ? body.fields : {}) as Raw;
    for (const [key, value] of Object.entries(fields)) {
      if (Array.isArray(value)) value.forEach((v) => form.append(key, s(v)));
      else if (value != null) form.set(key, s(value));
    }
    const result: unknown = await FORMS[name as FormName](form, user);
    if (result && typeof result === "object" && "ok" in result) {
      const r = result as { ok: boolean; message?: string; error?: string };
      return { ok: r.ok, message: r.message ?? r.error ?? (r.ok ? "Saved." : "Unable to save.") };
    }
    return { ok: true, message: "Saved." };
  });
}

export { mobileOptions as OPTIONS } from "@/app/api/mobile/_lib/respond";
