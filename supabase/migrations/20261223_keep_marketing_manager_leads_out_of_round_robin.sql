-- Leads brought in from Marketing Manager (leads.external_source = 'marketing_manager') stay out of round robin,
-- like ambassador imports. Only the exclude line and the extra column read differ from the previous version.
CREATE OR REPLACE FUNCTION public.protect_ambassador_import_from_round_robin()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  importer_id uuid;
  owner_id uuid;
  lead_source text;
begin
  select ambassador_imported_by, assigned_to, external_source
    into importer_id, owner_id, lead_source
  from public.leads
  where id = new.lead_id;

  new.exclude_from_round_robin := importer_id is not null or lead_source = 'marketing_manager';
  if importer_id is not null then
    if new.assignment_origin = 'round_robin' then
      raise exception 'Ambassador imports cannot enter round robin.';
    end if;

    if owner_id is null or owner_id = importer_id then
      owner_id := public.resolve_ambassador_sales_owner(importer_id);
    end if;

    if new.assigned_to is null or new.assigned_to = importer_id then
      new.assigned_to := coalesce(owner_id, importer_id);
      new.assigned_at := coalesce(new.assigned_at, now());
    end if;

    if new.assigned_to is not null then
      new.focused_on := (now() at time zone 'Asia/Kolkata')::date;
    end if;
  end if;
  return new;
end;
$function$;
