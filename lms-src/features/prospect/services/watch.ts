import "server-only";
import { createHash } from "node:crypto";
import { sql } from "kysely";
import { z } from "zod";
import { getEnv } from "@lms/config/env";
import { computeWatchUpdate } from "@lms/features/learning/domain/watch";
import { playbackUrl, thumbnailUrl } from "@lms/features/media/services/media";
import { jsonb, withSystem, type Tx } from "@lms/lib/server/db";
import { notify } from "@lms/lib/server/notify";
import { readCalendar, readSettings } from "@lms/lib/server/settings";
import { followUpDueAt } from "@lms/lib/shared/dates";
import { NotFoundError, RuleViolationError, ValidationError } from "@lms/lib/shared/errors";
import { deviceSummary, isPreviewBot } from "../domain/device";
import {
  evaluateFeedback,
  type Answers,
  type FormQuestion,
  type QuestionTarget,
  type QuestionType,
  type Temperature,
} from "../domain/feedback";

/**
 * C1 · the prospect's watch page and its token endpoints (F7). No login: the 22-character
 * token is the key. View models carry no internal ids, no other prospect's data and no
 * prices. The IP address is only ever stored as a salted hash (AMB-26).
 */

const TOKEN = /^[A-Za-z0-9]{22}$/;
/** Prospects may use the player's own speed control; credit grows at most this fast. */
const PROSPECT_MAX_RATE = 2;

export type ClientInfo = { userAgent: string | null; ip: string | null };

type LinkRow = {
  id: string;
  token: string;
  lead_id: string;
  demo_video_id: string;
  share_batch_id: string | null;
  expires_at: Date;
  revoked_at: Date | null;
  first_opened_at: Date | null;
  furthest_second: number;
  watch_percent: number;
  last_seq: number;
  last_accepted_at: Date | null;
  lead_name: string;
  owner_id: string;
  owner_name: string;
  introducer_id: string | null;
  consent_status: "granted" | "withdrawn" | "unknown";
  sender_id: string | null;
  sender_name: string | null;
  code: string;
  title: string;
  description: string;
  feedback_form_id: string | null;
  provider: "supabase_storage" | "external_url" | null;
  provider_ref: string | null;
  duration_seconds: number | null;
  thumbnail_path: string | null;
};

