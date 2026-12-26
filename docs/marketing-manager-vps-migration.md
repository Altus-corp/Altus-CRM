# Marketing Manager: what it is, where its data lives, and how to move it to the VPS

Written Dec 26, 2026 for whoever moves Altus CRM from Supabase online (project `mzflqsvwghufpncuhcvs`,
region ap-south-1) to the self-hosted Supabase on Coolify. Read all of it before you start.

**Why the first move missed Marketing Manager.** Marketing Manager (MM) keeps its data in its own Postgres
schema, `marketing`, inside the same database as the CRM. A dump or copy of only the `public` schema (the
default for many tools and for "copy my tables" prompts) leaves all of it behind. The app then starts, signs
in fine, and shows no Marketing Manager data. You must copy the `marketing` schema too, and set the MM keys
in section 4.

---

## 1. What Marketing Manager is in this code

| Part | Where |
| --- | --- |
| Pages | `app/marketing-manager/**` (served at `/marketing-manager/...`) |
| Code | `mm-src/**` (imported as `@mm/...`) |
| API | One router, `mm-src/lib/api/v1.ts` plus `v1-library.ts` and `v1-proof.ts`, served at `/marketing-manager/api/v1/...` |
| Database access | `mm-src/lib/db.ts`: a `pg` pool on `MM_DATABASE_URL`. Every query runs in a transaction that first sets `search_path = marketing, extensions, public` and `TimeZone = UTC`, so table names without a schema mean `marketing.*` |
| CRM pages that use MM data | Lead emails and templates (`app/api/crm2/email-templates`, `components/crm2/EmailCompose.tsx`), "what to send next" (`app/crm/next-send-actions.ts`, `app/lib/proof/next-send.ts`, `components/crm2/NextSend.tsx`), the public stories page `/p/<token>` |
| Sign-in | The CRM's own Supabase Auth and roles (admin, marketing_manager, marketing_executive). MM has no separate login |

The older stand-alone app (marketing.altuscorp.in, its own Vercel project, a Neon database) is the
**source** MM was copied from. It is only read by Settings → Data sync, through `MM_SOURCE_DATABASE_URL`.
It is not part of this move.

## 2. What is in the database

### 2.1 The `marketing` schema (must be copied)

Owner: role `mm_app` (grants: `mm_app`, `postgres`). `mm_app` only owns the objects; the app itself connects as `postgres` (see 4). `anon` and `authenticated` have no access, on purpose.

- **67 tables.** The large ones (Dec 26): `messages` (~16,000 rows, 78 MB: every email sent), `events`
  (~21,700), `list_members` (~26,800), `tracker_list_rows` (~26,000), `enrollments` (~13,600),
  `lead_marketing` and `legacy_contact_map` (~11,000 each), `company_details` (~7,300).
  Also: `sender_accounts`, `smtp_credentials` (encrypted, see 4), `email_templates`, `template_library`,
  `template_copy`, `template_niche_proof`, `session_auto_settings`, `session_auto_sends`, `campaigns`,
  `sequence_steps`, `lists`, `suppression` (DND), `api_keys`, `app_settings`, `audit_log`, the
  WhatsApp group tracker tables, and the new "what to send" tables `proof_assets`, `quick_messages`,
  `proof_sends`, `reco_stats`, `proof_dismissals`, `proof_settings`.
- **3 views over CRM tables.** `marketing.contacts` and `marketing.companies` are views over `public.leads`
  (MM's people are the CRM's leads, same ids), plus `marketing.contact_email_summary`. They need
  `public.leads` to exist first.
- **26 sequences.** Their current values must come across, or new rows collide with old ids.
- **24 functions**, among them `contacts_write`, `companies_write` (instead-of triggers on the views),
  `crm_dnd_from_lead`, `crm_dnd_from_assignment`, `sync_crm_dnd`, `ensure_lead`, `lead_custom_patch`,
  `audit_suppression_change`, and the `tl_*` email-design helpers used by the template library.

### 2.2 Triggers that cross between `public` and `marketing`

These are easy to lose, because they live on `public` tables but call `marketing` functions:

