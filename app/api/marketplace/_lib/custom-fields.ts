import { createAdminClient } from "@/app/lib/supabase/admin";
import { BANT_FIELD_LABELS, BANT_OPTIONS, bantCustomKey, type BantField } from "@/app/lib/bant";

function isValidLeadLink(value: string) {
  if (!/^(https:\/\/|www\.)/i.test(value)) return false;
  try {
    const url = new URL(value.startsWith("www.") ? `https://${value}` : value);
    return url.protocol === "https:" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

const bantKeyToField = new Map((Object.keys(BANT_FIELD_LABELS) as BantField[]).map((field) => [bantCustomKey(field), field]));

/** Applies a partial custom_data update, validating each key the same way the dashboard's
 * updateLeadDetails action does (dropdown options / number / date / link / checkbox), plus the
 * four BANT scalar fields (bant_b/a/n/t) via the shared app/lib/bant constants. Throws on the
 * first invalid value so callers can surface a 400 with that message. */
export async function applyCustomDataUpdates(
  supabase: ReturnType<typeof createAdminClient>,
  currentCustomData: Record<string, unknown>,
  updates: Record<string, unknown>,
): Promise<{ customData: Record<string, unknown>; changes: { label: string; from: string; to: string }[] }> {
  const { data: columns, error } = await supabase
    .from("lead_table_columns")
    .select("field_key, label, source, field_type, options")
    .eq("source", "custom");
  if (error) throw new Error("Lead fields are unavailable.");
  const configured = new Map((columns ?? []).map((column) => [column.field_key, column]));
  const customData: Record<string, unknown> = { ...currentCustomData };
  const changes: { label: string; from: string; to: string }[] = [];

  for (const [key, rawValue] of Object.entries(updates)) {
    const bantField = bantKeyToField.get(key);
    if (bantField) {
      const value = typeof rawValue === "string" ? rawValue.trim() : String(rawValue ?? "").trim();
      if (value && !BANT_OPTIONS[bantField].includes(value))
        throw new Error(`${BANT_FIELD_LABELS[bantField]} must be one of: ${BANT_OPTIONS[bantField].join(", ")}.`);
      const from = String(customData[key] ?? "");
      if (from !== value) changes.push({ label: BANT_FIELD_LABELS[bantField], from, to: value });
      customData[key] = value;
      continue;
    }

    const column = configured.get(key);
    if (!column) throw new Error(`"${key}" is not a configured lead field.`);
    const options = Array.isArray(column.options) ? column.options.filter((option): option is string => typeof option === "string") : [];
    const isCheckbox = column.field_type === "checkbox";
    if (isCheckbox) {
      const to = Boolean(rawValue);
      const from = Boolean(customData[key]);
      if (from !== to) changes.push({ label: column.label, from: from ? "Yes" : "No", to: to ? "Yes" : "No" });
      customData[key] = to;
      continue;
    }
    const value = typeof rawValue === "string" ? rawValue.trim() : rawValue == null ? "" : String(rawValue).trim();
    if (column.field_type === "dropdown" && value && !options.includes(value)) throw new Error(`${column.label} must be selected from the configured dropdown options.`);
    if (column.field_type === "number" && value && !Number.isFinite(Number(value))) throw new Error(`${column.label} must be a valid number.`);
    if (column.field_type === "date" && value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${column.label} must be a valid date (YYYY-MM-DD).`);
    if (column.field_type === "link" && value && !isValidLeadLink(value)) throw new Error(`${column.label} must start with https:// or www.`);
    const from = String(customData[key] ?? "");
    if (from !== value) changes.push({ label: column.label, from, to: value });
    customData[key] = value;
  }
  return { customData, changes };
}
