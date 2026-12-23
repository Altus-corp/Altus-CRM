-- Applied to the CRM Supabase project on Dec 23, 2026 (migration marketing_manager_app_role).
-- Marketing Manager's own database login. It owns the "marketing" schema and its tables (the app adds
-- indexes and a table at run time), and has no access to the CRM's own tables. No password is set here:
-- the owner sets it in Supabase, so it never passes through code or chat.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'mm_app') then
    create role mm_app login noinherit connection limit 20;
  end if;
end $$;
alter role mm_app set search_path = marketing, extensions, public;
alter role mm_app set timezone = 'UTC';
alter role mm_app set statement_timeout = '60s';
grant mm_app to postgres;
grant usage on schema extensions to mm_app;
alter schema marketing owner to mm_app;
do $$
declare r record;
begin
  for r in select c.relname, c.relkind from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'marketing' and c.relkind in ('r','p','v','m','f') loop
    execute format(case r.relkind when 'v' then 'alter view marketing.%I owner to mm_app'
                                  when 'm' then 'alter materialized view marketing.%I owner to mm_app'
                                  when 'f' then 'alter foreign table marketing.%I owner to mm_app'
                                  else 'alter table marketing.%I owner to mm_app' end, r.relname);
  end loop;
  -- Sequences behind serial columns moved with their tables; move any others.
  for r in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'marketing' and c.relkind = 'S' and c.relowner <> 'mm_app'::regrole loop
    execute format('alter sequence marketing.%I owner to mm_app', r.relname);
  end loop;
end $$;
