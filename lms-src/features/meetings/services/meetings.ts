import "server-only";
import { randomUUID } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import { scopedLead } from "@lms/features/leads/services/leads";
import { leadScope, inLeadScope } from "@lms/features/leads/services/scope";
import { renderTemplate } from "@lms/features/messaging/services/templates";
import { whatsappUrl } from "@lms/features/sharing/domain/rules";
import { audit } from "@lms/lib/server/audit";
import { hasRole, scopeOf, type Actor } from "@lms/lib/server/auth";
import { encryptSecret, signState, verifyState } from "@lms/lib/server/crypto";
import { jsonb, withSystem, type Tx } from "@lms/lib/server/db";
import { googleConfigured } from "@lms/lib/server/integrations/status";
import { kickOutbox } from "@lms/lib/server/outbox/kick";
import { enqueueMessage } from "@lms/lib/server/outbox/outbox";
import {
  ForbiddenError,
  NotFoundError,
  RuleViolationError,
  ValidationError,
} from "@lms/lib/shared/errors";
import {
  accessTokenFor,
  authorizationUrl,
  createSpace,
  exchangeCode,
  type Fetcher,
} from "./google";

/**
 * R5 · Google Meet calls with a prospect (F10). Start a call from the lead, invite the
 * prospect (email through the outbox, WhatsApp as a click-to-chat link), fetch the
 * transcript when Google has it, and write the minutes. Action points become tasks.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TRANSCRIPT_WINDOW_MS = 24 * 3_600_000;

function requireSales(actor: Actor) {
  if (!hasRole(actor, "sales_executive", "sales_manager", "admin")) throw new NotFoundError();
}

// ───────────────────────────── Google account connection ─────────────────────────────

export async function googleConnection(userId: string) {
  const row = await withSystem((tx) =>
    tx
      .selectFrom("integration_connections")
      .select(["status", "last_error", "created_at"])
      .where("user_id", "=", userId)
      .where("provider", "=", "google")
      .executeTakeFirst(),
  );
  return {
    configured: googleConfigured(),
    status: (row?.status ?? "none") as "none" | "connected" | "error" | "revoked",
    connectedAt: row ? new Date(row.created_at).toISOString() : null,
    lastError: row?.last_error ?? null,
  };
}

/** The Google consent URL. `state` binds the callback to this user for 10 minutes. */
export function googleConnectUrl(actor: Actor): string {
  requireSales(actor);
  return authorizationUrl(signState(JSON.stringify({ u: actor.id, n: randomUUID() }), 600));
}

export async function completeGoogleConnect(
  actor: Actor,
  code: string,
  state: string,
  requestId: string,
  fetcher: Fetcher = fetch,
) {
  requireSales(actor);
  const payload = verifyState(state);
  const parsed = payload ? (JSON.parse(payload) as { u?: string }) : null;
  if (!parsed || parsed.u !== actor.id) {
    throw new RuleViolationError("GOOGLE_STATE", "The Google sign-in expired. Try again.");
  }
  const tokens = await exchangeCode(code, fetcher);
  if (!tokens.refreshToken) {
    throw new RuleViolationError(
      "GOOGLE_NO_REFRESH",
      "Google did not grant offline access. Remove Altus LMS from your Google account's third-party access and connect again.",
    );
  }
  const enc = encryptSecret(tokens.refreshToken);
  await withSystem(async (tx) => {
    await tx
      .insertInto("integration_connections")
      .values({
        user_id: actor.id,
        provider: "google",
        scopes: tokens.scopes,
        refresh_token_enc: enc,
        status: "connected",
      })
      .onConflict((oc) =>
        oc.columns(["user_id", "provider"]).doUpdateSet({
          scopes: tokens.scopes,
          refresh_token_enc: enc,
          status: "connected",
          last_error: null,
        }),
      )
      .execute();
    await audit(tx, {
      actor,
      action: "google.connect",
      entityType: "user",
      entityId: actor.id,
      after: { scopes: tokens.scopes },
      requestId,
    });
  });
}

export async function disconnectGoogle(actor: Actor, requestId: string) {
  await withSystem(async (tx) => {
    await tx
      .deleteFrom("integration_connections")
      .where("user_id", "=", actor.id)
      .where("provider", "=", "google")
      .execute();
    await audit(tx, {
      actor,
      action: "google.disconnect",
      entityType: "user",
      entityId: actor.id,
      requestId,
    });
  });
  return { ok: true };
}

// ───────────────────────────── Start a call ─────────────────────────────