| Table | Trigger | Calls |
| --- | --- | --- |
| `public.leads` | `crm_dnd_lead_email` | `marketing.crm_dnd_from_lead` |
| `public.lead_product_assignments` | `crm_dnd_to_marketing` | `marketing.crm_dnd_from_assignment` |
| `marketing.contacts` (view) | `contacts_write` | `marketing.contacts_write` |
| `marketing.companies` (view) | `companies_write` | `marketing.companies_write` |
| `marketing.suppression` | `suppression_audit` | `marketing.audit_suppression_change` |

If `public` was restored before `marketing` existed, the two `public` triggers failed to create. Create them
again after restoring `marketing` (their definitions are in `supabase/migrations/20261223_crm_dnd_to_marketing.sql`).

### 2.3 `public` tables MM reads or writes

`leads`, `lead_product_assignments`, `lead_products`, `lead_stages`, `lead_resolutions`,
`lead_activities`, `lead_call_log`, `lead_call_transcripts`, `profiles`, `whatsapp_templates`, and the new
`public.lead_scheduled_emails` (scheduled lead emails). These come across with the CRM's own data.

### 2.4 Extensions and jobs

Extensions in use: `pgcrypto`, `citext`, `pg_trgm`, `uuid-ossp`, `pg_cron`, `pg_stat_statements`,
`supabase_vault`. Install them on the target before restoring.
`pg_cron` job: `altus-event-stage-transitions` (`30 18 * * *`, `select public.promote_scheduled_lead_stages();`).

## 3. How to copy it (step by step)

Use `pg_dump` / `pg_restore` 15 or newer, with **direct** connection strings (port 5432, not the
transaction pooler) for both sides. `SRC` is Supabase online, `DST` is the Coolify Supabase.

1. **Stop writes** for the copy: pause the Vercel crons (or the VPS cron, see 5) and tell the team.
2. **Role on the target** (once):
   ```sql
   create role mm_app login password '<new strong password>';
   grant usage on schema public to mm_app;
   ```
3. **Extensions on the target**: `create extension if not exists pgcrypto; citext; pg_trgm; "uuid-ossp"; pg_cron;`
4. **`public` first** (if not already copied), then **`marketing`**:
   ```bash
   pg_dump "$SRC" --schema=marketing --format=custom --no-privileges --file=marketing.dump
   pg_restore --dbname="$DST" --no-privileges --exit-on-error marketing.dump
   ```
   If `pg_restore` says role `mm_app` doesn't exist, do step 2 first. If a view fails because
   `public.leads` is missing, copy `public` first.
5. **Grants** (the dump leaves them out on purpose):
   ```sql
   grant usage on schema marketing to mm_app, postgres;
   grant all on all tables in schema marketing to mm_app, postgres;
   grant all on all sequences in schema marketing to mm_app, postgres;
   revoke all on all tables in schema marketing from anon, authenticated;
   ```
6. **Cross-schema triggers**: run the trigger part of `supabase/migrations/20261223_crm_dnd_to_marketing.sql`
   again on the target (it is safe to run twice).
7. **Check** with section 6 before switching the app over.

## 4. Settings (environment variables) the app needs on the VPS

Copy these values from Vercel project `altuscrm` (team altus-corp1) → Settings → Environment Variables.
Do not make new values for the keys marked "same value".

| Name | What it is | Notes |
| --- | --- | --- |
| `MM_DATABASE_URL` | MM's database connection | Point it at the **new** database. Today it logs in as `postgres` (the CRM's own database login), because MM reads and writes CRM tables (`public.leads` and others). A login without access to `public` breaks the Leads page and "what to send". Pooler or direct both work (see `mm-src/lib/db.ts`) |
| `MM_ENCRYPTION_KEY` | Unlocks saved mailbox passwords and integration keys | **Same value.** A new value makes every saved password and key unreadable |
| `CRON_SECRET` | Lets the scheduled jobs in 5 run | Same value, or update every job with the new one |
| `APP_URL` | The site's own address, e.g. `https://crm.altuscorp.in` | Used inside emails: video pictures, "See all their stories" links, open tracking. Wrong value means broken pictures in sent emails |
| `INBOX_CHECK_TOKEN` | Lets the inbox checker post replies | Only if the inbox check is used |
| `MM_SOURCE_DATABASE_URL` | The old stand-alone MM database (Neon) | Only for Settings → Data sync. Can stay as is |
| `MM_HOSTED` | Leave unset. The CRM copy is the live control plane. Set `MM_HOSTED=1` only for a leftover read-only online view. | |
| `GEMINI_API_KEY` | Altus agent fallback model | Optional |
| CRM keys | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, service role key, SMTP and others | Point the Supabase ones at the new Supabase |

