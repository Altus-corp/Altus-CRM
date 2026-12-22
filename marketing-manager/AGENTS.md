# AGENTS.md: house rules for Codex in this repo

1. **Read-only data.** `snapshot/` is a copy of live campaign data. Never modify, move or delete anything in it. Import it into the app database instead.
2. **No real sending.** Until the owner confirms cutover in the app *and* `LIVE_SEND_APPROVED=yes` is set, every send goes through the dry-run transport. Never add a shortcut around this. Tests must use Mailpit or MailHog, or the dry-run transport.
3. **Never connect** to the real Gmail accounts, the production PC ("Kartik"), the Campaign Tracker Google Sheet or any live API while building. Use fixtures.
4. **Secrets:**
   - Never commit, print, log or echo passwords, app passwords, tokens or keys.
   - `.env` is gitignored. `.env.example` has names only.
   - Encrypt stored SMTP passwords. APIs never return them.
5. **Reference code** in `reference/` is for reading only. Never run it.
6. **Times:** store them in UTC and show them in IST (Asia/Kolkata), with an "IST" label.
7. **Email rules:**
   - Follow-ups go from the same sender as the first email, as "Re:" in the same thread.
   - Stop on a real reply.
   - Check the do-not-send list immediately before every send.
   - Never put a price in an email.
   - Footer line: "If this isn't relevant, just reply "no" and I won't reach out again."
8. **Do-not-send entries always need a remark.** Every change to the list is audited.
9. **UI copy:** plain and friendly. Call the product "Altus OS". Never show internal group or chapter names.
10. **Work in phases.** Keep `PROGRESS.md` up to date. Add tests for every safety rule, and run `npm run build` and `npm test` before saying a phase is done. Stop at the end of each phase for review.
11. **Keep the repo private.** It contains real contact data.
