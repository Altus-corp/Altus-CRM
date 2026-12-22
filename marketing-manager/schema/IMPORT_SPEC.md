# Import spec: snapshot files to the Altus OS database

Build this as an idempotent script (`npm run import:snapshot -- --dir ./snapshot`). Running it twice must give the same result, so upsert on natural keys. It only **reads** the snapshot. It never contacts Gmail, Kartik or the Google Sheet.

Order of steps:

1. **Sender accounts**
   - Insert altus, unleashed, ps and bss with their emails from SCHEMA.md.
   - Caps come from `data/sender_config.json` → `account_caps`.
   - The window comes from `win_start`/`win_end`.
   - Status is `paused`.
   - Provider: Gmail (smtp.gmail.com 587 starttls, imap.gmail.com 993).
   - **No credentials are imported.**

2. **Contacts** (key: lowercase email)
   - Add every email found in `data/lists/*.csv`, `data/sent_logs/*.csv`, `suppression.csv` and `replied.csv`.
   - Enrich them (the first non-empty value wins, in this order):
     - `box/tracker_recipients_*.csv` (name, company, offer)
     - `box/kcf_contacts.csv` (first/last name, phone, company, industry, job title, city, likely_fit; source='kcf')
   - Create `companies` by name.

3. **Campaigns and steps**
   - Group the list files by their base name:
     - `batchNN_<acct>` → step 1
     - `fu1_batchNN_<acct>` → step 2
     - `fu2_batchNN_<acct>` → step 3
     - `mumbai_first_<acct>` (sent log only) → step 1 for `fu1/fu2_mumbai_<acct>`
   - Set the campaign name and offer from `utm_campaign` in `body_tracking_index.csv`:
     - `pso-*` → PSO
     - `altus-os-*` / `mumbai-*` → Altus OS
     - `bss-*` → BSS
     - `productivity-shastra-*` → PSO
   - Step timing: 0/0, 7/7, 14/7. Set `legacy_source='kartik'` and status `completed` or `running`, based on whether any rows are left.

4. **Enrollments**
   - Create one for each (campaign, contact). `sender_account_id` comes from the file's account suffix.
   - `tracking_token` comes from `body_tracking_index.eid` for the contact's step-1 id.

5. **Messages**
   - For each sent-log file, group the rows by `(list, id)` and take the last row as the final status:
     - `sent` → sent
     - `error:*` → failed (error text kept)
     - `suppressed` → suppressed
     - only `attempting` → ambiguous, unless `state/ambiguity_history.jsonl` says it was cleared (`not_found` → failed, `found` → sent)
   - The subject comes from the matching list row.
   - `rfc_message_id` = `message_id`.
   - For follow-ups, `in_reply_to` = the parent's message_id (by `parent_id`, or by email for Mumbai).
   - Bodies: load `data/bodies/<id>.html/.txt` if present. Only 20 samples are in the kit, so leave the body empty otherwise.
   - Legacy `unleashed_sent_log.csv`: `timestamp` → sent_at, `numeric_id` → legacy_id, no message-id.
   - Write one `events` row of type `sent` for each sent message (source `kartik_sentlog`).

6. **Suppression**
   - Merge Kartik's `suppression.csv` with `box/box_suppression.csv`, keeping the earliest date.
   - Map reason to category:
     - `*bounce*` without `inbox_full` → hard_bounce
     - `*inbox_full*` → soft_bounce_final
     - `opt_out*` / `unsubscribe*` → opt_out
     - `*not_interested*` / `replied_not_interested` → not_interested
     - anything else → manual
   - If the remark is empty, set `remarks = 'imported from Kartik ' || date || ' (' || reason || ') - remark missing, please review'` and flag it in the UI.
   - Also write `bounce` or `opt_out` events against the contact's last message sent before the date.
   - Set enrollment status to bounced or suppressed.

7. **Replies**
   - From `replied.csv`, write `events(type='reply')` with `occurred_at = added_at_ist` and `meta.flag_only=true` (there is no text).
   - Attach each one to the latest sent message from that account to that contact.
   - Set enrollment status to `replied`.

8. **Opens and clicks** (only if `snapshot/tracker_sheet_export/Events.csv` exists)
   - Map the token `id` to enrollments through `tracking_token`.
   - `open` → event on the latest message sent to that contact before the open time.
   - `click` → event plus a `link_clicks` row. Pick the step from `utm_campaign` in the url (`-fu1`/`-fu2`/none), and keep `likely_bot`.
   - The Recipients export can be used to cross-check totals.

9. **Tracker state**
   - `state/reports/*.json` → `daily_reports`.
   - `sheet_feed_payload.account_daily` → `account_daily_stats`. Recompute it from the messages for days that are missing.
   - `watchdog_log.csv` → `watchdog_events`.
   - `bot_counts.json` / `controller_last.json` / `status.json` → one `worker_heartbeats` row per account.
   - `daily_report.suppression.sent_after_suppression` → `alerts(kind='sent_after_suppression')`.
   - Error rows → `alerts(kind='error')`, grouped by day and account.

10. Print a reconciliation report:
    - contacts
    - messages by status
    - sent per account
    - suppression count
    - replies
    - opens and clicks

    It must match the snapshot: 9,947 sent rows, 161 suppressed addresses and 32 replied. Fail loudly if it doesn't.

The script must also accept a newer snapshot folder of the same shape. That is how the cutover import works.
