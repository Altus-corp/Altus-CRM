import "server-only";
import { withSystem } from "@lms/lib/server/db";
import { googleConfigured } from "@lms/lib/server/integrations/status";
import { notify } from "@lms/lib/server/notify";
import { accessTokenFor, fetchTranscript, type Fetcher } from "./google";

export type TranscriptPollResult = { saved: number; waiting: number; unavailable: number };

const RECHECK_MS = 9 * 60_000;

/**
 * F10.06 `meetings.transcripts` (every 10 minutes). For calls still waiting, ask Google for
 * the conference transcript; after 24 hours without one the call is marked "unavailable"
 * (transcription was off, nobody joined, or the organiser disconnected Google).
 */
export async function pollTranscripts(
  now: Date,
  fetcher: Fetcher = fetch,
): Promise<TranscriptPollResult> {
  const result: TranscriptPollResult = { saved: 0, waiting: 0, unavailable: 0 };
  const due = await withSystem((tx) =>
    tx
      .selectFrom("meetings")
      .select(["id"])
      .where("transcript_status", "=", "pending")
      .where((eb) =>
        eb.or([
          eb("transcript_checked_at", "is", null),
          eb("transcript_checked_at", "<", new Date(now.getTime() - RECHECK_MS)),
        ]),
      )
      .orderBy("scheduled_for")
      .limit(50)
      .execute(),
  );
  for (const { id } of due) {
    const outcome = await withSystem(async (tx) => {
      const m = await tx
        .selectFrom("meetings as m")
        .innerJoin("leads as l", "l.id", "m.lead_id")
        .select([
          "m.id",
          "m.organizer_id",
          "m.provider_space_name",
          "m.transcript_poll_until",
          "m.status",
          "l.full_name as lead_name",
          "l.id as lead_id",
        ])
        .where("m.id", "=", id)
        .where("m.transcript_status", "=", "pending")
        .forUpdate("m")
        .skipLocked()
        .executeTakeFirst();
      if (!m) return null;
      const giveUp = async () => {
        await tx
          .updateTable("meetings")
          .set({ transcript_status: "unavailable", transcript_checked_at: now })
          .where("id", "=", m.id)
          .execute();
        return "unavailable" as const;
      };
      if (!m.provider_space_name || !m.transcript_poll_until || now > m.transcript_poll_until) {
        return giveUp();
      }
      const token = googleConfigured() ? await accessTokenFor(tx, m.organizer_id, fetcher) : null;
      if (!token) return giveUp();
      let fetched;
      try {
        fetched = await fetchTranscript(token, m.provider_space_name, fetcher);
      } catch {
        fetched = null; // network or API hiccup: try again next time
      }
      if (!fetched) {
        await tx
          .updateTable("meetings")
          .set({ transcript_checked_at: now })
          .where("id", "=", m.id)
          .execute();
        return "waiting" as const;
      }
      await tx
        .insertInto("meeting_transcripts")
        .values({ meeting_id: m.id, text: fetched.text || "(empty transcript)", fetched_at: now })
        .onConflict((oc) => oc.column("meeting_id").doNothing())
        .execute();
      await tx
        .updateTable("meetings")
        .set({
          transcript_status: "saved",
          transcript_checked_at: now,
          started_at: fetched.startedAt,
          ended_at: fetched.endedAt,
          duration_seconds:
            fetched.startedAt && fetched.endedAt
              ? Math.max(0, Math.round((+fetched.endedAt - +fetched.startedAt) / 1000))
              : null,
        })
        .where("id", "=", m.id)
        .execute();
      await notify(tx, {
        userId: m.organizer_id,
        kind: "transcript_ready",
        title: `Transcript ready: call with ${m.lead_name}`,
        body: "Write the minutes and action points while it's fresh.",
        href: `/leads/${m.lead_id}#meetings`,
        dedupeKey: `transcript:${m.id}`,
      });
      return "saved" as const;
    });
    if (outcome) result[outcome] += 1;
  }
  return result;
}
