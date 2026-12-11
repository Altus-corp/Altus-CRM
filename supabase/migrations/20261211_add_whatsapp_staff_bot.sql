-- The WhatsApp staff bot: a conversation with an employee, not a customer, so it is kept in a table of
-- its own rather than inside whatsapp_conversations/whatsapp_messages. Two reasons, both deliberate:
--   1. Those tables model a customer the business messages (opted in/out, a 24h service window, billing
--      per conversation category). None of that applies to a staff member managing their own leads.
--   2. A bot exchange must never appear in Chats next to real customer conversations — one is an
--      internal console, the other is customer-facing, and the two must not be able to leak into each
--      other even by accident.
--
-- One row per (account, phone): the WhatsApp number currently mid-conversation with the bot. The phone
-- is NOT how identity is established — a PIN is (see app/lib/whatsapp/staff-bot.ts) — so this table
-- holds conversation STATE, not a roster of staff numbers. profile_id is null until a PIN has matched.
create table if not exists public.whatsapp_bot_sessions (
  id uuid primary key default gen_random_uuid(),
  whatsapp_account_id uuid not null references public.whatsapp_accounts(id) on delete cascade,
  -- Digits only, as Meta sends it in messages[].from — not necessarily this profile's profiles.phone,
  -- since a staff member may message the bot from any phone that has WhatsApp.
  phone text not null,
  -- idle (no state worth keeping) | awaiting_pin | menu | awaiting_lead_search | awaiting_note_text
  state text not null default 'idle',
  profile_id uuid references auth.users(id) on delete set null,
  -- Whatever the current step needs remembered — e.g. { "leadId": "...", "candidates": [...] }.
  context jsonb not null default '{}'::jsonb,
  -- Brute-force guard on the PIN step. Tracked here, by phone, because until a PIN matches there is no
  -- profile yet to blame it on — a wrong guess could be aimed at any employee's PIN.
  failed_pin_attempts int not null default 0,
  locked_until timestamptz,
  last_activity_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (whatsapp_account_id, phone)
);

alter table public.whatsapp_bot_sessions enable row level security;
-- No policies: this table is read and written only by the webhook handler, through the service-role
-- client (waDb() in app/lib/whatsapp/db.ts) — the same model every other whatsapp_* table already uses.

create index if not exists whatsapp_bot_sessions_profile_idx on public.whatsapp_bot_sessions(profile_id);
