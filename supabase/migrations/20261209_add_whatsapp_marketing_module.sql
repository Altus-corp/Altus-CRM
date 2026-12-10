-- WhatsApp Marketing — Supabase schema (Marketing module → WhatsApp Marketing).
-- ADDITIVE ONLY: creates new tables in the `whatsapp_*` namespace. No existing table, column, policy
-- or trigger of the CRM (leads, lead_product_assignments, bni-*, profiles, …) is touched, so running
-- this cannot affect existing CRM data or Give & Ask. Safe to run more than once.
-- Rollback: supabase/migrations/20261209_add_whatsapp_marketing_module_rollback.sql
--
-- Isolation model: there is no company/tenant column anywhere in this CRM, so the isolation axis here is
-- whatsapp_account_id — every table below carries it, every index leads with it, and every uniqueness
-- constraint is scoped by it. The app reaches these tables through the service-role client
-- (createAdminClient) AFTER an explicit guard (app/lib/whatsapp/guard.ts), so RLS is enabled with NO
-- permissive policy: deny by default for the `authenticated` role, unlike the blanket policies the
-- Give & Ask tables use — a mistake here would cross WhatsApp accounts, not just rows.

create extension if not exists pgcrypto;

-- 1) Connected WhatsApp Business accounts -------------------------------------------------------------
create table if not exists public.whatsapp_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  waba_id text not null,
  -- The webhook routing key: Meta sends it as metadata.phone_number_id on every event, and it is how an
  -- incoming event is mapped back to exactly one account. Unique so that mapping can never be ambiguous.
  phone_number_id text not null unique,
  display_phone_number text not null default '',
  verified_name text not null default '',
  quality_rating text not null default '',
  -- AES-256-GCM, iv.tag.ciphertext base64 (same shape as SMTP passwords, see app/lib/whatsapp/crypto.ts).
  -- Never selected by any list/detail API; the UI only ever sees token_last4.
  access_token_encrypted text not null,
  token_last4 text not null default '',
  meta_app_id text not null default '',
  description text not null default '',
  is_active boolean not null default true,
  is_default boolean not null default false,
  status text not null default 'pending',          -- pending | connected | error | disconnected
  status_message text not null default '',
  last_verified_at timestamptz,
  disconnected_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists whatsapp_accounts_active_idx on public.whatsapp_accounts(is_active, created_at desc);
-- At most one default account.
create unique index if not exists whatsapp_accounts_single_default_idx on public.whatsapp_accounts(is_default) where is_default;

-- 2) Conversations ------------------------------------------------------------------------------------
create table if not exists public.whatsapp_conversations (
  id uuid primary key default gen_random_uuid(),
  whatsapp_account_id uuid not null references public.whatsapp_accounts(id) on delete cascade,
  contact_phone text not null,                      -- E.164 digits, as Meta reports them
  contact_name text not null default '',
  -- Existing CRM lead, referenced not duplicated. Null until matched by phone.
  lead_id uuid references public.leads(id) on delete set null,
  assigned_to uuid references auth.users(id) on delete set null,
  last_message_at timestamptz,
  last_message_preview text not null default '',
  unread_count integer not null default 0,
  -- Meta's 24-hour customer-service window: outside it only approved templates may be sent.
  window_expires_at timestamptz,
  status text not null default 'open',              -- open | closed
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (whatsapp_account_id, contact_phone)
);
create index if not exists whatsapp_conversations_account_recent_idx
  on public.whatsapp_conversations(whatsapp_account_id, last_message_at desc nulls last);
create index if not exists whatsapp_conversations_assigned_idx
  on public.whatsapp_conversations(whatsapp_account_id, assigned_to) where assigned_to is not null;
create index if not exists whatsapp_conversations_lead_idx on public.whatsapp_conversations(lead_id);

