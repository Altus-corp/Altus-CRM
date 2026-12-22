# Altus OS campaign data: what exists today (snapshot 24 Nov 2026, 12:30 PM IST)

This kit is a **read-only copy**. Nothing here is live. The real campaign keeps running on the Windows PC "Kartik" until Rohan approves a cutover.

Secrets are **not** in this kit: no app passwords, no `.send_env`, no `feed/feed_config.json` (it holds the sheet feed URL and token), no `FeedReceiver.gs`. Apps Script deployment IDs in URLs are replaced with `<APPS_SCRIPT_DEPLOYMENT_ID>`. Env var *names* (for example `ALTUS_SMTP_APP_PASSWORD`) appear in reference code, but no values do.

The data contains real people's emails, names and phone numbers. Keep the repo **private**.

## Folder map

| Folder | What it is |
|---|---|
| `snapshot/kartik_2026-11-24_1230/data/lists/` | Contact lists the sender works through (one CSV per batch or step) |
| `snapshot/kartik_2026-11-24_1230/data/sent_logs/` | One row per send attempt or outcome (the source of truth for "what was sent") |
| `snapshot/kartik_2026-11-24_1230/data/suppression/` | The do-not-send list and the list of people who replied |
| `snapshot/kartik_2026-11-24_1230/data/sender_config.json` | Caps per account, the send window and follow-up timing |
| `snapshot/kartik_2026-11-24_1230/data/body_tracking_index.csv` | For every rendered email: its tracking token, pixel token, campaign tag and link targets |
| `snapshot/kartik_2026-11-24_1230/data/bodies_sample/` | 20 sample rendered emails (HTML and text). The full set is about 47,000 files and 117 MB, so it was left out |
| `snapshot/kartik_2026-11-24_1230/state/` | Live status, counts, reports, logs, watchdog and the sheet feed payload |
| `snapshot/kartik_2026-11-24_1230/kartik_docs/` | Notes on the current system |
| `snapshot/box_2026-11-24/` | Contact enrichment (names, companies), the KCF contact pool and an older copy of the do-not-send list |
| `snapshot/tracker_sheet_export/` | **Empty on purpose.** Drop CSV exports of the Campaign Tracker sheet's Events and Recipients tabs here (see the README there) |
| `reference/kartik_code/` | The current Python sender, controller, watchdog, inbox sync, daily report and sheet feed. These are for reading the logic only. Never run them |
| `reference/tracking/` | The current open and click tracker (Apps Script `Code.gs`), the destination-page script (`track.js`) and the `/go` redirect (`golink.js`, `go.js`) |

## Sending accounts (the four senders)

