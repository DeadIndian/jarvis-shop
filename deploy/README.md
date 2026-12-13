# Running demoshop.golla.in from the laptop

The development copy: the app and its own Postgres run in Docker on the laptop, reached through the Cloudflare tunnel
`shop-laptop`. Keys are in `deploy/local/env` and data in `deploy/local/data/` (both git-ignored).

```
./deploy/laptop.sh up              # build and start the app and database on http://localhost:3100
./deploy/laptop.sh status | logs | down | backup
./deploy/laptop.sh tunnel-create   # once: the laptop's own tunnel
./deploy/laptop.sh publish         # once: point demoshop.golla.in at it
```

To update the site after changing code: `./deploy/laptop.sh up`.

- JSON files in `deploy/local/data/` are imported into Postgres only while the database is empty.
- The laptop must be awake, online and logged in (the tunnel is a user service).
- WhatsApp and the phone agent still call the address set in the Twilio and Sarvam consoles (shop.golla.in).

# Arena 21 (shop.golla.in)

## How production is updated

Production is `main` of github.com/VishalGopu/jarvis-shop, checked out in `/home/dead/chitragupta` on Arena 21. Changes go
there by pull request from the development fork. Two timers on Arena 21, installed with `./deploy/watch/install.sh`:

- `chitragupta-deploy` (every 3 minutes): when `main` moves, back up the database and `data/`, update, build, restart and
  check health; a version that does not come up is rolled back. `journalctl --user -u chitragupta-deploy`
- `chitragupta-pr-check` (every 10 minutes): tests each new version of our open pull request merged with `main` and has
  Claude look for duplicated, lost or conflicting work. Reports are in `~/chitragupta-reviews/`.

After changing the scripts in `deploy/watch/`, run `install.sh` again. `data/`, `.env` and `node_modules/` are not in git.

The database is Postgres in Docker (`deploy/postgres.yml`, port 5434 on this machine only). Once, before the first start
with it: add `POSTGRES_PASSWORD` and `DATABASE_URL` to `.env` (the file says how), then
`docker compose --env-file .env -f deploy/postgres.yml up -d`. The first start imports the JSON files from `data/`.

Back up both the database and `data/` (it keeps the signing key):
`docker compose --env-file .env -f deploy/postgres.yml exec -T db pg_dump -U chitragupta chitragupta > backup.sql`.
Rolling back to a commit from before the database reads the old JSON files, which hold nothing newer than the upgrade.

systemd restarts the service by itself (no sudo needed). `web/dist/` is built on Arena 21 and is not in git. Take a tarball into `/home/dead/chitragupta-backups/` before a risky change. If `git pull` complains, someone
edited a tracked file on the server: look at `git diff` before anything else.

shop.golla.in has pointed at Arena 21 since 2026-12-11 (the laptop tunnel `shop-laptop` is stopped and the laptop app is down).
Never run both: orders would split between two data folders.
