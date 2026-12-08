export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
export const now = () => new Date().toISOString();
/** Last 10 digits of a phone number — the comparison key for introducers. */
export const digits = (s: string | null | undefined) => String(s ?? "").replace(/\D/g, "").slice(-10);
export const fullName = (x: { fn: string; ln: string }) => [x.fn, x.ln].filter(Boolean).join(" ");
export const EMAIL_RE = /^\S+@\S+\.\S+$/;
