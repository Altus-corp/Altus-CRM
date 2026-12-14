-- Phases 4–6 · Demo videos, sharing, leads, prospect engagement, follow-ups, nurture,
-- templates and meetings (06 §4–7, F2, F6–F10).

-- ── Templates (Z6) ───────────────────────────────────────────────────────────────────
create type lms.template_channel as enum ('whatsapp', 'email', 'in_app');
create type lms.template_approval as enum ('approved', 'pending', 'rejected', 'not_required');
create table lms.message_templates (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check (purpose in (
    'demo_share', 'learning_reminder', 'nudge_ambassador', 'nudge_prospect', 'nurture_step',
    'meet_invite', 'login_invite', 'password_reset', 'task_update', 'weekly_report')),
  channel lms.template_channel not null,
  name text not null check (length(btrim(name)) between 2 and 80),
  subject text check (length(subject) <= 200),
  body text not null check (length(body) between 1 and 4000),
  provider_template_name text,
  approval_status lms.template_approval not null default 'pending',
  active boolean not null default true,
  updated_by uuid references lms.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (purpose, channel, name)
);
create trigger message_templates_updated_at before update on lms.message_templates
  for each row execute function lms.set_updated_at();

-- ── Feedback forms (Z4) ──────────────────────────────────────────────────────────────
create table lms.feedback_forms (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(btrim(name)) between 2 and 80),
  version integer not null default 1,
  show_on_end boolean not null default true,
  show_after_half boolean not null default true,
  show_before_start boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger feedback_forms_updated_at before update on lms.feedback_forms
  for each row execute function lms.set_updated_at();

create type lms.feedback_qtype as enum ('rating', 'single', 'multiple', 'dropdown', 'text', 'button');
create type lms.feedback_target as enum (
  'feedback_score', 'temperature', 'lead_needs', 'lead_team_size', 'task_time_preference',
  'lead_note', 'priority_task');
create table lms.feedback_questions (
  id uuid primary key default gen_random_uuid(),
  form_id uuid not null references lms.feedback_forms (id) on delete cascade,
  type lms.feedback_qtype not null,
  prompt text not null check (length(btrim(prompt)) between 2 and 300),
  options jsonb not null default '[]'::jsonb,          -- array of option labels
  maps_to lms.feedback_target not null,
  temperature_map jsonb not null default '{}'::jsonb,  -- option label → hot|warm|cold
  required boolean not null default false,
  position integer not null
);
create index feedback_questions_form_idx on lms.feedback_questions (form_id, position);

-- ── Demo and educational videos (Z3, AMB-10) ─────────────────────────────────────────
create sequence lms.demo_video_code_seq;
create sequence lms.educational_video_code_seq;
create type lms.demo_kind as enum ('demo', 'educational');
create type lms.demo_status as enum ('active', 'hidden', 'archived');

-- Nurture series is referenced by demo videos and references them back (steps).
create type lms.series_status as enum ('active', 'paused', 'archived');
create table lms.nurture_series (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(btrim(name)) between 2 and 80),
  product_id uuid references lms.products (id),
  interval_days integer not null default 2 check (interval_days between 1 and 60),
  window_start time not null default '10:00',
  window_end time not null default '19:00',
  skip_sundays boolean not null default true,
  skip_holidays boolean not null default true,
  stop_on_won boolean not null default true,
  stop_on_reply boolean not null default false,
  end_action text not null default 'task_call_prospect' check (end_action in ('task_call_prospect', 'none')),
  status lms.series_status not null default 'active',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (window_start < window_end)
);
create trigger nurture_series_updated_at before update on lms.nurture_series
  for each row execute function lms.set_updated_at();