| Key | Mailbox | Use | Daily cap now |
|---|---|---|---|
| `altus` | manan@altuscorp.in | Altus OS | 230 |
| `unleashed` | mananvasa@unleashed.in | PSO and Altus OS | 210 |
| `ps` | manan@productivityshastra.com | PS and PSO first emails | 50 (+20 a week, only with Rohan's OK) |
| `bss` | manan@businessscaleupshastra.com | BSS first emails | 50 (+20 a week, only with Rohan's OK) |

All four send through Gmail SMTP (smtp.gmail.com:587, app passwords) and read through Gmail IMAP (read-only).

The account key for a file comes from its filename suffix (`_altus`, `_unleashed`, `_ps`, `_bss`). The legacy files are fixed: `sent_log_batch1/2/3.csv` are altus, and `sent_log_batch4.csv` and `unleashed_sent_log.csv` are unleashed. See `account_of()` in `reference/kartik_code/feed/sheet_feed.py`.

## Files, one by one

### `data/sender_config.json`
Fields:
- `daily_cap` (the default, 210)
- `account_caps` {altus, unleashed, ps, bss}
- `win_start` "11:30" and `win_end` "19:30" (IST)
- `followup_timing`:
  - `fu1_min_days_after_first` 7
  - `fu2_min_days_after_first` 14
  - `fu2_min_days_after_fu1` 7
- `_note` (a human note)

### `data/lists/*.csv` (26 files, 23,681 rows, 9,905 unique emails)
- First-email lists `batchNN_<acct>.csv` have the columns `id,email,subject`.
- Follow-up lists `fu1_*.csv` and `fu2_*.csv` have the columns `id,email,subject,parent_id`:
  - `id` is a numeric string. It is unique across all lists and is also the body filename (`data/bodies/<id>.html` and `.txt`).
  - `parent_id` is the first email's `id`. It is **blank for the Mumbai follow-ups**. Those link to the October first email by `email` through `sent_log_mumbai_first_<acct>.csv`, whose ids look like `ma0001`.
- Follow-up subjects are `Re: <first subject>`.
- A list is a "campaign step". Several lists make one campaign. For example, `batch21_altus` + `fu1_batch21_altus` + `fu2_batch21_altus` is one 3-step sequence.

### `data/sent_logs/*.csv` (37 files, 16,195 rows, 9,947 with status `sent`, 5,935 unique recipients)
- Most files use the columns `id,email,message_id,sent_at_ist,status`.
- `unleashed_sent_log.csv` (legacy) uses `timestamp,numeric_id,email,status,error`. It has no message-id.
- `sent_log_<listname>.csv` matches `data/lists/<listname>.csv` by `id`.
- `status` values:
  - `attempting` is written just before the SMTP call.
  - `sent` is the success outcome.
  - `suppressed` means the address was skipped because it is on the do-not-send list.
  - `error:<text>` is an SMTP or network error (about 100 rows, mostly timeouts).
  - Some `attempting` rows have no final row. These are "ambiguous" sends, settled by checking Gmail Sent (see `state/ambiguity_history.jsonl`).
- `message_id` is the RFC Message-ID (for example `<1794...@altuscorp.in>`). Follow-ups are threaded with In-Reply-To/References to the first email's Message-ID. The 282 early unleashed Mumbai contacts have no Message-ID.
- Treat one message as one `(list, id)`. Its final status is the last row for that pair.

### `data/suppression/suppression.csv` (161 rows): the do-not-send list
- Columns: `email,reason,date,remarks`.
- `reason` comes from a free-text family:
  - `bounce_dsn_5xx`, `hard_bounce*`
  - `bounce_inbox_full*`
  - `opt_out`, `opt_out_reply`, `opt_out_request`
  - `replied_not_interested`, `unsubscribe_reply_no`
  - and similar values
- **Gap:** only 44 of 161 rows have a remark today. The rule is that every entry gets one. The app should require a remark on every new entry.
- Normalise `reason` into a category: `hard_bounce | soft_bounce_final | opt_out | not_interested | manual`.

### `data/suppression/replied.csv` (32 rows)
- Columns: `email,account,added_at_ist`.
- This is **only a flag**: "this person replied to this mailbox". There is no reply text, no Message-ID and no thread link. Follow-ups skip anyone listed here.

### `data/body_tracking_index.csv` (23,681 rows, built for this kit from the rendered bodies)
- Columns: `id,eid,pixel_id,utm_campaign,link_hosts_paths`.
- `eid` is the 12-character click token in links (`?eid=` on productivityshastra.com/register and altuscorp.in/wms).
- `pixel_id` is the open pixel token (`<tracker>/exec?t=o&id=<token>`).
- **The token is per contact, not per message.** Follow-up 1 and follow-up 2 for a person reuse the first email's token. Clicks can still be tied to a step through `utm_campaign` in the landed URL (for example `mumbai-altus-2026-10-fu1`). **Opens cannot** be tied to a step.
- `utm_campaign` values (campaign plus step):
  - pso-kcf-2026-11(-fu1/-fu2)
  - productivity-shastra-pso-2026-11
  - mumbai-altus-2026-10-fu1/fu2
  - mumbai-unleashed-2026-10-fu1/fu2
  - altus-os-2026-11(-fu1/-fu2)
  - bss-kcf-orientation-2026-11(-fu1/-fu2)
  - bss-orientation-2026-11(-fu1/-fu2)

### `state/bot_counts.json` (rewritten every 30 min by the controller)
- Fields:
  - `at_ist`, `window_ist`, `daily_cap`
  - `suppression_count`
  - `b5_total`, `b5_formula` (all-time unique sends)
  - `accounts.{acct}.{sent_today,remaining,last_sent_ist,daily_cap}`
  - `gates.{acct}[]`, the reasons a worker wasn't launched (`worker_already_running`, `cap_reached`, `no_approved_list`, `outside_window`, ...)
  - `send_armed`
- `state/controller_last.json` holds the same counts plus `accounts.{acct}.{blockers,launched}` and `mode`.

### `state/status.json`
- Schema `altus_campaign_status_v1`. It shows the last worker heartbeat: `account, sent_today, daily_cap, in_window, send_enabled, mode, run_sent, last_status, remaining, updated_at_ist`. It is overwritten by whichever worker wrote last.

### `state/daily_report.json` and `state/reports/daily_report_YYYY-MM-DD.json` and `.txt`
- Top-level fields: `schema, generated_at_ist, date, window_ist, send_armed, final` (true after the 7 PM run).
- `accounts.{acct}` has 24 fields:
  - `mailbox, health (OK/WARN/FAIL), flags[], warnings[]`
  - `sent_today, daily_cap, sent_this_week, sent_this_month, last_send_ist`
  - `bounces_today{hard,soft}, bounces_this_month, bounce_rate_48h{bounced,sent,pct}`
  - `opt_outs{today,this_month}, replies{today,this_month}`
  - `restarts_today, last_watchdog_action, controller_gates[], last_stop_reason, recent_errors[]`
  - `contacts_left, due_now, lists[{list,total,left,due_now,followup}]`
  - `future_followups_from_pending_first_emails, days_left_at_cap`
- `suppression` has these fields:
  - `list_count, row_count`
  - `today_additions[]`
  - `opt_outs_found_by_sync_today[]`
  - `sent_after_suppression[]` {email, reason, suppressed_on, sent_at_ist, account, log}
  - `note`
- Only two days of history exist (23 and 24 Nov). Older days can be rebuilt from the sent logs.

### `state/preview_YYYY-MM-DD.json`
The night-before dry run. For each account it has `cap, due_total, would_send_total` and, for each list, `rows, due, would_send, skipped{already_in_this_log, not_due, suppression}`.

### `state/sheet_feed_payload.json` (schema `altus_sheet_feed_v1`, rebuilt every 15 min, 9:30 AM–8:30 PM)
This is what the Google Sheet feed shows today. Its fields:
- `account_daily`: rows `[date, inbox, sent_unique, bounced, replied, cap]`
- `sendlog_rows`: rows `[date, inbox, sent, bounced, "Kartik log"]`, from 2026-11-20 onward
- `email_log`: rows `[sent_at "YYYY-MM-DD HH:MM:SS", inbox, email, step ("first email"/"follow-up 1"/"follow-up 2"), list, id, subject]`. This is a rolling 60-day window of 9,945 rows.
- `daily_report`: a copy of `daily_report.json`
- `generated_at_ist`, `daily_report_mtime_ist`

The sheet_feed_last.json file records the push result.

### Watchdog: `state/watchdog_log.csv`, `state/watchdog_state.json`
- The log has the columns `at_ist,account,dry_run,action,reason,detail,restarts_today`.
- The state file has `accounts.{acct}.{restarts,needs_attention,last_action}` for the day.

### `state/suppress_sync_last.json` and `state/ambiguity_history.jsonl`
- The inbox sync result: for each mailbox, what was searched (`opt_out, bounce, eligible_replies`), plus `candidates[]` {email,reason,date,remarks}, `applied`, and `unresolved_bounces`.
- Ambiguity history lines are `{id,email,message_id,log,account,followup,marked_at_ist,cleared,cleared_at_ist}`.

### `state/logs/sender_<acct>_YYYYMMDD.log`
Plain text per worker per day:
- `DRY_OK ... window=690-1170` (minutes)
- `START ...`
- `<ts> <id> <email> sent run_sent=N today=N`
- `<ts> <id> <email> SUPPRESSED`
- `WAIT 60s`
- error lines

### `state/dashboard.html`
A tiny auto-refreshing page built from bot_counts.json. It shows a card for each account (sent/cap, last send, gates), the all-time total and the suppression count.

### `snapshot/box_2026-11-24/`
- `tracker_recipients_mumbai_altus_os.csv` (2,970 rows) and `tracker_recipients_pso.csv` (1,634 rows) have the columns `id(=eid token),email,name,company,offer,variation,sent_at`. They give names and companies for about 4,300 contacts.
- `kcf_contacts.csv` (6,698 rows) is the KCF contact pool. Its columns are name, first/last, email, alt_emails, phone, company, industry, niche, job_title, company_type, city, country, attended, kcf_member, generic_inbox, already_in_campaign, dup_count, likely_fit, fit_reason and industry_raw. 4,574 of these contacts are already in the Kartik lists.
- `box_suppression.csv` is an older copy of the do-not-send list (`email,reason,date`). Kartik's copy is the master. Merge them and keep the earliest date.

## Open and click tracking today (important)

- **Opens are tracked.** Every email has a 1×1 pixel pointing at the "Campaign Tracker" Google Apps Script web app (`?t=o&id=<token>`).
- **Clicks are tracked** in two ways:
  - New emails link straight to the destination with `?eid=<token>&utm_*`. The `track.js` script on productivityshastra.com/register and altuscorp.in/wms sends a beacon (`?t=c&src=landing&id=...&u=<url>`). Rohan prefers this destination-page method.
  - Older emails used the `altuscorp.in/go?c=TOKEN.KEY` and `productivityshastra.com/go/` redirects.
- The events live **only in the Campaign Tracker Google Sheet** (owned by support@unleashed.in), not on Kartik and not in Vercel or Supabase.
  - The **Events** tab has `timestamp_ist, event (open/click), id (token), email, offer, variation, url, user_agent, likely_bot, note`.
  - The **Recipients** tab has `id, email, name, company, offer, variation, sent_at, opens, clicks, first_open, last_open, last_click, score, bounced`.
- **This snapshot does not include them.** Export those two tabs as CSV into `snapshot/tracker_sheet_export/` to bring them in.
- Limits: Apple Mail Privacy Protection inflates opens. Gmail caches the pixel, so repeat opens are undercounted. There is no device or location data. The bot-flag rules are in `Code.gs` (an open under 60 s after send, a repeat within 2 s, a click within 5 s of the open).

## How everything joins

```
lists row (list, id, email, subject, parent_id)
   └─ sent_log row (list, id) → message_id, sent_at_ist, status      [message]
        └─ follow-up: fuN list parent_id → first-email id (or by email for Mumbai)
   └─ body_tracking_index (id) → eid / pixel_id / utm_campaign        [tracking token]
        └─ Tracker sheet Events (id = token) → opens / clicks with timestamps and URL
             └─ click URL utm_campaign → which step was clicked
contact = lower(email)  ← suppression.csv, replied.csv, recipients (name/company), kcf_contacts
account = filename suffix → mailbox
```

## Key gaps the new app should close

1. **Replies are only a yes/no flag.** We store no reply text, no time per message and no thread. The app should ingest replies over IMAP (read-only), match each one to our message by In-Reply-To/References, and store the body snippet. It should ignore out-of-office and auto-replies.
2. **Opens and clicks live in a Google Sheet**, keyed by a per-contact token, not a per-message one. New sends should get a **per-message token**.
3. **Bounces are known only once they're on the do-not-send list** (with a date, not the exact message). The app should link each bounce to the message it came from.
4. **Remarks are missing on 117 of 161 do-not-send rows.**
5. **8 sends went out after the address was already suppressed** (listed in daily_report.json). The new scheduler must check the do-not-send list immediately before each send.
6. There is no contact master: names and companies are scattered across the recipients files and the KCF pool. The Mumbai first-email bodies (October) aren't on Kartik.
7. Daily-report history only covers 23–24 Nov. Earlier days must be rebuilt from the sent logs.

## Campaign Tracker module: which source feeds each widget

| Widget | Snapshot source | Live source later (read-only feed) |
|---|---|---|
| Account card: sent today / cap / remaining / last send | `state/bot_counts.json` → `accounts.{acct}` (cap from `data/sender_config.json`) | Same file, pushed to `POST /api/ingest/kartik` |
| Account card: send window | `sender_config.json` `win_start`/`win_end` (also `bot_counts.window_ist`) | Same |
| Account card: worker status / gates | `bot_counts.json` `gates`, `controller_last.json` `accounts.{acct}.blockers/launched`, `status.json` | Same |
| Account card: watchdog restarts / needs attention | `state/watchdog_state.json`, `state/watchdog_log.csv` | Same |
| Account card: health OK/WARN/FAIL, warnings, recent errors | `state/daily_report.json` `accounts.{acct}.health/warnings/recent_errors` | Same |
| Campaign/batch progress: loaded, sent, left, due now | `data/lists/*` (loaded), `data/sent_logs/*` (sent), `daily_report.json` `lists[]` (left, due_now) | Payload plus list counts |
| Follow-up 1 / 2 due dates | Computed: first-email `sent_at_ist` + `followup_timing` (7 / 14 days, FU2 ≥ 7 days after FU1) | Same computation |
| Replied / bounced / suppressed per campaign | `replied.csv`, `suppression.csv` joined to the campaign's recipients by email | Same |
| Opens / clicks per campaign | Tracker sheet export (Events) joined through `body_tracking_index` token → id → list | Tracker events API later |
| Daily report history | `state/reports/daily_report_*.json` (+ rebuilt days from the sent logs) | The `daily_report` block in each feed push |
| Account daily chart (sent, bounced, replied vs cap) | `sheet_feed_payload.json` `account_daily` | Same |
| SendLog table | `sheet_feed_payload.json` `sendlog_rows` | Same |
| Full email log (search/filter) | `data/sent_logs/*` (all history), plus subjects from `data/lists/*`; `email_log` in the payload is a 60-day slice | Payload `email_log` (increment by timestamp) |
| Do-not-send list with remarks | `data/suppression/suppression.csv` (+ `box_suppression.csv` merge) | Same file |
| Today's do-not-send additions / opt-outs found | `daily_report.json` `suppression.today_additions`, `opt_outs_found_by_sync_today`, `suppress_sync_last.json` | Same |
| Alert: sent after suppression | `daily_report.json` `suppression.sent_after_suppression` (or computed) | Same |
| Alert: errors | `sent_logs` `status` starting `error:`, `recent_errors`, `state/logs/*` | Same |
| Alert: stalls | `last_sent_ist` older than 20 min inside the window while `remaining > 0` and no `cap_reached` gate; `watchdog needs_attention` | Same |
| Alert: bounce-rate spike | `daily_report.json` `bounce_rate_48h.pct` (warn ≥ 2%, critical ≥ 3%) | Same |
| Alert: ambiguous send | `state/ambiguity_history.jsonl` (uncleared entries) | Same |
| Tomorrow preview | `state/preview_YYYY-MM-DD.json` | Same |
