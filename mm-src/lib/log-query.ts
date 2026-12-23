
import type { Sql } from "@mm/lib/db";
import { accountOf, batchName, offerOf, stepName, type AccountKey } from "@mm/lib/legacy";
import { csvLine } from "@mm/lib/csv";
import { asUtc, dateIsValid, nextDay } from "@mm/lib/time";
import type { EmailRow, PageResult, SuppressionListRow } from "@mm/lib/tracker-types";

const emailStatuses = new Set(["sent", "failed", "ambiguous", "suppressed", "skipped"]);
const categories = new Set(["hard_bounce", "soft_bounce_final", "opt_out", "not_interested", "manual", "complaint", "crm_dnd"]);
const dateParams = (value: string | null) => value && dateIsValid(value) ? value : null;
const queryText = (raw: string | null) => raw?.trim().slice(0, 320) || null;
const integer = (raw: string | null, limit: number) => {
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= 1 && value <= limit ? value : null;
};

export function emailFilters(params: URLSearchParams) {
  const status = params.get("status");
  const batch = params.get("batch");
  return {
    q: queryText(params.get("q")),
    account: accountOf(params.get("account") ?? ""),
    batch: batch && /^[a-zA-Z0-9_-]{1,120}$/.test(batch) ? batch : null,
    step: integer(params.get("step"), 3),
    status: status && emailStatuses.has(status) ? status : null,
    from: dateParams(params.get("from")),
    to: dateParams(params.get("to")),
    page: integer(params.get("page"), 1_000_000) ?? 1,
  };
}

type Filters = ReturnType<typeof emailFilters>;
const pageSize = 25;
type DbEmailRow = Omit<EmailRow, "at" | "campaign"> & { at: string | Date; campaign: string | null };

function emailWhere(filters: Filters) {
  const params: unknown[] = [];
  const where: string[] = [];
  const add = (arg: unknown, clause: (placeholder: string) => string) => {
    if (arg != null) where.push(clause(`$${params.push(arg)}`));
  };
  add(filters.account, (field) => `a.key=${field}`);
  add(filters.batch, (field) => `m.batch_key=${field}`);
  add(filters.step, (field) => `m.step_no=${field}`);
  add(filters.status, (field) => `m.status=${field}`);
  add(filters.from && asUtc(filters.from), (field) => `m.logged_at>=${field}`);
  add(filters.to && asUtc(nextDay(filters.to)), (field) => `m.logged_at<${field}`);
  add(filters.q?.toLowerCase(), (field) => `(
    strpos(lower(m.recipient_email::text),${field})>0 or strpos(lower(m.subject),${field})>0
    or strpos(lower(m.rfc_message_id),${field})>0
  )`);
  return { where, params };
}
const emailFrom = `
  from messages m join sender_accounts a on a.id=m.sender_account_id
  left join campaigns c on c.legacy_key=m.batch_key
`;
const emailFields = `m.id::text,a.key account,m.recipient_email::text as email,m.batch_key batch,
  c.name as campaign,m.step_no as step,m.subject,m.status,m.logged_at as at,m.rfc_message_id "messageId",m.error`;

const toEmail = (row: DbEmailRow): EmailRow => ({
  ...row, at: new Date(row.at).toISOString(),
  campaign: row.campaign ?? batchName(row.batch, offerOf(row.batch.replace("mumbai_", "mumbai-"), row.account), row.account),
});

export async function getEmailPage(db: Sql, filters: Filters): Promise<PageResult<EmailRow> & {
  campaigns: { key: string; name: string; account: AccountKey }[];
}> {
  const { where, params } = emailWhere(filters);
  const criteria = ["m.logged_at is not null", ...where].join(" and ");
  const totalQuery = db.query<{ total: number }>(`select count(*)::int total ${emailFrom} where ${criteria}`, params);
  const campaignQuery = db.query<{ key: string; name: string | null; account: AccountKey }>(`
    select distinct m.batch_key key,c.name,a.key account ${emailFrom}
    where m.batch_key is not null and m.logged_at is not null order by a.key,c.name,m.batch_key
  `);
  const [[{ total }], keys] = await Promise.all([totalQuery, campaignQuery]);
  const page = Math.min(filters.page, Math.max(1, Math.ceil(total / pageSize)));
  const rows = await db.query<DbEmailRow>(`
    select ${emailFields} ${emailFrom} where ${criteria}
    order by m.logged_at desc,m.id desc limit ${pageSize} offset $${params.length + 1}
  `, [...params, (page - 1) * pageSize]);
  return {
    rows: rows.map(toEmail), page, total, pageSize,
    campaigns: keys.map(({ key, name, account }) => ({
      key, account, name: name ?? batchName(key, offerOf(key.replace("mumbai_", "mumbai-"), account), account),
    })),
  };
}

const csvDateTime = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
const csvRow = (row: EmailRow) => csvLine([
  csvDateTime.format(new Date(row.at)) + " IST", row.account, row.email, row.campaign,
  stepName(row.step), row.subject, row.status, row.messageId, row.error,
]);

export function emailCsv(db: Sql, filters: Filters) {
  const encoder = new TextEncoder();
  const { where, params } = emailWhere(filters);
  const criteria = ["m.logged_at is not null", ...where];
  let cursor: EmailRow | null = null;
  let sentHeader = false;
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!sentHeader) {
        sentHeader = true;
        controller.enqueue(encoder.encode("\uFEFF" + csvLine([
          "Timestamp (IST)", "Account", "Email", "Campaign", "Step", "Subject", "Status", "Message-ID", "Error",
        ])));
        return;
      }
      const after = cursor
        ? ` and (m.logged_at,m.id) < ($${params.length + 1}::timestamptz,$${params.length + 2}::bigint)`
        : "";
      const rows = await db.query<DbEmailRow>(`
        select ${emailFields} ${emailFrom} where ${criteria.join(" and ")}${after}
        order by m.logged_at desc,m.id desc limit 500
      `, cursor ? [...params, cursor.at, cursor.id] : params);
      const normalized = rows.map(toEmail);
      if (normalized.length) controller.enqueue(encoder.encode(normalized.map(csvRow).join("")));
      if (normalized.length < 500) controller.close();
      else cursor = normalized.at(-1)!;
    },
  });
}

export async function getSuppressionPage(db: Sql, params: URLSearchParams): Promise<PageResult<SuppressionListRow>> {
  const query = queryText(params.get("q"));
  const category = params.get("category");
  const page = integer(params.get("page"), 1_000_000) ?? 1;
  const values = [query?.toLowerCase() ?? null, category && categories.has(category) ? category : null, params.get("missing") === "1"];
  const where = `($1::text is null or strpos(lower(email::text),$1)>0 or strpos(lower(reason_raw),$1)>0
    or strpos(lower(remarks),$1)>0) and ($2::text is null or category=$2) and (not $3::bool or remark_missing)`;
  const [{ total }] = await db.query<{ total: number }>(`select count(*)::int total from suppression where ${where}`, values);
  const currentPage = Math.min(page, Math.max(1, Math.ceil(total / pageSize)));
  const rows = await db.query<Omit<SuppressionListRow, "at"> & { at: string | Date }>(`
    select email::text,category,reason_raw reason,remarks,added_at as at,remark_missing missing
    from suppression where ${where} order by added_at desc,email limit ${pageSize} offset $4
  `, [...values, (currentPage - 1) * pageSize]);
  return { rows: rows.map((row) => ({ ...row, at: new Date(row.at).toISOString() })), total, page: currentPage, pageSize };
}
