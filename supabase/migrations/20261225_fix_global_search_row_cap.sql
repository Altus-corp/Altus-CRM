-- Fix: Global Search (app/api/leads/global-search) fetched only the first 4,000 of
-- public.lead_product_assignments, in no particular order, then searched name/phone/email/etc.
-- within just those rows in JavaScript. With 11,700+ leads now live, two-thirds of them sat
-- outside that arbitrary 4,000-row slice and were never searchable by name, phone or email.
--
-- This gives the route a database-side search over EVERY lead, using the pg_trgm index already
-- built on public.crm2_lead_search_text() (name + email + phone + company) in
-- 20261223_crm_scale_step2.sql, so it is both complete and, being index-backed, lighter on the
-- database than scanning 4,000 rows ever was.
create or replace function public.crm2_global_lead_search(q text, lim int default 200)
returns table (lead_id uuid, rank int)
language sql stable set search_path = '' as $$
  select l.id,
    case
      when lower(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')) like lower(btrim(q)) || '%' then 0
      when lower(coalesce(l.first_name, '') || ' ' || coalesce(l.last_name, '')) like '%' || lower(btrim(q)) || '%' then 1
      else 2
    end as rank
  from public.leads l
  where public.crm2_lead_search_text(l.first_name, l.last_name, l.email, l.phone, l.custom_data)
          like '%' || replace(replace(replace(lower(btrim(q)), '\', '\\'), '%', '\%'), '_', '\_') || '%'
     -- The cast only runs inside this CASE, never for a non-numeric q: an `and` beside it does not
     -- reliably stop Postgres from evaluating `btrim(q)::bigint` anyway, which then errors out on a
     -- plain-text search like "pankaja" instead of just not matching.
     or l.lead_number = (case when btrim(q) ~ '^[0-9]{1,15}$' then btrim(q)::bigint end)
  order by rank
  limit greatest(least(coalesce(lim, 200), 1000), 1)
$$;

revoke all on function public.crm2_global_lead_search(text, int) from public, anon, authenticated;
grant execute on function public.crm2_global_lead_search(text, int) to service_role;
