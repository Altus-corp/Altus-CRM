# Altus OS Campaigns

## Run locally

Install the dependencies and import the supplied snapshot with Node.js 24 or later.

```powershell
npm.cmd ci
npm.cmd run import:snapshot -- --dir ./snapshot
```

Create a private `.env.local` with `ADMIN_PASSWORD` set to a password you choose. Run `npm.cmd run dev`, open the [local tracker](http://127.0.0.1:3000), and sign in as `admin`.

### Database

By default the tracker uses embedded PostgreSQL in `.local/tracker-db`. Close the app before running import or migration commands against this database. Use the Compose database when the app and importer need concurrent access.

For Compose, set `POSTGRES_PASSWORD` in `.env` and run `docker compose up -d postgres`. Set `DATABASE_URL` in `.env.local` for database `altus_os`, user `altus_os`, and address `127.0.0.1:55432`. Run the same import command. It applies the Drizzle migrations automatically. `npm.cmd run db:seed` can initialize paused sender accounts independently.

### Fixture feed

The tracker checks its own database every 15 seconds. The feed endpoint is off by default. In a local test environment, set `INGEST_ENABLED=true` and choose a separate `KARTIK_INGEST_TOKEN` for requests to `POST /api/ingest/kartik`. The tests exercise this endpoint using the supplied feed JSON and a synthetic update.

### Checks

Run `npm.cmd test` and `npm.cmd run build` before review. `npm.cmd run worker` reports the Phase 1 worker status. The web app and worker run locally during this phase.
