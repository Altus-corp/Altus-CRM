-- Email one-time codes as a second 2FA method (alongside the authenticator app). Codes are hashed, expire in 10 minutes,
-- are single use and allow 5 tries. Sends are rate limited per user and per IP from this table.
alter table app_users add column if not exists email2fa_enabled boolean not null default false,
  add column if not exists email2fa_address citext;
--> statement-breakpoint
create table if not exists auth_email_codes (
  id uuid primary key,
  user_id uuid not null references app_users(id) on delete cascade,
  purpose text not null check (purpose in ('login','enroll')),
  address citext not null,
  code_hash text not null,
  ip text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts integer not null default 0,
  used_at timestamptz
);
--> statement-breakpoint
create index if not exists auth_email_codes_user on auth_email_codes (user_id, created_at desc);
--> statement-breakpoint
create index if not exists auth_email_codes_ip on auth_email_codes (ip, created_at desc);
