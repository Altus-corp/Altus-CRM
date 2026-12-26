-- Schedule send for the CRM's New email window: the email waits here and the scheduled run
-- (/api/cron/scheduled-emails) sends it at its time from the same person's mailbox, then logs it on the lead.
create table if not exists public.lead_scheduled_emails (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  assignment_id uuid not null,
  user_id uuid not null,
  to_emails text[] not null,
  cc_emails text[] not null default '{}',
  bcc_emails text[] not null default '{}',
  subject text not null,
  body_text text not null default '',
  body_html text,
  template_key text,
  attachments jsonb not null default '[]',
  send_at timestamptz not null,
  status text not null default 'scheduled' check (status in ('scheduled','sending','sent','failed','cancelled')),
  error text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists lead_scheduled_emails_due_idx on public.lead_scheduled_emails(status, send_at);
create index if not exists lead_scheduled_emails_lead_idx on public.lead_scheduled_emails(lead_id);
alter table public.lead_scheduled_emails enable row level security;
revoke all on public.lead_scheduled_emails from anon, authenticated;
