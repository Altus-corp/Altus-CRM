// Shared WhatsApp Marketing types — imported by both the server services and the client screens, so this
// file must stay free of any server-only import. An access token NEVER appears in any type here: the UI
// only ever learns the last 4 characters of one (see WaAccount.tokenLast4).

export type WaSection = "dashboard" | "accounts" | "chats" | "campaigns" | "scheduled" | "templates" | "consent" | "analytics" | "billing";

export type WaAccountStatus = "pending" | "connected" | "error" | "disconnected";

export type WaAccount = {
  id: string;
  name: string;
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string;
  qualityRating: string;
  tokenLast4: string;
  metaAppId: string;
  description: string;
  isActive: boolean;
  isDefault: boolean;
  status: WaAccountStatus;
  statusMessage: string;
  lastVerifiedAt: string | null;
  createdAt: string;
};

export type WaCounts = {
  sent: number; delivered: number; read: number; failed: number;
  conversations: number; campaigns: number; scheduled: number; spend: number;
};

export type WaConversation = {
  id: string; accountId: string; phone: string; name: string;
  leadId: string | null; assignedTo: string | null; assignedName: string;
  lastMessageAt: string | null; preview: string; unread: number;
  windowExpiresAt: string | null; status: "open" | "closed";
};

export type WaMessage = {
  id: string; conversationId: string; direction: "inbound" | "outbound";
  type: string; body: string; status: string; mediaUrl: string | null; mediaName: string | null;
  error: string; createdAt: string;
};

export type WaTemplate = {
  id: string; accountId: string; name: string; language: string; category: string;
  status: "DRAFT" | "PENDING" | "APPROVED" | "REJECTED" | "PAUSED" | "DISABLED";
  body: string; variableCount: number; rejectionReason: string; syncedAt: string | null;
  /** For the template preview: the other parts of Meta's components and the example values for {{1}}, {{2}}… */
  header?: string; footer?: string; examples?: string[]; buttons?: { type: string; text: string; url?: string; phone?: string }[];
};

export type WaCampaign = {
  id: string; accountId: string; name: string; description: string; category: string;
  templateName: string; status: string;
  recipients: number; excluded: number; sent: number; delivered: number; read: number; failed: number;
  estimatedCost: number; scheduledAt: string | null; createdAt: string; completedAt: string | null;
};

export type WaScheduled = {
  id: string; campaignId: string; campaignName: string; runAt: string; timezone: string;
  state: string; attempts: number; lastError: string; recipients: number;
};

export type WaConsent = {
  id: string; accountId: string | null; phone: string; name: string; leadId: string | null;
  status: "opted_in" | "opted_out"; source: string; note: string; updatedAt: string;
};

export type WaBillingRow = {
  id: string; day: string; category: string; currency: string; amount: number;
  isEstimated: boolean; campaignName: string; messages: number;
};

/** One rate-card entry. accountId null = the fallback that applies to every connected account. */
export type WaRate = {
  id: string; accountId: string | null; countryCode: string; category: string;
  currency: string; amount: number; effectiveFrom: string;
};

export type WaDailyPoint = { day: string; sent: number; delivered: number; read: number; failed: number; replies: number; spend: number };

/** One payload per selected account — what every WhatsApp Marketing screen renders from.
 * `installed` is false until the migration has been run, which is what keeps the module usable
 * (and honest about why it is empty) before the database side exists. */
export type WaState = {
  installed: boolean;
  configured: boolean;            // env (API version / verify token / encryption key) present
  canManageAccounts: boolean;
  accounts: WaAccount[];
  accountId: string | null;
  counts: WaCounts;
  daily: WaDailyPoint[];
  conversations: WaConversation[];
  campaigns: WaCampaign[];
  scheduled: WaScheduled[];
  templates: WaTemplate[];
  consent: WaConsent[];
  billing: WaBillingRow[];
  rates: WaRate[];
  /** True once the webhook can actually authenticate Meta (verify token + app secret present). The
   * module works without it, but nothing inbound — replies, delivery receipts, spend — will arrive. */
  webhookReady: boolean;
  notice: string;
};

export const EMPTY_COUNTS: WaCounts = { sent: 0, delivered: 0, read: 0, failed: 0, conversations: 0, campaigns: 0, scheduled: 0, spend: 0 };
export const EMPTY_STATE: WaState = {
  installed: false, configured: false, canManageAccounts: false, accounts: [], accountId: null,
  counts: EMPTY_COUNTS, daily: [], conversations: [], campaigns: [], scheduled: [], templates: [],
  consent: [], billing: [], rates: [], webhookReady: false, notice: "",
};

/** Meta's 24-hour customer-service window. Kept here rather than inline in a component so the clock read
 * stays out of a render body (the CRM does the same with its date helpers in crm2/metrics.ts). */
export const isWindowOpen = (expiresAt: string | null) => (expiresAt ? new Date(expiresAt).getTime() > Date.now() : false);
