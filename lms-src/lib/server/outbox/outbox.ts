import "server-only";
import { jsonb, type Tx } from "../db";

export type NewOutboundMessage = {
  channel: "email" | "whatsapp";
  to: string;
  subject?: string;
  body: string;
  relatedType?: string;
  relatedId?: string;
  templateId?: string;
  createdBy?: string;
  cc?: string;
  /** Clear the body once sent (login and reset links are live credentials). */
  redactAfterSend?: boolean;
  /** Required: the same key never produces a second message (05 §5.4). */
  idempotencyKey: string;
  /** WhatsApp API sends: the approved provider template and its ordered parameters. */
  providerTemplate?: { name: string; language?: string; params: string[] };
};

/**
 * Queue a message inside the caller's transaction. It is sent by `outbox.dispatch`,
 * so a message exists only if the business change that caused it commits.
 * Returns null if a message with this idempotency key already exists.
 */
export async function enqueueMessage(
  tx: Tx,
  message: NewOutboundMessage,
): Promise<{ id: string } | null> {
  const row = await tx
    .insertInto("outbound_messages")
    .values({
      channel: message.channel,
      to_address: message.to,
      rendered_subject: message.subject ?? null,
      rendered_body: message.body,
      related_type: message.relatedType ?? null,
      related_id: message.relatedId ?? null,
      template_id: message.templateId ?? null,
      created_by: message.createdBy ?? null,
      idempotency_key: message.idempotencyKey,
      cc_address: message.cc ?? null,
      redact_after_send: message.redactAfterSend ?? false,
      provider_template: message.providerTemplate ? jsonb(message.providerTemplate) : null,
    })
    .onConflict((oc) => oc.column("idempotency_key").doNothing())
    .returning("id")
    .executeTakeFirst();
  return row ?? null;
}
