import "server-only";
import { createHmac } from "node:crypto";
import { z } from "zod";
import { jsonb, withSystem } from "@lms/lib/server/db";
import { notify } from "@lms/lib/server/notify";
import { safeEqual } from "@lms/lib/server/security";

/**
 * INT-02 webhook (Meta WhatsApp Cloud API): delivery statuses and inbound messages.
 *
 * - Every POST must carry `X-Hub-Signature-256: sha256=<hmac of the raw body>` under the
 *   app secret; anything else is refused before it is parsed.
 * - A STOP reply (C1 rule 6) withdraws consent and stops every nurture run for good.
 * - Any other reply pauses runs of series with "stop on reply" and tells the owner.
 * - Inbound message ids are stored, so Meta's retries are processed once.
 */

export function validSignature(raw: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(raw, "utf8").digest("hex");
  return safeEqual(header.slice(7), expected);
}

const STOP_WORDS = new Set(["stop", "stop messages", "unsubscribe", "opt out", "optout", "cancel"]);

export function isStopMessage(text: string): boolean {
  return STOP_WORDS.has(
    text
      .trim()
      .toLowerCase()
      .replace(/[.!]+$/, ""),
  );
}

const payloadSchema = z.object({
  entry: z
    .array(
      z.object({
        changes: z
          .array(
            z.object({
              value: z
                .object({
                  statuses: z
                    .array(
                      z.object({
                        id: z.string(),
                        status: z.string(),
                        errors: z.array(z.object({ title: z.string().optional() })).optional(),
                      }),
                    )
                    .optional(),
                  messages: z
                    .array(
                      z.object({
                        id: z.string(),
                        from: z.string().regex(/^\d{6,15}$/),
                        type: z.string(),
                        text: z.object({ body: z.string() }).optional(),
                        button: z.object({ text: z.string() }).optional(),
                      }),
                    )
                    .optional(),
                })
                .loose(),
            }),
          )
          .default([]),
      }),
    )
    .default([]),
});

export type WebhookResult = {
  statuses: number;
  stops: number;
  replies: number;
  duplicates: number;
};

const STATUS_MAP: Record<string, "sent" | "delivered" | "read" | "failed"> = {
  sent: "sent",
  delivered: "delivered",
  read: "read",
  failed: "failed",
};
const RANK = { queued: 0, sending: 1, sent: 2, delivered: 3, read: 4, failed: 5, cancelled: 5 };

export async function handleWhatsAppWebhook(
  body: unknown,
  now = new Date(),
): Promise<WebhookResult> {
  const parsed = payloadSchema.safeParse(body);
  const result: WebhookResult = { statuses: 0, stops: 0, replies: 0, duplicates: 0 };
  if (!parsed.success) return result;
  const values = parsed.data.entry.flatMap((e) => e.changes.map((c) => c.value));

  for (const s of values.flatMap((v) => v.statuses ?? [])) {
    const status = STATUS_MAP[s.status];
    if (!status) continue;
    await withSystem(async (tx) => {
      const msg = await tx
        .selectFrom("outbound_messages")
        .select(["id", "status"])
        .where("channel", "=", "whatsapp")
        .where("provider_message_id", "=", s.id)
        .forUpdate()
        .executeTakeFirst();
      // Statuses can arrive out of order: never move backwards (read → delivered).
      if (!msg || RANK[msg.status] >= RANK[status]) return;
      await tx
        .updateTable("outbound_messages")
        .set({
          status,
          ...(status === "failed"
            ? { last_error: (s.errors?.[0]?.title ?? "WhatsApp reported a failure").slice(0, 2000) }
            : {}),
        })
        .where("id", "=", msg.id)
        .execute();
      result.statuses += 1;
    });
  }

  for (const m of values.flatMap((v) => v.messages ?? [])) {
    const text = (m.text?.body ?? m.button?.text ?? `[${m.type}]`).slice(0, 4000);
    const kind = isStopMessage(text) ? "stop" : "reply";
    await withSystem(async (tx) => {
      const leads = await tx
        .selectFrom("leads")
        .select(["id", "full_name", "owner_id", "consent_status"])
        .where("mobile_e164", "=", `+${m.from}`)
        .forUpdate()
        .execute();
      const inserted = await tx
        .insertInto("inbound_messages")
        .values({
          provider: "whatsapp",
          provider_message_id: m.id,
          from_address: `+${m.from}`,
          body: text,
          kind,
          lead_ids: leads.map((l) => l.id),
          received_at: now,
        })
        .onConflict((oc) => oc.columns(["provider", "provider_message_id"]).doNothing())
        .returning("id")
        .executeTakeFirst();
      if (!inserted) {
        result.duplicates += 1;
        return;
      }
      for (const lead of leads) {
        if (kind === "stop") {
          if (lead.consent_status !== "withdrawn") {
            await tx
              .updateTable("leads")
              .set({ consent_status: "withdrawn", consent_withdrawn_at: now })
              .where("id", "=", lead.id)
              .execute();
          }
          const stopped = await tx
            .updateTable("nurture_runs")
            .set({ status: "stopped", stop_reason: "opted_out", ended_at: now, next_send_at: null })
            .where("lead_id", "=", lead.id)
            .where("status", "in", ["running", "paused"])
            .executeTakeFirst();
          await tx
            .insertInto("lead_activities")
            .values({
              lead_id: lead.id,
              kind: "consent_withdrawn",
              summary: `Replied STOP on WhatsApp${Number(stopped.numUpdatedRows) ? " · nurture stopped" : ""}`,
              payload: jsonb({ via: "whatsapp_reply" }),
            })
            .execute();
          await notify(tx, {
            userId: lead.owner_id,
            kind: "consent_withdrawn",
            title: `${lead.full_name} asked to stop messages`,
            body: "They replied STOP on WhatsApp. No more videos or messages will be sent.",
            href: `/leads/${lead.id}`,
            dedupeKey: `stop:${lead.id}:${lead.owner_id}`,
          });
          result.stops += 1;
        } else {
          const paused = await tx
            .updateTable("nurture_runs")
            .set({ status: "paused", stop_reason: "replied" })
            .where("lead_id", "=", lead.id)
            .where("status", "=", "running")
            .where("series_id", "in", (eb) =>
              eb.selectFrom("nurture_series").select("id").where("stop_on_reply", "=", true),
            )
            .executeTakeFirst();
          await tx
            .insertInto("lead_activities")
            .values({
              lead_id: lead.id,
              kind: "whatsapp",
              summary: `WhatsApp reply: ${text.slice(0, 200)}${Number(paused.numUpdatedRows) ? " · nurture paused" : ""}`,
              payload: jsonb({ via: "whatsapp_reply", inboundId: inserted.id }),
            })
            .execute();
          await notify(tx, {
            userId: lead.owner_id,
            kind: "prospect_reply",
            title: `${lead.full_name} replied on WhatsApp`,
            body: text.slice(0, 300),
            href: `/leads/${lead.id}`,
            dedupeKey: `wa_reply:${inserted.id}:${lead.owner_id}`,
          });
          result.replies += 1;
        }
      }
    });
  }
  return result;
}
