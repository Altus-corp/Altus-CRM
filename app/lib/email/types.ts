// Shapes the Email Marketing screens render from. Client-safe; never contains a password.
import type { TemplateSection } from "./config";
import type { Block } from "./render";

export type EmailAccountStatus = "active" | "paused" | "disabled" | "error";

export type EmailAccount = {
  id: string; key: string; email: string; displayName: string;
  smtpHost: string; smtpPort: number; smtpSecurity: "ssl" | "starttls" | "none";
  imapHost: string; imapPort: number; username: string;
  secretLast4: string; hasSecret: boolean; verifiedSmtpAt: string | null;
  dailyCap: number; warmupStartCap: number | null; warmupStep: number | null; warmupStepEveryDays: number; warmupRequiresApproval: boolean;
  sendWindowStart: string; sendWindowEnd: string; timezone: string; minGapSeconds: number;
  status: EmailAccountStatus; statusMessage: string;
  productIds: string[]; signatureHtml: string;
  sentToday: number; createdAt: string;
  /** Last inbox check (replies / bounces / opt-outs), from email_inbox_cursors. */
  inboxCheckedAt: string | null; inboxStatus: string | null; inboxError: string | null;
};

/** What the add/edit form sends. `secret` is the Gmail App Password: write-only, blank on edit = keep. */
export type EmailAccountInput = {
  key: string; email: string; displayName: string;
  smtpHost: string; smtpPort: number; smtpSecurity: "ssl" | "starttls" | "none";
  imapHost: string; imapPort: number; username: string; secret?: string;
  dailyCap: number; warmupStartCap: number | null; warmupStep: number | null; warmupStepEveryDays: number;
  sendWindowStart: string; sendWindowEnd: string; minGapSeconds: number;
  productIds: string[]; signatureHtml: string;
};

// ---------------- templates ----------------
export type EmailTemplateRow = {
  id: string; name: string; subject: string; mode: "blocks" | "html";
  section: TemplateSection; productId: string | null; campaignId: string | null;
  isActive: boolean; updatedAt: string; createdAt: string;
  ownerId: string | null; ownerName: string;
  /** Users this template was given to (only filled for people allowed to see the assignment list). */
  assigneeIds: string[];
  mine: boolean; assignedToMe: boolean;
  /** Creator or admin. Assignees can use and copy, never edit the original. */
  canEdit: boolean;
  /** May give it to lower-ranked users (creator or admin, and only if anyone ranks below them). */
  canAssign: boolean;
};
export type EmailTemplate = EmailTemplateRow & { blocks: Block[]; html: string };
export type EmailTemplateInput = {
  name: string; subject: string; mode: "blocks" | "html"; blocks: Block[]; html: string;
  section: TemplateSection; productId: string | null; campaignId: string | null; isActive: boolean;
};

/** Someone a template can be assigned to (always a lower rank than the current user). */
export type EmailUserOption = { id: string; name: string; role: string; rank: number };

export type EmailProduct = { id: string; code: string; name: string };

/** A real lead used to fill the template preview. */
export type EmailSampleLead = { firstName: string; lastName: string | null; email: string | null; product: string | null; batchDate: string | null };

// ---------------- campaigns ----------------
export type CampaignStatus = "draft" | "scheduled" | "running" | "paused" | "completed" | "archived";

/** Who enters a campaign: CRM leads of one product, narrowed by batch / stage / owner. All filters are optional. */
export type EmailAudience = {
  batchDates: string[];      // lead_product_assignments.scheduled_event_date (PSO / BSSO batches …)
  stageIds: string[];
  ownerIds: string[];        // lead_product_assignments.assigned_to
  includeClosed: boolean;
};
export const EMPTY_AUDIENCE: EmailAudience = { batchDates: [], stageIds: [], ownerIds: [], includeClosed: false };

export type WfNode = { id: string; type: string; position: { x: number; y: number }; width?: number; height?: number; data: Record<string, unknown> };
export type WfEdge = { id: string; source: string; target: string; sourceHandle?: string | null; label?: string };
export type Workflow = { nodes: WfNode[]; edges: WfEdge[] };

