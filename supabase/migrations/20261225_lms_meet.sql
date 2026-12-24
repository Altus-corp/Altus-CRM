-- LMS module · Phase 9 · Instant Google Meet and the saved transcript (screen R5, workflow F10).
--
-- The Meet itself is created by the CRM's own Google Meet code and stays in public.lead_google_meetings
-- (with the recording / transcript links its cron already fetches). These tables only add what the LMS
-- needs on top of it:
--   lms_meets            · one row per Meet: who was invited, the transcript text, who attended and for
--                          how long, the summary and action points the Sales Executive saved
--   lms_transcript_views · every time someone opens a transcript (owner, his Manager or Admin only)
-- Action points become Demo follow-ups of kind 'action' (no WMS tasks).
--
-- Same pattern as the other LMS files: RLS on with no policies, every read and write goes through the
-- server. Run 20261223_lms_sales.sql first (it creates lms_followups).

create table if not exists public.lms_meets (
  id uuid primary key default gen_random_uuid(),
  meeting_id uuid not null unique references public.lead_google_meetings(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  followup_id uuid references public.lms_followups(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  -- invite: [{ "name", "role": prospect|ambassador|manager|other, "via": whatsapp|email|calendar }]
  invited jsonb not null default '[]'::jsonb check (jsonb_typeof(invited) = 'array'),
  invite_message text check (invite_message is null or length(invite_message) <= 2000),
  -- pending: not fetched yet · saved: transcript text saved · none: Google has no transcript (minutes by hand)
  -- · manual: no transcript, minutes typed by the Sales Executive
  transcript_status text not null default 'pending' check (transcript_status in ('pending', 'saved', 'none', 'manual')),
  transcript_text text check (transcript_text is null or length(transcript_text) <= 400000),
  transcript_source text check (transcript_source is null or transcript_source in ('meet', 'doc')),
  started_at timestamptz,
  ended_at timestamptz,
  attendees jsonb not null default '[]'::jsonb check (jsonb_typeof(attendees) = 'array'),
  checked_at timestamptz,
  check_note text check (check_note is null or length(check_note) <= 500),
  summary text check (summary is null or length(summary) <= 4000),
  -- action points: [{ "text", "owner_id", "due_at", "followup_id" }]
  actions jsonb not null default '[]'::jsonb check (jsonb_typeof(actions) = 'array'),
  ai_drafted boolean not null default false,
  saved_at timestamptz,
  saved_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lms_meets_lead_idx on public.lms_meets (lead_id);
create index if not exists lms_meets_status_idx on public.lms_meets (transcript_status);
alter table public.lms_meets enable row level security;

create table if not exists public.lms_transcript_views (
  id uuid primary key default gen_random_uuid(),
  meet_id uuid not null references public.lms_meets(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  viewed_at timestamptz not null default now()
);
create index if not exists lms_transcript_views_meet_idx on public.lms_transcript_views (meet_id, viewed_at desc);
alter table public.lms_transcript_views enable row level security;

-- Action points from a Meet summary are Demo follow-ups of kind 'action', linked to their Meet.
alter table public.lms_followups add column if not exists meet_id uuid references public.lms_meets(id) on delete set null;
alter table public.lms_followups drop constraint if exists lms_followups_kind_check;
alter table public.lms_followups add constraint lms_followups_kind_check check (kind in ('demo', 'retry', 'coaching', 'action'));
create index if not exists lms_followups_meet_idx on public.lms_followups (meet_id) where meet_id is not null;

-- Only the server (service role) reads and writes these tables.
revoke all on public.lms_meets, public.lms_transcript_views from anon, authenticated;
