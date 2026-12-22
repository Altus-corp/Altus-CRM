import type { Sql } from "@mm/lib/db";

const BOUNCE_SENDER_RE = /^(mailer-daemon|postmaster|mail-?daemon|bounce[s+]?|no-?reply|do-?not-?reply)@/i;
const ensured = new WeakSet<object>();

export function isBounceSender(email: string | null | undefined): boolean {
  const e = (email ?? "").trim().toLowerCase();
  return !e || !e.includes("@") || BOUNCE_SENDER_RE.test(e);
}

export async function ensureContactLinks(db: Sql): Promise<void> {
  if (ensured.has(db)) return;
  await db.query(`
    create table if not exists contact_links (
      id bigserial primary key,
      contact_id uuid not null references contacts(id) on delete cascade,
      linked_contact_id uuid not null references contacts(id) on delete cascade,
      reason text not null default 'reply_from',
      source_email citext,
      target_email citext,
      created_at timestamptz not null default now(),
      unique (contact_id, linked_contact_id)
    )
  `);
  await db.query("create index if not exists contact_links_contact_idx on contact_links (contact_id)");
  await db.query("create index if not exists contact_links_linked_idx on contact_links (linked_contact_id)");
  ensured.add(db);
}

export async function linkContactsByEmail(
  db: Sql,
  fromEmail: string,
  targetEmail: string,
  reason = "reply_from",
): Promise<boolean> {
  if (isBounceSender(fromEmail) || isBounceSender(targetEmail)) return false;
  const fromNorm = fromEmail.trim().toLowerCase();
  const targetNorm = targetEmail.trim().toLowerCase();
  if (fromNorm === targetNorm) return false;
  await ensureContactLinks(db);
  const rows = await db.query<{ id: string; email: string }>(
    "select id, lower(email::text) email from contacts where lower(email::text) in ($1, $2)",
    [fromNorm, targetNorm],
  );
  const byEmail = new Map(rows.map((r) => [r.email, r.id]));
  const a = byEmail.get(fromNorm);
  const b = byEmail.get(targetNorm);
  if (!a || !b || a === b) return false;
  const [c1, c2] = a < b ? [a, b] : [b, a];
  await db.query(
    `insert into contact_links(contact_id, linked_contact_id, reason, source_email, target_email)
     values ($1, $2, $3, $4, $5)
     on conflict (contact_id, linked_contact_id) do nothing`,
    [c1, c2, reason, fromNorm, targetNorm],
  );
  return true;
}

export async function syncContactLinksFromDetections(db: Sql): Promise<number> {
  await ensureContactLinks(db);
  const [reg] = await db.query<{ t: string | null }>("select to_regclass('public.inbox_detections')::text t");
  if (!reg?.t) return 0;
  const pairs = await db.query<{ from_email: string; target_email: string }>(
    `select distinct lower(from_email::text) from_email, lower(target_email::text) target_email
     from inbox_detections
     where from_email is not null and target_email is not null
       and lower(from_email::text) <> lower(target_email::text)
       and kind not in ('bounce', 'bounce_delay')`,
  );
  let added = 0;
  for (const p of pairs) {
    if (await linkContactsByEmail(db, p.from_email, p.target_email, "reply_from")) added++;
  }
  return added;
}

export type LinkedContact = {
  id: string;
  email: string;
  full_name: string | null;
  reason: string;
  source_email: string | null;
  target_email: string | null;
};

export async function getLinkedContacts(db: Sql, contactId: string): Promise<LinkedContact[]> {
  await syncContactLinksFromDetections(db);
  return db.query<LinkedContact>(
    `select c.id, c.email::text, c.full_name, l.reason, l.source_email::text, l.target_email::text
     from contact_links l
     join contacts c on c.id = case when l.contact_id = $1 then l.linked_contact_id else l.contact_id end
     where l.contact_id = $1 or l.linked_contact_id = $1
     order by c.email`,
    [contactId],
  );
}
