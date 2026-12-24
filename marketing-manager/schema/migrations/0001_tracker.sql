
-- Keep RFC IDs indexed for thread lookup. Legacy exports reuse some IDs.
alter table messages drop constraint messages_rfc_message_id_key;
--> statement-breakpoint
create index messages_rfc_id_idx on messages (rfc_message_id) where rfc_message_id is not null;
--> statement-breakpoint

alter table companies add constraint companies_name_unique unique (name);
--> statement-breakpoint
alter table smtp_providers add constraint smtp_providers_name_unique unique (name);
--> statement-breakpoint
alter table campaigns add column legacy_key text unique;
--> statement-breakpoint
alter table lists add constraint lists_source_file_unique unique (source_file);
--> statement-breakpoint

alter table messages
  add column external_key text unique,
  add column recipient_email citext,
  add column batch_key text,
  add column step_no int check (step_no between 1 and 3),
  add column logged_at timestamptz;
--> statement-breakpoint
create unique index messages_legacy_sent_key on messages (sent_at, legacy_list, legacy_id)
  where status = 'sent' and legacy_list is not null;
--> statement-breakpoint
create index messages_log_at_idx on messages (logged_at desc, id desc);
--> statement-breakpoint
create index messages_log_lookup_idx on messages (batch_key, step_no, status);
--> statement-breakpoint
create index messages_enrollment_step_idx on messages (enrollment_id, step_no, sent_at);
--> statement-breakpoint
create index messages_legacy_lookup_idx on messages (legacy_list, legacy_id);
--> statement-breakpoint

create table tracker_list_rows (
  legacy_list text not null,
  legacy_id text not null,
  contact_id uuid not null references contacts(id),
  step_id uuid not null references sequence_steps(id),
  subject text,
  parent_legacy_id text,
  primary key (legacy_list, legacy_id)
);
--> statement-breakpoint
create index tracker_list_rows_step_idx on tracker_list_rows (step_id, contact_id);
--> statement-breakpoint

alter table events add column external_key text unique;
--> statement-breakpoint
create unique index link_clicks_event_unique on link_clicks (event_id);
--> statement-breakpoint
create index enrollments_tracking_token_idx on enrollments (tracking_token)
  where tracking_token is not null;
--> statement-breakpoint

alter table suppression add column remark_missing boolean not null default false;
--> statement-breakpoint
alter table suppression add constraint suppression_remarks_nonblank check (length(btrim(remarks)) > 0);
--> statement-breakpoint
alter table suppression add constraint suppression_message_fk
  foreign key (source_message_id) references messages(id) on delete set null;
--> statement-breakpoint

-- Auditing in the database covers the import, feed and subsequent writers.
create function audit_suppression_change() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old is not distinct from new then
    return new;
  end if;
  insert into audit_log (action, entity, entity_id, detail)
  values (
    'suppression.' || lower(tg_op), 'suppression',
    case when tg_op = 'DELETE' then old.email::text else new.email::text end,
    jsonb_build_object(
      'before', case when tg_op <> 'INSERT' then to_jsonb(old) end,
      'after', case when tg_op <> 'DELETE' then to_jsonb(new) end
    )
  );
  return null;
end
$$;
--> statement-breakpoint
create trigger suppression_audit after insert or update or delete on suppression
  for each row execute function audit_suppression_change();
--> statement-breakpoint

alter table worker_heartbeats add constraint worker_heartbeat_account_at_unique unique (sender_account_id, at);
--> statement-breakpoint
alter table watchdog_events add column external_key text unique;
--> statement-breakpoint
alter table alerts add column external_key text unique;
--> statement-breakpoint

create table tracker_state (
  key text primary key,
  captured_at timestamptz not null,
  detail jsonb not null default '{}'
);
--> statement-breakpoint

create table tracker_previews (
  day date primary key,
  captured_at timestamptz not null,
  payload jsonb not null
);
--> statement-breakpoint
create table tracker_sendlog (
  sender_account_id uuid not null references sender_accounts(id),
  day date not null,
  sent int not null,
  bounced int not null,
  primary key (sender_account_id, day)
);
