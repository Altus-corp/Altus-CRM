-- LMS module · Phase 6 · Sales Executive: demo follow-ups (R1, R4), the Ambassador learning tracker with
-- its staff-only columns (R6) and the FAQ answers drawer (R7).
--
-- A demo follow-up is the LMS's own checklist item for a demo lead (no WMS task): every demo send opens
-- one for the lead's owner (one open item per lead), a "Request a call" from the watch page makes it a
-- priority, and closing it writes the call resolution, stage and next follow-up to the CRM lead through
-- the CRM's own lead actions. The same list also holds retries (prospect unreachable) and coaching items
-- (an Ambassador's FAQ went wrong).
--
-- Same pattern as the other LMS files: public.lms_* tables, RLS on with no policies, every read and
-- write goes through the server. Run 20261223_lms_feedback.sql first.

create table if not exists public.lms_followups (
  id uuid primary key default gen_random_uuid(),
  kind text not null default 'demo' check (kind in ('demo', 'retry', 'coaching')),
  -- demo / retry: the lead, its product work record and the send that opened it
  lead_id uuid references public.leads(id) on delete cascade,
  assignment_id uuid references public.lead_product_assignments(id) on delete set null,
  share_id uuid references public.lms_demo_shares(id) on delete set null,
  owner_id uuid references auth.users(id) on delete set null,
  -- the Ambassador who sent the demo (demo / retry) or who needs coaching (coaching)
  ambassador_id uuid references auth.users(id) on delete set null,
  -- coaching: the video, the attempt and its wrong answers as they were asked
  video_id uuid references public.lms_learning_videos(id) on delete cascade,
  attempt_id uuid references public.lms_faq_attempts(id) on delete set null,
  wrong jsonb not null default '[]'::jsonb check (jsonb_typeof(wrong) = 'array'),
  title text not null check (length(btrim(title)) between 1 and 300),
  due_at timestamptz not null,
  priority boolean not null default false,
  status text not null default 'open' check (status in ('open', 'closed')),
  started_at timestamptz,
  -- the checklist (R4), saved as a draft until the item is closed
  amb_done boolean not null default false,
  amb_note text check (amb_note is null or length(amb_note) <= 2000),
  amb_reason text check (amb_reason is null or length(amb_reason) <= 200),
  prospect_done boolean not null default false,
  prospect_note text check (prospect_note is null or length(prospect_note) <= 2000),
  prospect_reason text check (prospect_reason is null or length(prospect_reason) <= 200),
  resolution_id uuid references public.lead_resolutions(id) on delete set null,
  stage_id uuid references public.lead_stages(id) on delete set null,
  next_step text check (next_step is null or next_step in ('meeting', 'call_back', 'more_videos', 'not_interested', 'dnd')),
  next_at timestamptz,
  tell_ambassador boolean not null default false,
  close_note text check (close_note is null or length(close_note) <= 2000),
  closed_at timestamptz,
  closed_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- One open demo follow-up per lead; a second send to the same person adds to it.
create unique index if not exists lms_followups_open_lead_key on public.lms_followups (lead_id) where status = 'open' and kind in ('demo', 'retry');
-- One open coaching item per Ambassador and video.
create unique index if not exists lms_followups_open_coaching_key on public.lms_followups (ambassador_id, video_id) where status = 'open' and kind = 'coaching';
create index if not exists lms_followups_status_idx on public.lms_followups (status, due_at);
create index if not exists lms_followups_owner_idx on public.lms_followups (owner_id, status);
create index if not exists lms_followups_closed_idx on public.lms_followups (closed_at desc) where status = 'closed';

-- Target date per Ambassador and video (R6). Without a row the target is the video's ideal watch date.
create table if not exists public.lms_learning_targets (
  ambassador_id uuid not null references auth.users(id) on delete cascade,
  video_id uuid not null references public.lms_learning_videos(id) on delete cascade,
  target_date date not null,
  set_by uuid references auth.users(id) on delete set null,
  set_at timestamptz not null default now(),
  primary key (ambassador_id, video_id)
);
-- Every change of a target date, with who changed it and when.
create table if not exists public.lms_learning_target_log (
  id uuid primary key default gen_random_uuid(),
  ambassador_id uuid not null references auth.users(id) on delete cascade,
  video_id uuid not null references public.lms_learning_videos(id) on delete cascade,
  old_date date,
  new_date date not null,
  changed_by uuid references auth.users(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists lms_learning_target_log_idx on public.lms_learning_target_log (ambassador_id, video_id, changed_at desc);

-- Learning reminders sent to an Ambassador (R6). In-app ones show on his My learning page until he
-- closes them; WhatsApp and email ones are opened from the sender's own phone or mail.
create table if not exists public.lms_learning_reminders (
  id uuid primary key default gen_random_uuid(),
  ambassador_id uuid not null references auth.users(id) on delete cascade,
  sent_by uuid references auth.users(id) on delete set null,
  channel text not null check (channel in ('in_app', 'whatsapp', 'email')),
  video_ids uuid[] not null default '{}',
  message text not null check (length(message) between 1 and 4000),
  seen_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists lms_learning_reminders_amb_idx on public.lms_learning_reminders (ambassador_id, created_at desc);

-- "Allow one more attempt" (R7): each row is one attempt above the video's retake limit, for one
-- Ambassador and one version of the video.
create table if not exists public.lms_faq_extra_attempts (
  id uuid primary key default gen_random_uuid(),
  ambassador_id uuid not null references auth.users(id) on delete cascade,
  video_id uuid not null references public.lms_learning_videos(id) on delete cascade,
  video_version int not null default 1,
  granted_by uuid references auth.users(id) on delete set null,
  granted_at timestamptz not null default now()
);
create index if not exists lms_faq_extra_attempts_idx on public.lms_faq_extra_attempts (ambassador_id, video_id);

alter table public.lms_followups enable row level security;
alter table public.lms_learning_targets enable row level security;
alter table public.lms_learning_target_log enable row level security;
alter table public.lms_learning_reminders enable row level security;
alter table public.lms_faq_extra_attempts enable row level security;
revoke all on public.lms_followups, public.lms_learning_targets, public.lms_learning_target_log, public.lms_learning_reminders, public.lms_faq_extra_attempts from anon, authenticated;
