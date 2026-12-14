import "server-only";
import type { Tx } from "@lms/lib/server/db";
import { RuleViolationError } from "@lms/lib/shared/errors";
import { positionalParams, render, type TemplatePurpose } from "../domain/render";

export type RenderedMessage = {
  templateId: string;
  subject: string | null;
  body: string;
  /** Set when the template is registered with the WhatsApp provider (API sends). */
  providerTemplate: { name: string; params: string[] } | null;
};

/**
 * Pick the active template for a purpose and channel and render it. `templateId` prefers
 * one specific template (a nurture step's chosen copy) while it is still active.
 *
 * Z6 rule 2: an unapproved WhatsApp template can't be used for a business-started
 * message (an automated API send). Click-to-chat (wa.me) is user-started, so the
 * Ambassador may use the text with `requireApproval: false`.
 */
export async function renderTemplate(
  tx: Tx,
  purpose: TemplatePurpose,
  channel: "email" | "whatsapp" | "in_app",
  vars: Record<string, string | undefined>,
  opts: { requireApproval?: boolean; templateId?: string | null } = {},
): Promise<RenderedMessage> {
  const rows = await tx
    .selectFrom("message_templates")
    .select(["id", "subject", "body", "approval_status", "provider_template_name", "updated_at"])
    .where("purpose", "=", purpose)
    .where("channel", "=", channel)
    .where("active", "=", true)
    .orderBy("updated_at", "desc")
    .execute();
  const usable = rows.filter(
    (r) =>
      !opts.requireApproval ||
      r.approval_status === "approved" ||
      r.approval_status === "not_required",
  );
  const template = usable.find((r) => r.id === opts.templateId) ?? usable[0];
  if (!template) {
    throw new RuleViolationError(
      "TEMPLATE_MISSING",
      opts.requireApproval && rows.length > 0
        ? `The ${channel} template for "${purpose}" is not approved yet.`
        : `No active ${channel} template for "${purpose}". An Admin can add one in Message templates.`,
    );
  }
  return {
    templateId: template.id,
    subject: template.subject ? render(template.subject, vars) : null,
    body: render(template.body, vars),
    providerTemplate: template.provider_template_name
      ? { name: template.provider_template_name, params: positionalParams(template.body, vars) }
      : null,
  };
}
