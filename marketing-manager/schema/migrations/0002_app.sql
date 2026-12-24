alter table sender_accounts
  add column kind text not null default 'smtp',
  add column managed_by_kartik boolean not null default false,
  add column smtp_host text, add column smtp_port int, add column smtp_security text,
  add column imap_host text, add column imap_port int, add column username text,
  add column secret_ciphertext text, add column secret_last4 text,
  add column note text, add column last_test jsonb, add column updated_at timestamptz default now();
--> statement-breakpoint
alter table campaigns
  add column description text,
  add column workflow jsonb not null default '{"nodes":[],"edges":[]}'::jsonb,
  add column start_at timestamptz, add column end_at timestamptz,
  add column live_enabled boolean not null default false,
  add column color text, add column updated_at timestamptz default now();
--> statement-breakpoint
create table email_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null, subject text not null default '',
  mode text not null default 'blocks' check (mode in ('blocks','html')),
  blocks jsonb not null default '[]'::jsonb, html text not null default '',
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
--> statement-breakpoint
create table api_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null, prefix text not null, key_hash text unique not null,
  created_at timestamptz not null default now(), last_used_at timestamptz, revoked_at timestamptz
);
--> statement-breakpoint
create table app_settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
--> statement-breakpoint
create table activity_events (
  id bigserial primary key,
  kind text not null, title text not null, detail jsonb not null default '{}'::jsonb,
  account_key text, campaign_id uuid, source text not null default 'app',
  created_at timestamptz not null default now()
);
--> statement-breakpoint
create index activity_events_created_idx on activity_events (created_at desc);
--> statement-breakpoint
create table dashboards (
  id uuid primary key default gen_random_uuid(),
  name text not null, theme text not null default 'forest',
  widgets jsonb not null default '[]'::jsonb, layout jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
--> statement-breakpoint
create table buffer_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null, token_ciphertext text not null, token_last4 text,
  organizations jsonb not null default '[]'::jsonb, channels jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(), last_synced_at timestamptz, last_error text
);
--> statement-breakpoint
create table social_posts (
  id uuid primary key default gen_random_uuid(),
  buffer_account_id uuid references buffer_accounts(id) on delete set null,
  channel_ids text[] not null default '{}', text text not null default '',
  media jsonb not null default '[]'::jsonb,
  mode text not null default 'addToQueue', due_at timestamptz,
  status text not null default 'draft' check (status in ('draft','pending_approval','queued','scheduled','sent','error')),
  buffer_post_ids jsonb not null default '[]'::jsonb, error text,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