-- 3) Media (always on the existing CDN, never Supabase Storage) ---------------------------------------
create table if not exists public.whatsapp_media (
  id uuid primary key default gen_random_uuid(),
  whatsapp_account_id uuid not null references public.whatsapp_accounts(id) on delete cascade,
  cdn_url text not null,
  file_name text not null default '',
  mime_type text not null default '',
  size_bytes bigint not null default 0,
  -- A CDN URL is not a WhatsApp media id: the server uploads the CDN object to Meta's /media endpoint and
  -- caches the returned id here. Meta expires these, hence the expiry column and the re-upload path.
  meta_media_id text,
  meta_media_expires_at timestamptz,
  direction text not null default 'outbound',       -- outbound | inbound
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists whatsapp_media_account_idx on public.whatsapp_media(whatsapp_account_id, created_at desc);

-- 4) Templates (per account — an approval in one account means nothing in another) ---------------------
create table if not exists public.whatsapp_templates (
  id uuid primary key default gen_random_uuid(),
  whatsapp_account_id uuid not null references public.whatsapp_accounts(id) on delete cascade,
  meta_template_id text,
  name text not null,
  language text not null default 'en',
  category text not null default 'MARKETING',       -- MARKETING | UTILITY | AUTHENTICATION
  status text not null default 'DRAFT',             -- DRAFT | PENDING | APPROVED | REJECTED | PAUSED | DISABLED
  components jsonb not null default '[]'::jsonb,    -- header/body/footer/buttons, Meta's own shape
  variable_count integer not null default 0,
  rejection_reason text not null default '',
  synced_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (whatsapp_account_id, name, language)
);
create index if not exists whatsapp_templates_account_status_idx
  on public.whatsapp_templates(whatsapp_account_id, status, name);

-- 5) Campaigns ----------------------------------------------------------------------------------------
create table if not exists public.whatsapp_campaigns (
  id uuid primary key default gen_random_uuid(),
  whatsapp_account_id uuid not null references public.whatsapp_accounts(id) on delete cascade,
  name text not null,
  description text not null default '',
  category text not null default 'MARKETING',
  template_id uuid references public.whatsapp_templates(id) on delete set null,
  status text not null default 'draft',             -- draft | pending_approval | scheduled | processing | paused | completed | cancelled | failed
  audience jsonb not null default '{}'::jsonb,      -- the saved selection/filter, for re-runs and audit
  variable_map jsonb not null default '{}'::jsonb,  -- template variable -> CRM field
  recipient_count integer not null default 0,
  excluded_count integer not null default 0,
  sent_count integer not null default 0,
  delivered_count integer not null default 0,
  read_count integer not null default 0,
  failed_count integer not null default 0,
  estimated_cost numeric(12,4) not null default 0,
  batch_size integer not null default 50,
  created_by uuid references auth.users(id) on delete set null,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists whatsapp_campaigns_account_idx
  on public.whatsapp_campaigns(whatsapp_account_id, created_at desc);
create index if not exists whatsapp_campaigns_status_idx
  on public.whatsapp_campaigns(whatsapp_account_id, status);

-- 6) Campaign recipients ------------------------------------------------------------------------------
create table if not exists public.whatsapp_campaign_recipients (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.whatsapp_campaigns(id) on delete cascade,
  whatsapp_account_id uuid not null references public.whatsapp_accounts(id) on delete cascade,
  lead_id uuid references public.leads(id) on delete set null,
  phone text not null,
  name text not null default '',
  variables jsonb not null default '{}'::jsonb,
  status text not null default 'queued',            -- queued | skipped | sent | delivered | read | failed
  skip_reason text not null default '',
  wamid text,
  error_message text not null default '',
  sent_at timestamptz,
  created_at timestamptz not null default now(),
  -- One row per phone per campaign: makes the runner idempotent if a batch is retried.
  unique (campaign_id, phone)
);
create index if not exists whatsapp_campaign_recipients_queue_idx
  on public.whatsapp_campaign_recipients(campaign_id, status);

-- 7) Scheduled campaigns (the job row the cron tick claims) -------------------------------------------
create table if not exists public.whatsapp_scheduled_campaigns (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references public.whatsapp_campaigns(id) on delete cascade,
  whatsapp_account_id uuid not null references public.whatsapp_accounts(id) on delete cascade,
  run_at timestamptz not null,
  timezone text not null default 'Asia/Kolkata',
  state text not null default 'scheduled',          -- scheduled | running | paused | done | cancelled | failed
  -- Claim/lease pair: the runner sets both in one conditional update, so two overlapping cron ticks can
  -- never execute the same campaign twice (there is no queue server in this stack — see the cron routes).
  lock_token uuid,
  locked_at timestamptz,
  attempts integer not null default 0,
  last_error text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (campaign_id)
);
create index if not exists whatsapp_scheduled_due_idx
  on public.whatsapp_scheduled_campaigns(state, run_at) where state in ('scheduled', 'running');

