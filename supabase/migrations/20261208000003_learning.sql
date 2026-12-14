-- Phase 3 · Learning: content, FAQ, plans, watch tracking, tracker (06 §3, F1, F4, F5).

create type lms.media_provider as enum ('supabase_storage', 'external_url');
create type lms.media_status as enum ('uploading', 'processing', 'ready', 'failed');

create table lms.media_assets (
  id uuid primary key default gen_random_uuid(),
  provider lms.media_provider not null,
  provider_ref text not null check (length(provider_ref) between 3 and 1000),
  duration_seconds integer check (duration_seconds is null or duration_seconds > 0),
  thumbnail_path text,
  captions_path text,
  status lms.media_status not null default 'uploading',
  size_bytes bigint check (size_bytes is null or size_bytes >= 0),
  mime text,
  created_by uuid references lms.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint media_ready_has_duration check (status <> 'ready' or duration_seconds > 0)
);
create trigger media_assets_updated_at before update on lms.media_assets
  for each row execute function lms.set_updated_at();

create table lms.learning_paths (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 2 and 80),
  audience lms.lms_role not null,
  sequential_default boolean not null default true,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index learning_paths_one_default on lms.learning_paths (audience) where is_default;
alter table lms.ambassador_profiles
  add constraint ambassador_profiles_path_fk foreign key (learning_path_id) references lms.learning_paths (id);

create type lms.content_status as enum ('draft', 'published', 'archived');
create table lms.learning_videos (
  id uuid primary key default gen_random_uuid(),
  path_id uuid not null references lms.learning_paths (id),
  sr_no integer not null check (sr_no > 0),
  subject_id uuid references lms.subjects (id),
  title text not null check (length(btrim(title)) between 2 and 160),
  description text not null default '' check (length(description) <= 2000),
  ideal_day integer not null default 0 check (ideal_day >= 0 and ideal_day <= 365),
  is_required boolean not null default true,
  sequential_lock boolean,                                 -- null = path default (AMB-02)
  faq_required boolean not null default true,
  faq_pass_percent smallint not null default 70 check (faq_pass_percent between 0 and 100),
  faq_retakes smallint not null default 3 check (faq_retakes between 0 and 20),
  faq_shuffle boolean not null default true,
  status lms.content_status not null default 'draft',
  current_version_id uuid,
  published_at timestamptz,
  archived_at timestamptz,
  created_by uuid references lms.users (id),
  updated_by uuid references lms.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint learning_videos_sr_unique unique (path_id, sr_no) deferrable initially immediate
);
create trigger learning_videos_updated_at before update on lms.learning_videos
  for each row execute function lms.set_updated_at();

create table lms.learning_video_versions (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references lms.learning_videos (id) on delete cascade,
  version integer not null check (version > 0),
  media_asset_id uuid not null references lms.media_assets (id),
  require_rewatch boolean not null default false,
  published_at timestamptz,
  published_by uuid references lms.users (id),
  created_at timestamptz not null default now(),
  unique (video_id, version)
);
alter table lms.learning_videos add constraint learning_videos_version_fk
  foreign key (current_version_id) references lms.learning_video_versions (id);

create table lms.learning_video_tags (
  video_id uuid not null references lms.learning_videos (id) on delete cascade,
  tag_id uuid not null references lms.tags (id),
  primary key (video_id, tag_id)
);

