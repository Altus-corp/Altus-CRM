alter table enrollments add column if not exists current_node text;
--> statement-breakpoint
alter table enrollments add column if not exists next_run_at timestamptz;
--> statement-breakpoint
alter table enrollments add column if not exists started_at timestamptz;
--> statement-breakpoint
alter table enrollments add column if not exists thread_rfc text;
--> statement-breakpoint
alter table enrollments add column if not exists first_subject text;
--> statement-breakpoint
alter table enrollments add column if not exists engine boolean not null default false;
--> statement-breakpoint
create index if not exists enrollments_due on enrollments (next_run_at) where engine and status='active';
--> statement-breakpoint
alter table messages add column if not exists engine_node text;
--> statement-breakpoint
alter table messages add column if not exists provider text;
--> statement-breakpoint
create unique index if not exists messages_engine_dedupe on messages (enrollment_id, engine_node) where engine_node is not null and status in ('sending','sent');
--> statement-breakpoint
create index if not exists messages_sent_at on messages (sent_at desc);
--> statement-breakpoint
alter table api_keys add column if not exists scope text not null default 'standard';
--> statement-breakpoint
create table if not exists engine_runs (
  id bigserial primary key, started_at timestamptz not null default now(), finished_at timestamptz,
  trigger text not null default 'timer', dry_run boolean not null default false,
  processed int not null default 0, sent int not null default 0, skipped int not null default 0, failed int not null default 0,
  note text, detail jsonb not null default '[]'::jsonb
);
--> statement-breakpoint
create index if not exists events_message_type on events (message_id, type);
--> statement-breakpoint
create index if not exists messages_tracking_token on messages (tracking_token) where tracking_token is not null;
