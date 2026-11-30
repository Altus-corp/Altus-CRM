-- Any CRM user (sales exec, manager, admin) can upload their own signature once, from their account menu.
-- It's then selectable as the "Altus Corp" signatory when generating a Digital Ambassador Agreement,
-- instead of relying on AltusCorp's own (often-missing, pending-approval) altusSignature field.
create table if not exists public.user_signatures (
  user_id uuid primary key references auth.users(id) on delete cascade,
  signature_url text not null,
  designation text,
  updated_at timestamptz not null default now()
);

alter table public.user_signatures enable row level security;

drop policy if exists "Authenticated users read signatures" on public.user_signatures;
drop policy if exists "Users read own signature" on public.user_signatures;
create policy "Users read own signature"
  on public.user_signatures for select to authenticated
  using (user_id = (select auth.uid()));
