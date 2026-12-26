-- Proof library and "what to send next" (NGOG): real Google and LinkedIn review photos, proof videos,
-- ready messages per situation (3 per channel), every send logged, and per-situation learning stats
-- (Thompson sampling: which message and which proof gets people to open, reply and move forward).
create table if not exists marketing.proof_assets (
  id serial primary key,
  kind text not null check (kind in ('google_review','linkedin_review','video')),
  person text not null,
  headline text,            -- LinkedIn: title and company; video: the story line
  body text,                -- the review's own words (read from the photo)
  rating smallint,
  image_path text,          -- /proof/... served by the CRM
  thumb_path text,
  video_link text,
  industries text[] not null default '{}',   -- template_niche_proof.value matches
  programs text[] not null default '{PSO,BSS}',
  quality smallint not null default 50,
  source_file text unique,
  active boolean not null default true,
  position int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists proof_assets_kind on marketing.proof_assets (kind) where active;

create table if not exists marketing.quick_messages (
  id serial primary key,
  situation text not null,
  channel text not null check (channel in ('email','whatsapp')),
  variant smallint not null,
  name text not null,
  subject text,
  body text not null,
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (situation, channel, variant)
);

create table if not exists marketing.proof_sends (
  id bigserial primary key,
  token text not null unique,
  lead_id uuid not null,
  assignment_id uuid,
  user_id uuid,
  user_name text,
  channel text not null,
  situation text not null,
  message_id int references marketing.quick_messages(id) on delete set null,
  asset_ids int[] not null default '{}',
  subject text,
  via text not null default 'crm_email',
  auto boolean not null default false,
  created_at timestamptz not null default now(),
  opened_at timestamptz,
  viewed_at timestamptz,
  clicked_at timestamptz,
  progressed_at timestamptz,
  reward real,
  scored_at timestamptz
);
create index if not exists proof_sends_lead on marketing.proof_sends (lead_id, created_at desc);
create index if not exists proof_sends_unscored on marketing.proof_sends (created_at) where scored_at is null;

create table if not exists marketing.reco_stats (
  arm_type text not null check (arm_type in ('message','asset')),
  arm_id int not null,
  context text not null,          -- situation, or situation|industry
  trials real not null default 0,
  wins real not null default 0,
  updated_at timestamptz not null default now(),
  primary key (arm_type, arm_id, context)
);

-- A "not now" on the after-call card, so it doesn't ask again for the same call.
create table if not exists marketing.proof_dismissals (
  user_id uuid not null,
  call_key text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, call_key)
);

do $$ begin
  revoke all on marketing.proof_assets, marketing.quick_messages, marketing.proof_sends, marketing.reco_stats, marketing.proof_dismissals from anon, authenticated;
exception when others then null; end $$;

-- Added the same day: the niche of each send (for learning per niche) and a small settings table.
alter table marketing.proof_sends add column if not exists industry text;
create table if not exists marketing.proof_settings (key text primary key, value text not null, updated_at timestamptz not null default now());
insert into marketing.proof_settings (key, value) values ('google_rating_line', 'Rated 4.9 stars from 309 reviews on Google.') on conflict (key) do nothing;
do $$ begin revoke all on marketing.proof_settings from anon, authenticated; exception when others then null; end $$;