export async function startMeeting(
  actor: Actor,
  leadId: string,
  requestId: string,
  fetcher: Fetcher = fetch,
) {
  requireSales(actor);
  if (!googleConfigured()) {
    throw new RuleViolationError(
      "GOOGLE_NOT_CONFIGURED",
      "Google Meet is not configured. An Admin needs to set up the Google Cloud OAuth client.",
    );
  }
  const result = await withSystem(async (tx) => {
    const { lead } = await scopedLead(tx, actor, leadId, true);
    if (lead.contact_status !== "active" || lead.consent_status === "withdrawn") {
      throw new RuleViolationError("PROSPECT_BLOCKED", "This person asked not to be contacted.");
    }
    const token = await accessTokenFor(tx, actor.id, fetcher);
    if (!token) {
      throw new RuleViolationError(
        "GOOGLE_NOT_CONNECTED",
        "Connect your Google account in My profile to start video calls.",
      );
    }
    const space = await createSpace(token, fetcher);
    const now = new Date();
    const meeting = await tx
      .insertInto("meetings")
      .values({
        lead_id: lead.id,
        organizer_id: actor.id,
        provider_space_name: space.spaceName,
        join_url: space.joinUrl,
        scheduled_for: now,
        attendees: jsonb([{ name: lead.full_name, email: lead.email, mobile: lead.mobile_e164 }]),
        transcript_status: "pending",
        transcript_poll_until: new Date(now.getTime() + TRANSCRIPT_WINDOW_MS),
      })
      .returning("id")
      .executeTakeFirstOrThrow();
    const vars = {
      prospect: lead.full_name.split(" ")[0] ?? lead.full_name,
      owner: actor.name,
      meet_link: space.joinUrl,
    };
    let emailQueued = false;
    if (lead.email) {
      const mail = await renderTemplate(tx, "meet_invite", "email", vars);
      emailQueued = Boolean(
        await enqueueMessage(tx, {
          channel: "email",
          to: lead.email,
          ...(mail.subject ? { subject: mail.subject } : {}),
          body: mail.body,
          templateId: mail.templateId,
          relatedType: "lead",
          relatedId: lead.id,
          createdBy: actor.id,
          idempotencyKey: `meet_invite:${meeting.id}`,
        }),
      );
    }
    const wa = await renderTemplate(tx, "meet_invite", "whatsapp", vars);
    await tx
      .insertInto("lead_activities")
      .values({
        lead_id: lead.id,
        kind: "meeting",
        actor_id: actor.id,
        summary: `${actor.name} started a Google Meet call${emailQueued ? " · invite emailed" : ""}`,
        payload: jsonb({ meetingId: meeting.id }),
      })
      .execute();
    await audit(tx, {
      actor,
      action: "meeting.start",
      entityType: "meeting",
      entityId: meeting.id,
      after: { leadId: lead.id },
      requestId,
    });
    return {
      meetingId: meeting.id,
      joinUrl: space.joinUrl,
      whatsappUrl: whatsappUrl(lead.mobile_e164, wa.body),
      emailQueued,
    };
  });
  if (result.emailQueued) kickOutbox();
  return result;
}

// ───────────────────────────── Lead screen ─────────────────────────────

export type ActionPoint = { title: string; dueAt: string; taskId?: string };

export async function leadMeetings(actor: Actor, leadId: string) {
  return withSystem(async (tx) => {
    const { lead } = await scopedLead(tx, actor, leadId);
    const rows = await sql<{
      id: string;
      organizer_id: string;
      organizer: string;
      join_url: string | null;
      scheduled_for: Date;
      duration_seconds: number | null;
      status: string;
      transcript_status: string;
      summary: string | null;
      action_points: ActionPoint[];
    }>`
      select m.id, m.organizer_id, u.full_name as organizer, m.join_url, m.scheduled_for,
        m.duration_seconds, m.status, m.transcript_status, m.summary, m.action_points
      from lms.meetings m join lms.users u on u.id = m.organizer_id
      where m.lead_id = ${lead.id} order by m.scheduled_for desc limit 20`.execute(tx);
    const transcriptScope = scopeOf(actor, "meet_transcripts");
    return rows.rows.map((m) => ({
      id: m.id,
      organizer: m.organizer,
      joinUrl: m.join_url,
      at: new Date(m.scheduled_for).toISOString(),
      durationMinutes: m.duration_seconds ? Math.round(m.duration_seconds / 60) : null,
      status: m.status,
      transcriptStatus: m.transcript_status,
      summary: m.summary,
      actionPoints: m.action_points ?? [],
      canViewTranscript:
        m.transcript_status === "saved" &&
        (transcriptScope === "full" ||
          transcriptScope === "team" ||
          (transcriptScope === "owned" &&
            (m.organizer_id === actor.id || lead.owner_id === actor.id))),
      canWriteMinutes:
        m.organizer_id === actor.id || lead.owner_id === actor.id || hasRole(actor, "admin"),
    }));
  });
}
export type LeadMeeting = Awaited<ReturnType<typeof leadMeetings>>[number];

