# Old emails (Apps Script pixel) -> Marketing Manager on Cloudflare  (PREPARED, paste only after Rohan's OK)

Emails already sent carry the Apps Script pixel. This makes the Apps Script pass every open/click it logs
straight on to Marketing Manager, so they land in D1 too. The sheet keeps working as before.

1. Open the Campaign Tracker sheet > Extensions > Apps Script > Code.gs.
2. Find the line that starts with `ev.appendRow([Utilities.formatDate(now, CFG.TZ,` inside `logEvent_`.
   Directly AFTER that whole appendRow(...) statement (after its closing `);`), paste this ONE line:

   try { UrlFetchApp.fetch('https://marketing-manager.billowing-sun-8e37.workers.dev/t/' + (event === 'open' ? 'o/' + id + '.gif' : 'c/' + id + '?beacon=1&u=' + encodeURIComponent(url)), { muteHttpExceptions: true }); } catch (err) {}

3. Save. Deploy > Manage deployments > pencil (Edit) > Version: New version > Deploy (the URL stays the same).
4. Google asks once to allow "Connect to an external service" (needed to call Marketing Manager). It does NOT ask
   for access to other sheets; keep `@OnlyCurrentDoc` at the top of Code.gs.
5. Check: open any old test email, then look at Marketing Manager > Opens & clicks: a row with source "mm_cloud" appears.

Undo: delete that one line and deploy a new version again.
Alternative (no Apps Script change): keep the local Marketing Manager pulling the sheet (already built) until old
campaigns age out (about 30 days after the last old send).
