-- Marketing Manager uses the CRM's own leads: one lead record, shown wherever it is needed.
--
-- * marketing.contacts stops being a table of its own. It becomes a view over public.leads (every lead that has an
--   email and isn't merged away), so lists, campaigns, emails, opens and replies all point straight at the CRM lead.
-- * Details only Marketing Manager has (lead score, lifecycle stage, source, its own attributes) are kept in
--   marketing.lead_marketing against the lead's id.
-- * Adding a person in Marketing Manager adds a CRM lead: Uncategorized, unassigned and out of round robin, the same
--   way the 10,942 copied people came in. A phone already on another lead goes into Extra Notes.
-- * Deleting a lead in the CRM removes everything Marketing Manager has about it (lists, emails, opens, replies,
--   notes, tags). Marketing Manager itself can't delete CRM leads.
-- * marketing.companies becomes a view of the company names on CRM leads, plus any extra company details.
--
-- Touches only the marketing schema. public.leads is not changed; it only gains rows when Marketing Manager adds a
-- person, and the foreign keys below make CRM deletes cascade into the marketing tables.
-- Every marketing table was empty when this ran (checked Dec 23, 2026).

begin;

-- 1. Companies -------------------------------------------------------------------------------------------------
create or replace function marketing.company_key(name text) returns uuid
  language sql immutable parallel safe
  as $$ select case when nullif(btrim(name), '') is null then null else md5(lower(btrim(name)))::uuid end $$;

create table if not exists marketing.company_details (
  id uuid primary key,
  name text not null,
  industry text,
  city text,
  website text,
  created_at timestamptz not null default now()
);

alter table marketing.contacts drop constraint if exists contacts_company_id_fkey;
alter table marketing.deals drop constraint if exists deals_company_id_fkey;
drop table marketing.companies;

create view marketing.companies as
  select d.id, d.name, d.industry, d.city, d.website, d.created_at from marketing.company_details d
  union all
  select x.id, x.name, null::text, null::text, null::text, x.created_at
    from (select distinct on (marketing.company_key(l.custom_data->>'company_name'))
                 marketing.company_key(l.custom_data->>'company_name') as id, btrim(l.custom_data->>'company_name') as name, l.created_at
            from public.leads l
           where nullif(btrim(l.custom_data->>'company_name'), '') is not null
           order by marketing.company_key(l.custom_data->>'company_name'), l.created_at) x
   where not exists (select 1 from marketing.company_details d where d.id = x.id);

-- Returns the company's id, keeping the name in company_details so it can be found again.
create or replace function marketing.company_id(name text) returns uuid
  language plpgsql
  as $$
declare k uuid := marketing.company_key(name);
begin
  if k is null then return null; end if;
  insert into marketing.company_details(id, name) values (k, left(btrim(name), 200)) on conflict (id) do nothing;
  return k;
end $$;

-- 2. Marketing-only details per lead ---------------------------------------------------------------------------
create table if not exists marketing.lead_marketing (
  lead_id uuid primary key references public.leads(id) on delete cascade,
  source text,
  likely_fit text,
  lifecycle_stage text,
  lead_score integer,
  custom jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists lead_marketing_custom_gin on marketing.lead_marketing using gin (custom);

-- Old Marketing Manager person id -> CRM lead id, for the import of old data (and anything still keyed by old ids).
create table if not exists marketing.legacy_contact_map (
  old_id uuid primary key,
  lead_id uuid not null references public.leads(id) on delete cascade,
  matched_by text not null
);
create index if not exists legacy_contact_map_lead_idx on marketing.legacy_contact_map(lead_id);

-- 3. Every marketing row about a person points at the CRM lead, and goes when the lead goes ---------------------
do $$
declare r record;
begin
  for r in
    select conrelid::regclass as tbl, conname, a.attname as col
      from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f' and c.confrelid = 'marketing.contacts'::regclass
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
    execute format('alter table %s add constraint %I foreign key (%I) references public.leads(id) on delete cascade',
                   r.tbl, r.conname, r.col);
    execute format('create index if not exists %I on %s (%I)', replace(r.tbl::text, 'marketing.', '') || '_' || r.col || '_lead_idx', r.tbl, r.col);
  end loop;
end $$;

-- Rows hanging off those rows go with them too.
alter table marketing.messages drop constraint messages_enrollment_id_fkey,
  add constraint messages_enrollment_id_fkey foreign key (enrollment_id) references marketing.enrollments(id) on delete cascade;
alter table marketing.events drop constraint events_message_id_fkey,
  add constraint events_message_id_fkey foreign key (message_id) references marketing.messages(id) on delete cascade;
alter table marketing.replies drop constraint replies_message_id_fkey,
  add constraint replies_message_id_fkey foreign key (message_id) references marketing.messages(id) on delete cascade;
alter table marketing.inbox_detections drop constraint inbox_detections_message_id_fkey,
  add constraint inbox_detections_message_id_fkey foreign key (message_id) references marketing.messages(id) on delete cascade;
create index if not exists messages_enrollment_idx on marketing.messages(enrollment_id);
create index if not exists events_message_idx on marketing.events(message_id);

-- Marketing Manager's own user table is no longer used (people sign in with the CRM), so user columns are plain ids.
do $$
declare r record;
begin
  for r in select conrelid::regclass as tbl, conname from pg_constraint
            where contype = 'f' and confrelid = 'marketing.app_users'::regclass
              and conrelid::regclass::text not like 'marketing.auth_%'
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

-- 4. contacts becomes the CRM's leads -------------------------------------------------------------------------
drop view if exists marketing.contact_email_summary;
drop table marketing.contacts;

create view marketing.contacts as
  select l.id,
         lower(btrim(l.email))::extensions.citext as email,
         l.first_name,
         l.last_name,
         nullif(btrim(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')), '') as full_name,
         l.phone,
         nullif(btrim(l.custom_data->>'designation_7b4331'), '') as job_title,
         marketing.company_key(l.custom_data->>'company_name') as company_id,
         nullif(btrim(l.custom_data->>'city'), '') as city,
         nullif(btrim(l.custom_data->>'country'), '') as country,
         nullif(btrim(l.custom_data->>'business_category_af2889'), '') as industry,
         coalesce(m.source, case when l.external_source = 'marketing_manager' then 'marketing_manager' else 'altus_crm' end) as source,
         m.likely_fit,
         m.lifecycle_stage,
         l.assigned_to as owner_id,
         m.lead_score,
         coalesce(m.custom, '{}'::jsonb) as custom,
         l.created_at,
         greatest(l.updated_at, m.updated_at) as updated_at
    from public.leads l
    left join marketing.lead_marketing m on m.lead_id = l.id
   where l.merged_into_lead_id is null
     and nullif(btrim(l.email), '') is not null;

-- Same summary as before, now over the CRM's leads.
create view marketing.contact_email_summary as
  select c.id as contact_id, c.email,
         count(*) filter (where e.type = 'sent') as sent,
         count(*) filter (where e.type = 'open' and not e.likely_bot) as opens,
         count(*) filter (where e.type = 'click' and not e.likely_bot) as clicks,
         count(*) filter (where e.type = 'reply') as replies,
         max(e.occurred_at) filter (where e.type = 'open') as last_open,
         max(e.occurred_at) filter (where e.type = 'click') as last_click
    from marketing.contacts c left join marketing.events e on e.contact_id = c.id
   group by c.id, c.email;

-- The custom_data keys the CRM uses for the fields above (matched by label, Dec 23, 2026).
create or replace function marketing.lead_custom_patch(job_title text, company_id uuid, city text, country text, industry text)
  returns jsonb language sql stable
  as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'designation_7b4331', nullif(btrim(job_title), ''),
    'company_name', (select name from marketing.companies where id = company_id limit 1),
    'city', nullif(btrim(city), ''),
    'country', nullif(btrim(country), ''),
    'business_category_af2889', nullif(btrim(industry), '')))
  $$;

-- Finds the lead for an email (oldest first, as the CRM can hold the same email twice), or adds one to the CRM.
create or replace function marketing.ensure_lead(
  p_email text, p_first text default null, p_last text default null, p_phone text default null,
  p_job_title text default null, p_company_id uuid default null, p_city text default null, p_country text default null,
  p_industry text default null, out id uuid, out inserted boolean)
  language plpgsql
  as $$
declare
  e text := lower(btrim(p_email));
  v_product uuid;
  v_phone text := nullif(btrim(p_phone), '');
  v_custom jsonb;
begin
  if e is null or e = '' then raise exception 'An email is needed.'; end if;
  perform pg_advisory_xact_lock(hashtext('marketing.ensure_lead:' || e));
  select l.id into id from public.leads l
   where lower(btrim(l.email)) = e and l.merged_into_lead_id is null
   order by l.created_at, l.id limit 1;
  if found then inserted := false; return; end if;

  select p.id into v_product from public.lead_products p
   where upper(btrim(p.code)) = 'UNCATEGORIZED' and p.is_active order by p.created_at, p.id limit 1;
  if v_product is null then raise exception 'The CRM has no active Uncategorized product.'; end if;

  v_custom := marketing.lead_custom_patch(p_job_title, p_company_id, p_city, p_country, p_industry);
  if v_phone is not null and exists (select 1 from public.leads l where l.phone_key = public.normalize_lead_phone(v_phone)) then
    v_custom := v_custom || jsonb_build_object('extra_notes_c113af', 'Phone from Marketing Manager (already on another CRM lead): ' || v_phone);
    v_phone := null;
  end if;

  insert into public.leads (first_name, last_name, email, phone, custom_data, product_id, external_source, created_at, updated_at)
  values (coalesce(nullif(btrim(p_first), ''), split_part(e, '@', 1)), nullif(btrim(p_last), ''), e, v_phone, v_custom,
          v_product, 'marketing_manager', now(), now())
  returning leads.id into id;
  inserted := true;
end $$;

create or replace function marketing.contacts_write() returns trigger
  language plpgsql
  as $$
declare
  r record;
  patch jsonb;
begin
  if tg_op = 'DELETE' then
    raise exception 'Leads are deleted in the Altus CRM, not in Marketing Manager.' using errcode = 'insufficient_privilege';
  end if;

  if tg_op = 'INSERT' then
    select * into r from marketing.ensure_lead(new.email::text, new.first_name, new.last_name, new.phone, new.job_title,
                                               new.company_id, new.city, new.country, new.industry);
    insert into marketing.lead_marketing (lead_id, source, likely_fit, lifecycle_stage, lead_score, custom)
    values (r.id, coalesce(new.source, 'manual'), new.likely_fit, new.lifecycle_stage, new.lead_score, coalesce(new.custom, '{}'::jsonb))
    on conflict (lead_id) do update set
      source = coalesce(lead_marketing.source, excluded.source),
      likely_fit = coalesce(lead_marketing.likely_fit, excluded.likely_fit),
      lifecycle_stage = coalesce(lead_marketing.lifecycle_stage, excluded.lifecycle_stage),
      lead_score = coalesce(lead_marketing.lead_score, excluded.lead_score),
      custom = excluded.custom || lead_marketing.custom,
      updated_at = now();
    new.id := r.id;
    return new;
  end if;

  -- UPDATE: the lead's own fields change on the CRM lead; the rest is Marketing Manager's.
  if new.first_name is distinct from old.first_name or new.last_name is distinct from old.last_name
     or new.phone is distinct from old.phone or new.email is distinct from old.email then
    update public.leads set first_name = new.first_name, last_name = new.last_name, phone = new.phone,
                            email = lower(btrim(new.email::text)), updated_at = now()
     where id = old.id;
  end if;
  if new.job_title is distinct from old.job_title or new.company_id is distinct from old.company_id
     or new.city is distinct from old.city or new.country is distinct from old.country or new.industry is distinct from old.industry then
    patch := jsonb_build_object(
      'designation_7b4331', nullif(btrim(new.job_title), ''),
      'company_name', (select name from marketing.companies where id = new.company_id limit 1),
      'city', nullif(btrim(new.city), ''),
      'country', nullif(btrim(new.country), ''),
      'business_category_af2889', nullif(btrim(new.industry), ''));
    update public.leads set custom_data = (coalesce(custom_data, '{}'::jsonb) || jsonb_strip_nulls(patch))
                                          - array(select k from jsonb_each(patch) as j(k, v) where v = 'null'::jsonb),
                            updated_at = now()
     where id = old.id;
  end if;
  insert into marketing.lead_marketing (lead_id, source, likely_fit, lifecycle_stage, lead_score, custom)
  values (old.id, new.source, new.likely_fit, new.lifecycle_stage, new.lead_score, coalesce(new.custom, '{}'::jsonb))
  on conflict (lead_id) do update set source = excluded.source, likely_fit = excluded.likely_fit,
    lifecycle_stage = excluded.lifecycle_stage, lead_score = excluded.lead_score, custom = excluded.custom, updated_at = now();
  return new;
end $$;

create trigger contacts_write instead of insert or update or delete on marketing.contacts
  for each row execute function marketing.contacts_write();

-- Companies: adding one keeps its details; nothing else writes here.
create or replace function marketing.companies_write() returns trigger
  language plpgsql
  as $$
begin
  if tg_op = 'DELETE' then
    delete from marketing.company_details where id = old.id;
    return old;
  end if;
  new.id := marketing.company_key(new.name);
  insert into marketing.company_details (id, name, industry, city, website)
  values (new.id, btrim(new.name), new.industry, new.city, new.website)
  on conflict (id) do update set name = excluded.name, industry = coalesce(excluded.industry, company_details.industry),
    city = coalesce(excluded.city, company_details.city), website = coalesce(excluded.website, company_details.website);
  return new;
end $$;

create trigger companies_write instead of insert or update or delete on marketing.companies
  for each row execute function marketing.companies_write();

-- Only Marketing Manager's server reads these; keep them closed to the public API keys.
alter table marketing.company_details enable row level security;
alter table marketing.lead_marketing enable row level security;
alter table marketing.legacy_contact_map enable row level security;

commit;
