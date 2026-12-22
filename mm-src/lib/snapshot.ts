
import { createHash } from "node:crypto";
import { access, readFile, readdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { csvRows, type CsvRow } from "@mm/lib/csv";
import { botSchema, controllerSchema, feedSchema, reportSchema, watchdogSchema, watchdogRow } from "@mm/lib/feed-schema";
import {
  accountKeys, accounts, batchName, emailPattern, legacyIdPattern, listIdentity,
  normalizeEmail, offerOf, reportText, sentKey, type AccountKey,
} from "@mm/lib/legacy";
import { normalizeReplies, normalizeSuppression } from "@mm/lib/suppression";
import { asUtc, atSecond, dateIsValid, istDay } from "@mm/lib/time";

export interface Contact {
  email: string;
  first?: string; last?: string; name?: string; company?: string;
  phone?: string; title?: string; city?: string; country?: string;
  industry?: string; fit?: string; source?: string;
}
type Identity = NonNullable<ReturnType<typeof listIdentity>>;
export interface SourceList extends Identity { file: string; rows: ListRow[] }
export interface ListRow { id: string; email: string; subject: string; parent: string | null }
export interface Batch { key: string; account: AccountKey; name: string; offer: string; tag: string | null }
export interface Message {
  key: string; list: string; id: string; batch: string; step: number; account: AccountKey;
  email: string; subject: string | null; status: string; error: string | null;
  messageId: string | null; replyTo: string | null; sent: string | null; logged: string;
  html?: string | null; body?: string | null;
}
export interface TrackerEvent {
  key: string; type: "open" | "click"; message: Message | null; email: string;
  date: string; bot: boolean; url: string; tag: string | null; userAgent: string; note: string;
}
export interface SenderError { account: AccountKey; day: string; at: string; auth: boolean; reason: string; }
interface Attempts {
  row: CsvRow; email: string; id: string; status: string; at: string; messageId: string | null;
}
interface JsonRecord { [key: string]: unknown }

function object(value: unknown): JsonRecord {
  return value && typeof value === "object" && !Array.isArray(value) ? value as JsonRecord : {};
}
function number(value: unknown, fallback: number) {
  return Number.isInteger(value) && Number(value) >= 0 ? Number(value) : fallback;
}
function clock(value: unknown, fallback: string) {
  return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : fallback;
}
async function fileExists(path: string) {
  return access(path).then(() => true, () => false);
}
async function content(path: string, optional = false): Promise<string> {
  try {
    return (await readFile(path, "utf8")).replace(/^\uFEFF/, "");
  } catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw new Error(`Cannot read snapshot file ${basename(path)}`);
  }
}
async function json(path: string, optional = false): Promise<unknown> {
  const text = await content(path, optional);
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    throw new Error("Invalid JSON in " + basename(path));
  }
}
async function csv(path: string, optional = false) {
  try {
    return csvRows(await content(path, optional), basename(path) === "suppression.csv");
  } catch {
    throw new Error(`Invalid snapshot CSV ${basename(path)}`);
  }
}
async function names(path: string, extension: string, optional = false) {
  try {
    return (await readdir(path, { withFileTypes: true }))
      .filter((entry) => entry.isFile() && entry.name.endsWith(extension)).map((entry) => entry.name).sort();
  } catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function validEmail(value: string | undefined, source: string) {
  const email = normalizeEmail(value);
  if (!emailPattern.test(email)) throw new Error(`Invalid email in ${source}`);
  return email;
}

function mergeContact(contact: Contact, fields: Partial<Contact>) {
  for (const [key, value] of Object.entries(fields)) {
    const field = key as keyof Contact;
    if (!contact[field] && value?.trim()) contact[field] = value.trim();
  }
}
function sortByTime(left: Message, right: Message) {
  return (left.sent ?? left.logged).localeCompare(right.sent ?? right.logged);
}
function pushTo<K, V>(map: Map<K, V[]>, key: K, item: V) {
  const values = map.get(key);
  if (values) values.push(item);
  else map.set(key, [item]);
}

export const authError = (reason: string) =>
  /authentication (?:failed|required|unsuccessful)|badcredentials|invalidsecondfactor|username and password|(?:^|\D)535(?:\D|$)|auth_failure/i.test(reason);

function findTrails(messages: Message[]) {
  const byContact = new Map<string, Message[]>();
  const byEnrollment = new Map<string, Message[]>();
  const firstById = new Map<string, Message>();
  for (const message of messages) {
    if (message.status !== "sent") continue;
    pushTo(byContact, message.email, message);
    pushTo(byEnrollment, `${message.batch}:${message.email}`, message);
    if (message.step === 1) firstById.set(`${message.batch}:${message.id}`, message);
  }
  for (const value of [...byContact.values(), ...byEnrollment.values()]) value.sort(sortByTime);
  return { byContact, byEnrollment, firstById };
}

function trackingEvents(
  rows: CsvRow[], candidates: Map<string, Set<string>>, byEnrollment: Map<string, Message[]>, batches: Map<string, Batch>,
) {
  const result: TrackerEvent[] = [];
  let unmatched = 0;
  const repeats = new Map<string, number>();
  for (const row of rows) {
    const token = row.id.trim().toLowerCase();
    const date = asUtc(row.timestamp_ist);
    const type = row.event.trim().toLowerCase();
    if (!token || !date || (type !== "open" && type !== "click")) {
      unmatched++;
      continue;
    }
    const url = row.url?.trim() ?? "";
    let tag: string | null = null;
    if (url) {
      try { tag = new URL(url).searchParams.get("utm_campaign"); } catch { /* Original row can have a blocked URL. */ }
    }
    const step = tag?.endsWith("-fu2") ? 3 : tag?.endsWith("-fu1") ? 2 : 1;
    const tagged = tag?.replace(/-fu[12]$/, "");
    const enrolled = candidates.get(token);
    if (!enrolled?.size) {
      unmatched++;
      continue;
    }
    let possible = [...enrolled].flatMap((key) => byEnrollment.get(key) ?? [])
      .filter((message) => message.sent! <= date && (!row.email || message.email === normalizeEmail(row.email)));
    if (type === "click") possible = possible.filter((message) => message.step === step);
    const matchingTag = tagged ? possible.filter((message) => batches.get(message.batch)?.tag === tagged) : [];
    const message = (matchingTag.length ? matchingTag : possible).sort(sortByTime).at(-1);
    if (!message) {
      unmatched++;
      continue;
    }
    const identity = createHash("sha256")
      .update(JSON.stringify([date, token, type, url, row.user_agent ?? "", row.note ?? ""]))
      .digest("hex");
    const ordinal = (repeats.get(identity) ?? 0) + 1;
    repeats.set(identity, ordinal);
    result.push({
      key: `tracker:${identity}:${ordinal}`, type, message, email: message.email, date, url, tag,
      bot: /^(1|true|yes)$/i.test(row.likely_bot?.trim() ?? ""),
      userAgent: (row.user_agent ?? "").slice(0, 800), note: reportText((row.note ?? "").slice(0, 2000)),
    });
  }
  return { result, unmatched };
}

export async function loadSnapshot(input: string) {
  const root = resolve(input);
  const options = (await readdir(root, { withFileTypes: true })).filter((item) => item.isDirectory()).map((item) => item.name).sort();
  const kartik = (await fileExists(join(root, "data", "sender_config.json")))
    ? root : join(/*turbopackIgnore: true*/ root, options.filter((name) => name.startsWith("kartik_")).at(-1) ?? ".");
  const box = options.filter((name) => name.startsWith("box_")).at(-1);
  const state = join(kartik, "state");
  const data = join(kartik, "data");
  const exportsPath = join(root, "tracker_sheet_export");
  const [
    configValue, feedValue, countsValue, controllerValue, watchdogValue, statusValue, syncValue,
    watchdogCsv, suppressionCsv, repliesCsv, trackingCsv, listFiles, logFiles, reportFiles, previewFiles,
    ambiguityText, boxFiles, optionalEvents, recipientsExport,
  ] = await Promise.all([
    json(join(data, "sender_config.json")), json(join(state, "sheet_feed_payload.json")),
    json(join(state, "bot_counts.json"), true), json(join(state, "controller_last.json"), true),
    json(join(state, "watchdog_state.json"), true), json(join(state, "status.json"), true),
    json(join(state, "suppress_sync_last.json"), true), csv(join(state, "watchdog_log.csv"), true),
    csv(join(data, "suppression/suppression.csv")), csv(join(data, "suppression/replied.csv")),
    csv(join(data, "body_tracking_index.csv"), true), names(join(data, "lists"), ".csv"),
    names(join(data, "sent_logs"), ".csv"), names(join(state, "reports"), ".json", true), names(state, ".json"),
    content(join(state, "ambiguity_history.jsonl"), true),
    box ? names(join(root, box), ".csv", true) : [],
    fileExists(join(exportsPath, "Events.csv")),
    csv(join(exportsPath, "Recipients.csv"), true),
  ]);
  if (!listFiles.length || !logFiles.length) throw new Error("Snapshot is missing lists or sent logs");
  const config = object(configValue);
  const followup = object(config.followup_timing);
  const timing = {
    fu1: number(followup.fu1_min_days_after_first, 7),
    fu2: number(followup.fu2_min_days_after_first, 14),
    gap: number(followup.fu2_min_days_after_fu1, 7),
  };
  const window = [clock(config.win_start, "11:30"), clock(config.win_end, "19:30")] as const;
  const caps = Object.fromEntries(accountKeys.map((key) => [
    key, number(object(config.account_caps)[key], number(config.daily_cap, accounts[key].cap)),
  ])) as Record<AccountKey, number>;

  const feed = feedSchema.parse(feedValue);
  const counts = countsValue ? botSchema.parse(countsValue) : undefined;
  const controller = controllerValue ? controllerSchema.parse(controllerValue) : undefined;
  const watchdog = watchdogValue ? watchdogSchema.parse(watchdogValue) : undefined;
  const status = object(statusValue);
  const captured = [
    asUtc(feed.generated_at_ist)!, asUtc(counts?.at_ist), asUtc(controller?.at_ist), asUtc(status.updated_at_ist),
  ].filter((date): date is string => !!date).sort().at(-1)!;
  const reports = await Promise.all(reportFiles.map(async (file) =>
    reportSchema.parse(await json(join(state, "reports", file)))));
  if (feed.daily_report) reports.push(feed.daily_report);
  const currentReport = await json(join(state, "daily_report.json"), true);
  if (currentReport) reports.push(reportSchema.parse(currentReport));
  reports.sort((left, right) => asUtc(left.generated_at_ist)!.localeCompare(asUtc(right.generated_at_ist)!));

  const previews = await Promise.all(previewFiles.filter((file) => /^preview_\d{4}-\d{2}-\d{2}\.json$/.test(file))
    .map(async (file) => ({ day: file.slice(8, 18), payload: object(await json(join(state, file))) })));
  const boxData = new Map(await Promise.all(boxFiles.map(async (file) => [file, await csv(join(root, box!, file))] as const)));
  const suppression = normalizeSuppression(suppressionCsv, boxData.get("box_suppression.csv"));
  const replies = normalizeReplies(repliesCsv);
  const contacts = new Map<string, Contact>();
  function contactFor(email: string): Contact {
    let contact = contacts.get(email);
    if (!contact) {
      contact = { email };
      contacts.set(email, contact);
    }
    return contact;
  }

  const trackerIndex = new Map(trackingCsv.map((row) => [row.id, row]));
  const latestClearing = new Map<string, JsonRecord>();
  for (const line of ambiguityText.split(/\r?\n/).filter((line) => line.trim())) {
    const entry = object(JSON.parse(line));
    const identity = listIdentity(String(entry.log ?? ""));
    if (identity && typeof entry.id === "string") latestClearing.set(`${identity.list}:${entry.id}`, entry);
  }
  const sourceLists = new Map<string, SourceList>();
  const listById = new Map<string, ListRow>();
  const steps = new Map<string, Identity>();
  const batchTags = new Map<string, Map<string, number>>();
  const batches = new Map<string, Batch>();
  const enrollments = new Map<string, { batch: string; email: string; account: AccountKey; token: string | null }>();
  const tokens = new Map<string, Set<string>>();
  function addToken(token: string | undefined, batch: string, email: string) {
    if (!token?.trim()) return;
    token = token.trim().toLowerCase();
    const current = tokens.get(token) ?? new Set<string>();
    current.add(`${batch}:${email}`);
    tokens.set(token, current);
  }
  function include(identity: Identity, email: string, id: string) {
    contactFor(email);
    steps.set(`${identity.batch}:${identity.step}`, identity);
    batches.set(identity.batch, {
      key: identity.batch, account: identity.account, name: "", offer: "", tag: null,
    });
    const tracker = trackerIndex.get(id);
    const tag = tracker?.utm_campaign?.replace(/-fu[12]$/, "");
    if (tag) {
      const uses = batchTags.get(identity.batch) ?? new Map<string, number>();
      uses.set(tag, (uses.get(tag) ?? 0) + 1);
      batchTags.set(identity.batch, uses);
    }
    const key = `${identity.batch}:${email}`;
    const previous = enrollments.get(key);
    const token = tracker?.eid?.trim().toLowerCase() || null;
    if (!previous || (identity.step === 1 && token)) {
      enrollments.set(key, { batch: identity.batch, email, account: identity.account, token: token ?? previous?.token ?? null });
    }
    addToken(tracker?.eid, identity.batch, email);
    addToken(tracker?.pixel_id, identity.batch, email);
  }

  const rawLists = await Promise.all(listFiles.map(async (file) => [file, await csv(join(data, "lists", file))] as const));
  for (const [file, rows] of rawLists) {
    const identity = listIdentity(file);
    if (!identity) throw new Error(`Unrecognized snapshot list ${file}`);
    const list: SourceList = { ...identity, file, rows: [] };
    sourceLists.set(identity.list, list);
    for (const row of rows) {
      const id = row.id?.trim();
      if (!legacyIdPattern.test(id)) throw new Error(`Invalid list identifier in ${file}`);
      const email = validEmail(row.email, file);
      const item = { id, email, subject: (row.subject ?? "").trim(), parent: row.parent_id?.trim() || null };
      list.rows.push(item);
      listById.set(`${identity.list}:${id}`, item);
      include(identity, email, id);
    }
  }

  const rawLogs = await Promise.all(logFiles.map(async (file) => [file, await csv(join(data, "sent_logs", file))] as const));
  const subjects = new Map(feed.email_log.map(([, , , , list, id, subject]) => [`${list}:${id}`, subject]));
  const messages: Message[] = [];
  const errors: SenderError[] = [];
  let rawSent = 0;
  for (const [file, rows] of rawLogs) {
    const identity = listIdentity(file);
    if (!identity) throw new Error(`Unrecognized sent log ${file}`);
    const grouped = new Map<string, Attempts[]>();
    for (const row of rows) {
      const id = (row.id ?? row.numeric_id)?.trim();
      const at = asUtc(row.sent_at_ist || row.timestamp);
      if (!legacyIdPattern.test(id) || !at) throw new Error(`Invalid log timestamp or identifier in ${file}`);
      const email = validEmail(row.email, file);
      const status = row.status?.trim();
      if (!status) throw new Error(`Missing status in ${file}`);
      pushTo(grouped, id, { row, email, id, status, at, messageId: row.message_id?.trim() || null });
      if (status === "sent") rawSent++;
      if (status.startsWith("error:") || status === "error") {
        const reason = reportText(status === "error" ? row.error ?? "" : status.slice(6));
        errors.push({ account: identity.account, day: istDay(at), at, auth: authError(reason), reason });
      }
    }
    for (const [id, attempts] of grouped) {
      const final = attempts.at(-1)!;
      const clearing = latestClearing.get(`${identity.list}:${id}`);
      const firstAmbiguous = attempts.findLast((attempt) => attempt.status.startsWith("ambiguous")) ?? final;
      let status: string;
      let error: string | null = null;
      let sent: string | null = null;
      if (final.status === "sent") {
        status = "sent";
        sent = final.at;
      } else if (final.status === "attempting" || final.status.startsWith("ambiguous") || final.status === "reconciled_not_sent") {
        status = clearing?.cleared === "found" ? "sent"
          : clearing?.cleared === "not_found" || final.status === "reconciled_not_sent" ? "failed" : "ambiguous";
        if (status === "sent") sent = asUtc(clearing?.marked_at_ist) ?? firstAmbiguous.at;
        if (status === "failed") error = "Could not confirm a send";
      } else if (final.status.startsWith("error")) {
        status = "failed";
        error = reportText(final.status.startsWith("error:") ? final.status.slice(6) : final.row.error || "Send failed");
      } else if (final.status === "suppressed") status = "suppressed";
      else if (final.status.startsWith("skipped")) status = "skipped";
      else throw new Error(`Unknown sent log status in ${file}`);
      include(identity, final.email, id);
      const match = listById.get(`${identity.list}:${id}`);
      messages.push({
        key: sent ? sentKey(sent, identity.list, id) : `outcome:${identity.list}:${id}`,
        list: identity.list, id, batch: identity.batch, step: identity.step, account: identity.account,
        email: final.email, subject: match?.subject || subjects.get(`${identity.list}:${id}`) || null,
        status, error, sent: sent && atSecond(sent), logged: sent ? atSecond(sent) : final.at,
        messageId: attempts.findLast((attempt) => attempt.messageId)?.messageId ?? null, replyTo: null,
      });
    }
  }

  for (const row of suppression) contactFor(row.email);
  for (const row of replies) contactFor(row.email);
  const legacyRecipients = [...boxData].filter(([file]) => file.startsWith("tracker_recipients_")).flatMap(([, rows]) => rows);
  for (const row of [...legacyRecipients, ...recipientsExport]) {
    const contact = contacts.get(normalizeEmail(row.email));
    if (contact) mergeContact(contact, { name: row.name, company: row.company, fit: row.offer });
  }
  for (const row of boxData.get("kcf_contacts.csv") ?? []) {
    const contact = contacts.get(normalizeEmail(row.email));
    if (!contact) continue;
    mergeContact(contact, {
      first: row.first_name, last: row.last_name, name: row.name, company: row.company,
      phone: row.phone, title: row.job_title, city: row.city, country: row.country, industry: row.industry,
      fit: row.likely_fit, source: "kcf",
    });
  }
  for (const batch of batches.values()) {
    const tag = [...(batchTags.get(batch.key) ?? [])].sort((left, right) => right[1] - left[1])[0]?.[0] ?? null;
    batch.tag = tag;
    batch.offer = offerOf(tag ?? batch.key.replace("mumbai_", "mumbai-"), batch.account);
    batch.name = batchName(batch.key, batch.offer, batch.account);
  }

  const trails = findTrails(messages);
  for (const message of messages) {
    if (message.step === 1) continue;
    const parentId = listById.get(`${message.list}:${message.id}`)?.parent;
    const parent = (parentId && trails.firstById.get(`${message.batch}:${parentId}`))
      || trails.byEnrollment.get(`${message.batch}:${message.email}`)?.find((candidate) => candidate.step === 1);
    message.replyTo = parent?.messageId ?? null;
  }

  const bodyPaths = new Map<string, string>();
  for (const folder of ["bodies_sample", "bodies"]) {
    for (const extension of [".html", ".txt"]) {
      const directory = join(data, folder);
      for (const file of await names(directory, extension, true)) bodyPaths.set(file, join(directory, file));
    }
  }
  const bodyCache = new Map<string, string>();
  for (const message of messages) {
    for (const [extension, key] of [[".html", "html"], [".txt", "body"]] as const) {
      const path = bodyPaths.get(message.id + extension);
      if (!path) continue;
      if (!bodyCache.has(path)) bodyCache.set(path, await content(path));
      message[key] = bodyCache.get(path);
    }
  }
  for (const row of [...legacyRecipients, ...recipientsExport]) {
    const email = normalizeEmail(row.email);
    const token = row.id?.trim().toLowerCase();
    if (!token || tokens.has(token)) continue;
    const sent = trails.byContact.get(email) ?? [];
    const offer = row.offer?.trim().toLowerCase();
    const matching = sent.filter((message) => batches.get(message.batch)?.offer.toLowerCase() === offer);
    for (const message of matching.length ? matching : sent) {
      addToken(token, message.batch, email);
      const enrollment = enrollments.get(message.batch + ":" + email);
      if (enrollment && !enrollment.token) enrollment.token = token;
    }
  }
  // The delivered campaign tags can disambiguate legacy tracking tokens reused across batches.
  const tracking = optionalEvents
    ? trackingEvents(await csv(join(exportsPath, "Events.csv")), tokens, trails.byEnrollment, batches)
    : { result: [], unmatched: 0 };
  const originalKit = basename(kartik) === "kartik_2026-11-24_1230";
  if (originalKit && (rawSent !== 9947 || suppression.length !== 161 || replies.length !== 32)) {
    throw new Error(`Snapshot counts differ from the kit: ${rawSent} sent, ${suppression.length} do-not-send, ${replies.length} replies`);
  }

  return {
    accountCaps: caps, window, timing, captured, feed, counts, controller, watchdog,
    status, sync: object(syncValue), reports, previews: previews.filter(({ day }) => dateIsValid(day)),
    watchdogRows: watchdogRow.array().parse(watchdogCsv), contacts: [...contacts.values()],
    batches: [...batches.values()], steps: [...steps.values()], lists: [...sourceLists.values()],
    enrollments: [...enrollments.values()], messages, suppression, replies, errors,
    activity: tracking.result, hasTracking: optionalEvents, unmatchedTracking: tracking.unmatched,
    rawSent,
  };
}

export type Snapshot = Awaited<ReturnType<typeof loadSnapshot>>;
