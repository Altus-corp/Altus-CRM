-- Auth: login users (reuses app_users, which other tables already reference), refresh-token sessions, recovery codes, login throttling.
alter table app_users alter column email drop not null;
--> statement-breakpoint
alter table app_users drop constraint if exists app_users_role_check;
--> statement-breakpoint
alter table app_users add constraint app_users_role_check check (role in ('owner','admin','manager','agent','viewer','member'));
--> statement-breakpoint
alter table app_users add column if not exists username citext unique,
  add column if not exists password_hash text,
  add column if not exists must_change_password boolean not null default false,
  add column if not exists totp_enabled boolean not null default false,
  add column if not exists totp_secret_enc text,
  add column if not exists totp_pending_enc text,
  add column if not exists totp_last_step bigint,
  add column if not exists failed_attempts integer not null default 0,
  add column if not exists locked_until timestamptz,
  add column if not exists updated_at timestamptz default now(),
  add column if not exists last_login_at timestamptz;
--> statement-breakpoint
create table if not exists auth_sessions (
  id uuid primary key,
  user_id uuid not null references app_users(id) on delete cascade,
  family uuid not null,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_used_at timestamptz,
  revoked_at timestamptz,
  replaced_by uuid,
  ip text,
  user_agent text
);
--> statement-breakpoint
create index if not exists auth_sessions_user on auth_sessions (user_id);
--> statement-breakpoint
create index if not exists auth_sessions_family on auth_sessions (family);
--> statement-breakpoint
create table if not exists auth_recovery_codes (
  id bigserial primary key,
  user_id uuid not null references app_users(id) on delete cascade,
  code_hash text not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
--> statement-breakpoint
create index if not exists auth_recovery_user on auth_recovery_codes (user_id);
--> statement-breakpoint
create table if not exists auth_attempts (
  id bigserial primary key,
  ip text not null,
  username text,
  ok boolean not null,
  at timestamptz not null default now()
);
--> statement-breakpoint
create index if not exists auth_attempts_ip_at on auth_attempts (ip, at);
