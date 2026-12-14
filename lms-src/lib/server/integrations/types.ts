import "server-only";

/** ADR-008: every integration reports one of these states. Unconfigured features are never faked. */
export type IntegrationState = "configured" | "not_configured" | "error";

export type IntegrationStatus = {
  id: "INT-01" | "INT-02" | "INT-03" | "INT-04" | "INT-05" | "INT-07";
  key:
    "email" | "whatsapp_api" | "google_meet" | "video_hosting" | "ai_summary" | "error_reporting";
  label: string;
  state: IntegrationState;
  /** Plain-language consequence shown to Admins. */
  detail: string;
};

/** An approved WhatsApp template and its ordered body parameters (business-started sends). */
export type ProviderTemplate = { name: string; language?: string; params: string[] };

export type OutboundMessage = {
  id: string;
  to: string;
  subject: string | null;
  body: string;
  cc?: string | null;
  idempotencyKey: string;
  providerTemplate?: ProviderTemplate | null;
};

export type SendResult = { providerMessageId: string };

/** Adapter contract for any outbound channel (email, WhatsApp Business API). */
export interface MessageAdapter {
  readonly state: IntegrationState;
  send(message: OutboundMessage): Promise<SendResult>;
}

/** The provider refused the message for a reason a retry cannot fix (bad number, no template). */
export class PermanentSendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentSendError";
  }
}

/** Thrown by an adapter whose provider is not set up. Not retried. */
export class IntegrationNotConfiguredError extends Error {
  constructor(
    readonly integration: IntegrationStatus["key"],
    message: string,
  ) {
    super(message);
    this.name = "IntegrationNotConfiguredError";
  }
}
