-- One DND list: a CRM lead whose resolution is DND (on any active product) is on Marketing Manager's DND list
-- (marketing.suppression, category crm_dnd) and gets no marketing email. It comes off again when no active
-- product of the lead is DND any more, when its email changes (the new address is checked instead) or when the
-- lead is deleted. An address that was already on the DND list for another reason (bounce, opt-out ...) keeps
-- that entry. These triggers never stop a CRM save: any error inside them is ignored.

alter table marketing.suppression drop constraint if exists suppression_category_check;
alter table marketing.suppression add constraint suppression_category_check
  check (category in ('hard_bounce', 'soft_bounce_final', 'opt_out', 'not_interested', 'complaint', 'manual', 'crm_dnd'));

create or replace function marketing.sync_crm_dnd(p_lead uuid) returns void
language plpgsql security definer set search_path = marketing, public, extensions as $$
declare v_email text; v_dnd boolean;
begin
  select lower(btrim(email)) into v_email from public.leads where id = p_lead;
  if v_email is null or position('@' in v_email) = 0 then return; end if;
  select exists (
    select 1 from public.lead_product_assignments a join public.lead_resolutions r on r.id = a.latest_resolution_id
    where a.lead_id = p_lead and a.is_active and r.name = 'DND') into v_dnd;
  if v_dnd then
    insert into marketing.suppression (email, category, remarks, added_at, added_by)
    values (v_email, 'crm_dnd', 'Marked DND in the CRM', now(), 'crm') on conflict (email) do nothing;
  else
    delete from marketing.suppression where email = v_email and category = 'crm_dnd';
  end if;
end $$;

create or replace function marketing.crm_dnd_from_assignment() returns trigger
language plpgsql security definer set search_path = marketing, public, extensions as $$
begin
  begin
    perform marketing.sync_crm_dnd(case when tg_op = 'DELETE' then old.lead_id else new.lead_id end);
  exception when others then null;
  end;
  return null;
end $$;

create or replace function marketing.crm_dnd_from_lead() returns trigger
language plpgsql security definer set search_path = marketing, public, extensions as $$
begin
  begin
    if tg_op = 'DELETE' or old.email is distinct from new.email then
      delete from marketing.suppression where email = lower(btrim(old.email)) and category = 'crm_dnd';
    end if;
    if tg_op = 'UPDATE' then perform marketing.sync_crm_dnd(new.id); end if;
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists crm_dnd_to_marketing on public.lead_product_assignments;
create trigger crm_dnd_to_marketing after insert or update of latest_resolution_id, is_active or delete
  on public.lead_product_assignments for each row execute function marketing.crm_dnd_from_assignment();

drop trigger if exists crm_dnd_lead_email on public.leads;
create trigger crm_dnd_lead_email after update of email or delete
  on public.leads for each row execute function marketing.crm_dnd_from_lead();

-- Leads that are DND in the CRM today.
select marketing.sync_crm_dnd(x.lead_id) from (
  select distinct a.lead_id from public.lead_product_assignments a join public.lead_resolutions r on r.id = a.latest_resolution_id
  where a.is_active and r.name = 'DND') x;
