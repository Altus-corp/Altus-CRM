
import { z } from "zod";
import { bulk, type Sql } from "@mm/lib/db";
import { accountOf, emailPattern, normalizeEmail, reportText, type AccountKey } from "@mm/lib/legacy";
import { asUtc } from "@mm/lib/time";
import type { CsvRow } from "@mm/lib/csv";

export type Category = "hard_bounce" | "soft_bounce_final" | "opt_out" | "not_interested" | "manual";
export interface SuppressionRow {
  email: string;
  category: Category;
  reason: string;
  added: string;
  remarks: string;
  missing: boolean;
}
export interface ReplyFlag { email: string; account: AccountKey; date: string }

const suppressionSchema = z.object({
  email: z.string().max(320).transform(normalizeEmail).refine((value) => emailPattern.test(value)),
  date: z.string().max(40).refine((value) => asUtc(value) !== null),
  reason: z.string().max(300),
  remarks: z.string().max(4000).optional(),
});
const replyFlagSchema = z.object({
  email: suppressionSchema.shape.email,
  account: z.string().max(160).refine((value) => accountOf(value) !== null),
  added_at_ist: suppressionSchema.shape.date,
});

export function categoryOf(reason: string): Category {
  const value = reason.toLowerCase();
  if (value.includes("inbox_full")) return "soft_bounce_final";
  if (value.includes("bounce")) return "hard_bounce";
  if (/^(opt_out|unsubscribe)/.test(value)) return "opt_out";
  if (value.includes("not_interested")) return "not_interested";
  return "manual";
}

export function normalizeSuppression(primary: CsvRow[], older: CsvRow[] = []): SuppressionRow[] {
  const entries = new Map<string, SuppressionRow>();
  for (const input of [...primary, ...older]) {
    const row = suppressionSchema.parse(input);
    const previous = entries.get(row.email);
    const added = asUtc(row.date)!;
    const reason = previous?.reason ?? reportText(row.reason);
    const remark = (row.remarks ?? "").trim();
    const remarks = previous && !previous.missing ? previous.remarks
      : remark ? reportText(remark) : `Imported from Kartik ${row.date.slice(0, 10)} (${reason}) - remark missing, please review`;
    entries.set(row.email, {
      email: row.email, category: categoryOf(reason), reason,
      added: previous && previous.added < added ? previous.added : added,
      remarks, missing: !remark && (previous?.missing ?? true),
    });
  }
  return [...entries.values()];
}

export function normalizeReplies(rows: CsvRow[]): ReplyFlag[] {
  const result = new Map<string, ReplyFlag>();
  for (const row of replyFlagSchema.array().max(30_000).parse(rows)) {
    const account = accountOf(row.account)!;
    const date = asUtc(row.added_at_ist)!;
    result.set(`${account}:${row.email}:${date}`, { email: row.email, account, date });
  }
  return [...result.values()];
}

export async function saveSuppression(db: Sql, rows: SuppressionRow[], source: string) {
  await bulk(db, rows, `
    insert into suppression (email, category, reason_raw, remarks, added_at, added_by, remark_missing)
    select r.email, r.category, r.reason, r.remarks, r.added, r.source, r.missing
    from jsonb_to_recordset($1::jsonb) r(email text, category text, reason text, remarks text,
      added timestamptz, source text, missing boolean)
    on conflict (email) do update set
      added_at = least(suppression.added_at, excluded.added_at),
      category = case when suppression.added_by in ('import', 'feed') then excluded.category else suppression.category end,
      reason_raw = case when suppression.added_by in ('import', 'feed') then excluded.reason_raw else suppression.reason_raw end,
      remarks = case when suppression.remark_missing and not excluded.remark_missing then excluded.remarks else suppression.remarks end,
      remark_missing = suppression.remark_missing and excluded.remark_missing
  `, (row) => ({ ...row, source }));
}

export async function saveReplyFlags(db: Sql, flags: ReplyFlag[], source: string) {
  await bulk(db, flags, `
    insert into events (external_key, type, message_id, contact_id, sender_account_id, occurred_at, source, meta)
    select 'reply:' || r.account || ':' || r.email || ':' || r.date, 'reply', recent.id, c.id, a.id,
      r.date::timestamptz, r.source, '{"flag_only": true}'::jsonb
    from jsonb_to_recordset($1::jsonb) r(email text, account text, date text, source text)
    join sender_accounts a on a.key = r.account
    left join contacts c on c.email = r.email::citext
    left join lateral (
      select m.id from messages m
      where m.sender_account_id = a.id and m.recipient_email = r.email::citext
        and m.status='sent' and m.sent_at <= r.date::timestamptz
      order by m.sent_at desc, m.id desc limit 1
    ) recent on true
    on conflict (external_key) do update set
      message_id = coalesce(excluded.message_id, events.message_id),
      contact_id = coalesce(excluded.contact_id, events.contact_id)
  `, (flag) => ({ ...flag, source }));
}
