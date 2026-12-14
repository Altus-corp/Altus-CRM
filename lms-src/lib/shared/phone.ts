import { parsePhoneNumberFromString } from "libphonenumber-js/min";

/**
 * Phone numbers are stored in E.164 (06 conventions) so dedupe and DND checks compare
 * like with like. India (+91) is the default country (assumption 4).
 */
export function toE164(input: string, defaultCountry: "IN" = "IN"): string | null {
  const trimmed = input.trim();
  if (trimmed === "") return null;
  const parsed = parsePhoneNumberFromString(trimmed, defaultCountry);
  if (!parsed || !parsed.isValid()) return null;
  return parsed.number;
}

/** "+919820141234" → "98201 41234" (national format for display). */
export function formatPhone(e164: string): string {
  const parsed = parsePhoneNumberFromString(e164);
  if (!parsed) return e164;
  return parsed.country === "IN"
    ? parsed.formatNational().replace(/^0/, "")
    : parsed.formatInternational();
}

/** Digits only, for wa.me and tel: links. */
export function phoneDigits(e164: string): string {
  return e164.replace(/\D/g, "");
}

export function normaliseEmail(input: string): string | null {
  const value = input.trim().toLowerCase();
  if (value === "") return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value) ? value : null;
}
