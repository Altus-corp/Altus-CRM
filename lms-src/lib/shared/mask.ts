/**
 * Least exposure (04 §5): contact details are masked in lists.
 * "+919820141234" → "98201 4●●●●" (as in the R2 wireframe).
 */
export function maskPhone(e164: string): string {
  const digits = e164.replace(/\D/g, "");
  const national = digits.startsWith("91") && digits.length === 12 ? digits.slice(2) : digits;
  if (national.length < 6) return "●●●●";
  const visible = national.slice(0, 6);
  return `${visible.slice(0, 5)} ${visible.slice(5)}${"●".repeat(Math.max(national.length - 6, 0))}`;
}

/** "priya.shah@example.com" → "pr●●●@example.com"; phones are masked as above. */
export function maskEmail(email: string): string {
  const [local = "", domain = ""] = email.split("@");
  return `${local.slice(0, 2)}●●●@${domain}`;
}

export function maskAddress(address: string): string {
  return address.includes("@") ? maskEmail(address) : maskPhone(address);
}
