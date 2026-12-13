# Running demoshop.golla.in from the laptop

The app and its own Postgres run in Docker on the laptop, reached through the Cloudflare tunnel `shop-laptop`. Keys and the
starting data are copied from Arena 21 into `deploy/arena21/` (git-ignored). Arena 21 is only read.

```
./deploy/laptop.sh pull            # copy Arena 21's data/ and .env here
./deploy/laptop.sh up              # build and start the app and database on http://localhost:3100
./deploy/laptop.sh status | logs | down | backup
./deploy/laptop.sh tunnel-create   # once: the laptop's own tunnel
./deploy/laptop.sh publish         # once: point demoshop.golla.in at it
```

To update the site after changing code: `./deploy/laptop.sh up`.

- The copied data is imported into Postgres only while the database is empty.
- The laptop must be awake, online and logged in (the tunnel is a user service).
- WhatsApp and the phone agent still call the address set in the Twilio and Sarvam consoles (shop.golla.in).

# Arena 21 (shop.golla.in)

## Updating Arena 21 from git (how it runs now)

`/home/dead/chitragupta` on Arena 21 is a git checkout of `main` on github.com/DeadIndian/jarvis-shop. Its `data/`, `.env` and
`node_modules/` are not in git and stay put. To ship a change: push to `main`, then

```
ssh dead@arena21 'cd /home/dead/chitragupta && git pull --ff-only && npm ci --omit=dev && (cd web && npm ci && npm run build) \
  && kill -TERM $(systemctl show chitragupta -p MainPID --value)'
```

The database is Postgres in Docker (`deploy/postgres.yml`, port 5434 on this machine only). Once, before the first start
with it: add `POSTGRES_PASSWORD` and `DATABASE_URL` to `.env` (the file says how), then
`docker compose --env-file .env -f deploy/postgres.yml up -d`. The first start imports the JSON files from `data/`.

Back up both the database and `data/` (it keeps the signing key):
`docker compose --env-file .env -f deploy/postgres.yml exec -T db pg_dump -U chitragupta chitragupta > backup.sql`.
Rolling back to a commit from before the database reads the old JSON files, which hold nothing newer than the upgrade.

systemd restarts the service by itself (no sudo needed); the `kill` flushes shop data first. `web/dist/` is built on Arena 21
and is not in git. Take a tarball into `/home/dead/chitragupta-backups/` before a risky change. If `git pull` complains, someone
edited a tracked file on the server: look at `git diff` before anything else.

shop.golla.in has pointed at Arena 21 since 2026-12-11 (the laptop tunnel `shop-laptop` is stopped and the laptop app is down).
Never run both: orders would split between two data folders.
