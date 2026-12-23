-- LMS module · Phase 3 · Ambassador learning.
--
-- What each person has watched (saved by the player every 10 seconds), every FAQ attempt with its
-- answers, private notes per video, and the coaching alerts raised when an Ambassador is still below
-- the pass mark after all retakes (shown to his Sales Executive from phase 6).
--
-- Same pattern as the other LMS files: public.lms_* tables, RLS on with no policies, every read and
-- write goes through the server after app/lib/lms/guard.ts. Run 20261223_lms_foundation.sql and
-- 20261223_lms_content.sql first.

-- One row per person per learning video. furthest_sec only ever grows (the player cannot skip ahead of
-- it); watched_at is set once watch % reaches the "watched" rule. video_version is the version he
-- watched, so a new version with "require rewatch" can ask him to watch it again.
create table if not exists public.lms_learning_progress (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  video_id uuid not null references public.lms_learning_videos(id) on delete cascade,
  video_version int not null default 1,
  position_sec numeric(10, 2) not null default 0 check (position_sec >= 0),
  furthest_sec numeric(10, 2) not null default 0 check (furthest_sec >= 0),
  watch_pct numeric(5, 2) not null default 0 check (watch_pct between 0 and 100),
  watched_at timestamptz,
  started_at timestamptz not null default now(),
  last_heartbeat_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, video_id)
);
create index if not exists lms_learning_progress_video_idx on public.lms_learning_progress (video_id);

-- Every submitted FAQ attempt. answers keeps a copy of each question as it was asked, what was picked
-- and whether it was right, so later edits to the FAQ never change a recorded result.
create table if not exists public.lms_faq_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  video_id uuid not null references public.lms_learning_videos(id) on delete cascade,
  video_version int not null default 1,
  attempt_no int not null check (attempt_no >= 1),
  answers jsonb not null default '[]'::jsonb,
  correct_count int not null default 0,
  total int not null default 0,
  score_pct int not null default 0 check (score_pct between 0 and 100),
  pass_pct int not null default 70,
  passed boolean not null default false,
  submitted_at timestamptz not null default now(),
  unique (user_id, video_id, video_version, attempt_no)
);
create index if not exists lms_faq_attempts_user_idx on public.lms_faq_attempts (user_id, video_id);

-- Private notes: only the person who wrote them ever sees them.
create table if not exists public.lms_learning_notes (
  user_id uuid not null references auth.users(id) on delete cascade,
  video_id uuid not null references public.lms_learning_videos(id) on delete cascade,
  body text not null default '' check (length(body) <= 5000),
  updated_at timestamptz not null default now(),
  primary key (user_id, video_id)
);

-- Still below the pass mark after the last retake: his Sales Executive coaches him (A4 rule 4).
create table if not exists public.lms_coaching_alerts (
  id uuid primary key default gen_random_uuid(),
  ambassador_id uuid not null references auth.users(id) on delete cascade,
  video_id uuid not null references public.lms_learning_videos(id) on delete cascade,
  attempt_id uuid references public.lms_faq_attempts(id) on delete set null,
  wrong jsonb not null default '[]'::jsonb,
  status text not null default 'open' check (status in ('open', 'done')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null
);
create index if not exists lms_coaching_alerts_open_idx on public.lms_coaching_alerts (status, created_at desc);

alter table public.lms_learning_progress enable row level security;
alter table public.lms_faq_attempts enable row level security;
alter table public.lms_learning_notes enable row level security;
alter table public.lms_coaching_alerts enable row level security;
revoke all on public.lms_learning_progress, public.lms_faq_attempts, public.lms_learning_notes, public.lms_coaching_alerts from anon, authenticated;