create type lms.faq_type as enum ('single', 'multiple', 'true_false');
create table lms.faq_questions (
  id uuid primary key default gen_random_uuid(),
  video_id uuid not null references lms.learning_videos (id) on delete cascade,
  type lms.faq_type not null,
  prompt text not null check (length(btrim(prompt)) between 3 and 500),
  explanation text not null default '' check (length(explanation) <= 1000),
  position integer not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create index faq_questions_video_idx on lms.faq_questions (video_id, position);

create table lms.faq_options (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references lms.faq_questions (id) on delete cascade,
  label text not null check (length(btrim(label)) between 1 and 300),
  is_correct boolean not null default false,
  position integer not null
);
create index faq_options_question_idx on lms.faq_options (question_id, position);

create type lms.assignment_status as enum ('pending', 'completed');
create table lms.learning_assignments (
  id uuid primary key default gen_random_uuid(),
  ambassador_id uuid not null references lms.users (id) on delete cascade,
  video_id uuid not null references lms.learning_videos (id),
  ideal_date date not null,
  target_date date not null,
  target_overridden_by uuid references lms.users (id),
  target_overridden_at timestamptz,
  status lms.assignment_status not null default 'pending',
  completed_at timestamptz,
  version_id uuid references lms.learning_video_versions (id),
  created_at timestamptz not null default now(),
  unique (ambassador_id, video_id)
);
create index learning_assignments_amb_idx on lms.learning_assignments (ambassador_id, status);
create index learning_assignments_target_idx on lms.learning_assignments (target_date) where status = 'pending';
create index learning_assignments_video_idx on lms.learning_assignments (video_id);

create table lms.watch_progress (
  assignment_id uuid primary key references lms.learning_assignments (id) on delete cascade,
  furthest_second integer not null default 0 check (furthest_second >= 0),
  last_position integer not null default 0 check (last_position >= 0),
  watched_seconds integer not null default 0 check (watched_seconds >= 0),
  watch_percent smallint not null default 0 check (watch_percent between 0 and 100),
  watched_on timestamptz,
  last_accepted_at timestamptz,
  updated_at timestamptz not null default now()
);

create table lms.watch_sessions (
  id uuid primary key,
  assignment_id uuid not null references lms.learning_assignments (id) on delete cascade,
  started_at timestamptz not null default now(),
  last_seq integer not null default 0,
  last_heartbeat_at timestamptz,
  ended_furthest integer,
  device jsonb not null default '{}'::jsonb
);
create index watch_sessions_assignment_idx on lms.watch_sessions (assignment_id);

create table lms.faq_attempts (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references lms.learning_assignments (id) on delete cascade,
  attempt_no integer not null check (attempt_no > 0),
  question_snapshot jsonb not null,            -- questions + options (with correctness) at start
  started_at timestamptz not null default now(),
  submitted_at timestamptz,
  score_percent smallint check (score_percent between 0 and 100),
  passed boolean,
  unique (assignment_id, attempt_no)
);

create table lms.faq_attempt_answers (
  attempt_id uuid not null references lms.faq_attempts (id) on delete cascade,
  question_id uuid not null,
  selected_option_ids uuid[] not null,
  is_correct boolean not null,
  primary key (attempt_id, question_id)
);

create table lms.faq_attempt_grants (
  id uuid primary key default gen_random_uuid(),
  assignment_id uuid not null references lms.learning_assignments (id) on delete cascade,
  granted_by uuid not null references lms.users (id),
  reason text check (length(reason) <= 300),
  created_at timestamptz not null default now()
);

create table lms.learning_notes (
  ambassador_id uuid not null references lms.users (id) on delete cascade,
  video_id uuid not null references lms.learning_videos (id) on delete cascade,
  body text not null check (length(body) <= 5000),
  updated_at timestamptz not null default now(),
  primary key (ambassador_id, video_id)
);

create table lms.learning_reminders (
  id uuid primary key default gen_random_uuid(),
  ambassador_id uuid not null references lms.users (id) on delete cascade,
  sent_by uuid references lms.users (id),
  channel text not null check (channel in ('whatsapp', 'email', 'in_app')),
  assignment_ids uuid[] not null,
  sent_on date not null,
  outbound_message_id uuid references lms.outbound_messages (id),
  led_to_watch_at timestamptz,
  created_at timestamptz not null default now(),
  unique (ambassador_id, sent_on)
);

create type lms.escalation_kind as enum ('learning_delay', 'followup_not_started', 'low_faq');
create table lms.escalations (
  id uuid primary key default gen_random_uuid(),
  kind lms.escalation_kind not null,
  subject_type text not null,
  subject_id uuid not null,
  owner_id uuid references lms.users (id),
  manager_id uuid references lms.users (id),
  title text not null,
  opened_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolution text,
  called_at timestamptz,
  called_by uuid references lms.users (id)
);
create unique index escalations_one_open on lms.escalations (kind, subject_id) where resolved_at is null;
create index escalations_manager_idx on lms.escalations (manager_id) where resolved_at is null;

-- Delay days are computed, never stored (06 §9.7). Calendar days (Z7 "Day counting").
create function lms.delay_days(target date, watched_on timestamptz, status lms.assignment_status, today date)
returns integer language sql immutable as $$
  select case
    when status = 'completed' or watched_on is not null
      then greatest(0, (watched_on at time zone 'Asia/Kolkata')::date - target)
    else greatest(0, today - target)
  end
$$;

-- Media bucket: private; playback only through short-lived signed URLs (05 §9).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('lms-media', 'lms-media', false, 524288000,
        array['video/mp4', 'video/webm', 'image/jpeg', 'image/png', 'image/webp', 'text/vtt'])
on conflict (id) do nothing;

-- Default Ambassador path.
insert into lms.learning_paths (name, audience, sequential_default, is_default)
values ('Ambassador onboarding', 'ambassador', true, true);

-- ── RLS ─────────────────────────────────────────────────────────────────────────────
do $$
declare t text;
begin
  foreach t in array array[
    'media_assets', 'learning_paths', 'learning_videos', 'learning_video_versions',
    'learning_video_tags', 'faq_questions', 'faq_options', 'learning_assignments',
    'watch_progress', 'watch_sessions', 'faq_attempts', 'faq_attempt_answers',
    'faq_attempt_grants', 'learning_notes', 'learning_reminders', 'escalations'
  ] loop
    execute format('alter table lms.%I enable row level security', t);
    execute format('revoke all on lms.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on lms.%I to lms_system', t);
    execute format('create policy system_all on lms.%I for all to lms_system using (true) with check (true)', t);
  end loop;
end $$;

grant select on lms.learning_paths, lms.learning_videos, lms.learning_video_versions,
  lms.learning_video_tags, lms.learning_assignments, lms.watch_progress, lms.faq_attempts,
  lms.faq_attempt_answers, lms.faq_attempt_grants, lms.learning_notes, lms.learning_reminders,
  lms.escalations, lms.media_assets, lms.faq_questions, lms.faq_options, lms.watch_sessions
  to authenticated;

create function lms.can_see_assignment(a uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from lms.learning_assignments x
    where x.id = a and (x.ambassador_id = lms.uid() or lms.in_scope_ambassador(x.ambassador_id))
  )
$$;
grant execute on function lms.can_see_assignment(uuid) to authenticated, lms_system;

create policy paths_read on lms.learning_paths for select to authenticated using (true);
create policy videos_read on lms.learning_videos for select to authenticated
  using (lms.is_admin() or lms.has_role('sales_manager')
         or status = 'published'
         or exists (select 1 from lms.learning_assignments a
                    where a.video_id = learning_videos.id and a.ambassador_id = lms.uid()));
create policy versions_read on lms.learning_video_versions for select to authenticated using (true);
create policy video_tags_read on lms.learning_video_tags for select to authenticated using (true);
-- Correct answers are Admin/Manager(view) only; learners get questions via the attempt service.
create policy faq_questions_read on lms.faq_questions for select to authenticated
  using (lms.is_admin() or lms.has_role('sales_manager'));
create policy faq_options_read on lms.faq_options for select to authenticated
  using (lms.is_admin() or lms.has_role('sales_manager'));
create policy media_read on lms.media_assets for select to authenticated using (lms.is_staff());
create policy assignments_read on lms.learning_assignments for select to authenticated
  using (ambassador_id = lms.uid() or lms.in_scope_ambassador(ambassador_id));
create policy progress_read on lms.watch_progress for select to authenticated
  using (lms.can_see_assignment(assignment_id));
create policy sessions_read on lms.watch_sessions for select to authenticated
  using (lms.is_staff() and lms.can_see_assignment(assignment_id));
-- Attempts: the learner reads their own (the service strips scores); staff in scope.
create policy attempts_read on lms.faq_attempts for select to authenticated
  using (lms.can_see_assignment(assignment_id));
create policy attempt_answers_read on lms.faq_attempt_answers for select to authenticated
  using (exists (select 1 from lms.faq_attempts f where f.id = attempt_id and lms.can_see_assignment(f.assignment_id)));
create policy grants_read on lms.faq_attempt_grants for select to authenticated
  using (lms.is_staff() and lms.can_see_assignment(assignment_id));
-- Notes are private, even from staff (A3 rule 6).
create policy notes_own on lms.learning_notes for select to authenticated using (ambassador_id = lms.uid());
-- Reminders and escalations are staff-only (cover Rule 3).
create policy reminders_staff on lms.learning_reminders for select to authenticated
  using (lms.is_staff() and lms.in_scope_ambassador(ambassador_id));
create policy escalations_staff on lms.escalations for select to authenticated
  using (lms.is_admin() or manager_id = lms.uid() or owner_id = lms.uid());
