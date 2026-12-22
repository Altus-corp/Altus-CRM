// Shapes the Email Marketing screens render from. Client-safe; never contains a password.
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

export type EmailTemplateRow = {
  id: string; name: string; subject: string; mode: "blocks" | "html";
  role: string | null; productId: string | null; isActive: boolean; updatedAt: string; createdAt: string;
};
export type EmailTemplate = EmailTemplateRow & { blocks: Block[]; html: string };
export type EmailTemplateInput = { name: string; subject: string; mode: "blocks" | "html"; blocks: Block[]; html: string; role: string | null; productId: string | null; isActive: boolean };

export type EmailProduct = { id: string; code: string; name: string };

/** A real lead used to fill the template preview. */
export type EmailSampleLead = { firstName: string; lastName: string | null; email: string | null; product: string | null; batchDate: string | null };

export type EmailState = {
  installed: boolean; notice: string;
  canManageAccounts: boolean; userEmail: string; sendingEnabled: boolean;
  accounts: EmailAccount[]; templates: EmailTemplateRow[]; products: EmailProduct[];
};

export const EMPTY_STATE: EmailState = {
  installed: false, notice: "", canManageAccounts: false, userEmail: "", sendingEnabled: false,
  accounts: [], templates: [], products: [],
};