/** Auto rule: when something happens to a lead in this campaign, do something. Run by the engine (Phase 4/5). */
export type RuleEvent = "reply" | "bounce" | "unsubscribe" | "opt_out" | "auto_reply";
export type RuleAction = "stop_followups" | "suppress" | "log_activity" | "continue";
export type EmailRule = { id: string; event: RuleEvent; actions: RuleAction[]; enabled: boolean };

export type EmailCampaignRow = {
  id: string; name: string; productId: string | null; batchDate: string | null; status: CampaignStatus;
  accountIds: string[]; startsAt: string | null; createdBy: string | null; ownerName: string; createdAt: string; updatedAt: string;
  canEdit: boolean;
};
export type EmailCampaign = EmailCampaignRow & { audience: EmailAudience; workflow: Workflow; rules: EmailRule[] };
export type EmailCampaignInput = Partial<{ name: string; productId: string | null; batchDate: string | null; status: CampaignStatus; accountIds: string[]; startsAt: string | null; audience: EmailAudience; workflow: Workflow; rules: EmailRule[] }>;

export type AudienceLead = { assignmentId: string; leadId: string; name: string; email: string; stage: string; owner: string; batchDate: string | null };
export type AudiencePreview = { matched: number; noEmail: number; suppressed: number; eligible: number; sample: AudienceLead[] };
export type AudienceOptions = {
  batches: { date: string; leads: number }[];
  stages: { id: string; name: string }[];
  owners: { id: string; name: string }[];
};

// ---------------- sending engine (Phase 4) ----------------
export type SendingMode = "off" | "test" | "live";
export type CampaignAction = "schedule" | "start" | "unschedule" | "pause" | "resume" | "stop" | "archive" | "unarchive" | "reset";
/** What Start / Schedule found: blockers stop it, warnings do not. */
export type StartCheck = { blockers: string[]; warnings: string[]; eligible: number };
export type ProgressLead = { id: string; name: string; email: string; status: string; step: string; nextRunAt: string | null; note: string | null; lastSentAt: string | null; sent: number };
export type EngineRun = { id: number; startedAt: string; trigger: string; test: boolean; processed: number; sent: number; skipped: number; failed: number; note: string | null };
export type CampaignProgress = {
  counts: { enrolled: number; active: number; due: number; waiting: number; completed: number; replied: number; bounced: number; suppressed: number; stopped: number };
  messages: { sent: number; failed: number; test: number };
  /** True once a real (non-test) email went out: a campaign with real sends can no longer be reset. */
  hasLiveSends: boolean;
  leads: ProgressLead[];
  runs: EngineRun[];
};

export type SimStep = { nodeId: string; type: string; label: string; count: number; date: string; note?: string };
export type SimResult = { steps: SimStep[]; warnings: string[]; totals: { emails: number }; audience: AudiencePreview };

// ---------------- module state ----------------
export type EmailState = {
  installed: boolean; notice: string;
  canManageAccounts: boolean; userEmail: string; sendingEnabled: boolean;
  /** Master switch: off / test (runs everything, sends nothing) / live. */
  sendingMode: SendingMode;
  /** APP_URL is set, so {{unsubscribe_link}} can be filled. */
  appUrlSet: boolean;
  me: { userId: string; rank: number; isAdmin: boolean };
  accounts: EmailAccount[]; templates: EmailTemplateRow[]; products: EmailProduct[];
  campaigns: EmailCampaignRow[];
  assignableUsers: EmailUserOption[];
};

export const EMPTY_STATE: EmailState = {
  installed: false, notice: "", canManageAccounts: false, userEmail: "", sendingEnabled: false, sendingMode: "off", appUrlSet: false,
  me: { userId: "", rank: 0, isAdmin: false },
  accounts: [], templates: [], products: [], campaigns: [], assignableUsers: [],
};
