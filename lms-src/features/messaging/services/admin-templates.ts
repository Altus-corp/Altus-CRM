import "server-only";
import { z } from "zod";
import { audit } from "@lms/lib/server/audit";
import { requireRole, type Actor } from "@lms/lib/server/auth";
import { withSystem } from "@lms/lib/server/db";
import { NotFoundError, ValidationError } from "@lms/lib/shared/errors";
import {
  ALLOWED_VARIABLES,
  SAMPLE_VARIABLES,
  TEMPLATE_PURPOSES,
  render,
  unknownVariables,
} from "../domain/render";

/**
 * Z6 · Message templates. The LMS renders its own templates. WhatsApp templates carry a
 * Meta approval status: until the WhatsApp Business API is connected, the Admin records it
 * by hand, and only approved ones may be used for business-started (API) messages.
 */

export const templateSchema = z
  .object({
    purpose: z.enum(TEMPLATE_PURPOSES),
    channel: z.enum(["whatsapp", "email", "in_app"]),
    name: z.string().trim().min(2, "Enter a name.").max(80),
    subject: z.string().trim().max(200).optional().or(z.literal("")),
    body: z.string().trim().min(1, "Write the message.").max(4000),
    approvalStatus: z.enum(["approved", "pending", "rejected", "not_required"]).default("pending"),
    // The name the template was approved under in Meta WhatsApp Manager. The WhatsApp API
    // sends only named, approved templates; the LMS fills {{1}}, {{2}}… from this body's
    // variables in order.
    providerTemplateName: z
      .string()
      .trim()
      .regex(/^[a-z0-9_]{1,512}$/, "Use the exact Meta name: lower-case letters, digits and _.")
      .optional()
      .or(z.literal("")),
    active: z.boolean().default(true),
  })
  .superRefine((v, ctx) => {
    const unknown = unknownVariables(v.purpose, v.body, v.subject);
    if (unknown.length)
      ctx.addIssue({
        code: "custom",
        path: ["body"],
        message: `Unknown variable${unknown.length > 1 ? "s" : ""}: ${unknown.map((u) => `{{${u}}}`).join(", ")}. Allowed: ${ALLOWED_VARIABLES[v.purpose].map((a) => `{{${a}}}`).join(" ")}`,
      });
    if (v.channel === "email" && !v.subject)
      ctx.addIssue({ code: "custom", path: ["subject"], message: "Emails need a subject." });
  });
export type TemplateInput = z.output<typeof templateSchema>;

export async function listTemplates(actor: Actor) {
  if (!actor.isStaff) throw new NotFoundError();
  return withSystem((tx) =>
    tx
      .selectFrom("message_templates as t")
      .leftJoin("users as u", "u.id", "t.updated_by")
      .select([
        "t.id",
        "t.purpose",
        "t.channel",
        "t.name",
        "t.subject",
        "t.body",
        "t.approval_status",
        "t.provider_template_name",
        "t.active",
        "t.updated_at",
        "u.full_name as updated_by",
      ])
      .orderBy("t.purpose")
      .orderBy("t.channel")
      .orderBy("t.name")
      .execute(),
  );
}

function normalise(v: TemplateInput) {
  return {
    purpose: v.purpose,
    channel: v.channel,
    name: v.name,
    subject: v.channel === "email" ? v.subject || null : null,
    body: v.body,
    approval_status: v.channel === "whatsapp" ? v.approvalStatus : ("not_required" as const),
    provider_template_name: v.channel === "whatsapp" ? v.providerTemplateName || null : null,
    active: v.active,
  };
}

export async function createTemplate(actor: Actor, input: TemplateInput, requestId: string) {
  requireRole(actor, "admin");
  return withSystem(async (tx) => {
    const dup = await tx
      .selectFrom("message_templates")
      .select("id")
      .where("purpose", "=", input.purpose)
      .where("channel", "=", input.channel)
      .where("name", "=", input.name)
      .executeTakeFirst();
    if (dup)
      throw new ValidationError({
        name: ["A template with this name already exists for this use and channel."],
      });
    const row = await tx
      .insertInto("message_templates")
      .values({ ...normalise(input), updated_by: actor.id })
      .returning("id")
      .executeTakeFirstOrThrow();
    await audit(tx, {
      actor,
      action: "template.create",
      entityType: "message_template",
      entityId: row.id,
      after: input,
      requestId,
    });
    return row;
  });
}

export async function updateTemplate(
  actor: Actor,
  id: string,
  input: TemplateInput,
  requestId: string,
) {
  requireRole(actor, "admin");
  await withSystem(async (tx) => {
    const before = await tx
      .selectFrom("message_templates")
      .selectAll()
      .where("id", "=", id)
      .executeTakeFirst();
    if (!before) throw new NotFoundError("Template not found.");
    await tx
      .updateTable("message_templates")
      .set({
        ...normalise({
          ...input,
          purpose: before.purpose as TemplateInput["purpose"],
          channel: before.channel,
        }),
        updated_by: actor.id,
      })
      .where("id", "=", id)
      .execute();
    await audit(tx, {
      actor,
      action: "template.update",
      entityType: "message_template",
      entityId: id,
      before,
      after: input,
      requestId,
    });
  });
}

/** Preview with sample values; unknown variables are reported, never silently dropped. */
export function previewTemplate(
  purpose: (typeof TEMPLATE_PURPOSES)[number],
  body: string,
  subject?: string,
) {
  return {
    subject: subject ? render(subject, SAMPLE_VARIABLES) : null,
    body: render(body, SAMPLE_VARIABLES),
    unknown: unknownVariables(purpose, body, subject),
    allowed: ALLOWED_VARIABLES[purpose],
  };
}
