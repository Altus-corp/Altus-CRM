# Altus OS Campaigns

## Phase 1: Completed & Verified

Phase 1 (Foundations, Snapshot Import, and Read-Only Campaign Tracker) is fully implemented and tested.

### Summary of Completed Work
1. **Repository & Architecture Setup:**
   - Next.js (App Router, TypeScript) with Tailwind CSS.
   - PGlite embedded PostgreSQL engine (`.local/tracker-db`) and Docker Compose configuration for concurrent PostgreSQL service.
   - Database migrations created from `schema/schema.sql` and `schema/migrations/0001_tracker.sql`.
   - Read-only worker placeholder (`worker/index.ts`) that asserts and refuses any live sending flags (`SEND_MODE=live` or `LIVE_SEND_APPROVED=yes`).

2. **Snapshot Importer:**
   - Implemented in `scripts/import-snapshot.ts`, `lib/snapshot.ts`, and `lib/snapshot-write.ts`.
   - Full idempotent import and reconciliation from `snapshot/kartik_2026-11-24_1230`:
     - 10,191 contacts and company associations
     - 9,947 sent messages reconciled exactly with snapshot sent logs
     - 161 do-not-send suppression records normalized with mandatory remarks & audit logging
     - 32 reply flags recorded
     - 4 sender accounts seeded in paused status (altus, unleashed, ps, bss)
     - Preserves Message-IDs for RFC thread lookup while de-duplicating replayed logs

3. **Campaign Tracker Module (Home Page UI):**
   - **Sender Account Cards:** Displays daily sent vs. cap, remaining, send window (IST), health badges (OK/WARN/FAIL), 48h bounce rates, replies, opt-outs, contacts left, due now, and watchdog restarts/attention gates.
   - **Campaigns & Batches Table:** Batch and step level tracking, loaded/sent/remaining, due counts, follow-up 1 (+7 days) and follow-up 2 (+14 days) due dates in IST, bounce/reply/suppression counts, and progress bars.
   - **Daily Report History & Activity Chart:** Daily sent/bounced/replied metrics against caps, historical reports viewer, and per-account SendLog table.
   - **Email Log:** Full-text search by email, subject, or Message-ID; filtered by account, batch, step (1, 2, 3), status, and IST date range; paginated on server with streaming CSV export. Sub-second filter performance on full 9,947+ history.
   - **Do-Not-Send Review:** Suppression list with categories, original reasons, IST dates, remarks, filter for missing remarks, and daily addition/opt-out panels.
   - **Alerts Panel:** Real-time and historical alerts for delivery issues, stalls, bounce spikes, sends after suppression (8 critical alerts detected), and watchdog events.
   - **Tomorrow Preview:** Account and campaign planned vs. due projections from snapshot preview data.
   - **Source Badges ("i" tooltip):** Every widget annotated with its data provenance according to `SCHEMA.md`.

4. **Live Ingest Endpoint (Disabled by Default):**
   - `POST /api/ingest/kartik` handles `altus_sheet_feed_v1` payloads with bearer token auth.
   - Gated behind `INGEST_ENABLED=true` (defaults to disabled, rejecting requests with 404).
   - Validated via Zod schemas, performs idempotent upserts into tracker tables, and never triggers email sending.

5. **Verification & Tests:**
   - `npm test`: 10/10 automated tests passing (`tests/safety.test.ts` and `tests/import-and-feed.test.ts`).
   - `npm run build`: Production build and TypeScript type-check pass cleanly.
   - `npm run import:snapshot -- --dir ./snapshot`: Clean import with exact reconciliation.

---

## Next Up: Phase 2 (Contact Timeline and CRM Basics)
- Searchable/filterable Contacts list with saved segments.
- Contact detail page with header (attributes, tags, lifecycle stage, lead score), totals, and chronological unified timeline (emails sent with bodies where available, opens/clicks with bot filtering, replies, bounces).
- Companies group views.
- CSV contact import with deduplication and immediate do-not-send suppression check.
- Configurable lead scoring formula (opens + 3×clicks + 10×replies, excluding bots).

## Phase 2 (30 Nov 2026)
Marketing Manager built on the Phase 1 tracker: Asana-style redesign, campaigns + workflow builder with dry-run, templates, contacts, sending accounts (paused by default), REST API + MCP, Zoho-style dashboards, Buffer social, live activity with 10-minute read-only Kartik re-import. See MARKETING_MANAGER.md.

## 15 Dec 2026: Real Sent Email Bodies & Reply-From Contact Linking
- Backfilled `subject`, `body_html`, and `body_text` from `AltusCampaign\data\bodies` and read-only IMAP `[Gmail]/Sent Mail` into both Neon (13,222 / 13,506 sent) and Kartik's local DB (13,247 / 13,531 sent), leaving 283 unmatched `mumbai_first_unleashed` (17 Oct) and 1 ambiguous (`centaurevent@gmail.com`) empty.
- Added `contact_links` (`schema/migrations/0009_contact_links.sql`, `lib/contact-links.ts`) to link reply-from addresses (from `inbox_detections.target_email`, excluding bounce senders) to the original contact.
- Wired clickable email popups (`openPopup("email", ...)`) on the contact timeline in `components/contacts.tsx` and enriched `GET /api/v1/contacts/:id` and `GET /api/v1/messages/:id/full` with linked contacts and `inbox_detections` reply snippets.
