-- Phase 7: Manager and Admin analytics (M1, M2, Z8), nightly rollups and weekly reports.

-- ── Nightly rollups (06 §8 `daily_metrics_*`, 08 §6) ─────────────────────────────────
-- Rebuilt idempotently per date by `analytics.rollup` (delete the day, insert it again).
-- Dashboards read closed days from here and add today's live numbers, so they stay fast
-- without showing stale data. Only additive counts live here, so any range sums exactly.

-- Demo links sent per day, sender and video (M2 video × week matrix, weekly trend).
create table lms.daily_metrics_demo (
  day date not null,
  sender_id uuid not null references lms.users (id) on delete cascade,
  demo_video_id uuid not null references lms.demo_videos (id) on delete cascade,
  links integer not null check (links >= 0),
  primary key (day, sender_id, demo_video_id)
);

-- Learning watch sessions per day and video, with where the short ones ended (Z1, Z8).
create table lms.daily_metrics_learning (
  day date not null,
  video_id uuid not null references lms.learning_videos (id) on delete cascade,
  sessions integer not null check (sessions >= 0),
  ended_below_90 integer not null check (ended_below_90 >= 0),
  primary key (day, video_id)
);

create table lms.daily_metrics_dropoff (
  day date not null,
  video_id uuid not null references lms.learning_videos (id) on delete cascade,
  bucket_second integer not null check (bucket_second >= 0),
  sessions integer not null check (sessions > 0),
  primary key (day, video_id, bucket_second)
);

-- A daily snapshot of every Ambassador's learning state (M1 week-on-week trend, reports).
-- Past states can't be recomputed later, so this is the only record of them.
create table lms.daily_metrics_ambassador (
  day date not null,
  ambassador_id uuid not null references lms.users (id) on delete cascade,
  sales_executive_id uuid references lms.users (id) on delete set null,
  total integer not null,
  done integer not null,
  delayed_videos integer not null,
  stage text not null check (stage in ('not_started', 'in_progress', 'delayed', 'complete')),
  faq_avg smallint,
  primary key (day, ambassador_id)
);
create index daily_metrics_ambassador_se_idx on lms.daily_metrics_ambassador (sales_executive_id, day);

do $$
declare t text;
begin
  foreach t in array array['daily_metrics_demo', 'daily_metrics_learning', 'daily_metrics_dropoff',
                           'daily_metrics_ambassador'] loop
    execute format('alter table lms.%I enable row level security', t);
    execute format('grant select, insert, update, delete on lms.%I to lms_system', t);
    execute format('create policy system_all on lms.%I for all to lms_system using (true) with check (true)', t);
  end loop;
end $$;

-- ── Indexes for period aggregates (M2 reads links by send time) ─────────────────────
create index tracked_links_created_idx on lms.tracked_links (created_at);
create index tracked_links_video_idx on lms.tracked_links (demo_video_id, created_at);
create index watch_sessions_started_idx on lms.watch_sessions (started_at);
create index nurture_runs_started_idx on lms.nurture_runs (started_at);

-- ── Weekly report schedules: who may change them goes through the API (system role) ──
grant select, insert, update, delete on lms.report_schedules to lms_system;

insert into lms.job_schedules (name, job_type, cron, timezone) values
  ('analytics.rollup', 'analytics.rollup', '0 1 * * *', 'Asia/Kolkata'),
  ('reports.weekly', 'reports.weekly', '0 9 * * 1', 'Asia/Kolkata')
on conflict (name) do nothing;
-- Which days have a finished rollup. Dashboards read rollups only for these days and compute
-- every other day (today, or a night the job didn't run) live, so a missed run is never wrong.
create table lms.daily_metrics_builds (
  day date primary key,
  built_at timestamptz not null default now()
);
alter table lms.daily_metrics_builds enable row level security;
grant select, insert, update, delete on lms.daily_metrics_builds to lms_system;
create policy system_all on lms.daily_metrics_builds for all to lms_system using (true) with check (true);
