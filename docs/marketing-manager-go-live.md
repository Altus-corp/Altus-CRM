# Marketing Manager in Altus CRM: handoff and go-live steps

Branch `marketing-manager` (Altus-corp/Altus-CRM). Written Dec 24, 2026, 2 AM IST.
Nothing here is on crm.altuscorp.in yet. Production runs `main` at commit 9161e34
(deployment `dpl_4tfgwJ7T7TQ9zWnbSWdUfTzSr2jP`). marketing.altuscorp.in keeps running on its
own Vercel project until the switch-over below is done.

Preview of the branch: https://altuscrm-git-marketing-manager-altus-corp1.vercel.app
(it uses the same Supabase database as production).

## 1. What the branch changes

| Area | What changed |
| --- | --- |
| Marketing Manager | Built into the CRM under `/marketing-manager` (pages `app/marketing-manager/**`, code `mm-src/**`). CRM sign-in and roles: admin, marketing manager, marketing executive. Email sending is off everywhere. |
| One set of leads | Marketing Manager's people are the CRM's leads (`marketing.contacts` is a view over `public.leads`, same ids). Old `/contacts` pages open `/leads`. The 10,942 old Marketing Manager people were added as unassigned CRM leads. |
| Emails on CRM leads | The CRM lead screen shows Marketing Manager emails (sent, opens, clicks, replies, bounces). |
| DND | One DND list. CRM leads marked DND join Marketing Manager's DND (one way, by database triggers). |
| API | One set of API keys (Admin → CRM Marketplace · API). Keys subscribe to CRM services and 10 Marketing Manager features, read and write each. The page shows keys and docs in two tabs, no pop-up. Every key's access can be edited while it is active, including keys tied to a person or role. Marketing Manager's own API keys tab and docs page are gone; its docs are a section of `/marketplace-api-docs`. |
| Lead lists | Every sales lead list (Leads, Focus, Team, Unassigned, Uncategorized, Follow-ups, DND, product pages) asks the database for 200 leads at a time (up to 2,000 per view), with filters, chips, counts and search worked out in the database. |
| Page loads | Every CRM page opens without loading all lead rows, so the menu and frame show at once. Dashboards and other pages load the rows in the browser afterwards, four pages at a time. A Marketing Manager lead page loads one lead plus next and previous. |
| Look | The CRM uses Marketing Manager's look (colours, menus, buttons, tables, windows, type). One left side menu for both: 212px open, 60px closed, open/close button at the top left, 36px pill items, the open page in a black pill, open by default. Marketing Manager's Overview and Dashboards headers sit in one row. |
| Lead screen | One lead design in the CRM and Marketing Manager, in the page or full screen, remembered per person. |
| Altus agent | One bot (Marketing Manager's) on every CRM, classic dashboard and Marketing Manager page, at `/api/altus-agent`. It has the CRM bot's lookups and changes (note, stage, resolution, follow-up, assign; each waits for Allow), scoped by CRM role. Marketing roles also get Marketing Manager's tools. It uses the CRM's Groq key, then Gemini. The old CRM assistant (`components/admin/crm-assistant.tsx`, `/api/admin/assistant`) is removed, so `AI_PROVIDER` is no longer used. |

Commits: `git log --oneline 9161e34..marketing-manager` (47 commits). `main` has nothing the
branch lacks, and a test merge shows no conflicts (checked Dec 24, 1:50 AM IST).

## 2. Database changes (already done on Supabase)

All of these are already applied to the production Supabase project and checked on the real data.
Nothing more needs to be run for go-live. Files are in `supabase/migrations/`.

| File | What it does | Checked |
| --- | --- | --- |
| 20261222_marketing_manager_schema.sql | `marketing` schema, 58 tables | Yes |
| 20261223_marketing_manager_app_role.sql | `mm_app` login role (not used any more, can be dropped later) | Yes |
| 20261223_keep_marketing_manager_leads_out_of_round_robin.sql | Imported Marketing Manager leads stay out of round robin | Yes |
| 20261223_marketing_manager_one_lead.sql | Contacts and companies become views over CRM leads | Yes, 11,239 contacts at the time |
| 20261223_api_activity_log_methods_features.sql | Activity log accepts PATCH/PUT/DELETE and Marketing Manager features | Yes |
| 20261223_crm_dnd_to_marketing.sql | DND link, triggers | Yes |
| 20261223_crm_scale_step2.sql | Search index, 5 indexes, list functions | Yes |
| 20261223_crm_scale_step3.sql | List filters and counts | Yes |
| 20261224_crm_scale_step3b.sql | All sales lists, score sort | Yes, Leads Master 11,750 matches plain SQL |
| 20261224_crm_scale_step4_lead_nav.sql | Next/previous lead | Yes |

The list functions are read-only and only the server (service role) can run them. Today's `main`
doesn't use them, so they change nothing for the live CRM.

## 3. Vercel settings (CRM project `altuscrm`)

Already set for preview and production: `MM_DATABASE_URL`, `MM_SOURCE_DATABASE_URL`.

To copy by hand (I wasn't allowed to read secret values): from the old Vercel project
`marketing-manager` (team Altus Corp) → Settings → Environment Variables, copy these into the CRM
project `altuscrm` (team altus-corp1) for both Preview and Production:

1. `MM_ENCRYPTION_KEY`: needed. Without it, saved integration keys (AI, Buffer) can't be read.
2. `GEMINI_API_KEY`: needed if the Altus agent should use Gemini as a fallback.
3. `INBOX_CHECK_TOKEN`: only if inbox checking is used.

Not needed: `MM_HOSTED` (defaults on), `MM_JWT_SECRET` and `ADMIN_PASSWORD` (CRM sign-in is used),
`DATABASE_URL` (that's `MM_SOURCE_DATABASE_URL`).

Question for you: about 40 of the CRM's own keys are Production only (for example SMTP, Zoom,
Groq, the website lead APIs). I left them as they are, because adding Preview would let preview
builds send real email and create real meetings. Say if you want them on Preview too.

## 4. Go-live steps

1. Copy the keys in section 3, then redeploy the preview once and open it.
2. On the preview, check: Dashboards, Leads (filters, chips, counts, search, open a lead, next and
   previous), Unassigned, Follow-ups, a product page, Admin → CRM Marketplace · API (both tabs,
   Edit access on a key), Marketing Manager Overview, Leads, a lead page, Campaigns, Settings.
3. Ask Mayur to look over the diff, mainly `app/lib/crm2/workspace.ts`, `app/crm/actions.ts`,
   `components/crm2/pages.tsx`, `components/crm2/CrmApp.tsx` and the API page.
4. Merge `marketing-manager` into `main` (pull request, squash or merge commit). Vercel deploys
   production by itself.
5. Right after: sign in on crm.altuscorp.in and repeat the checks in step 2.
6. Switch-over for Marketing Manager: bring over what Kartik's updates added since Dec 23. On
   Marketing Manager → Settings → Data sync (admin only), first "Bring in Marketing Manager's people" (Check, then
   Add), then "Bring in the rest of Marketing Manager" (Check, then Copy). Both skip what is already
   copied, so pressing them again is safe. Then stop Kartik's updates and point marketing.altuscorp.in at
   `crm.altuscorp.in/marketing-manager` (or leave it running read-only for a while).
7. Email sending stays off until a free way to send is chosen.

### If something goes wrong

- Code: in Vercel, Deployments → `dpl_4tfgwJ7T7TQ9zWnbSWdUfTzSr2jP` (main at 9161e34) → Instant
  Rollback. The database changes don't need undoing, because `main` doesn't use them.
- Marketing Manager: marketing.altuscorp.in still runs on its own project and database until step 6.

## 5. Known gaps

- Nothing on the branch has been looked at in a browser by me. Every check was by code, tests on a
  test database, and queries on the real data. Section 4 step 2 is the first visual check.
- Lead lists: column sort, kanban and export work on the loaded leads (up to 2,000 per view).
  Search covers name, email, phone, company and lead number, not every column.
- Dashboards still work out their numbers in the browser from all lead rows. They now load after the
  page frame, and faster, but on a large database they will still be the slowest pages. Next step:
  work out dashboard numbers in the database (plan below).
- Ambassador-only views still load their own leads in the browser (they're small).
- The DND link is one way: a CRM DND reaches Marketing Manager, not the other way round.
- `/dashboard` and `/login` log a few prerender errors an hour (Date.now during build). The same
  errors happen on production `main`; not caused by this branch.

## 6. Next steps (plan)

1. Dashboards in the database: one SQL function per dashboard (report cards, funnel, sources,
   speed to lead, best time, meetings, targets), returning the same numbers the browser works out
   now, checked one dashboard at a time against the current numbers before switching.
2. Load test with 1,000,000 leads on a test database.
3. Marketing Manager Campaigns, Lists and Results pages read from the database page by page.
4. DND both ways, if wanted.
5. Fix the `/dashboard` and `/login` prerender errors.
