create table if not exists contact_links (
  id bigserial primary key,
  contact_id uuid not null references contacts(id) on delete cascade,
  linked_contact_id uuid not null references contacts(id) on delete cascade,
  reason text not null default 'reply_from',
  source_email citext,
  target_email citext,
  created_at timestamptz not null default now(),
  unique (contact_id, linked_contact_id)
);
--> statement-breakpoint
create index if not exists contact_links_contact_idx on contact_links (contact_id);
--> statement-breakpoint
create index if not exists contact_links_linked_idx on contact_links (linked_contact_id);
