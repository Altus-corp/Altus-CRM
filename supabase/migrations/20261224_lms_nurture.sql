-- LMS module · Phase 7 · Nurture series (Z5) and message templates (Z6).
--
-- A nurture series is an ordered list of short educational videos (one every N days) that an admin
-- builds per product. When a new video step is added, every CRM user (Ambassadors included) is told by
-- email, sent through Resend. Prospects get nothing from here. Each email is recorded once per user and
-- step, so nobody is emailed twice for the same video and failed ones can be sent again.
--
-- Same pattern as the other LMS files: public.lms_* tables, RLS on with no policies, every read and
-- write goes through the server. Run 20261223_lms_sales.sql first.

-- Message templates (Z6). One place for the texts the LMS sends. body and subject may use variables
-- such as {{name}}, {{video}}, {{series}}, {{link}}.
create table if not exists public.lms_message_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  used_for text not null default 'other'
    check (used_for in ('nurture_new_video', 'demo_share', 'learning_reminder', 'nudge', 'meet_invite', 'other')),
  channel text not null default 'email' check (channel in ('email', 'whatsapp', 'in_app')),
  subject text not null default '' check (length(subject) <= 200),
  body text not null default '' check (length(body) <= 4000),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists lms_message_templates_name_key on public.lms_message_templates (lower(btrim(name))) where status = 'active';
-- At most one active template per purpose and channel, so the system always knows which one to use.
create unique index if not exists lms_message_templates_use_key on public.lms_message_templates (used_for, channel)
  where status = 'active' and used_for <> 'other';
alter table public.lms_message_templates enable row level security;

-- Nurture series (Z5).
create table if not exists public.lms_nurture_series (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  product_id uuid references public.lead_products(id) on delete set null,
  description text not null default '' check (length(description) <= 500),
  every_days int not null default 2 check (every_days between 1 and 30),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists lms_nurture_series_name_key on public.lms_nurture_series (lower(btrim(name))) where status = 'active';
alter table public.lms_nurture_series enable row level security;

-- The videos of a series, in order. "Day" is position x every_days, worked out when shown.
create table if not exists public.lms_nurture_steps (
  id uuid primary key default gen_random_uuid(),
  series_id uuid not null references public.lms_nurture_series(id) on delete cascade,
  position int not null check (position >= 1),
  title text not null check (length(btrim(title)) between 1 and 160),
  topic text not null default '' check (length(topic) <= 160),
  video_url text not null check (video_url ~* '^https?://'),
  thumbnail_url text check (thumbnail_url is null or thumbnail_url ~* '^https?://'),
  duration_sec int check (duration_sec is null or duration_sec > 0),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lms_nurture_steps_series_idx on public.lms_nurture_steps (series_id, position);
alter table public.lms_nurture_steps enable row level security;

-- "New nurture video" emails: one row per step and user. status: sent | failed.
create table if not exists public.lms_nurture_emails (
  id uuid primary key default gen_random_uuid(),
  step_id uuid not null references public.lms_nurture_steps(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null,
  status text not null check (status in ('sent', 'failed')),
  error text check (error is null or length(error) <= 500),
  provider_id text,
  sent_at timestamptz not null default now(),
  unique (step_id, user_id)
);
create index if not exists lms_nurture_emails_step_idx on public.lms_nurture_emails (step_id, status);
alter table public.lms_nurture_emails enable row level security;

-- A demo video points at its series (the field exists since phase 2; it stayed empty because no series
-- could be picked before this table existed).
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'lms_demo_videos_nurture_series_fk') then
    update public.lms_demo_videos v set nurture_series_id = null
    where nurture_series_id is not null and not exists (select 1 from public.lms_nurture_series s where s.id = v.nurture_series_id);
    alter table public.lms_demo_videos add constraint lms_demo_videos_nurture_series_fk
      foreign key (nurture_series_id) references public.lms_nurture_series(id) on delete set null;
  end if;
end $$;

-- Series and templates get the same change history as the other LMS content.
alter table public.lms_content_log drop constraint if exists lms_content_log_entity_type_check;
alter table public.lms_content_log add constraint lms_content_log_entity_type_check
  check (entity_type in ('learning_video', 'demo_video', 'subject', 'feedback_form', 'nurture_series', 'message_template'));

-- Only the server (service role) reads and writes these tables.
revoke all on public.lms_message_templates, public.lms_nurture_series, public.lms_nurture_steps, public.lms_nurture_emails from anon, authenticated;
