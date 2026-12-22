import { runtime } from "@mm/lib/runtime";
import { resolveTxt } from "node:dns/promises";

export interface TestResult { ok: boolean; message: string; at: string }
const now = () => new Date().toISOString();
const clean = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/(pass(word)?|token|key)=\S+/gi, "$1=[hidden]").slice(0, 300);

export async function testSmtp(o: { host: string; port: number; security: string; user: string; pass: string }): Promise<TestResult> {
  const nodemailer = (await import("nodemailer")).default;
  const t = nodemailer.createTransport({
    host: o.host, port: o.port, secure: o.security === "ssl", requireTLS: o.security === "starttls",
    auth: { user: o.user, pass: o.pass }, connectionTimeout: 12000, greetingTimeout: 12000, socketTimeout: 15000,
  });
  try { await t.verify(); return { ok: true, message: "SMTP login worked. Nothing was sent.", at: now() }; }
  catch (e) { return { ok: false, message: "SMTP login failed: " + clean(e), at: now() }; }
  finally { t.close(); }
}

export async function testImap(o: { host: string; port: number; user: string; pass: string }): Promise<TestResult> {
  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({ host: o.host, port: o.port, secure: o.port === 993, auth: { user: o.user, pass: o.pass }, logger: false, socketTimeout: 15000 });
  try { await client.connect(); await client.logout(); return { ok: true, message: "IMAP login worked (read-only check).", at: now() }; }
  catch (e) { return { ok: false, message: "IMAP login failed: " + clean(e), at: now() }; }
}

export async function testBrevo(apiKey: string): Promise<TestResult> {
  try {
    const r = await fetch("https://api.brevo.com/v3/account", { headers: { "api-key": apiKey, accept: "application/json" }, signal: AbortSignal.timeout(12000) });
    if (r.ok) { const j = await r.json() as { email?: string }; return { ok: true, message: "Brevo key is valid" + (j.email ? ` (account ${j.email})` : "") + ". Brevo stays paused for campaign sends.", at: now() }; }
    return { ok: false, message: `Brevo rejected the key (HTTP ${r.status}).`, at: now() };
  } catch (e) { return { ok: false, message: "Could not reach Brevo: " + clean(e), at: now() }; }
}

export async function testResend(apiKey: string): Promise<TestResult> {
  try {
    const r = await fetch(`${runtime.resend_api_url}/domains`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(12000) });
    if (r.ok) { const j = await r.json() as { data?: { name: string; status: string }[] }; const d = (j.data ?? []).map((x) => `${x.name} (${x.status})`).join(", ");
      return { ok: true, message: "Resend key is valid." + (d ? " Domains: " + d : " No domains added yet."), at: now() }; }
    const body = await r.text();
    if (r.status === 401 && /restricted/i.test(body)) return { ok: true, message: "Resend key is valid but restricted to sending only (can't list domains).", at: now() };
    return { ok: false, message: `Resend rejected the key (HTTP ${r.status}).`, at: now() };
  } catch (e) { return { ok: false, message: "Could not reach Resend: " + clean(e), at: now() }; }
}

async function txt(name: string): Promise<string[]> {
  try { return (await resolveTxt(name)).map((parts) => parts.join("")); } catch { return []; }
}
export async function dnsCheck(domain: string) {
  const d = domain.trim().toLowerCase().replace(/^.*@/, "");
  const root = await txt(d);
  const spf = root.find((r) => r.toLowerCase().startsWith("v=spf1")) ?? null;
  const dmarc = (await txt("_dmarc." + d)).find((r) => r.toLowerCase().startsWith("v=dmarc1")) ?? null;
  const selectors = ["google", "default", "selector1", "selector2", "k1", "k2", "resend", "brevo1", "brevo2", "mail", "dkim", "s1", "s2", "zoho", "zmail"];
  const dkim: { selector: string; found: boolean }[] = [];
  for (const s of selectors) { const r = await txt(`${s}._domainkey.${d}`); dkim.push({ selector: s, found: r.some((x) => /v=dkim1|p=/i.test(x)) }); }
  const policy = dmarc ? /p=(\w+)/i.exec(dmarc)?.[1]?.toLowerCase() ?? "none" : null;
  return {
    domain: d, at: now(),
    spf: { found: !!spf, record: spf, status: spf ? "pass" : "warn" },
    dmarc: { found: !!dmarc, record: dmarc, policy, status: dmarc ? (policy === "none" ? "ok (monitor only)" : "pass") : "warn" },
    dkim: { found: dkim.filter((x) => x.found).map((x) => x.selector), checked: selectors,
      note: "DKIM selectors can be custom. If none of the common names is found, check Google Postmaster or your mail admin before assuming DKIM is missing." },
  };
}