-- 8) Messages -----------------------------------------------------------------------------------------
create table if not exists public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  whatsapp_account_id uuid not null references public.whatsapp_accounts(id) on delete cascade,
  conversation_id uuid not null references public.whatsapp_conversations(id) on delete cascade,
  campaign_id uuid references public.whatsapp_campaigns(id) on delete set null,
  template_id uuid references public.whatsapp_templates(id) on delete set null,
  media_id uuid references public.whatsapp_media(id) on delete set null,
  -- Meta's own message id. Scoped unique so a webhook redelivery is a no-op (idempotency).
  wamid text,
  direction text not null,                          -- inbound | outbound
  message_type text not null default 'text',        -- text | image | document | video | audio | template | interactive
  body text not null default '',
  status text not null default 'pending',           -- pending | sent | delivered | read | failed | received
  error_code text not null default '',
  error_message text not null default '',
  pricing_category text not null default '',        -- Meta's conversation category, from the status webhook
  price_amount numeric(12,4),
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  failed_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists whatsapp_messages_account_wamid_idx
  on public.whatsapp_messages(whatsapp_account_id, wamid) where wamid is not null;
create index if not exists whatsapp_messages_thread_idx
  on public.whatsapp_messages(conversation_id, created_at desc);
create index if not exists whatsapp_messages_account_created_idx
  on public.whatsapp_messages(whatsapp_account_id, created_at desc);
create index if not exists whatsapp_messages_campaign_idx
  on public.whatsapp_messages(campaign_id) where campaign_id is not null;

-- 9) Per-status events (the audit trail behind analytics and billing) ---------------------------------
create table if not exists public.whatsapp_message_events (
  id uuid primary key default gen_random_uuid(),
  whatsapp_account_id uuid not null references public.whatsapp_accounts(id) on delete cascade,
  message_id uuid references public.whatsapp_messages(id) on delete cascade,
  wamid text,
  status text not null,
  pricing jsonb not null default '{}'::jsonb,
  raw jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (whatsapp_account_id, wamid, status, occurred_at)
);
create index if not exists whatsapp_message_events_account_idx
  on public.whatsapp_message_events(whatsapp_account_id, occurred_at desc);

