create table if not exists public.reporting_setup (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default false,
  send_time time not null default '18:00',
  roles text[] not null default '{sales_executive,sales_manager}',
  metrics text[] not null default '{calls,proposals,meetings,resolutions}',
  recipient_emails text[] not null default '{}',
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

insert into public.reporting_setup (id)
values (1)
on conflict (id) do nothing;

create table if not exists public.reporting_setup_runs (
  id uuid primary key default gen_random_uuid(),
  run_date date not null unique,
  sent_at timestamptz not null default now(),
  recipient_count integer not null default 0
);

alter table public.reporting_setup enable row level security;
alter table public.reporting_setup_runs enable row level security;

drop policy if exists "Admins manage reporting setup" on public.reporting_setup;
create policy "Admins manage reporting setup"
  on public.reporting_setup for all to authenticated
  using (public.has_role('admin')) with check (public.has_role('admin'));

drop policy if exists "Admins read reporting setup runs" on public.reporting_setup_runs;
create policy "Admins read reporting setup runs"
  on public.reporting_setup_runs for select to authenticated
  using (public.has_role('admin'));