async function scopedMeeting(tx: Tx, actor: Actor, id: string) {
  if (!UUID.test(id)) throw new NotFoundError();
  const scope = await leadScope(tx, actor);
  if (!scope) throw new NotFoundError();
  const r = await sql<{
    id: string;
    lead_id: string;
    lead_name: string;
    owner_id: string;
    organizer_id: string;
    action_points: ActionPoint[];
  }>`
    select m.id, m.lead_id, l.full_name as lead_name, l.owner_id, m.organizer_id, m.action_points
    from lms.meetings m join lms.leads l on l.id = m.lead_id
    where m.id = ${id} and ${inLeadScope(scope, "l")} for update of m`.execute(tx);
  const m = r.rows[0];
  if (!m) throw new NotFoundError("Meeting not found.");
  return m;
}

/** F10.08: transcripts are private. Scope-checked and every view is audited. */
export async function getTranscript(actor: Actor, meetingId: string, requestId: string) {
  const scope = scopeOf(actor, "meet_transcripts");
  if (scope === "none") throw new ForbiddenError();
  return withSystem(async (tx) => {
    const m = await scopedMeeting(tx, actor, meetingId);
    if (scope === "owned" && m.organizer_id !== actor.id && m.owner_id !== actor.id) {
      throw new ForbiddenError();
    }
    const t = await tx
      .selectFrom("meeting_transcripts")
      .select(["text", "fetched_at"])
      .where("meeting_id", "=", m.id)
      .executeTakeFirst();
    if (!t) throw new NotFoundError("No transcript for this call.");
    await audit(tx, {
      actor,
      action: "meeting.transcript_view",
      entityType: "meeting",
      entityId: m.id,
      requestId,
    });
    return { text: t.text, fetchedAt: new Date(t.fetched_at).toISOString() };
  });
}

export const minutesSchema = z.object({
  summary: z.string().trim().min(5, "Write a short summary.").max(10_000),
  actionPoints: z
    .array(
      z.object({
        title: z.string().trim().min(3, "Describe the action.").max(200),
        dueAt: z.iso.datetime({ offset: true, message: "Choose a due date." }),
        taskId: z.uuid().optional(),
      }),
    )
    .max(20)
    .default([]),
});
export type MinutesInput = z.output<typeof minutesSchema>;

/** F10.09: save the minutes. New action points become tasks for the lead's owner. */
export async function saveMinutes(
  actor: Actor,
  meetingId: string,
  input: MinutesInput,
  requestId: string,
) {
  requireSales(actor);
  return withSystem(async (tx) => {
    const m = await scopedMeeting(tx, actor, meetingId);
    if (m.organizer_id !== actor.id && m.owner_id !== actor.id && !hasRole(actor, "admin")) {
      throw new ForbiddenError("Only the organiser or the lead's owner can write the minutes.");
    }
    const known = new Set((m.action_points ?? []).map((p) => p.taskId).filter(Boolean));
    const points: ActionPoint[] = [];
    for (const [i, p] of input.actionPoints.entries()) {
      if (p.taskId) {
        if (!known.has(p.taskId))
          throw new ValidationError({ [`actionPoints.${i}`]: ["Unknown action point."] });
        points.push({ title: p.title, dueAt: p.dueAt, taskId: p.taskId });
        continue;
      }
      const task = await tx
        .insertInto("tasks")
        .values({
          kind: "action_point",
          title: p.title,
          details: `From the call with ${m.lead_name}.`,
          lead_id: m.lead_id,
          owner_id: m.owner_id,
          due_at: new Date(p.dueAt),
          source_type: "meeting",
          created_by: actor.id,
        })
        .returning("id")
        .executeTakeFirstOrThrow();
      points.push({ title: p.title, dueAt: p.dueAt, taskId: task.id });
    }
    await tx
      .updateTable("meetings")
      .set({
        summary: input.summary,
        summary_drafted_by: "user",
        action_points: jsonb(points),
        status: "done",
      })
      .where("id", "=", m.id)
      .execute();
    await tx
      .insertInto("lead_activities")
      .values({
        lead_id: m.lead_id,
        kind: "meeting",
        actor_id: actor.id,
        summary: `${actor.name} wrote the call minutes${points.length ? ` · ${points.length} action point${points.length === 1 ? "" : "s"}` : ""}`,
        payload: jsonb({ meetingId: m.id }),
      })
      .execute();
    await audit(tx, {
      actor,
      action: "meeting.minutes",
      entityType: "meeting",
      entityId: m.id,
      after: { actionPoints: points.length },
      requestId,
    });
    return { ok: true, actionPoints: points };
  });
}
