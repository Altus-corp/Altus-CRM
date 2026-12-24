# How to build your Altus OS campaign app with Codex

This kit has everything Codex needs. It includes a safe copy of the campaign data (taken on 24 Nov 2026 at 12:30 PM IST), a description of that data, a database design, and step-by-step instructions. **Nothing you do with this kit touches the live campaign.**

## Steps

1. **Make an empty folder** on your computer, for example `C:\Projects\altus-os-campaigns`.
2. **Unzip `crm-app-kit.zip` into it.** You should see `CODEX_BRIEF.md`, `AGENTS.md`, `SCHEMA.md`, `schema\`, `snapshot\` and `reference\` directly inside the folder.
3. Optional: put your opens and clicks data in. In the Campaign Tracker Google Sheet, download the **Events** and **Recipients** tabs as CSV into `snapshot\tracker_sheet_export\` (see the README there).
4. Open a terminal in that folder and run `git init`, so you can undo anything Codex does. **Keep this repo private.** It contains real contacts.
5. Run `codex` and sign in with your ChatGPT account if it asks.
6. Open `CODEX_BRIEF.md`. Copy the **"Read first"** section and the **"Phase 1"** section, and paste them into Codex.
7. Let it work. When it says Phase 1 is done, run the app (it will tell you the command, usually `docker compose up` and then `npm run dev`). Open http://localhost:3000 and check:
   - Do the account cards match what you know?
   - Can you search the email log?
   - Is the do-not-send list there with its remarks?
8. If something's off, tell Codex in plain words. For example: "the unleashed card shows the wrong cap".
9. When you're happy, commit (`git add -A` and `git commit -m "phase 1"`). Then paste "Read first" plus the **next phase**. Repeat until Phase 6.

Tips:
- One phase at a time works far better than everything at once.
- If Codex ever asks for a real password or wants to connect to Gmail before cutover, say no. The rules in AGENTS.md already forbid it.
- If you want it to pick from the extra feature ideas at //the end of the brief, paste that list after Phase 6.

## How the switch-over (cutover) works later

1. When the app is fully built and tested in dry-run mode, ask me (Grok Bot) for a fresh export. I'll copy the latest data from Kartik into the same snapshot format, read-only.
2. You import it with the same import command, and the app checks the totals.
3. **At an agreed time I pause the Kartik sender.** Then the two systems can never send the same email twice.
4. You enter the app passwords for each sender in the app (Phase 3 screen) and confirm cutover as owner. The app switches on live sending one account at a time.
5. We watch the first day together. If anything looks wrong, pause the app and I turn the Kartik sender back on.

Until step 3, Kartik keeps sending as it does today, and the app only shows data and dry runs.

## Where to host it

- **Option A (recommended, team access from anywhere):**
  - Website on **Vercel**, with database and logins on **Supabase**. You already use both.
  - Sending needs one small always-on "worker", because it sends for 8 hours a day with gaps between emails. Vercel can't do that. Good homes for it:
    - **Railway** or **Render**: about $5–10 a month, easiest.
    - A small **VPS**: about $5 a month, needs a bit of setup.
    - **Kartik itself**: free, but only runs while that PC is on.
- **Option B (private install for the CRM team):** run everything (website, worker and database) on one office PC or server with Docker. Only people on your network or VPN can open it. This is cheap and private, but someone has to keep that machine on and backed up.
- In both cases, Phase 6 gives each CRM team member their own login and role. You can, for example, let agents see only their own contacts and replies and only view campaigns.
