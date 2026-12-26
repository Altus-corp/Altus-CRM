-- CRM is the live Marketing Manager control plane: mailboxes are no longer Kartik-managed,
-- and website / marketplace leads get one instant acknowledgement email.

-- Hand the four original campaign mailboxes to Marketing Manager inside the CRM.
update marketing.sender_accounts
set managed_by_kartik = false,
    kind = case when kind = 'kartik' then 'smtp' else kind end,
    note = case
      when note ilike '%Kartik%' then 'Managed in Marketing Manager on the CRM.'
      else note
    end,
    updated_at = now()
where key in ('altus', 'unleashed', 'ps', 'bss');

-- One row per lead: retries of POST /api/marketplace/leads never send a second auto-reply.
create table if not exists marketing.lead_auto_replies (
  lead_id uuid primary key,
  email text not null,
  product_code text,
  sender_account_id uuid references marketing.sender_accounts(id),
  message_id bigint,
  from_email text,
  status text not null default 'pending' check (status in ('pending', 'sent', 'skipped', 'failed')),
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists lead_auto_replies_email_idx on marketing.lead_auto_replies (email, created_at desc);

alter table marketing.lead_auto_replies owner to mm_app;
revoke all on marketing.lead_auto_replies from anon, authenticated;
grant all on marketing.lead_auto_replies to mm_app, postgres;

-- Editable copy. Brand keys: altus, ps, bss. enabled:false turns the instant reply off.
insert into marketing.app_settings(key, value)
values (
  'lead_auto_reply',
  '{
    "enabled": true,
    "altus": {
      "subject": "Thank you for contacting Altus Corp",
      "html": "<p>Hello {{first_name}},</p><p>Thank you for reaching out to <b>Altus Corp</b>. We have received your enquiry and a member of our team will get back to you shortly.</p><p>If this isn''t relevant, just reply \"no\" and we won''t reach out again.</p><p>Altus Corp</p>",
      "text": "Hello {{first_name}},\n\nThank you for reaching out to Altus Corp. We have received your enquiry and a member of our team will get back to you shortly.\n\nIf this isn''t relevant, just reply \"no\" and we won''t reach out again.\n\nAltus Corp"
    },
    "ps": {
      "subject": "Thank you for your interest in Productivity Shastra",
      "html": "<p>Hello {{first_name}},</p><p>Thank you for your interest in <b>Productivity Shastra</b>. We have received your details and our team will contact you shortly.</p><p>If this isn''t relevant, just reply \"no\" and we won''t reach out again.</p><p>Productivity Shastra</p>",
      "text": "Hello {{first_name}},\n\nThank you for your interest in Productivity Shastra. We have received your details and our team will contact you shortly.\n\nIf this isn''t relevant, just reply \"no\" and we won''t reach out again.\n\nProductivity Shastra"
    },
    "bss": {
      "subject": "Thank you for your interest in Business Scale-Up Shastra",
      "html": "<p>Hello {{first_name}},</p><p>Thank you for your interest in <b>Business Scale-Up Shastra</b>. We have received your details and our team will contact you shortly.</p><p>If this isn''t relevant, just reply \"no\" and we won''t reach out again.</p><p>Business Scale-Up Shastra</p>",
      "text": "Hello {{first_name}},\n\nThank you for your interest in Business Scale-Up Shastra. We have received your details and our team will contact you shortly.\n\nIf this isn''t relevant, just reply \"no\" and we won''t reach out again.\n\nBusiness Scale-Up Shastra"
    }
  }'::jsonb
)
on conflict (key) do nothing;
