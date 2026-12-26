// Pure rules for the instant website / marketplace lead auto-reply. Kept free of server-only imports so
// unit tests can load them without Next.js.

export const AUTO_REPLY_SKIP_PRODUCTS = new Set(["PSO", "BSSO"]);
export const AUTO_REPLY_SKIP_SOURCES = new Set(["google_apps_script_pso", "google_apps_script_bsso"]);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidLeadEmail(email: string | null | undefined): email is string {
  return typeof email === "string" && EMAIL_RE.test(email.trim().toLowerCase());
}

export function normalizeProductCode(code: string | null | undefined) {
  return (code ?? "").trim().toUpperCase();
}

/** PSO / BSSO registrations already get a Brevo confirmation from the session sites. */
export function shouldSkipAutoReplyProduct(productCode: string | null | undefined) {
  return AUTO_REPLY_SKIP_PRODUCTS.has(normalizeProductCode(productCode));
}

export function shouldSkipAutoReplySource(source: string | null | undefined) {
  const value = (source ?? "").trim().toLowerCase();
  return AUTO_REPLY_SKIP_SOURCES.has(value) || value.includes("google_apps_script_pso") || value.includes("google_apps_script_bsso");
}

/** Sender mailbox key in marketing.sender_accounts for a CRM product / brand. */
export function senderKeyForProduct(productCode: string | null | undefined): "altus" | "ps" | "bss" {
  const code = normalizeProductCode(productCode);
  if (code === "PS" || code.startsWith("PS")) return "ps";
  if (code === "BSS" || code === "BSSO" || code.startsWith("BSS")) return "bss";
  return "altus";
}

export type AutoReplyBrand = "altus" | "ps" | "bss";

export const AUTO_REPLY_DEFAULTS: Record<AutoReplyBrand, { subject: string; html: string; text: string; fromName: string }> = {
  altus: {
    fromName: "Altus Corp",
    subject: "Thank you for contacting Altus Corp",
    text: `Hello {{first_name}},

Thank you for reaching out to Altus Corp. We have received your enquiry and a member of our team will get back to you shortly.

If this isn't relevant, just reply "no" and we won't reach out again.

Altus Corp`,
    html: `<p>Hello {{first_name}},</p>
<p>Thank you for reaching out to <b>Altus Corp</b>. We have received your enquiry and a member of our team will get back to you shortly.</p>
<p>If this isn't relevant, just reply "no" and we won't reach out again.</p>
<p>Altus Corp</p>`,
  },
  ps: {
    fromName: "Productivity Shastra",
    subject: "Thank you for your interest in Productivity Shastra",
    text: `Hello {{first_name}},

Thank you for your interest in Productivity Shastra. We have received your details and our team will contact you shortly.

If this isn't relevant, just reply "no" and we won't reach out again.

Productivity Shastra`,
    html: `<p>Hello {{first_name}},</p>
<p>Thank you for your interest in <b>Productivity Shastra</b>. We have received your details and our team will contact you shortly.</p>
<p>If this isn't relevant, just reply "no" and we won't reach out again.</p>
<p>Productivity Shastra</p>`,
  },
  bss: {
    fromName: "Business Scale-Up Shastra",
    subject: "Thank you for your interest in Business Scale-Up Shastra",
    text: `Hello {{first_name}},

Thank you for your interest in Business Scale-Up Shastra. We have received your details and our team will contact you shortly.

If this isn't relevant, just reply "no" and we won't reach out again.

Business Scale-Up Shastra`,
    html: `<p>Hello {{first_name}},</p>
<p>Thank you for your interest in <b>Business Scale-Up Shastra</b>. We have received your details and our team will contact you shortly.</p>
<p>If this isn't relevant, just reply "no" and we won't reach out again.</p>
<p>Business Scale-Up Shastra</p>`,
  },
};

export function fillAutoReply(template: string, firstName: string) {
  const name = firstName.trim() || "there";
  return template.replace(/\{\{\s*first_name\s*\}\}/g, name);
}
