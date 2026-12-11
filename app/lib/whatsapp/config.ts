// Environment + constants for WhatsApp Marketing. Nothing here is a secret by itself; the secrets are
// read on the server only, through the helpers below, and never shipped to the client.
export const WA = {
  accounts: "whatsapp_accounts",
  conversations: "whatsapp_conversations",
  messages: "whatsapp_messages",
  messageEvents: "whatsapp_message_events",
  templates: "whatsapp_templates",
  campaigns: "whatsapp_campaigns",
  recipients: "whatsapp_campaign_recipients",
  scheduled: "whatsapp_scheduled_campaigns",
  consent: "whatsapp_contacts_consent",
  consentEvents: "whatsapp_consent_events",
  billing: "whatsapp_billing_transactions",
  rateCard: "whatsapp_rate_card",
  webhookEvents: "whatsapp_webhook_events",
  media: "whatsapp_media",
  botSessions: "whatsapp_bot_sessions",
} as const;

/** Graph API version — pinned through env so a Meta deprecation is a config change, not a code change. */
export const apiVersion = () => (process.env.WHATSAPP_API_VERSION || "v21.0").trim();
export const graphUrl = (path: string) => `https://graph.facebook.com/${apiVersion()}/${path.replace(/^\/+/, "")}`;
export const webhookVerifyToken = () => process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() ?? "";
export const appSecret = () => process.env.WHATSAPP_APP_SECRET?.trim() ?? "";
export const credentialKey = () => process.env.WHATSAPP_CREDENTIAL_ENCRYPTION_KEY?.trim() ?? "";
/** Country code prefixed to a local number before dialling. The CRM stores phone numbers as 10 digits
 * (leads.phone_key), but Meta needs the full international number, so the two are not interchangeable. */
export const defaultCountryCode = () => (process.env.WHATSAPP_DEFAULT_COUNTRY_CODE || "91").replace(/\D/g, "") || "91";
/** The module is "configured" once it can encrypt a token and verify a webhook. */
export const envConfigured = () => Boolean(credentialKey() && webhookVerifyToken());
/** The webhook additionally needs the app secret: without it a POST from Meta cannot be authenticated,
 * and app/api/whatsapp/webhook refuses the request rather than trusting an unsigned caller. */
export const webhookConfigured = () => Boolean(webhookVerifyToken() && appSecret());

// Meta's current limits for media sent through the Cloud API. Enforced server-side before a CDN upload
// ticket is issued, so an oversized file never reaches the CDN or Meta.
export const MEDIA_LIMITS: { kind: string; mimes: string[]; maxBytes: number }[] = [
  { kind: "image", mimes: ["image/jpeg", "image/png"], maxBytes: 5 * 1024 * 1024 },
  { kind: "video", mimes: ["video/mp4", "video/3gpp"], maxBytes: 16 * 1024 * 1024 },
  { kind: "audio", mimes: ["audio/aac", "audio/mp4", "audio/mpeg", "audio/amr", "audio/ogg"], maxBytes: 16 * 1024 * 1024 },
  { kind: "document", mimes: ["application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/plain"], maxBytes: 100 * 1024 * 1024 },
];
export const mediaKindFor = (mime: string) => MEDIA_LIMITS.find((m) => m.mimes.includes(mime.toLowerCase()));

/** Roles allowed into WhatsApp Marketing. Mirrors the Marketing module's own gate in crm2/config.ts —
 * widen it there and here together, never in only one place. */
export const WA_ROLES = ["admin", "marketing_manager", "marketing_executive"] as const;
/** Who may add/edit/disconnect an account (credentials), as opposed to using the module. */
export const WA_ADMIN_ROLES = ["admin", "marketing_manager"] as const;
