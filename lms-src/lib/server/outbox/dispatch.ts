import "server-only";
import type { Logger } from "pino";
import { nextRetry } from "@lms/lib/shared/backoff";
import { withSystem } from "../db";
import { channelAdapters, type ChannelAdapters } from "../integrations/adapters";
import {
  IntegrationNotConfiguredError,
  PermanentSendError,
  type ProviderTemplate,
} from "../integrations/types";
import { notify } from "../notify";
import { maskAddress } from "@lms/lib/shared/mask";

export type DispatchResult = {
  sent: number;
  retrying: number;
  failed: number;
  interrupted: number;
};

const SENDING_STALE_MS = 10 * 60_000;

/**
 * Send due messages through the channel adapters (05 §7 `outbox.dispatch`).
 *
 * - Success → `sent`.
 * - Provider not configured → `failed` at once with a clear reason (never faked, never retried).
 * - Other errors → retried after 1, 5, 15, 60 minutes, then `failed`.
 * - A message left in `sending` by a crashed worker becomes `failed` instead of being
 *   re-sent, because a second copy to a prospect is worse than a visible failure an
 *   Admin can retry.
 */
export async function dispatchOutbox(options: {
  now: Date;
  log: Logger;
  limit?: number;
  adapters?: ChannelAdapters;
}): Promise<DispatchResult> {
  const { now, log } = options;
  const adapters = options.adapters ?? channelAdapters();
  const result: DispatchResult = { sent: 0, retrying: 0, failed: 0, interrupted: 0 };

  result.interrupted = await withSystem(async (tx) => {
    const res = await tx
      .updateTable("outbound_messages")
      .set({
        status: "failed",
        locked_at: null,
        last_error:
          "Interrupted while sending. Not retried automatically, to avoid a duplicate message.",
      })
      .where("status", "=", "sending")
      .where("locked_at", "<", new Date(now.getTime() - SENDING_STALE_MS))
      .executeTakeFirst();
    return Number(res.numUpdatedRows);
  });

  const claimed = await withSystem((tx) =>
    tx
      .updateTable("outbound_messages")
      .set((eb) => ({ status: "sending", locked_at: now, attempts: eb("attempts", "+", 1) }))
      .where("id", "in", (eb) =>
        eb
          .selectFrom("outbound_messages")
          .select("id")
          .where("status", "=", "queued")
          .where("next_attempt_at", "<=", now)
          .orderBy("next_attempt_at")
          .limit(options.limit ?? 50)
          .forUpdate()
          .skipLocked(),
      )
      .returningAll()
      .execute(),
  );

  for (const message of claimed) {
    const adapter = adapters[message.channel];
    try {
      const sent = await adapter.send({
        id: message.id,
        to: message.to_address,
        subject: message.rendered_subject,
        body: message.rendered_body,
        cc: message.cc_address,
        idempotencyKey: message.idempotency_key,
        providerTemplate: (message.provider_template as ProviderTemplate | null) ?? null,
      });
      await withSystem((tx) =>
        tx
          .updateTable("outbound_messages")
          .set({
            status: "sent",
            sent_at: now,
            provider_message_id: sent.providerMessageId,
            locked_at: null,
            last_error: null,
            ...(message.redact_after_send ? { rendered_body: "[removed after sending]" } : {}),
          })
          .where("id", "=", message.id)
          .execute(),
      );
      result.sent += 1;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "Unknown provider error";
      const decision =
        error instanceof IntegrationNotConfiguredError || error instanceof PermanentSendError
          ? { kind: "give_up" as const }
          : nextRetry(message.attempts, message.max_attempts, now);
      await withSystem((tx) =>
        decision.kind === "retry"
          ? tx
              .updateTable("outbound_messages")
              .set({
                status: "queued",
                next_attempt_at: decision.at,
                locked_at: null,
                last_error: reason.slice(0, 2000),
              })
              .where("id", "=", message.id)
              .execute()
          : tx
              .updateTable("outbound_messages")
              .set({ status: "failed", locked_at: null, last_error: reason.slice(0, 2000) })
              .where("id", "=", message.id)
              .execute(),
      );
      if (decision.kind === "retry") {
        result.retrying += 1;
      } else {
        result.failed += 1;
        if (message.created_by) {
          await withSystem((tx) =>
            notify(tx, {
              userId: message.created_by as string,
              kind: "message_failed",
              title: `A ${message.channel === "email" ? "email" : "WhatsApp message"} could not be sent`,
              body: `To ${maskAddress(message.to_address)}: ${reason.slice(0, 200)}`,
              dedupeKey: `message_failed:${message.id}`,
            }),
          );
        }
        log.warn(
          {
            messageId: message.id,
            relatedType: message.related_type,
            relatedId: message.related_id,
          },
          "outbound message failed",
        );
      }
    }
  }
  return result;
}
