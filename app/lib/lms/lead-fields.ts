import "server-only";
// The lead fields the CRM admin configured under Lead Configuration (public.lead_table_columns, source
// "custom", stored in leads.custom_data). The LMS never invents a field: it writes an answer only into a
// field that exists, found by its key or, for well-known fields, by its label — the same label matching
// the CRM itself uses (e.g. app/dashboard/hot-leads/page.tsx for "Expected Closing").
import { lmsDb } from "./db";
import type { LeadField } from "./feedback-types";

export const normLabel = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

export async function leadFields(): Promise<LeadField[]> {
  const { data, error } = await lmsDb().from("lead_table_columns").select("field_key, label, field_type, options, source").eq("source", "custom").order("position");
  if (error) return [];
  return (data ?? []).map((c) => ({
    key: String(c.field_key), label: String(c.label), type: String(c.field_type || "text"),
    options: Array.isArray(c.options) ? (c.options as unknown[]).map(String) : [],
  }));
}

/** The key of the configured field with one of these labels ("Lead Temperature", "Introducer Name"…). */
export function fieldKeyByLabel(fields: LeadField[], ...labels: string[]): string | null {
  const wanted = new Set(labels.map(normLabel));
  return fields.find((f) => wanted.has(normLabel(f.label)))?.key ?? null;
}

/** A value fits a dropdown field only when it is one of its options (case-insensitive); returns the
 * option as the admin spelled it, or null. Free-text fields take any value. */
export function fitValue(field: LeadField | undefined, value: string): string | null {
  if (!field) return null;
  if (field.type !== "dropdown" || !field.options.length) return value;
  return field.options.find((o) => o.toLowerCase() === value.toLowerCase()) ?? null;
}