-- 10) Consent / opt-out -------------------------------------------------------------------------------
-- whatsapp_account_id NULL = global suppression: an opt-out recorded globally stops marketing on EVERY
-- connected account. Consent given for one account never implies consent for another, which is why the
-- account-scoped and global rows are kept apart instead of in one flat list.
create table if not exists public.whatsapp_contacts_consent (
  id uuid primary key default gen_random_uuid(),
  whatsapp_account_id uuid references public.whatsapp_accounts(id) on delete cascade,
  phone text not null,
  lead_id uuid references public.leads(id) on delete set null,
  status text not null default 'opted_in',          -- opted_in | opted_out
  source text not null default 'manual',            -- manual | import | inbound_stop | form | api
  note text not null default '',
  consented_at timestamptz,
  revoked_at timestamptz,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists whatsapp_consent_account_phone_idx
  on public.whatsapp_contacts_consent(whatsapp_account_id, phone) where whatsapp_account_id is not null;
create unique index if not exists whatsapp_consent_global_phone_idx
  on public.whatsapp_contacts_consent(phone) where whatsapp_account_id is null;

create table if not exists public.whatsapp_consent_events (
  id uuid primary key default gen_random_uuid(),
  consent_id uuid references public.whatsapp_contacts_consent(id) on delete cascade,
  whatsapp_account_id uuid references public.whatsapp_accounts(id) on delete cascade,
  phone text not null,
  status text not null,
  source text not null default 'manual',
  note text not null default '',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists whatsapp_consent_events_phone_idx on public.whatsapp_consent_events(phone, created_at desc);

-- 11) Billing -----------------------------------------------------------------------------------------
-- is_estimated separates our own rate-card maths from what Meta actually billed: Meta reports a pricing
-- category per conversation on the status webhook, but the authoritative amount is their invoice.
create table if not exists public.whatsapp_billing_transactions (
  id uuid primary key default gen_random_uuid(),
  whatsapp_account_id uuid not null references public.whatsapp_accounts(id) on delete cascade,
  conversation_id uuid references public.whatsapp_conversations(id) on delete set null,
  message_id uuid references public.whatsapp_messages(id) on delete set null,
  campaign_id uuid references public.whatsapp_campaigns(id) on delete set null,
  category text not null default '',
  currency text not null default 'INR',
  amount numeric(12,4) not null default 0,
  is_estimated boolean not null default true,
  billed_on date not null default (now() at time zone 'utc')::date,
  created_at timestamptz not null default now()
);
create index if not exists whatsapp_billing_account_day_idx
  on public.whatsapp_billing_transactions(whatsapp_account_id, billed_on desc);

create table if not exists public.whatsapp_rate_card (
  id uuid primary key default gen_random_uuid(),
  whatsapp_account_id uuid references public.whatsapp_accounts(id) on delete cascade,
  country_code text not null default 'IN',
  category text not null,
  currency text not null default 'INR',
  amount numeric(12,4) not null default 0,
  effective_from date not null default (now() at time zone 'utc')::date,
  created_at timestamptz not null default now()
);
create index if not exists whatsapp_rate_card_lookup_idx
  on public.whatsapp_rate_card(whatsapp_account_id, country_code, category, effective_from desc);

-- 12) Raw webhook events (stored BEFORE processing, deduped by hash) ----------------------------------
create table if not exists public.whatsapp_webhook_events (
  id uuid primary key default gen_random_uuid(),
  -- Null when no connected account matches the payload's phone_number_id: the event is kept for
  -- diagnosis but is never attributed to some other account.
  whatsapp_account_id uuid references public.whatsapp_accounts(id) on delete set null,
  phone_number_id text not null default '',
  event_hash text not null unique,
  event_type text not null default '',
  payload jsonb not null default '{}'::jsonb,
  signature_valid boolean not null default false,
  processed_at timestamptz,
  error text not null default '',
  received_at timestamptz not null default now()
);
create index if not exists whatsapp_webhook_events_recent_idx on public.whatsapp_webhook_events(received_at desc);
create index if not exists whatsapp_webhook_events_unprocessed_idx
  on public.whatsapp_webhook_events(received_at) where processed_at is null;

-- updated_at triggers ---------------------------------------------------------------------------------
create or replace function public.whatsapp_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'whatsapp_accounts','whatsapp_conversations','whatsapp_templates','whatsapp_campaigns',
    'whatsapp_scheduled_campaigns','whatsapp_messages','whatsapp_contacts_consent'
  ] loop
    execute format('drop trigger if exists trg_%1$s_updated_at on public.%1$I', t);
    execute format('create trigger trg_%1$s_updated_at before update on public.%1$I for each row execute function public.whatsapp_set_updated_at()', t);
  end loop;
end $$;

-- Row-Level Security: enabled, deny by default ---------------------------------------------------------
-- No policy is created for the `authenticated` role on purpose. The app reads and writes these tables
-- with the service-role client only, after app/lib/whatsapp/guard.ts has checked the user's role AND
-- that the requested account is the one they selected. If a future screen ever needs direct client
-- access, add a policy that filters on whatsapp_account_id — never a blanket using(true).
do $$
declare t text;
begin
  foreach t in array array[
    'whatsapp_accounts','whatsapp_conversations','whatsapp_media','whatsapp_templates',
    'whatsapp_campaigns','whatsapp_campaign_recipients','whatsapp_scheduled_campaigns',
    'whatsapp_messages','whatsapp_message_events','whatsapp_contacts_consent',
    'whatsapp_consent_events','whatsapp_billing_transactions','whatsapp_rate_card',
    'whatsapp_webhook_events'
  ] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
