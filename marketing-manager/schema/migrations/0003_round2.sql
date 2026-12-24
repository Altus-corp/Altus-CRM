alter table sender_accounts add column if not exists direct_send boolean not null default false;
--> statement-breakpoint
create index if not exists contacts_custom_gin on contacts using gin (custom);
