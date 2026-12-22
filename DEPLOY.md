# Deploying to the shared host (cPanel, Phusion Passenger)

The app is one Next.js standalone build run as a cPanel Node.js app. SQLite (`node:sqlite`, built into
Node, so nothing native to install) and uploads live in a **private directory outside the web root**, so
a redeploy replaces the code and never touches the data.

## Layout on the host

```
~/kol/app/       the uploaded build (replaced on every deploy)
~/kol/data/      kol.sqlite + uploads/   (DATA_DIR, never overwritten by a deploy)
~/kol/backups/   nightly copies          (BACKUP_DIR)
```

## Before the first deploy: check the host (once, by hand)

Do this first. Note the results as a comment on GitHub issue #1.

1. **Node version**: in cPanel > Setup Node.js App, pick the newest version offered. The app needs
   **Node 22.16 or newer** (`node:sqlite` and its online `backup`). If the host's newest is older, switch
   to a WASM SQLite build and say so on the issue before going further.
2. **Request time limit**: find the host's limit (ask the host or time a slow request). `tick` runs the
   due jobs inside one request, so jobs added later must stay well under it (spec assumes ~30 s).
3. **The SQLite check**: after the first deploy, `curl -X POST -H "Authorization: Bearer $JOB_TICK_SECRET" https://<host>/api/jobs/tick`
   should return `{"runs":[{"job":"nightly-backup","status":"succeeded"}]}`.
4. **Image library**: the screenshot ticket (#8) picks it. Verify it installs and loads on this host then.

## Deploy

On your machine:

```
npm run package          # runs npm ci + next build, writes release/kol-dashboard.tar.gz
```

On the host:

1. Upload `release/kol-dashboard.tar.gz` (File Manager or `scp`) and unpack it **over `~/kol/app/`**:
   `tar -xzf kol-dashboard.tar.gz -C ~/kol/app`
2. cPanel > Setup Node.js App > create the app once: Application root `kol/app`, startup file
   `server.js`, the Node version from above, and the application URL.
3. Set the environment variables there (see `.env.example`): `SESSION_SECRET`, `JOB_TICK_SECRET`,
   `INITIAL_ADMIN_EMAIL`, `INITIAL_ADMIN_PASSWORD`, `PUBLIC_BASE_URL` (https), `DATA_DIR=/home/<user>/kol/data`,
   `BACKUP_DIR=/home/<user>/kol/backups`.
4. Click **Restart**. On first start the Admin is created from `INITIAL_ADMIN_*` (only when there are no
   users). After signing in, remove `INITIAL_ADMIN_PASSWORD` from the environment.

Every later deploy is steps 1 and 4 only.

## Verify it survived

- Sign in, redeploy, restart: you are still signed in and the data is there.
- `~/kol/data/kol.sqlite` is outside `public_html` and the app's directory.

## Scheduler (the app has no timers: Passenger stops idle processes)

Set up an external scheduler that calls this every **15 minutes**:

```
POST https://<host>/api/jobs/tick
Authorization: Bearer <JOB_TICK_SECRET>
```

Any hosted cron service works (e.g. cron-job.org, or a cron on another server). Note which one on
issue #1. The home page of ticket #7 warns when the last tick (`GET /api/jobs/status` -> `lastTickAt`)
is over an hour old.

## Backups

The `nightly-backup` job runs on the first tick after 02:00 Asia/Jakarta: it writes
`BACKUP_DIR/db/kol-YYYY-MM-DD.sqlite` (SQLite online backup), mirrors new files from `DATA_DIR/uploads`
to `BACKUP_DIR/uploads`, and deletes database backups older than 14 days. To restore, stop the app, copy
a backup over `DATA_DIR/kol.sqlite`, delete `kol.sqlite-wal` and `kol.sqlite-shm`, and start it.
