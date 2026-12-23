import "server-only";
import { database } from "./db";

// Marketing Manager's own email history for one CRM lead, matched by email address (the lead's own
// address and those of its other contacts). Read-only: this never sends anything.
export type LeadEmail = {
  id: string; subject: string | null; status: string | null; sentAt: string | null; createdAt: string;
  email: string; campaign: string | null; step: number | null;
  events: { type: "open" | "click" | "reply" | "bounce"; at: string; bot: boolean }[];
};

export async function leadEngagement(emails: string[]): Promise<LeadEmail[]> {
  const list = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (!list.length) return [];
  try {
    const rows = await database().query<Omit<LeadEmail, "sentAt" | "createdAt"> & { sentAt: Date | null; createdAt: Date }>(`select m.id::text, m.subject, m.status, m.sent_at "sentAt", m.created_at "createdAt",
        lower(m.recipient_email::text) email, c.name campaign, m.step_no step,
        coalesce(json_agg(json_build_object('type', e.type, 'at', e.occurred_at, 'bot', coalesce(e.likely_bot, false)) order by e.occurred_at)
          filter (where e.id is not null), '[]') events
      from messages m
      left join enrollments en on en.id = m.enrollment_id
      left join campaigns c on c.id = en.campaign_id
      left join events e on e.message_id = m.id and e.type in ('open', 'click', 'reply', 'bounce')
      where lower(m.recipient_email::text) = any($1::text[]) and not coalesce(m.is_dry_run, false)
      group by m.id, c.name
      order by coalesce(m.sent_at, m.created_at) desc
      limit 200`, [list]);
    return rows.map((r) => ({ ...r, sentAt: r.sentAt ? new Date(r.sentAt).toISOString() : null, createdAt: new Date(r.createdAt).toISOString() }));
  } catch {
    // The page still works without the email history (for example before the old data is copied over).
    return [];
  }
}
