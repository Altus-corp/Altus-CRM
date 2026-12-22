// Third-party keys stored encrypted in app_settings 'integrations' (values never returned by the API).
import { existsSync } from "node:fs";
import { readFile, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Database } from "@mm/lib/db";
import { decrypt, encrypt, getSetting, setSetting } from "@mm/lib/app";
import { getConfig } from "@mm/lib/config";

type Stored = Record<string, { ciphertext: string; source: string; updated_at: string }>;
export const INTEGRATION_ENV: Record<string, string[]> = {
  openai: ["OPENAI_API_KEY"], deepseek: ["DEEPSEEK_API_KEY"], groq: ["GROQ_API_KEY"], gemini: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"], resend: ["RESEND_API_KEY"], brevo: ["BREVO_API_KEY"],
  tracker_sync: ["TRACKER_SYNC_TOKEN"],
  buffer: ["BUFFER_API_KEY", "BUFFER_ACCESS_TOKEN", "BUFFER_TOKEN", "BUFFER_ALTUS_API_KEY"],
};
export async function listIntegrations(db: Database) {
  const s = await getSetting<Stored>(db, "integrations", {});
  return Object.keys(INTEGRATION_ENV).map((name) => ({ name, stored: !!s[name], source: s[name]?.source ?? null, updated_at: s[name]?.updated_at ?? null }));
}
export async function getIntegration(db: Database, name: string): Promise<string | null> {
  const s = await getSetting<Stored>(db, "integrations", {});
  // A stored key that can't be decrypted here (e.g. saved on Kartik with a different MM_ENCRYPTION_KEY) falls back to the env var.
  if (s[name]) { try { const v = decrypt(s[name].ciphertext); if (v) return v; } catch { /* fall through to env */ } }
  for (const env of INTEGRATION_ENV[name] ?? []) if (process.env[env]) return process.env[env]!;
  return null;
}
export async function storeIntegration(db: Database, name: string, value: string, source: string) {
  const s = await getSetting<Stored>(db, "integrations", {});
  s[name] = { ciphertext: encrypt(value.trim()), source, updated_at: new Date().toISOString() };
  await setSetting(db, "integrations", s);
}

function parseEnv(text: string) {
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i); if (!m || line.trim().startsWith("#")) continue;
    let v = m[2].trim(); if ((v.startsWith("'") && v.endsWith("'")) || (v.startsWith('"') && v.endsWith('"'))) v = v.slice(1, -1);
    if (v) out[m[1]] = v;
  }
  return out;
}

const KARTIK_ENV: Record<string, string> = { altus: "ALTUS_SMTP_APP_PASSWORD", unleashed: "UNLEASHED_SMTP_KEY", ps: "PS_SMTP_APP_PASSWORD", bss: "BSS_SMTP_APP_PASSWORD" };

/** Reads Kartik's .send_env READ-ONLY plus process env and an optional one-shot drop file; stores everything encrypted. Returns names only. */
export async function importCredentials(db: Database) {
  const cfg = await getConfig(db);
  const dir = cfg.kartik_campaign_dir;
  const accounts: Record<string, boolean> = {};
  const sendEnvPath = join(dir, ".send_env");
  const kartik = existsSync(sendEnvPath) ? parseEnv(await readFile(sendEnvPath, "utf8")) : {};
  for (const [key, env] of Object.entries(KARTIK_ENV)) {
    const secret = kartik[env];
    if (!secret) { accounts[key] = false; continue; }
    await db.query(`update sender_accounts set smtp_host=$3, smtp_port=$4, smtp_security=case when $4::int=465 then 'ssl' else 'starttls' end, imap_host=$5, imap_port=$6,
      username=email, secret_ciphertext=$2, secret_last4=null, note='Campaigns run on the Kartik sender. SMTP/IMAP credentials are stored encrypted here for login checks and optional one-off contact emails.', updated_at=now() where key=$1`, [key, encrypt(secret.replace(/\s+/g, "")), cfg.kartik_smtp_host, cfg.kartik_smtp_port, cfg.kartik_imap_host, cfg.kartik_imap_port]);
    accounts[key] = true;
  }
  const drop = resolve(process.cwd(), ".local", "import-keys.env");
  const dropped = existsSync(drop) ? parseEnv(await readFile(drop, "utf8")) : {};
  const found: string[] = []; const missing: string[] = [];
  for (const [name, envs] of Object.entries(INTEGRATION_ENV)) {
    const hit = envs.find((e) => dropped[e] || process.env[e]);
    if (hit) { await storeIntegration(db, name, dropped[hit] || process.env[hit]!, `${hit} (${dropped[hit] ? "box env" : "Kartik env"})`); found.push(name); } else {
      const s = await getSetting<Stored>(db, "integrations", {});
      (s[name] ? found : missing).push(name);
    }
  }
  if (existsSync(drop)) await unlink(drop);
  return { accounts, integrations: { found, missing } };
}