create table lms.demo_videos (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  kind lms.demo_kind not null default 'demo',
  product_id uuid references lms.products (id),
  title text not null check (length(btrim(title)) between 2 and 160),
  description text not null default '' check (length(description) <= 2000),
  tag_id uuid references lms.tags (id),
  media_asset_id uuid references lms.media_assets (id),
  feedback_form_id uuid references lms.feedback_forms (id),
  nurture_series_id uuid references lms.nurture_series (id),
  who_can_send jsonb not null default '{"mode": "all"}'::jsonb,
  status lms.demo_status not null default 'hidden',
  created_by uuid references lms.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger demo_videos_updated_at before update on lms.demo_videos
  for each row execute function lms.set_updated_at();

create function lms.demo_video_code() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.code := case new.kind
      when 'demo' then 'DV-' || lpad(nextval('lms.demo_video_code_seq')::text, 3, '0')
      else 'EV-' || lpad(nextval('lms.educational_video_code_seq')::text, 3, '0')
    end;
  elsif new.code is distinct from old.code or new.kind is distinct from old.kind then
    raise exception 'a demo video''s code and kind never change (Z3 rule 1)'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger demo_videos_code before insert or update on lms.demo_videos
  for each row execute function lms.demo_video_code();

create table lms.nurture_steps (
  id uuid primary key default gen_random_uuid(),
  series_id uuid not null references lms.nurture_series (id) on delete cascade,
  position integer not null check (position > 0),
  day_offset integer not null check (day_offset >= 0),
  educational_video_id uuid not null references lms.demo_videos (id),
  channels text[] not null default array['email'],
  whatsapp_template_id uuid references lms.message_templates (id),
  email_template_id uuid references lms.message_templates (id),
  constraint nurture_steps_position unique (series_id, position) deferrable initially immediate
);

-- ── Leads (one lead per person, 06 §9.1) ─────────────────────────────────────────────
create sequence lms.lead_no_seq start 24001;
create type lms.temperature as enum ('hot', 'warm', 'cold');
create type lms.consent_status as enum ('granted', 'withdrawn', 'unknown');
create type lms.contact_status as enum ('active', 'not_interested', 'dnd');
create table lms.leads (
  id uuid primary key default gen_random_uuid(),
  lead_no text not null unique default ('LD-' || nextval('lms.lead_no_seq')::text),
  full_name text not null check (length(btrim(full_name)) between 2 and 120),
  mobile_e164 text not null unique check (mobile_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  email extensions.citext,
  company text check (length(company) <= 120),
  city text check (length(city) <= 80),
  relationship text check (length(relationship) <= 200),
  needs text[] not null default '{}',
  team_size text check (length(team_size) <= 40),
  best_time_to_call text check (length(best_time_to_call) <= 60),
  source text not null default 'ambassador_demo' check (source in ('ambassador_demo', 'manual')),
  stage_id uuid not null references lms.lead_stages (id),
  temperature lms.temperature,
  feedback_score smallint check (feedback_score between 0 and 10),
  owner_id uuid not null references lms.users (id),
  introducer_id uuid references lms.users (id),
  introducer_since date,
  consent_status lms.consent_status not null default 'unknown',
  consent_at timestamptz,
  consent_by uuid references lms.users (id),
  consent_withdrawn_at timestamptz,
  contact_status lms.contact_status not null default 'active',
  next_follow_up_at timestamptz,
  order_value numeric(12, 2) check (order_value >= 0),
  won_at timestamptz,
  created_by uuid references lms.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index leads_email_unique on lms.leads (email) where email is not null;
create index leads_owner_stage_idx on lms.leads (owner_id, stage_id);
create index leads_introducer_idx on lms.leads (introducer_id);
create index leads_created_idx on lms.leads (created_at);
create trigger leads_updated_at before update on lms.leads
  for each row execute function lms.set_updated_at();

create table lms.lead_products (
  lead_id uuid not null references lms.leads (id) on delete cascade,
  product_id uuid not null references lms.products (id),
  added_at timestamptz not null default now(),
  added_via_batch_id uuid,
  primary key (lead_id, product_id)
);

create table lms.dnd_entries (
  id uuid primary key default gen_random_uuid(),
  mobile_e164 text check (mobile_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  email extensions.citext,
  reason text not null check (length(btrim(reason)) between 2 and 300),
  source text not null check (source in ('manual', 'resolution', 'prospect_stop')),
  created_by uuid references lms.users (id),
  created_at timestamptz not null default now(),
  removed_at timestamptz,
  removed_by uuid references lms.users (id),
  check (mobile_e164 is not null or email is not null)
);
create unique index dnd_mobile_active on lms.dnd_entries (mobile_e164) where removed_at is null and mobile_e164 is not null;
create unique index dnd_email_active on lms.dnd_entries (email) where removed_at is null and email is not null;

create table lms.blocked_send_attempts (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references lms.users (id),
  mobile_e164 text,
  email extensions.citext,
  reason text not null check (reason in ('dnd', 'not_interested', 'withdrawn')),
  at timestamptz not null default now()
);
create index blocked_send_attempts_at_idx on lms.blocked_send_attempts (at);

-- True when nothing may be sent to this lead (06 §9.2, cover Rule 4).
create function lms.lead_is_blocked(l uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from lms.leads x
    where x.id = l and (
      x.contact_status <> 'active' or x.consent_status = 'withdrawn'
      or exists (
        select 1 from lms.dnd_entries d
        where d.removed_at is null
          and (d.mobile_e164 = x.mobile_e164 or (x.email is not null and d.email = x.email))
      )
    )
  )
$$;

-- ── Sharing (F6) ────────────────────────────────────────────────────────────────────
create table lms.share_batches (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null references lms.users (id),
  lead_id uuid not null references lms.leads (id),
  channels text[] not null,
  personal_line text check (length(personal_line) <= 300),
  message_rendered text not null,
  email_subject text,
  was_new_lead boolean not null,
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (sender_id, idempotency_key)
);
create index share_batches_sender_idx on lms.share_batches (sender_id, created_at desc);
create index share_batches_lead_idx on lms.share_batches (lead_id);

create table lms.share_channel_events (
  id bigint generated always as identity primary key,
  batch_id uuid not null references lms.share_batches (id) on delete cascade,
  kind text not null check (kind in ('whatsapp_opened', 'link_copied', 'email_send_requested', 'email_queued', 'nudge')),
  actor_id uuid references lms.users (id),
  at timestamptz not null default now()
);
create index share_channel_events_batch_idx on lms.share_channel_events (batch_id, at);

create table lms.tracked_links (
  id uuid primary key default gen_random_uuid(),
  token text not null unique check (token ~ '^[A-Za-z0-9]{22}$'),
  lead_id uuid not null references lms.leads (id),
  demo_video_id uuid not null references lms.demo_videos (id),
  source text not null check (source in ('share', 'nurture')),
  share_batch_id uuid references lms.share_batches (id),
  nurture_send_id uuid,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  first_opened_at timestamptz,
  open_count integer not null default 0,
  furthest_second integer not null default 0,
  watch_percent smallint not null default 0 check (watch_percent between 0 and 100),
  last_seq integer not null default 0,
  last_accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (share_batch_id, demo_video_id)
);
create index tracked_links_lead_idx on lms.tracked_links (lead_id);
create index tracked_links_unopened_idx on lms.tracked_links (created_at) where first_opened_at is null;

create function lms.block_sends_to_blocked_leads() returns trigger
language plpgsql security definer set search_path = '' as $$
declare target uuid;
begin
  if tg_table_name = 'tracked_links' then
    target := new.lead_id;
  elsif new.related_type = 'lead' then
    target := new.related_id;
  end if;
  if target is not null and lms.lead_is_blocked(target) then
    raise exception 'PROSPECT_BLOCKED: this person asked not to be contacted'
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger tracked_links_block before insert on lms.tracked_links
  for each row execute function lms.block_sends_to_blocked_leads();
create trigger outbound_messages_block before insert on lms.outbound_messages
  for each row execute function lms.block_sends_to_blocked_leads();

create table lms.link_events (
  id bigint generated always as identity primary key,
  link_id uuid not null references lms.tracked_links (id) on delete cascade,
  kind text not null check (kind in ('open', 'progress_summary', 'feedback', 'stop', 'expired_view', 'renew_request')),
  at timestamptz not null default now(),
  device jsonb not null default '{}'::jsonb,
  ip_hash text,
  detail jsonb
);
create index link_events_link_idx on lms.link_events (link_id, at);

create table lms.sender_video_stats (
  sender_id uuid not null references lms.users (id),
  demo_video_id uuid not null references lms.demo_videos (id),
  times_sent integer not null default 0,
  last_sent_at timestamptz,
  primary key (sender_id, demo_video_id)
);

create table lms.share_stop_requests (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references lms.leads (id),
  requested_by uuid not null references lms.users (id),
  reason text check (length(reason) <= 300),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by uuid references lms.users (id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index share_stop_one_pending on lms.share_stop_requests (lead_id) where status = 'pending';

create table lms.share_nudges (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references lms.leads (id),
  sender_id uuid not null references lms.users (id),
  channel text not null,
  at timestamptz not null default now()
);
create index share_nudges_lead_idx on lms.share_nudges (lead_id, sender_id, at desc);

-- ── Feedback responses (F7) ──────────────────────────────────────────────────────────
create table lms.feedback_responses (
  id uuid primary key default gen_random_uuid(),
  link_id uuid not null references lms.tracked_links (id),
  lead_id uuid not null references lms.leads (id),
  demo_video_id uuid not null references lms.demo_videos (id),
  form_id uuid not null references lms.feedback_forms (id),
  form_snapshot jsonb not null,
  answers jsonb not null,
  temperature lms.temperature,
  requested_call boolean not null default false,
  submitted_at timestamptz not null default now()
);
create index feedback_responses_lead_idx on lms.feedback_responses (lead_id);
create index feedback_responses_link_idx on lms.feedback_responses (link_id);

-- ── Follow-ups (F8) ──────────────────────────────────────────────────────────────────
create type lms.task_kind as enum (
  'demo_followup', 'priority_call', 'callback', 'retry', 'coaching', 'welcome_call',
  'series_end_call', 'action_point', 'renew_link', 'stop_request');
create type lms.task_status as enum ('open', 'in_progress', 'closed', 'cancelled');
create table lms.tasks (
  id uuid primary key default gen_random_uuid(),
  kind lms.task_kind not null,
  title text not null check (length(btrim(title)) between 3 and 200),
  details text check (length(details) <= 4000),
  lead_id uuid references lms.leads (id),
  ambassador_id uuid references lms.users (id),
  owner_id uuid not null references lms.users (id),
  priority text not null default 'normal' check (priority in ('normal', 'high')),
  due_at timestamptz not null,
  status lms.task_status not null default 'open',
  started_at timestamptz,
  closed_at timestamptz,
  closed_by uuid references lms.users (id),
  resolution_id uuid references lms.call_resolutions (id),
  outcome_notes text check (length(outcome_notes) <= 4000),
  draft jsonb not null default '{}'::jsonb,
  escalated_at timestamptz,
  source_type text,
  source_id uuid,
  created_by uuid references lms.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tasks_owner_idx on lms.tasks (owner_id, status, due_at);
create index tasks_new_followups_idx on lms.tasks (status, created_at) where kind = 'demo_followup' and started_at is null;
create index tasks_lead_idx on lms.tasks (lead_id);
create unique index tasks_one_open_per_source on lms.tasks (kind, source_id) where source_id is not null and status in ('open', 'in_progress');
create trigger tasks_updated_at before update on lms.tasks
  for each row execute function lms.set_updated_at();

create table lms.task_checklist_items (
  task_id uuid not null references lms.tasks (id) on delete cascade,
  key text not null check (key in ('call_ambassador', 'call_prospect')),
  done_at timestamptz,
  notes text check (length(notes) <= 2000),
  unreachable_reason text check (length(unreachable_reason) <= 200),
  primary key (task_id, key)
);

create table lms.lead_activities (
  id bigint generated always as identity primary key,
  lead_id uuid not null references lms.leads (id) on delete cascade,
  kind text not null check (kind in (
    'created', 'share', 'note', 'open', 'watch', 'feedback', 'task_created', 'task_closed',
    'call', 'whatsapp', 'email', 'meeting', 'stage_change', 'nurture_send', 'nurture_state',
    'dnd', 'not_interested', 'consent_withdrawn', 'owner_change', 'stop_request', 'nudge',
    'renew_request', 'field_change')),
  actor_id uuid references lms.users (id),
  occurred_at timestamptz not null default now(),
  summary text not null check (length(summary) <= 500),
  payload jsonb not null default '{}'::jsonb
);
create index lead_activities_lead_idx on lms.lead_activities (lead_id, occurred_at desc);

create table lms.call_logs (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references lms.leads (id) on delete cascade,
  user_id uuid not null references lms.users (id),
  channel text not null check (channel in ('phone', 'whatsapp', 'email', 'video')),
  counterpart text not null check (counterpart in ('prospect', 'ambassador')),
  resolution_id uuid references lms.call_resolutions (id),
  notes text check (length(notes) <= 2000),
  at timestamptz not null default now()
);
create index call_logs_lead_idx on lms.call_logs (lead_id, at);

create table lms.meetings (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references lms.leads (id),
  organizer_id uuid not null references lms.users (id),
  provider text not null default 'google_meet',
  provider_space_name text,
  join_url text,
  scheduled_for timestamptz not null,
  started_at timestamptz,
  ended_at timestamptz,
  duration_seconds integer,
  attendees jsonb not null default '[]'::jsonb,
  transcript_status text not null default 'not_requested'
    check (transcript_status in ('not_requested', 'pending', 'saved', 'unavailable')),
  transcript_path text,
  recording_url text,
  summary text check (length(summary) <= 10000),
  action_points jsonb not null default '[]'::jsonb,
  summary_drafted_by text check (summary_drafted_by in ('ai', 'user')),
  status text not null default 'scheduled' check (status in ('scheduled', 'done', 'cancelled')),
  created_at timestamptz not null default now()
);
create index meetings_organizer_idx on lms.meetings (organizer_id, scheduled_for);
create index meetings_lead_idx on lms.meetings (lead_id);

create table lms.integration_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references lms.users (id) on delete cascade,
  provider text not null check (provider in ('google')),
  scopes text[] not null default '{}',
  refresh_token_enc bytea,
  status text not null default 'connected' check (status in ('connected', 'error', 'revoked')),
  last_error text,
  created_at timestamptz not null default now(),
  unique (user_id, provider)
);

-- ── Nurture runs (F9) ────────────────────────────────────────────────────────────────
create table lms.nurture_runs (
  id uuid primary key default gen_random_uuid(),
  series_id uuid not null references lms.nurture_series (id),
  lead_id uuid not null references lms.leads (id),
  status text not null default 'running' check (status in ('running', 'paused', 'stopped', 'ended')),
  stop_reason text check (stop_reason in ('dnd', 'not_interested', 'opted_out', 'manual', 'won', 'replied')),
  stop_note text check (length(stop_note) <= 300),
  stopped_by uuid references lms.users (id),
  next_step_position integer not null default 1,
  next_send_at timestamptz,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  unique (series_id, lead_id)
);
create index nurture_runs_due_idx on lms.nurture_runs (next_send_at) where status = 'running';
create index nurture_runs_lead_idx on lms.nurture_runs (lead_id);

create function lms.nurture_run_no_restart() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status = 'stopped' and new.status <> 'stopped'
     and old.stop_reason in ('dnd', 'not_interested', 'opted_out') then
    raise exception 'a nurture run stopped for % can never restart (Z5 rule 2)', old.stop_reason
      using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger nurture_runs_no_restart before update on lms.nurture_runs
  for each row execute function lms.nurture_run_no_restart();

create table lms.nurture_sends (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references lms.nurture_runs (id) on delete cascade,
  step_id uuid not null references lms.nurture_steps (id),
  channel text not null,
  outbound_message_id uuid references lms.outbound_messages (id),
  link_id uuid references lms.tracked_links (id),
  sent_at timestamptz not null default now(),
  unique (run_id, step_id)
);
alter table lms.tracked_links add constraint tracked_links_nurture_send_fk
  foreign key (nurture_send_id) references lms.nurture_sends (id);

-- ── Weekly report schedules (M1, M2, Z8) ─────────────────────────────────────────────
create table lms.report_schedules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references lms.users (id) on delete cascade,
  report text not null check (report in ('team', 'demo_analytics', 'overview')),
  created_at timestamptz not null default now(),
  last_sent_on date,
  unique (user_id, report)
);

-- ── Scope helper for leads (04 §2) ───────────────────────────────────────────────────
create function lms.can_see_lead(l uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select lms.is_admin() or exists (
    select 1 from lms.leads x
    left join lms.ambassador_profiles p on p.user_id = x.introducer_id
    where x.id = l and (
      (lms.has_role('sales_executive') and (x.owner_id = lms.uid() or p.sales_executive_id = lms.uid()))
      or (lms.has_role('sales_manager') and (
            x.owner_id in (select lms.my_team_se_ids())
            or p.sales_executive_id in (select lms.my_team_se_ids())))
    )
  )
$$;

-- Ambassadors never read leads directly: this view exposes stage-only columns for the
-- leads they introduced or shared with (04 §5). It runs with the owner's rights and
-- filters on the caller.
create view lms.ambassador_leads with (security_barrier) as
  select l.id, l.full_name, l.company, l.city, l.temperature, l.contact_status,
         l.consent_status, s.label as stage_label, s.kind as stage_kind, l.created_at,
         l.introducer_id = lms.uid() as is_introducer
  from lms.leads l
  join lms.lead_stages s on s.id = l.stage_id
  where l.introducer_id = lms.uid()
     or exists (select 1 from lms.share_batches b where b.lead_id = l.id and b.sender_id = lms.uid());

-- ── RLS ─────────────────────────────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'message_templates', 'feedback_forms', 'feedback_questions', 'nurture_series',
    'demo_videos', 'nurture_steps', 'leads', 'lead_products', 'dnd_entries',
    'blocked_send_attempts', 'share_batches', 'share_channel_events', 'tracked_links',
    'link_events', 'sender_video_stats', 'share_stop_requests', 'share_nudges',
    'feedback_responses', 'tasks', 'task_checklist_items', 'lead_activities', 'call_logs',
    'meetings', 'integration_connections', 'nurture_runs', 'nurture_sends', 'report_schedules'
  ] loop
    execute format('alter table lms.%I enable row level security', t);
    execute format('revoke all on lms.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on lms.%I to lms_system', t);
    execute format('create policy system_all on lms.%I for all to lms_system using (true) with check (true)', t);
    if t <> 'integration_connections' then
      execute format('grant select on lms.%I to authenticated', t);
    end if;
  end loop;
end $$;
grant usage on all sequences in schema lms to lms_system;
grant execute on all functions in schema lms to authenticated, lms_system;
revoke all on lms.ambassador_leads from public, anon;
grant select on lms.ambassador_leads to authenticated;

create policy templates_read on lms.message_templates for select to authenticated using (lms.is_staff());
create policy forms_read on lms.feedback_forms for select to authenticated using (lms.is_staff());
create policy form_questions_read on lms.feedback_questions for select to authenticated using (lms.is_staff());
create policy series_read on lms.nurture_series for select to authenticated using (lms.is_staff());
create policy steps_read on lms.nurture_steps for select to authenticated using (lms.is_staff());
create policy demo_videos_read on lms.demo_videos for select to authenticated
  using (lms.is_admin() or (status = 'active' and kind = 'demo') or (lms.is_staff() and status <> 'archived'));
create policy leads_read on lms.leads for select to authenticated using (lms.can_see_lead(id));
create policy lead_products_read on lms.lead_products for select to authenticated using (lms.can_see_lead(lead_id));
create policy dnd_read on lms.dnd_entries for select to authenticated using (lms.is_staff());
create policy blocked_read on lms.blocked_send_attempts for select to authenticated
  using (sender_id = lms.uid() or lms.is_admin() or (lms.is_staff() and lms.in_scope_ambassador(sender_id)));
create policy batches_read on lms.share_batches for select to authenticated
  using (sender_id = lms.uid() or (lms.is_staff() and lms.can_see_lead(lead_id)));
create policy channel_events_read on lms.share_channel_events for select to authenticated
  using (exists (select 1 from lms.share_batches b where b.id = batch_id
                 and (b.sender_id = lms.uid() or (lms.is_staff() and lms.can_see_lead(b.lead_id)))));
create policy links_read on lms.tracked_links for select to authenticated
  using ((lms.is_staff() and lms.can_see_lead(lead_id))
         or exists (select 1 from lms.share_batches b where b.id = share_batch_id and b.sender_id = lms.uid()));
create policy link_events_read on lms.link_events for select to authenticated
  using (exists (select 1 from lms.tracked_links k where k.id = link_id and lms.is_staff() and lms.can_see_lead(k.lead_id)));
create policy sender_stats_read on lms.sender_video_stats for select to authenticated
  using (sender_id = lms.uid() or lms.is_admin() or (lms.is_staff() and lms.in_scope_ambassador(sender_id)));
create policy stop_requests_read on lms.share_stop_requests for select to authenticated
  using (requested_by = lms.uid() or (lms.is_staff() and lms.can_see_lead(lead_id)));
create policy nudges_read on lms.share_nudges for select to authenticated
  using (sender_id = lms.uid() or (lms.is_staff() and lms.can_see_lead(lead_id)));
create policy feedback_read on lms.feedback_responses for select to authenticated
  using (lms.is_staff() and lms.can_see_lead(lead_id));
create policy tasks_read on lms.tasks for select to authenticated
  using (owner_id = lms.uid() or lms.is_admin()
         or (lms.has_role('sales_manager') and owner_id in (select lms.my_team_se_ids())));
create policy checklist_read on lms.task_checklist_items for select to authenticated
  using (exists (select 1 from lms.tasks t where t.id = task_id
                 and (t.owner_id = lms.uid() or lms.is_admin()
                      or (lms.has_role('sales_manager') and t.owner_id in (select lms.my_team_se_ids())))));
create policy activities_read on lms.lead_activities for select to authenticated
  using (lms.is_staff() and lms.can_see_lead(lead_id));
create policy call_logs_read on lms.call_logs for select to authenticated
  using (lms.is_staff() and lms.can_see_lead(lead_id));
create policy meetings_read on lms.meetings for select to authenticated
  using (lms.is_staff() and lms.can_see_lead(lead_id));
create policy runs_read on lms.nurture_runs for select to authenticated
  using (lms.is_staff() and lms.can_see_lead(lead_id));
create policy sends_read on lms.nurture_sends for select to authenticated
  using (exists (select 1 from lms.nurture_runs r where r.id = run_id and lms.is_staff() and lms.can_see_lead(r.lead_id)));
create policy schedules_own on lms.report_schedules for select to authenticated using (user_id = lms.uid());

-- ── Default templates (Admin edits and approves them in Z6) ─────────────────────────
insert into lms.message_templates (purpose, channel, name, subject, body, approval_status) values
  ('demo_share', 'whatsapp', 'Demo share', null,
   E'Hi {{prospect}}, {{ambassador}} from Altus here. As we discussed, here are short videos about how Altus OS can help you:\n{{links}}\n{{personal_line}}\nReply STOP to opt out.', 'pending'),
  ('demo_share', 'email', 'Demo share', '{{ambassador}} shared Altus videos with you',
   E'Hi {{prospect}},\n\n{{ambassador}} shared these short videos about Altus OS with you:\n\n{{links}}\n\n{{personal_line}}\n\nTo stop these messages, open any link and choose "Stop messages".', 'not_required'),
  ('learning_reminder', 'whatsapp', 'Learning reminder', null,
   E'Hi {{ambassador}}, a quick reminder to continue your Altus learning:\n{{links}}', 'pending'),
  ('learning_reminder', 'email', 'Learning reminder', 'Continue your Altus learning',
   E'Hi {{ambassador}},\n\nA quick reminder to continue your Altus learning:\n\n{{links}}\n\n{{owner}}', 'not_required'),
  ('learning_reminder', 'in_app', 'Learning reminder', null,
   'Continue your learning: {{video}}', 'not_required'),
  ('nudge_prospect', 'whatsapp', 'Friendly nudge', null,
   E'Hi {{prospect}}, just checking you got the Altus videos {{ambassador}} shared:\n{{links}}\nReply STOP to opt out.', 'pending'),
  ('nudge_prospect', 'email', 'Friendly nudge', 'The Altus videos from {{ambassador}}',
   E'Hi {{prospect}},\n\nJust checking you got the videos {{ambassador}} shared:\n\n{{links}}', 'not_required'),
  ('nurture_step', 'email', 'Nurture video', '{{topic}}: a 3-minute Altus video',
   E'Hi {{prospect}},\n\nHere is a short video on {{topic}}:\n{{link}}\n\nTo stop these messages, open the link and choose "Stop messages".', 'not_required'),
  ('nurture_step', 'whatsapp', 'Nurture video', null,
   E'Hi {{prospect}}, here is a short video on {{topic}}: {{link}}\nReply STOP to opt out.', 'pending'),
  ('meet_invite', 'email', 'Meet invite', 'Video call with {{owner}} from Altus',
   E'Hi {{prospect}},\n\nJoin the call here: {{meet_link}}\nThis call is transcribed.\n\n{{owner}}', 'not_required'),
  ('meet_invite', 'whatsapp', 'Meet invite', null,
   E'Hi {{prospect}}, join our video call here: {{meet_link}} (this call is transcribed). {{owner}}', 'pending'),
  ('login_invite', 'email', 'Login invite', 'Your Altus LMS login',
   E'Hi {{name}},\n\nYour Altus LMS account is ready. Set your password here (the link works once and expires in 24 hours):\n\n{{link}}', 'not_required'),
  ('password_reset', 'email', 'Password reset', 'Reset your Altus LMS password',
   E'Hi {{name}},\n\nUse this link to set a new password (it works once and expires soon):\n\n{{link}}\n\nIf you did not ask for this, ignore this email.', 'not_required'),
  ('task_update', 'in_app', 'Update for the Ambassador', null,
   '{{owner}}: {{message}}', 'not_required'),
  ('weekly_report', 'email', 'Weekly report', 'Your weekly Altus LMS report',
   E'Hi {{name}},\n\n{{report}}\n\nOpen the LMS for details: {{link}}', 'not_required');

-- Default feedback form (Z4) — Admin edits it.
with f as (
  insert into lms.feedback_forms (name) values ('Demo feedback') returning id
)
insert into lms.feedback_questions (form_id, type, prompt, options, maps_to, temperature_map, required, position)
select f.id, q.type::lms.feedback_qtype, q.prompt, q.options::jsonb, q.maps_to::lms.feedback_target, q.tmap::jsonb, q.required, q.position
from f, (values
  ('single', 'Was this useful for your business?', '["Yes, very", "Somewhat", "Not really"]', 'temperature',
   '{"Yes, very": "hot", "Somewhat": "warm", "Not really": "cold"}', true, 1),
  ('rating', 'How likely are you to try Altus OS? (0–10)', '[]', 'feedback_score', '{}', false, 2),
  ('multiple', 'What are you looking for?', '["Inventory", "Accounts", "Sales tracking", "Production", "Reports"]', 'lead_needs', '{}', false, 3),
  ('dropdown', 'How big is your team?', '["1–10", "11–50", "51–200", "200+"]', 'lead_team_size', '{}', false, 4),
  ('dropdown', 'Best time to call you', '["Morning", "Afternoon", "Evening"]', 'task_time_preference', '{}', false, 5),
  ('text', 'Anything you would like to tell us?', '[]', 'lead_note', '{}', false, 6),
  ('button', 'Request a call', '["Request a call"]', 'priority_task', '{}', false, 7)
) as q(type, prompt, options, maps_to, tmap, required, position);