## 5. Scheduled jobs

On Vercel these run from `vercel.json` and the CRM's existing cron setup. On the VPS, add Coolify
scheduled tasks (or system cron) that call each one with the header `Authorization: Bearer $CRON_SECRET`:

| Path | How often | What it does |
| --- | --- | --- |
| `/api/cron/scheduled-emails` | every 5 minutes | Sends scheduled lead emails, runs the PSO / BSSO automated emails (each has its own off switch), runs a Marketing Manager engine tick when the engine is on, and scores "what to send next" sends so the picks learn |
| `/api/cron/lead-round-robin`, `lead-source-sync`, `lead-stage-transitions`, `invite-again-reminders`, `reporting-setup`, `google-meet-recordings`, `whatsapp-campaigns`, `whatsapp-template-sync` | as they run today | The CRM's own jobs (see each route file under `app/api/cron/`) |
| `/marketing-manager/api/internal/inbox-check` | every 10 minutes | Reads replies in the five mailboxes (header `x-mm-inbox-token: $INBOX_CHECK_TOKEN`) |
| `/marketing-manager/api/internal/session-auto` | optional | Same as the PSO / BSSO part of `scheduled-emails`; `?dry=1` checks without sending |

Example (Coolify scheduled task or crontab):
```bash
curl -fsS -H "Authorization: Bearer $CRON_SECRET" https://crm.altuscorp.in/api/cron/scheduled-emails
```

## 6. Checks after the copy (run on both databases and compare)

```sql
-- 1. Row counts for every marketing table (run on SRC and DST, the numbers must match)
select table_name, (xpath('/row/n/text()', query_to_xml(format('select count(*) n from marketing.%I', table_name), false, true, '')))[1]::text::bigint n
from information_schema.tables where table_schema = 'marketing' and table_type = 'BASE TABLE' order by 1;

-- 2. Views work and see the CRM's leads
select count(*) from marketing.contacts;          -- about the same as: select count(*) from public.leads where merged_into_lead_id is null;

-- 3. Sequences are past the highest ids (no "duplicate key" on the next insert)
select sequencename, last_value from pg_sequences where schemaname = 'marketing' order by 1;

-- 4. Cross-schema triggers exist (expect 5 rows)
select c.relnamespace::regnamespace||'.'||c.relname tbl, t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
join pg_proc p on p.oid = t.tgfoid where not t.tgisinternal and (p.pronamespace = 'marketing'::regnamespace or c.relnamespace = 'marketing'::regnamespace);

-- 5. Nobody outside the app can read MM tables (expect no anon or authenticated rows)
select distinct grantee from information_schema.role_table_grants where table_schema = 'marketing';
```

Then in the app (signed in as an admin):
1. Marketing Manager → Overview shows numbers, and Leads shows the CRM's leads.
2. Sending accounts lists the mailboxes **without** asking for passwords again. If it can't read them,
   `MM_ENCRYPTION_KEY` is wrong.
3. Email templates → Template library shows 60 emails and 24 WhatsApp drafts.
4. Proof & what to send → Proof library shows about 370 Google reviews, 69 LinkedIn reviews and 29 videos.
   (If the table is empty, the first page load fills it from `app/lib/proof/assets-seed.json`.)
5. Open any lead in the CRM and press its WhatsApp or Email button: the "What to send" window opens with
   a message and proof.
6. The review photos load (they are static files in `public/proof/`, shipped with the code).

## 7. Things not to do

- Don't run tests or scripts inside a build with the production keys: the build's environment points at the
  live database. Locally, build with `env -i PATH="$PATH" HOME="$HOME" npx next build`.
- Don't give `anon` or `authenticated` access to `marketing`. The app reads it only from the server.
- Don't change `MM_ENCRYPTION_KEY`.
- Don't turn on Marketing Manager's sending engine or the PSO / BSSO automation switches as part of the
  move. They are off on purpose until the team says go.

## 8. Where each piece came from

Every database change is a file in `supabase/migrations/` (`20261222_marketing_manager_schema.sql` onward,
plus the `20261226_*` files for templates, scheduled emails and "what to send"). Running them in date order
on an empty database builds the same structure without the data. The copy in section 3 is the way to keep
the data.