async function loadLink(tx: Tx, token: string, lock = false): Promise<LinkRow | null> {
  if (!TOKEN.test(token)) return null;
  const r = await sql<LinkRow>`
    select t.id, t.token, t.lead_id, t.demo_video_id, t.share_batch_id, t.expires_at, t.revoked_at,
      t.first_opened_at, t.furthest_second, t.watch_percent, t.last_seq, t.last_accepted_at,
      l.full_name as lead_name, l.owner_id, o.full_name as owner_name, l.introducer_id, l.consent_status,
      b.sender_id, s.full_name as sender_name,
      d.code, d.title, d.description, d.feedback_form_id,
      m.provider, m.provider_ref, m.duration_seconds, m.thumbnail_path
    from lms.tracked_links t
    join lms.leads l on l.id = t.lead_id
    join lms.users o on o.id = l.owner_id
    join lms.demo_videos d on d.id = t.demo_video_id
    left join lms.media_assets m on m.id = d.media_asset_id
    left join lms.share_batches b on b.id = t.share_batch_id
    left join lms.users s on s.id = b.sender_id
    where t.token = ${token}
    ${lock ? sql`for update of t` : sql``}`.execute(tx);
  return r.rows[0] ?? null;
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

function ipHash(ip: string | null): string | null {
  if (!ip) return null;
  return createHash("sha256").update(`${getEnv().IP_HASH_SALT}:${ip}`).digest("hex").slice(0, 32);
}

const isExpired = (l: Pick<LinkRow, "expires_at" | "revoked_at">, now = new Date()) =>
  l.revoked_at !== null || new Date(l.expires_at).getTime() <= now.getTime();

async function loadForm(tx: Tx, formId: string | null) {
  if (!formId) return null;
  const form = await tx
    .selectFrom("feedback_forms")
    .select(["id", "name", "version", "show_on_end", "show_after_half", "show_before_start"])
    .where("id", "=", formId)
    .executeTakeFirst();
  if (!form) return null;
  const qs = await tx
    .selectFrom("feedback_questions")
    .select(["id", "type", "prompt", "options", "maps_to", "temperature_map", "required"])
    .where("form_id", "=", formId)
    .orderBy("position")
    .execute();
  const questions: FormQuestion[] = qs.map((q) => ({
    id: q.id,
    type: q.type as QuestionType,
    prompt: q.prompt,
    options: Array.isArray(q.options) ? (q.options as string[]) : [],
    mapsTo: q.maps_to as QuestionTarget,
    temperatureMap: (q.temperature_map ?? {}) as Record<string, Temperature>,
    required: q.required,
  }));
  return { ...form, questions };
}

export type WatchView =
  | {
      state: "ok";
      token: string;
      prospect: string;
      ambassador: string | null;
      owner: string;
      video: {
        code: string;
        title: string;
        description: string;
        durationSeconds: number;
        url: string;
        poster: string | null;
      };
      position: { index: number; total: number };
      others: {
        token: string;
        code: string;
        title: string;
        watchPercent: number;
        current: boolean;
      }[];
      progress: { furthestSecond: number; watchPercent: number };
      seqBase: number;
      form: {
        showOnEnd: boolean;
        showAfterHalf: boolean;
        showBeforeStart: boolean;
        questions: {
          id: string;
          type: QuestionType;
          prompt: string;
          options: string[];
          required: boolean;
        }[];
      } | null;
      feedbackGiven: boolean;
      stopped: boolean;
    }
  | {
      state: "expired";
      token: string;
      prospect: string;
      ambassador: string | null;
      renewRequested: boolean;
    };

/**
 * Resolves a token for the page and logs the open (F7.02). Preview bots get the page but
 * never count as an open. Unknown tokens are a plain 404.
 */
export async function openWatchPage(token: string, client: ClientInfo): Promise<WatchView> {
  const bot = isPreviewBot(client.userAgent);
  const now = new Date();
  const data = await withSystem(async (tx) => {
    const link = await loadLink(tx, token, !bot);
    if (!link) return null;
    const device = deviceSummary(client.userAgent);

    if (isExpired(link, now)) {
      if (!bot) {
        await tx
          .insertInto("link_events")
          .values({
            link_id: link.id,
            kind: "expired_view",
            device: jsonb(device),
            ip_hash: ipHash(client.ip),
          })
          .execute();
      }
      const renew = await tx
        .selectFrom("link_events")
        .select("id")
        .where("link_id", "=", link.id)
        .where("kind", "=", "renew_request")
        .where("at", ">", new Date(now.getTime() - 86_400_000))
        .executeTakeFirst();
      return { link, expired: true as const, renewRequested: Boolean(renew) };
    }

    if (!bot) {
      await tx
        .insertInto("link_events")
        .values({
          link_id: link.id,
          kind: "open",
          device: jsonb(device),
          ip_hash: ipHash(client.ip),
        })
        .execute();
      await tx
        .updateTable("tracked_links")
        .set((eb) => ({
          open_count: eb("open_count", "+", 1),
          first_opened_at: eb.fn.coalesce("first_opened_at", eb.val(now)),
        }))
        .where("id", "=", link.id)
        .execute();
      if (!link.first_opened_at) {
        const where = `${device.browser} on ${device.os}${device.mobile ? " (phone)" : ""}`;
        await tx
          .insertInto("lead_activities")
          .values({
            lead_id: link.lead_id,
            kind: "open",
            summary: `Opened ${link.code} ${link.title} · ${where}`.slice(0, 500),
            payload: jsonb({ code: link.code, device }),
          })
          .execute();
        const href = `/leads/${link.lead_id}`;
        if (link.sender_id) {
          await notify(tx, {
            userId: link.sender_id,
            kind: "share_opened",
            title: `${link.lead_name} opened ${link.code}`,
            body: link.title,
            href: "/shares",
            dedupeKey: `open:${link.id}:sender`,
          });
        }
        if (link.owner_id !== link.sender_id) {
          await notify(tx, {
            userId: link.owner_id,
            kind: "share_opened",
            title: `${link.lead_name} opened ${link.code}`,
            body: link.title,
            href,
            dedupeKey: `open:${link.id}:owner`,
          });
        }
      }
    }

    const siblings = await sql<{
      token: string;
      code: string;
      title: string;
      watch_percent: number;
    }>`
      select t.token, d.code, d.title, t.watch_percent
      from lms.tracked_links t join lms.demo_videos d on d.id = t.demo_video_id
      where ${link.share_batch_id ? sql`t.share_batch_id = ${link.share_batch_id}` : sql`t.id = ${link.id}`}
        and t.revoked_at is null and t.expires_at > now()
      order by d.code`.execute(tx);
    const form = await loadForm(tx, link.feedback_form_id);
    const given = await tx
      .selectFrom("feedback_responses")
      .select("id")
      .where("link_id", "=", link.id)
      .executeTakeFirst();
    return {
      link,
      expired: false as const,
      siblings: siblings.rows,
      form,
      feedbackGiven: Boolean(given),
    };
  });
  if (!data) throw new NotFoundError("This link isn't valid.");
  const { link } = data;
  if (data.expired) {
    return {
      state: "expired",
      token,
      prospect: firstName(link.lead_name),
      ambassador: link.sender_name,
      renewRequested: data.renewRequested,
    };
  }
  if (!link.provider || !link.provider_ref || !link.duration_seconds) {
    throw new NotFoundError("This video isn't available.");
  }
  const [url, poster] = await Promise.all([
    playbackUrl({
      provider: link.provider,
      provider_ref: link.provider_ref,
      duration_seconds: link.duration_seconds,
    }),
    thumbnailUrl(link.thumbnail_path),
  ]);
  if (!url) throw new NotFoundError("This video isn't available.");
  const index = data.siblings.findIndex((s) => s.token === token);
  return {
    state: "ok",
    token,
    prospect: firstName(link.lead_name),
    ambassador: link.sender_name,
    owner: firstName(link.owner_name),
    video: {
      code: link.code,
      title: link.title,
      description: link.description,
      durationSeconds: link.duration_seconds,
      url,
      poster,
    },
    position: { index: Math.max(0, index) + 1, total: Math.max(1, data.siblings.length) },
    others: data.siblings.map((s) => ({
      token: s.token,
      code: s.code,
      title: s.title,
      watchPercent: s.watch_percent,
      current: s.token === token,
    })),
    progress: { furthestSecond: link.furthest_second, watchPercent: link.watch_percent },
    seqBase: link.last_seq,
    form: data.form
      ? {
          showOnEnd: data.form.show_on_end,
          showAfterHalf: data.form.show_after_half,
          showBeforeStart: data.form.show_before_start,
          questions: data.form.questions.map((q) => ({
            id: q.id,
            type: q.type,
            prompt: q.prompt,
            options: q.options,
            required: q.required,
          })),
        }
      : null,
    feedbackGiven: data.feedbackGiven,
    stopped: link.consent_status === "withdrawn",
  };
}

export const prospectHeartbeatSchema = z.object({
  seq: z.number().int().min(1).max(2_000_000_000),
  position: z.number().min(0).max(86_400),
  furthest: z.number().min(0).max(86_400),
});

/**
 * F7.06: progress every 10 s, with the same anti-cheat rule as the Ambassador player. The
 * timeline gets one "Watched DV-001 to 88%" entry per viewing, updated in place.
 */
export async function prospectHeartbeat(
  token: string,
  beat: z.output<typeof prospectHeartbeatSchema>,
) {
  return withSystem(async (tx) => {
    const link = await loadLink(tx, token, true);
    if (!link) throw new NotFoundError();
    if (isExpired(link)) throw new RuleViolationError("LINK_EXPIRED", "This link has expired.");
    if (!link.duration_seconds) throw new NotFoundError();
    const now = new Date();
    const r = computeWatchUpdate(
      {
        furthestSecond: link.furthest_second,
        lastPosition: link.furthest_second,
        watchPercent: link.watch_percent,
        lastSeq: link.last_seq,
        lastAcceptedAt: link.last_accepted_at,
        watchedOn: null,
      },
      beat,
      now,
      { durationSeconds: link.duration_seconds, maxRate: PROSPECT_MAX_RATE, thresholdPercent: 90 },
    );
    if (!r.accepted) return { accepted: false, watchPercent: link.watch_percent };
    await tx
      .updateTable("tracked_links")
      .set({
        furthest_second: r.state.furthestSecond,
        watch_percent: r.state.watchPercent,
        last_seq: r.state.lastSeq,
        last_accepted_at: now,
      })
      .where("id", "=", link.id)
      .execute();
    if (r.state.watchPercent > link.watch_percent) {
      const summary = `Watched ${link.code} to ${r.state.watchPercent}%`;
      // One timeline entry per viewing: update the last one if it is recent.
      const recent = await sql<{ id: string }>`
        select id from lms.lead_activities
        where lead_id = ${link.lead_id} and kind = 'watch' and payload->>'linkId' = ${link.id}
          and occurred_at > now() - interval '30 minutes'
        order by occurred_at desc limit 1`.execute(tx);
      const payload = jsonb({ linkId: link.id, code: link.code, percent: r.state.watchPercent });
      if (recent.rows[0]) {
        await tx
          .updateTable("lead_activities")
          .set({ summary, payload, occurred_at: now })
          .where("id", "=", recent.rows[0].id)
          .execute();
      } else {
        await tx
          .insertInto("lead_activities")
          .values({ lead_id: link.lead_id, kind: "watch", summary, payload })
          .execute();
      }
    }
    return { accepted: true, watchPercent: r.state.watchPercent };
  });
}

export const feedbackBodySchema = z.object({
  answers: z.record(
    z.string().max(64),
    z.union([
      z.string().max(1000),
      z.array(z.string().max(200)).max(20),
      z.number().min(0).max(10),
      z.boolean(),
    ]),
  ),
});

/**
 * F7.08–F7.12: save the answers with a snapshot of the form, update the lead, and on a
 * call request (or a "hot" answer with a call) create the priority task for the owner.
 */
export async function submitFeedback(token: string, answers: Answers) {
  return withSystem(async (tx) => {
    const link = await loadLink(tx, token, true);
    if (!link) throw new NotFoundError();
    if (isExpired(link)) throw new RuleViolationError("LINK_EXPIRED", "This link has expired.");
    const form = await loadForm(tx, link.feedback_form_id);
    if (!form) throw new NotFoundError("There is no feedback form for this video.");
    const result = evaluateFeedback(form.questions, answers);
    if (!result.ok) {
      const fields: Record<string, string[]> = {};
      for (const [k, v] of Object.entries(result.errors)) fields[k] = [v];
      throw new ValidationError(fields, "Some answers need attention.");
    }
    const o = result.outcome;
    const settings = await readSettings(tx);
    const now = new Date();

    const response = await tx
      .insertInto("feedback_responses")
      .values({
        link_id: link.id,
        lead_id: link.lead_id,
        demo_video_id: link.demo_video_id,
        form_id: form.id,
        form_snapshot: jsonb({ name: form.name, version: form.version, questions: form.questions }),
        answers: jsonb(result.clean),
        temperature: o.temperature,
        requested_call: o.requestedCall,
      })
      .returning("id")
      .executeTakeFirstOrThrow();

    await sql`
      update lms.leads set
        temperature = coalesce(${o.temperature}::lms.temperature, temperature),
        feedback_score = coalesce(${o.feedbackScore}::smallint, feedback_score),
        needs = (select coalesce(array_agg(distinct n), '{}') from unnest(needs || ${o.needs}::text[]) n),
        team_size = coalesce(${o.teamSize}, team_size),
        best_time_to_call = coalesce(${o.bestTimeToCall}, best_time_to_call)
      where id = ${link.lead_id}`.execute(tx);

    const label = o.temperature ? ` (${o.temperature})` : "";
    await tx
      .insertInto("lead_activities")
      .values({
        lead_id: link.lead_id,
        kind: "feedback",
        summary:
          `Feedback on ${link.code}${label}${o.requestedCall ? " · asked for a call" : ""}`.slice(
            0,
            500,
          ),
        payload: jsonb({ responseId: response.id, code: link.code, answers: o.readable }),
      })
      .execute();
    if (o.note) {
      await tx
        .insertInto("lead_activities")
        .values({
          lead_id: link.lead_id,
          kind: "note",
          summary: `${firstName(link.lead_name)} wrote: ${o.note}`.slice(0, 500),
          payload: jsonb({ source: "feedback", responseId: response.id }),
        })
        .execute();
    }
    await tx
      .insertInto("link_events")
      .values({ link_id: link.id, kind: "feedback", detail: jsonb({ responseId: response.id }) })
      .execute();

    let callDueAt: Date | null = null;
    if (o.requestedCall) {
      const open = await tx
        .selectFrom("tasks")
        .select(["id", "due_at"])
        .where("lead_id", "=", link.lead_id)
        .where("kind", "=", "priority_call")
        .where("status", "in", ["open", "in_progress"])
        .executeTakeFirst();
      if (open) {
        callDueAt = new Date(open.due_at);
      } else {
        const calendar = await readCalendar(tx, settings);
        callDueAt = followUpDueAt(now, calendar, {
          dueHour: settings["followups.due_hour"],
          callRequested: true,
          callWithinHours: settings["followups.call_requested_hours"],
        });
        const title = `Call ${link.lead_name}: asked for a call after ${link.code}`;
        const task = await tx
          .insertInto("tasks")
          .values({
            kind: "priority_call",
            title: title.slice(0, 200),
            details: o.bestTimeToCall ? `Best time to call: ${o.bestTimeToCall}` : null,
            lead_id: link.lead_id,
            ambassador_id: link.introducer_id,
            owner_id: link.owner_id,
            priority: "high",
            due_at: callDueAt,
            source_type: "feedback",
            source_id: response.id,
          })
          .returning("id")
          .executeTakeFirstOrThrow();
        await tx
          .insertInto("task_checklist_items")
          .values({ task_id: task.id, key: "call_prospect" })
          .execute();
        await tx
          .insertInto("lead_activities")
          .values({
            lead_id: link.lead_id,
            kind: "task_created",
            summary: `Priority call within ${settings["followups.call_requested_hours"]} h`,
            payload: jsonb({ taskId: task.id }),
          })
          .execute();
      }
      await notify(tx, {
        userId: link.owner_id,
        kind: "call_requested",
        title: `${link.lead_name} asked for a call`,
        body: `After watching ${link.code}. Call within ${settings["followups.call_requested_hours"]} hours.`,
        href: `/leads/${link.lead_id}`,
        dedupeKey: `call:${response.id}:owner`,
      });
    } else {
      await notify(tx, {
        userId: link.owner_id,
        kind: "feedback",
        title: `${link.lead_name} left feedback${label}`,
        body: `${link.code} ${link.title}`,
        href: `/leads/${link.lead_id}`,
        dedupeKey: `feedback:${response.id}:owner`,
      });
    }
    if (link.sender_id && link.sender_id !== link.owner_id) {
      await notify(tx, {
        userId: link.sender_id,
        kind: "feedback",
        title: `${link.lead_name} left feedback${label}`,
        body: o.requestedCall
          ? `They asked for a call. ${link.owner_name} will call them.`
          : link.title,
        href: "/shares",
        dedupeKey: `feedback:${response.id}:sender`,
      });
    }
    return {
      owner: firstName(link.owner_name),
      requestedCall: o.requestedCall,
      callWithinHours: settings["followups.call_requested_hours"],
    };
  });
}

/**
 * "Stop messages" (C1 rule 6, MC6): consent withdrawn, nurture stopped for good, future
 * sends blocked. Not "Not interested", which is a sales decision (AMB-09). Idempotent.
 */
export async function stopMessages(token: string) {
  await withSystem(async (tx) => {
    const link = await loadLink(tx, token, true);
    if (!link) throw new NotFoundError();
    if (link.consent_status === "withdrawn") return;
    const now = new Date();
    await tx
      .updateTable("leads")
      .set({ consent_status: "withdrawn", consent_withdrawn_at: now })
      .where("id", "=", link.lead_id)
      .execute();
    const stopped = await tx
      .updateTable("nurture_runs")
      .set({ status: "stopped", stop_reason: "opted_out", ended_at: now, next_send_at: null })
      .where("lead_id", "=", link.lead_id)
      .where("status", "in", ["running", "paused"])
      .executeTakeFirst();
    await tx.insertInto("link_events").values({ link_id: link.id, kind: "stop" }).execute();
    await tx
      .insertInto("lead_activities")
      .values({
        lead_id: link.lead_id,
        kind: "consent_withdrawn",
        summary: `${firstName(link.lead_name)} asked to stop messages${Number(stopped.numUpdatedRows) ? " · nurture stopped" : ""}`,
        payload: jsonb({ via: "watch_page", code: link.code }),
      })
      .execute();
    for (const userId of new Set(
      [link.owner_id, link.sender_id].filter((x): x is string => Boolean(x)),
    )) {
      await notify(tx, {
        userId,
        kind: "consent_withdrawn",
        title: `${link.lead_name} asked to stop messages`,
        body: "No more videos or messages will be sent to them.",
        href: userId === link.owner_id ? `/leads/${link.lead_id}` : "/shares",
        dedupeKey: `stop:${link.lead_id}:${userId}`,
      });
    }
  });
  return { ok: true };
}

/** "Ask for a new link" on an expired link: a task for the owner, a note to the sender. */
export async function requestNewLink(token: string) {
  await withSystem(async (tx) => {
    const link = await loadLink(tx, token, true);
    if (!link) throw new NotFoundError();
    if (!isExpired(link)) return;
    const since = new Date(Date.now() - 86_400_000);
    const recent = await tx
      .selectFrom("link_events")
      .select("id")
      .where("link_id", "=", link.id)
      .where("kind", "=", "renew_request")
      .where("at", ">", since)
      .executeTakeFirst();
    if (recent) return;
    await tx
      .insertInto("link_events")
      .values({ link_id: link.id, kind: "renew_request" })
      .execute();
    await tx
      .insertInto("lead_activities")
      .values({
        lead_id: link.lead_id,
        kind: "renew_request",
        summary: `${firstName(link.lead_name)} asked for a new link to ${link.code}`,
        payload: jsonb({ code: link.code }),
      })
      .execute();
    const settings = await readSettings(tx);
    const calendar = await readCalendar(tx, settings);
    const task = await tx
      .insertInto("tasks")
      .values({
        kind: "renew_link",
        title: `Send ${link.lead_name} a new link to ${link.code}`.slice(0, 200),
        lead_id: link.lead_id,
        ambassador_id: link.introducer_id,
        owner_id: link.owner_id,
        due_at: followUpDueAt(new Date(), calendar, {
          dueHour: settings["followups.due_hour"],
          callRequested: false,
          callWithinHours: settings["followups.call_requested_hours"],
        }),
        source_type: "tracked_link",
        source_id: link.id,
      })
      .onConflict((oc) => oc.doNothing())
      .returning("id")
      .executeTakeFirst();
    if (task) {
      await tx
        .insertInto("task_checklist_items")
        .values({ task_id: task.id, key: "call_prospect" })
        .execute();
    }
    for (const userId of new Set(
      [link.owner_id, link.sender_id].filter((x): x is string => Boolean(x)),
    )) {
      await notify(tx, {
        userId,
        kind: "renew_request",
        title: `${link.lead_name} asked for a new link`,
        body: `${link.code} ${link.title} had expired.`,
        href: userId === link.owner_id ? `/leads/${link.lead_id}` : "/demos",
        dedupeKey: `renew:${link.id}:${userId}:${new Date().toISOString().slice(0, 10)}`,
      });
    }
  });
  return { ok: true };
}
