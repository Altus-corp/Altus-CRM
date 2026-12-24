create table if not exists content_calendar_items (
  id uuid primary key default gen_random_uuid(),
  external_key text unique,
  source_tab text not null default 'app',
  is_archive boolean not null default false,
  post_date date,
  status text not null default 'Idea',
  objective text,
  content_type text,
  topic text,
  brief_context text,
  design_brief text,
  drive_link text,
  approval_status text,
  platforms_posted_on text[] not null default '{}',
  facebook_status text,
  instagram_status text,
  linkedin_status text,
  post_links jsonb not null default '{}'::jsonb,
  email_note text,
  whatsapp_note text,
  newsletter_note text,
  remarks text,
  raw jsonb not null default '{}'::jsonb,
  buffer_post_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
--> statement-breakpoint
create index if not exists content_calendar_items_date_idx on content_calendar_items (is_archive, post_date);
--> statement-breakpoint
create table if not exists content_idea_banks (
  id uuid primary key default gen_random_uuid(),
  external_key text unique,
  bank text not null check (bank in ('reel_video', 'hook_steps', 'carousel_ideas')),
  title text,
  content text,
  notes text,
  status text,
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
--> statement-breakpoint
create index if not exists content_idea_banks_bank_idx on content_idea_banks (bank);
--> statement-breakpoint
create table if not exists content_type_guides (
  id uuid primary key default gen_random_uuid(),
  external_key text unique,
  content_type text not null,
  required_fields text,
  caption_tips text,
  design_notes text,
  raw jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
--> statement-breakpoint
create table if not exists whatsapp_groups (
  id uuid primary key default gen_random_uuid(),
  external_key text unique,
  serial_no text,
  name text not null,
  whatsapp_link text,
  week1_day text,
  week2_day text,
  week3_day text,
  week4_day text,
  rules text,
  is_removed boolean not null default false,
  admin_only boolean not null default false,
  notes text,
  raw jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
--> statement-breakpoint
create table if not exists whatsapp_group_weeks (
  id bigserial primary key,
  group_id uuid not null references whatsapp_groups(id) on delete cascade,
  week_label text not null,
  week_date date,
  status text not null default '',
  notes text,
  updated_at timestamptz not null default now(),
  unique (group_id, week_label)
);
--> statement-breakpoint
create index if not exists whatsapp_group_weeks_date_idx on whatsapp_group_weeks (week_date, group_id);
