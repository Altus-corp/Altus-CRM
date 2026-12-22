# Marketing Manager (Phase 2, 30 Nov 2026)

Runs on Kartik at **http://127.0.0.1:3210** (desktop shortcut "Marketing Manager"). Sign in as `admin` with `ADMIN_PASSWORD` from `.env.local`.

## What is in it
- **Home**: KPIs, live activity, data freshness. **Live pill + toasts** for every new Kartik send/reply/bounce (re-import interval set in Settings → Business settings, default 10 min) and every API/MCP event.
- **Campaigns**: list / board / timeline. Kartik batches appear automatically (read-only). New campaigns get a drag-and-drop **workflow builder** (audience → send → wait → if replied/opened/clicked/bounced → follow-up / social post / stop) with a **dry-run simulation** using real caps and history. "Run live" stays disabled.
- **Templates**: drag-and-drop blocks, HTML paste with sandboxed preview, merge fields, AI draft (needs `OPENAI_API_KEY`), copy-rule warnings (no prices, no BNI).
- **Contacts**: search/filter, per-contact timeline, CSV import into lists (do-not-send addresses skipped).
- **Sending accounts**: SMTP+IMAP (Gmail/Zoho/Outlook/custom), Resend, Brevo. Secrets encrypted with AES-256-GCM (`MM_ENCRYPTION_KEY`). Connection tests never send. SPF/DKIM/DMARC lookup. **Every new account starts paused.** Activation needs a campaign using it with a template and recipients, plus `approve`. Brevo can't be activated. The 4 Kartik accounts are "Managed by Kartik sender" and read-only.
- **Dashboards** (Zoho-style): drag/resize grid, 9 widget types, 23 metrics, account/campaign/day filters, 3 themes.
- **Buffer social**: multiple Buffer accounts (API key encrypted), channels, composer (uploads/URLs, multi-channel, queue/next/now/scheduled), queue and sent views, reporting. Publishing is held as "pending approval" unless the publish approval is on.
- **Tracker**: Kartik batches, email log, daily reports, do-not-send, alerts (from Phase 1).
- **Settings & API**: API keys (hashed), approvals (send / publish / delete, all off), re-import now.

## REST API
`GET http://127.0.0.1:3210/api/v1` lists every endpoint. Auth: `Authorization: Bearer mm_…` (create in Settings). Push a live event: `POST /api/v1/events {"kind":"campaign_run","title":"…"}`.

## MCP
See `mcp/README.md` (43 tools, stdio, wraps the REST API).

## Safety
No code path sends email (enforced by `tests/safety.test.ts`). The Kartik sender in `C:\Users\RAKESH DUBEY\AltusCampaign` is only read: files are copied into `.local/live-snapshot` and imported.

## Env (`.env.local`, never commit)
`ADMIN_PASSWORD`, `MM_ENCRYPTION_KEY` (base64 32 bytes; losing it makes stored secrets unreadable), optional `OPENAI_API_KEY`. All business values (brand, sending defaults, follow-up days, footer, banned terms, test addresses, AI models/URLs, API base URLs, Kartik folder/hosts, re-import interval) live in the database: Settings → Business settings, or `GET/PUT /api/v1/settings/config`.

**Buffer:** add as many Buffer accounts as you like (Social → Accounts → Add Buffer account: label + API key, stored encrypted). The composer lists every channel from every account; one click posts to any mix. "Quick post" in the top bar opens it.
