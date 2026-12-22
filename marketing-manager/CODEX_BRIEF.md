# Brief for Codex: build "Altus OS Campaigns", an email marketing and CRM app

Paste the section for one phase at a time. Start with "Read first" and Phase 1. Don't move to the next phase until Rohan has reviewed the current one.

---

## Read first (paste this with every phase)

You are building an internal web app for Altus Corp called **Altus OS Campaigns**. It is a heavy-CRM-style marketing module: email accounts, campaigns, a live campaign tracker and a full contact timeline.

Before writing code, read these files in this folder:
- `AGENTS.md`: house rules. Follow them in every change.
- `SCHEMA.md`: what the current data looks like, how it joins together, the known gaps, and which source feeds each tracker widget.
- `schema/schema.sql`: the proposed database model. You may improve it, but explain any change.
- `schema/IMPORT_SPEC.md`: how to import the snapshot.
- `reference/kartik_code/`: the current Python campaign engine. Read it to copy its safety logic. **Never run it.**
- `reference/tracking/`: the current open/click tracker and the destination-page script.

The data you work with is a **read-only snapshot** in `snapshot/`. Today a separate system sends the real campaign. Until Rohan explicitly approves a cutover, this app must:
- never send a real email. All sending goes through a **dry-run transport** that writes to the database and a log only.
- never connect to the real Gmail accounts, the live Windows PC, or the Google Sheet.
- never edit or delete files in `snapshot/`. Import them into its own database instead.

**Stack** (use this unless there is a strong reason not to):
- **Next.js (App Router, TypeScript)** with Tailwind and shadcn/ui for the web app.
- **PostgreSQL**: Supabase in production, and a local Postgres through Docker Compose for development. Use Drizzle or Prisma for migrations.
- **A separate long-running worker** (Node.js and TypeScript) for sending, inbox sync and scheduled jobs. Use a Postgres-backed queue (pg-boss or graphile-worker), so no extra service is needed.
- The sending worker **cannot be serverless**. It runs 8 hours a day with 60-second gaps between emails and holds SMTP and IMAP connections. So the web app can live on Vercel, but the worker must run somewhere always-on (Railway, Render, Fly.io, a small VPS, or a Windows or Linux PC).
- Nodemailer for SMTP. imapflow and mailparser for IMAP (read-only).
- Live updates through Supabase Realtime, or polling every 15 seconds as a fallback.
- Times are stored in UTC and **always shown in IST (Asia/Kolkata)**.

**Product rules** (these apply to every phase):
- Call the product "Altus OS" in UI copy where it refers to the product.
- Use plain, friendly language in the UI.
- Never show internal group or chapter names in UI copy.
- Never show the price of any offer inside an email template.
- Secrets (SMTP or app passwords, API keys, tokens) are encrypted at rest. They are never returned by any API, never logged and never shown after saving. The UI may show "saved ✓" and the last 4 characters at most.
- Every do-not-send entry must have a remark.

**Process:**
- Keep a `PROGRESS.md` with what is done, what's next and any open questions.
- Write tests for every safety rule.
- Finish each phase with `npm run build`, `npm test` and the import running cleanly. Then stop and summarise what to review.

---

## Phase 1: Foundations, snapshot import and the Campaign Tracker (read-only)

Goal: a running app that imports the snapshot and replaces today's Google Sheet feed and the small dashboard on the PC. Nothing in this phase can send.

Build:
1. Project setup:
   - Next.js app, worker package, Docker Compose Postgres, migrations from `schema/schema.sql`, seed script and `.env.example`. Use placeholder names only, no values.
   - A simple login can wait until Phase 6. For now, protect the app with one local admin password from env.
