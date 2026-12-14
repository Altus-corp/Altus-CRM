# LMS merge status

The standalone Altus LMS (`D:\Downloads\lms`) is being merged into this repo and this
Supabase project, per the explicit decision to use "the same database as our CRM but with
new tables." This reverses the LMS's own ADR-002 (which required a fully separate Supabase
project) - a deliberate, confirmed choice, not an oversight.

## Where things live now

- `supabase/migrations/202612080*.sql` ... `202612100*.sql` - the LMS's 10 migrations,
  copied in as-is. Everything they create lives in a dedicated `lms` Postgres schema
  (`create schema if not exists lms; revoke all on schema lms from public, anon;`), hidden
  from PostgREST on purpose - **nothing in them touches `public` or collides with any CRM
  table.** Not yet run against Supabase.
- `lms-src/{lib,features,components,config}` - the LMS's non-route source (364 files),
  copied with every internal `@/...` import mechanically rewritten to `@lms/...` (new
  tsconfig path: `@lms/*` -> `./lms-src/*`), so it never collides with the CRM's own `@/*`
  alias.
- `app/lms/` - the LMS's routable pages, physically under the CRM's real Next.js app root
  (Next.js requires route files to live in the actual app directory - they can't stay under
  `lms-src/`). Live so far: `/lms/login`, `/lms/forgot-password`, `/lms/reset-password`,
  `/lms/suspended`, and a placeholder `/lms/dashboard`.
- `app/lms/layout.tsx` + `app/lms/globals.css` - a non-root nested layout (the CRM's own
  `app/layout.tsx` already owns `<html>`/`<body>`). The LMS's globals.css resets Tailwind's
  entire default color palette (`--color-*: initial`) by design, intentionally mirroring the
  CRM's own look - Next.js only loads this stylesheet for pages under `/lms`, so it never
  reaches CRM pages.
- `proxy.ts` (repo root) - the CRM's existing one, extended in place. Next.js 16 renamed
  `middleware.ts` to `proxy.ts` and only allows one, so the LMS's sign-in gate (adapted from
  its own `src/proxy.ts`) was merged into the CRM's, scoped entirely to `pathname.startsWith("/lms")`
  - every other path's behavior is byte-for-byte unchanged.
- `package.json` - added the LMS's runtime dependencies: `kysely`, `pg`, `@types/pg`, `zod`,
  `libphonenumber-js`, `pino`, `server-only`, `client-only`, `cron-parser`. (Its test-only
  deps - Playwright, Vitest, jsdom, Testing Library, ffmpeg-static, kysely-codegen - were not
  installed; the LMS's own test suite isn't being ported in this pass.)
- `.env.example` - documents the new vars the LMS's code needs (see below).

Typecheck, lint, and a full production build all pass clean as of this point.

## What's NOT done yet

- **Nobody has run the migrations.** Run them in the Supabase SQL Editor (or `supabase db
  push`) against the CRM's existing project.
- **Env vars are unset.** `DATABASE_URL` (a direct Postgres connection string to this same
  Supabase project - the LMS's code uses Kysely, not PostgREST, for its own schema, so this
  is a new kind of credential the CRM didn't need before), `NEXT_PUBLIC_SUPABASE_ANON_KEY` /
  `SUPABASE_SERVICE_ROLE_KEY` (set to the same values as the CRM's existing
  `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` / `SUPABASE_SECRET_KEY` - same project, just the
  older key names the LMS's code was written against), `TICK_SECRET`, `LMS_ENCRYPTION_KEY`,
  `IP_HASH_SALT` (all just random secrets to generate, not infrastructure).
- **No boot-time env enforcement yet, on purpose.** The LMS's own `instrumentation.ts`
  calls `process.exit(1)` if any required env var is missing or invalid - bringing that in
  now would make the *entire CRM* refuse to start until all the LMS vars above are set. It
  was deliberately left out of this pass; `getEnv()` still throws, just lazily, only when an
  `/lms` page or route actually runs. Add `instrumentation.ts` once this is ready for real
  use, not before.
- **Nothing beyond the auth shell is wired.** `/lms/dashboard` is a placeholder. The real
  per-role dashboards, learning, demo-sharing, prospect engagement, leads/tasks/meetings,
  nurture, analytics, and all 113 `/api/v1/*` routes (which would move to `/api/lms/*`) are
  not ported yet - see the phased plan below.
- **Single sign-on falls out mostly for free, but isn't finished.** Once both apps point at
  the same Supabase project, they'll share one `auth.users` table and (since both use
  `@supabase/ssr` with default cookie naming) the same session cookie - signing into one
  signs into both. What's still missing: the LMS's own `lms.users` profile row needs to be
  created automatically the first time a CRM user who doesn't have one yet opens `/lms`.
- **LMS has its own, separate WhatsApp Cloud API integration** (`WHATSAPP_*` vars in its own
  `.env.example`), distinct from the CRM's own WhatsApp marketing/staff-bot module built
  earlier. Not reconciled - worth a decision later on whether to unify or keep separate.

## Planned remaining slices (Phase B)

1. ~~Foundation + auth + navigation shell~~ - this pass.
2. Learning (Ambassador onboarding/quizzes).
3. Sharing + Prospect (demo videos, prospect engagement).
4. Leads + Tasks + Meetings.
5. Nurture + Analytics + remaining admin/settings screens, then the `pg_cron`/`pg_net`
   background job wiring these depend on.

Each slice should land with its own `/api/lms/*` routes (ported from `src/app/api/v1/*`,
same `@/` -> `@lms/` import rewrite already proven to work cleanly), get typechecked/linted/
built the same way this one was, and be spot-checked against a real running instance before
moving to the next.
