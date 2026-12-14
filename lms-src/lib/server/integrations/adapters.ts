import "server-only";
import nodemailer, { type Transporter } from "nodemailer";
import { getEnv } from "@lms/config/env";
import {
  IntegrationNotConfiguredError,
  type IntegrationStatus,
  type MessageAdapter,
  PermanentSendError,
  type OutboundMessage,
  type SendResult,
} from "./types";

/**
 * Adapter selection.
 * - Email (INT-01): SMTP when SMTP_URL and EMAIL_FROM are set; otherwise "not configured".
 *   Locally this is Mailpit (http://127.0.0.1:54324), so nothing reaches real inboxes.
 * - WhatsApp Business API (INT-02): Meta Cloud API when the WHATSAPP_* variables are set;
 *   otherwise honestly "not configured". Click-to-chat (wa.me) links work without it.
 *
 * The recording adapter exists for automated tests only. Env validation refuses
 * ADAPTERS=fake unless APP_ENV=test, so it can never run in staging or production.
 */

class NotConfiguredAdapter implements MessageAdapter {
  readonly state = "not_configured" as const;
  constructor(
    private readonly key: IntegrationStatus["key"],
    private readonly reason: string,
  ) {}
  async send(_message: OutboundMessage): Promise<SendResult> {
    throw new IntegrationNotConfiguredError(this.key, this.reason);
  }
}

export class RecordingAdapter implements MessageAdapter {
  readonly state = "configured" as const;
  readonly sent: OutboundMessage[] = [];
  private failuresLeft = 0;

  /** Make the next `count` sends fail, to exercise retries. */
  failNext(count: number): void {
    this.failuresLeft = count;
  }

  async send(message: OutboundMessage): Promise<SendResult> {
    if (this.failuresLeft > 0) {
      this.failuresLeft -= 1;
      throw new Error("Simulated provider failure");
    }
    this.sent.push(message);
    return { providerMessageId: `test-${this.sent.length}` };
  }

  reset(): void {
    this.sent.length = 0;
    this.failuresLeft = 0;
  }
}

class SmtpEmailAdapter implements MessageAdapter {
  readonly state = "configured" as const;
  private transporter: Transporter | undefined;
  constructor(
    private readonly url: string,
    private readonly from: string,
  ) {}

  async send(message: OutboundMessage): Promise<SendResult> {
    this.transporter ??= nodemailer.createTransport(this.url);
    const info = await this.transporter.sendMail({
      from: this.from,
      to: message.to,
      ...(message.cc ? { cc: message.cc } : {}),
      subject: message.subject ?? "Altus LMS",
      text: message.body,
      headers: { "X-Altus-Message-Id": message.id },
    });
    return { providerMessageId: String(info.messageId ?? message.id) };
  }
}

/**
 * INT-02: Meta WhatsApp Cloud API. Business-started messages must use an approved
 * template, so a message without `providerTemplate` is refused (never sent as free text).
 */
export class WhatsAppCloudAdapter implements MessageAdapter {
  readonly state = "configured" as const;
  constructor(
    private readonly token: string,
    private readonly phoneNumberId: string,
    private readonly language: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  async send(message: OutboundMessage): Promise<SendResult> {
    const template = message.providerTemplate;
    if (!template) {
      throw new PermanentSendError(
        "WhatsApp needs an approved template for automated messages; this message has none.",
      );
    }
    const res = await this.fetcher(
      `https://graph.facebook.com/v21.0/${this.phoneNumberId}/messages`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: message.to.replace(/^\+/, ""),
          type: "template",
          template: {
            name: template.name,
            language: { code: template.language ?? this.language },
            components: template.params.length
              ? [
                  {
                    type: "body",
                    parameters: template.params.map((text) => ({ type: "text", text })),
                  },
                ]
              : [],
          },
        }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const json = (await res.json().catch(() => ({}))) as {
      messages?: { id?: string }[];
      error?: { message?: string; code?: number };
    };
    if (!res.ok) {
      const reason = `WhatsApp API ${res.status}: ${json.error?.message ?? "request failed"}`;
      // 4xx other than rate limiting (429) will fail the same way again.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        throw new PermanentSendError(reason);
      }
      throw new Error(reason);
    }
    const id = json.messages?.[0]?.id;
    if (!id) throw new Error("WhatsApp API returned no message id");
    return { providerMessageId: id };
  }
}

export type ChannelAdapters = { email: MessageAdapter; whatsapp: MessageAdapter };

let smtp: SmtpEmailAdapter | undefined;
let whatsapp: WhatsAppCloudAdapter | undefined;

const recording = { email: new RecordingAdapter(), whatsapp: new RecordingAdapter() };

export function channelAdapters(): ChannelAdapters {
  if (getEnv().ADAPTERS === "fake") return recording;
  const env = getEnv();
  if (env.SMTP_URL && env.EMAIL_FROM) smtp ??= new SmtpEmailAdapter(env.SMTP_URL, env.EMAIL_FROM);
  if (env.WHATSAPP_ACCESS_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID) {
    whatsapp ??= new WhatsAppCloudAdapter(
      env.WHATSAPP_ACCESS_TOKEN,
      env.WHATSAPP_PHONE_NUMBER_ID,
      env.WHATSAPP_TEMPLATE_LANGUAGE,
    );
  }
  return {
    email: smtp ?? new NotConfiguredAdapter("email", "Email sending is not configured."),
    whatsapp:
      whatsapp ??
      new NotConfiguredAdapter(
        "whatsapp_api",
        "WhatsApp Business API is not configured. Use the click-to-chat option instead.",
      ),
  };
}

/** Test access to the recording adapters. */
export function recordingAdapters(): typeof recording {
  return recording;
}