2. `npm run import:snapshot -- --dir ./snapshot` exactly as `schema/IMPORT_SPEC.md` describes. Make it idempotent and print a reconciliation report at the end.
3. **Campaign Tracker module** (the home page). It must show everything the current Sheet feed, dashboard, counts, daily report, watchdog and SendLog show:
   - **Account cards**, one for each sender:
     - sent today against the cap and remaining
     - last send time
     - send window
     - worker status and gates (for example "cap reached", "no approved list")
     - watchdog restarts today and needs-attention
     - health (OK / WARN / FAIL)
     - 48-hour bounce rate
     - opt-outs and replies today
     - contacts left, due now and days left at cap
   - **Campaigns and batches table**. For each campaign and step: loaded, sent, left, due now, follow-up 1 and follow-up 2 due dates (computed: first email + 7 days, first email + 14 days and at least 7 days after follow-up 1), replied, bounced, suppressed, opens and clicks (when tracker data was imported) and a progress bar.
   - **Daily report history**: a date picker showing the saved report for that day, plus a chart of sent, bounced and replied against the cap, per account per day.
   - **Email log**: every message ever sent. It is searchable by email, subject or Message-ID and can be filtered by account, campaign, step (first / follow-up 1 / follow-up 2), status and date range. It is paginated on the server side, and you can export it as CSV.
   - **SendLog**: the per-account daily totals table.
   - **Do-not-send list**: email, category, original reason, date and remark, with search and filters. Rows missing a remark are highlighted. Today's additions and the opt-outs the inbox sync found today are shown on their own.
   - **Alerts panel**:
     - errors (SMTP/network)
     - stalls (no send for 20+ minutes inside the window while emails are still due and the cap isn't reached)
     - bounce-rate spikes (48-hour rate ≥ 2% warn, ≥ 3% critical)
     - sends that went out after the address was already on the do-not-send list
     - ambiguous sends that haven't been settled
     - auth failures
   - **Tomorrow preview**, from the latest preview file.
   - It **refreshes live**: Supabase Realtime on the tracker tables, or 15-second polling, with a "last updated" time in IST.
4. **Live feed endpoint, prepared but switched off:** `POST /api/ingest/kartik`.
   - It accepts the same JSON as `snapshot/.../state/sheet_feed_payload.json` (schema `altus_sheet_feed_v1`), plus optional `bot_counts`, `controller_last`, `watchdog_state`, `watchdog_log_tail`, `suppression_csv` and `replied_csv` fields.
   - It is authenticated with a bearer token from env and validated with zod.
   - It upserts into the tracker tables only: heartbeats, daily stats, daily reports, the email log (insert-only by timestamp + list + id), suppression and alerts.
   - It is **disabled unless `INGEST_ENABLED=true`**. It must never trigger a send.
   - Include a fixture test that posts the snapshot payload.

Acceptance criteria:
- The import finishes without errors and the reconciliation matches the snapshot: about 9,947 sent rows, 161 do-not-send addresses and 32 replied.
- The account cards show the snapshot values (for example altus 51 / 230, unleashed 55 / 210, ps 50 / 50 cap reached, bss 0 / 50 no approved list).
- The email log filters respond in under 1 second on the full history.
- Every tracker widget is labelled with its data source in a small "i" tooltip, matching the table in `SCHEMA.md`.
- Posting the fixture payload to the ingest endpoint (with the flag on in test) updates the cards live without a page reload.
- There is no code path that can send email.

---

## Phase 2: Contact timeline and CRM basics

Build:
- A **Contacts** list with search and filters (campaign, account, status, offer, opened, clicked, replied, do-not-send, source, tag, owner) and saved segments.
- A **Contact page**. When you tap a contact you see:
  - the header: name, company, email, phone, job title, city, tags, owner, lifecycle stage, lead score and do-not-send status with its remark
  - totals: emails sent, opens, clicks, replies and bounces
  - a **timeline** of every event, newest first:
    - each email sent (first email / follow-up 1 / follow-up 2, sender address, subject, time in IST, Message-ID, and the rendered body when available)
    - each open (with its time, and a "likely bot" tag when it applies)
    - each click (which link, at what time, and how many times)
    - each reply (with the text snippet once Phase 5 exists, otherwise "replied (flag only)")
    - bounces, opt-outs and do-not-send additions
  - "Next scheduled step" with its date, or the reason it stopped (replied / bounced / suppressed / completed)
  - notes, tasks and deals on the contact
- Companies pages that group their contacts.
- Lists and segments, and CSV import with column mapping (dedupe by email, and check against the do-not-send list on import).
- Lead score = opens + 3 × clicks + 10 × reply, ignoring likely-bot events. Make the weights configurable.

Acceptance criteria:
- Any contact from the snapshot shows the same number of sends as the sent logs.
- Follow-ups show which first email they answered.
- The page loads in under 1 second.
- Adding a contact to the do-not-send list requires a remark and is written to the audit log.

---

## Phase 3: Email accounts and SMTP management

Build:
- **SMTP providers**: presets for Gmail / Google Workspace, Brevo, Amazon SES, Zoho and custom (host, port, security, IMAP host and port).
- **Sender accounts**: add, edit, pause or remove a sender:
  - email and display name
  - provider
  - username and password (an app password)
  - daily cap
  - warm-up settings (start cap, step, every N days, needs approval)
  - send window (IST)
  - minimum gap between emails
  - allowed offers
  - signature
- Passwords are **encrypted at rest** (AES-256-GCM with a key from env, or Supabase Vault). They are write-only in the API and UI, never shown after saving, and never logged.
- A "Test connection" button checks the SMTP login and the IMAP login and shows the result. It sends nothing. An optional "send a test email to myself" button works only to an address on an allow-list from env.
- Deliverability checklist per domain: SPF, DKIM and DMARC lookup (DNS only, read-only), with a clear pass/warn.
- Removing an account is a soft delete. Its history stays.

Acceptance criteria:
- A saved password can never be read back through any API response, export, log or error message. Add a test for this.
- The connection test works against a local test mail server (MailHog or Mailpit in Docker Compose).
- Every change is in the audit log.

---

## Phase 4: Campaign builder, sequences and scheduler (dry-run until cutover)

Build:
- **Campaign builder**:
  - pick the offer, the audience (list or segment) and the sender account(s)
  - write step 1 (first email), step 2 (follow-up 1) and step 3 (follow-up 2) with merge fields ({first_name}, {company}, ...), a preview per contact and spam-word hints
  - follow-ups go as "Re: <first subject>" in the same thread (In-Reply-To / References)
- **Scheduler and worker rules**. Copy these from `reference/kartik_code/code/daily_sender.py`, and each one needs a test:
  - Only send inside the account's window (default 11:30 AM–7:30 PM IST).
  - Honour each account's **daily cap**, counted per IST day, and the minimum gap (60 seconds by default).
  - **Warm-up**: new accounts start low (for example 50 a day) and rise by a step each week. A rise applies only after an admin approves it in the app.
  - **Follow-up timing**: follow-up 1 at least 7 days after the first email. Follow-up 2 at least 14 days after the first email and at least 7 days after follow-up 1. Make these configurable per campaign.
  - **Follow-ups always go from the same sender address as the first email.** Never switch senders mid-sequence.
  - **Stop on reply.** Any reply from the contact stops the remaining steps, unless it is an out-of-office or auto-reply.
  - **Check the do-not-send list immediately before every single send**, not just when the queue is built. Today 8 emails went out after suppression because the list was checked too early.
  - **Bounces**: a hard bounce adds the contact to the do-not-send list with a remark. A soft bounce (inbox full) retries, and adds them once the failure is final.
  - **Ambiguous sends** (a timeout after the SMTP DATA command): mark them "ambiguous" and pause that account until it is settled by checking the Sent folder over IMAP (read-only). Never resend blindly.
  - Each email has one footer line: "If this isn't relevant, just reply "no" and I won't reach out again." A "no" reply means opt-out.
  - Never put a price in an email.
  - Pause and resume per campaign and per account, plus a global kill switch.
- **Dry-run mode is the default and the only mode until cutover.**
  - `SEND_MODE=dry_run` writes messages with `is_dry_run=true` and shows them in the tracker as if sent.
  - `SEND_MODE=live` exists in code, but the worker refuses to start in live mode unless three things are all true:
    - `LIVE_SEND_APPROVED=yes`
    - the account is set to active in the UI by the owner
    - a "cutover confirmed" record exists in the database
- The live tracker from Phase 1 now also shows the app's own (dry-run) queue: due today, sending now and the next send time.

Acceptance criteria:
- The test suite proves every rule above, including the same sender for follow-ups, stop on reply, the just-in-time do-not-send check, caps, the window, and 7/14-day timing.
- A dry-run simulation over the snapshot reproduces roughly the same daily plan as `state/preview_2026-11-24.json`.

---

## Phase 5: Open and click tracking, and reply ingestion

Build:
- **Per-message tracking token** for every new email.
- **Opens**: a 1×1 pixel at `/t/o/<token>.gif` (a real GIF). Record the time, user agent and likely-bot flags (the same rules as `reference/tracking/Code.gs`: under 60 seconds after send, a repeat within 2 seconds). State in the UI that Apple Mail inflates opens and Gmail caches repeat opens.
- **Clicks**, preferred method (Rohan's choice): **destination-page tracking**.
  - Links go straight to the real page with `utm_*` and `eid=<token>`.
  - A small script on productivityshastra.com and altuscorp.in (an updated `reference/tracking/track.js`) sends a beacon to `POST /api/t/c` with the token, the URL and the time. It then removes `eid` from the address bar and de-dupes per session.
  - Also provide an optional redirect `/r/<token>/<linkId>` for links to pages we can't add the script to.
  - Record which link, at what time, and the click count.
- **Legacy tokens**: accept the existing per-contact tokens, so clicks on old emails still land on the right contact.
- **Reply ingestion** (worker, IMAP **read-only**, every hour from 11:00 AM to 7:30 PM IST, and only on days when campaigns are sending):
  - Match each reply to our message by In-Reply-To / References. Use the subject and sender as a fallback, so replies from a different address in the same thread still match.
  - Store the sender, time, subject and a text snippet, and classify it (interested / not interested / opt-out / question / out-of-office / auto-reply).
  - Ignore out-of-office and auto-replies for stop-on-reply.
  - Parse DSN bounces (5.x.x = hard, 4.x.x = delay). An inbox-full bounce that turns final goes on the do-not-send list with a remark.
- A Replies inbox view for the CRM team, with assign, mark as handled and quick notes.

Acceptance criteria:
- Fixture emails (real-looking DSNs, out-of-office replies, "no" replies and replies from another address) are classified correctly.
- Tracking endpoints respond in under 100 ms.
- Tracking never exposes the email address in a URL.

---

## Phase 6: Team access, roles and hosting

Build:
- Auth with Supabase Auth or NextAuth (Google sign-in plus email magic link).
- Roles:
  - **owner**: everything, including cutover and live sending
  - **admin**: accounts and campaigns
  - **manager**: campaigns and contacts
  - **agent**: their own contacts, replies, notes and tasks
  - **viewer**: read-only
- Row-level security in Postgres for agent-owned contacts.
- An audit log page, and invites for CRM team members.
- Hosting guide and scripts:
  - **Option A** (recommended): web app on Vercel, database and auth on Supabase, worker on Railway / Render / Fly.io or a small VPS (Docker image provided).
  - **Option B**: everything on one VPS or office PC with Docker Compose (web + worker + Postgres) for a private install for the CRM team.
  - In both cases: backups (daily `pg_dump`), env var checklist, health check endpoint, and the worker heartbeat shown in the tracker.
- **Cutover runbook** (`docs/CUTOVER.md`):
  - Import a fresh snapshot with the same script.
  - Rohan pauses the old sender on the PC.
  - Run the reconciliation, then enter the app passwords in the app.
  - The owner confirms cutover.
  - Switch to `SEND_MODE=live` one account at a time.
  - Watch the first day.
  - Rollback: pause the app, re-enable the old sender.

Acceptance criteria:
- A viewer cannot change anything.
- An agent sees only their assigned contacts.
- Live sending cannot be turned on by anyone but the owner, and needs all three cutover checks.

---

## Nice-to-have features (after Phase 6, ask Rohan which ones he wants)
- A/B testing of subject lines and bodies, with automatic winner pick on click rate.
- Hot leads board: clicked in the last 7 days, opened 3 or more times, or replied. "Call now" for the CRM team, with WhatsApp and phone click-to-call.
- Reply templates and one-click "book a slot" links.
- Spam-word and link checker before a campaign starts, and a seed-inbox placement test.
- Domain health page (SPF / DKIM / DMARC, bounce trends, Google Postmaster numbers entered by hand).
- Event and registration sync (for example PSO registrations), so registered contacts stop getting emails automatically.
- Lead source and ROI view: emails sent → clicks → registrations → paid.
- Weekly review page (Monday): bounces, opt-outs, Gmail limits, and a suggested cap change for the owner to approve.
- Contact merge or dedupe tool, and bulk tag / assign.
- Export to Google Sheets or CSV, and webhooks to other tools.
- Mobile-friendly layout for checking the tracker from a phone.
