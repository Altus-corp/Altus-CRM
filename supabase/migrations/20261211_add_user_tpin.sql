-- A TPIN is a short numeric secret a staff member types into the WhatsApp bot to prove who they are,
-- since WhatsApp only proves a phone number, not an identity — two different people can and do share
-- a number over a phone's lifetime, and a number alone must never be trusted to authorize writing to a
-- lead. This is intentionally separate from the account password: it is weaker (4-6 digits, so it must
-- never gate anything a password already gates) and scoped to one purpose, the WhatsApp bot.
--
-- Stored the same way a password is: hashed, salted, never reversible. Unlike the WhatsApp access
-- token (app/lib/whatsapp/crypto.ts, AES-256-GCM, decrypted to call Meta), nothing ever needs to read
-- a TPIN back out — only to check whether a typed value matches — so a one-way hash is the correct
-- construction here, not encryption. See app/lib/tpin.ts.
alter table public.profiles
  add column if not exists tpin_hash text,
  add column if not exists tpin_set_at timestamptz,
  -- A PIN has very few possible values (10,000 for 4 digits), so unlike a password it must be rate
  -- limited at the point of use or it is guessable by brute force over a long enough conversation.
  add column if not exists tpin_failed_attempts int not null default 0,
  add column if not exists tpin_locked_until timestamptz;

comment on column public.profiles.tpin_hash is
  'scrypt(pin, salt), salt.hash base64 joined with a dot — see app/lib/tpin.ts. Null = this user has no WhatsApp bot access.';
comment on column public.profiles.tpin_failed_attempts is
  'Consecutive wrong PINs since the last success. Reset to 0 on a correct PIN. See app/lib/tpin.ts.';
comment on column public.profiles.tpin_locked_until is
  'Set after too many consecutive wrong PINs; the bot refuses this user''s PIN entirely until this passes, even if the next one is correct.';
