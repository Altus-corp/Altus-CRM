
import { privateJson, isIngestAuthorized } from "@mm/lib/auth";
import { csvRows } from "@mm/lib/csv";
import { bulk, type Database, type Sql } from "@mm/lib/db";
import { feedSchema, watchdogRow, type Feed } from "@mm/lib/feed-schema";
import { accountOf, listIdentity, sentKey } from "@mm/lib/legacy";
import { normalizeReplies, normalizeSuppression, saveReplyFlags, saveSuppression } from "@mm/lib/suppression";
import { asUtc, atSecond } from "@mm/lib/time";
import { writeDailyStats, writeHeartbeat, writeReport, writeWatchdog } from "@mm/lib/tracker-write";

const bodyLimit = 24 * 1024 * 1024;

async function readJson(request: Request) {
  if (Number(request.headers.get("content-length")) > bodyLimit) throw new RangeError("Payload too large");
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError("Missing JSON");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const parts: string[] = [];
  let length = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > bodyLimit) {
      await reader.cancel();
      throw new RangeError("Payload too large");
    }
    parts.push(decoder.decode(value, { stream: true }));
  }
  parts.push(decoder.decode());
  return JSON.parse(parts.join(""));
}

async function insertEmailLog(db: Sql, feed: Feed) {
  const messages = new Map(feed.email_log.map(([when, sender, email, , list, id, subject]) => {
    const identity = listIdentity(list)!;
    const date = atSecond(asUtc(when)!);
    const key = sentKey(date, identity.list, id);
    return [key, { ...identity, key, id, date, email, subject, account: accountOf(sender) }];
  }));
  await bulk(db, [...messages.values()], `
    insert into messages(external_key,legacy_list,legacy_id,batch_key,step_no,sender_account_id,contact_id,
      recipient_email,subject,status,sent_at,logged_at,step_id,enrollment_id)
    select r.key,r.list,r.id,r.batch,r.step,a.id,p.id,r.email,nullif(r.subject,''),'sent',r.date,r.date,
      s.id,e.id
    from jsonb_to_recordset($1::jsonb) r(key text,list text,id text,batch text,step int,account text,
      email text,subject text,date timestamptz)
    join sender_accounts a on a.key=r.account
    left join contacts p on p.email=r.email::citext
    left join campaigns c on c.legacy_key=r.batch
    left join sequence_steps s on s.campaign_id=c.id and s.step_no=r.step
    left join enrollments e on e.campaign_id=c.id and e.contact_id=p.id
    on conflict do nothing
  `, (row) => row);
}

export async function receiveIngest(request: Request, options: {
  db: () => Database;
  enabled?: string;
  token?: string;
}) {
  if (options.enabled !== "true") return privateJson({ error: "Feed ingest is disabled" }, { status: 404 });
  if (!isIngestAuthorized(request.headers.get("authorization"), options.token)) {
    return privateJson({ error: "Authorization required" }, { status: 401 });
  }
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) {
    return privateJson({ error: "Expected application/json" }, { status: 415 });
  }

  let raw: unknown;
  try {
    raw = await readJson(request);
  } catch (error) {
    return error instanceof RangeError
      ? privateJson({ error: "Payload too large" }, { status: 413 })
      : privateJson({ error: "Invalid JSON" }, { status: 400 });
  }
  const parsed = feedSchema.safeParse(raw);
  if (!parsed.success) return privateJson({ error: "Invalid feed payload" }, { status: 400 });
  const feed = parsed.data;
  let supplementary;
  try {
    supplementary = {
      suppression: normalizeSuppression(feed.suppression_csv ? csvRows(feed.suppression_csv, true) : []),
      replies: normalizeReplies(feed.replied_csv ? csvRows(feed.replied_csv) : []),
      watchdog: typeof feed.watchdog_log_tail === "string"
        ? watchdogRow.array().max(10_000).parse(csvRows(feed.watchdog_log_tail)) : feed.watchdog_log_tail ?? [],
    };
  } catch {
    return privateJson({ error: "Invalid supplementary feed data" }, { status: 400 });
  }

  try {
    const captured = asUtc(feed.generated_at_ist)!;
    const changed = await options.db().transaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(87620262)");
      const [base] = await tx.query<{ at: Date | string }>("select captured_at as at from tracker_state where key='feed'");
      if (base && new Date(base.at).toISOString() >= captured) return false;
      const [snapshot] = await tx.query<{ at: Date | string; feed_at: string | null }>(`
        select captured_at as at,detail->>'feedAt' feed_at from tracker_state where key='snapshot'
      `);
      if (snapshot?.feed_at && snapshot.feed_at > captured) return false;
      const [{ configured }] = await tx.query<{ configured: number }>("select count(*)::int configured from sender_accounts");
      if (configured < 4) return null;

      await writeDailyStats(tx, feed);
      await insertEmailLog(tx, feed);
      if (feed.daily_report) await writeReport(tx, feed.daily_report);
      if (!snapshot || new Date(snapshot.at).toISOString() < captured) {
        await writeHeartbeat(tx, {
          captured, feed, counts: feed.bot_counts, controller: feed.controller_last,
          watchdog: feed.watchdog_state, report: feed.daily_report ?? undefined,
        });
      }
      await writeWatchdog(tx, supplementary.watchdog);
      await saveSuppression(tx, supplementary.suppression, "feed");
      await saveReplyFlags(tx, supplementary.replies, "kartik_reply_flag");
      await tx.query(`
        insert into tracker_state(key,captured_at) values('feed',$1)
        on conflict(key) do update set captured_at=excluded.captured_at
      `, [captured]);
      return true;
    });
    if (changed === null) return privateJson({ error: "Seed the tracker before ingesting" }, { status: 503 });
    return privateJson({ accepted: true, updated: changed });
  } catch {
    return privateJson({ error: "Feed could not be saved" }, { status: 503 });
  }
}
