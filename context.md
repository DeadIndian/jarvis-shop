# Chitragupta for Shops: codebase context

Voice-first ordering for small Indian shops (canteen, tiffin, restaurant, kirana), in Telugu, Hindi and English.
Built for the Scaler x Wispr hackathon. Repo folder is `jarvis-shop`; package name `chitragupta-for-shops`.

- Live: https://shop.golla.in (runs on the "Arena 21" server from git `main`)
- Remotes: `origin` = DeadIndian/jarvis-shop (push here). `upstream` = VishalGopu/jarvis-shop (do not push).
- Work on `main` only. Node 24, ES modules, no framework on the server.

## Pieces

| Piece | Where | Notes |
|---|---|---|
| Server | `server.js` (about 360 lines) + `src/*.js` | Plain Node `http`, one process serves many shops. Postgres through `pg` (`src/db.js`), embedded PGlite when `DATABASE_URL` is unset. |
| Web app | `web/` | React + TypeScript + Vite. Built into `web/dist`, served by the server. Pages: Onboarding, Counter, Kitchen, Owner, Admin. |
| Android app | `android/` | Kotlin + Compose, separate from the server. Same API. `docs/ANDROID_*` hold the design spec and rewrite plan. |
| Phone agent | `src/voice.js`, `src/telephony.js` | Exotel Voicebot streams 8 kHz audio over a WebSocket; the agent answers and takes orders. |
| WhatsApp | `src/whatsapp.js` | Twilio webhook `/wa/webhook`; text, buttons and voice notes (ffmpeg converts audio). |
| Deploy | `Dockerfile`, `docker-compose.yml`, `deploy/` | `deploy/laptop.sh` runs or cuts over shop.golla.in from the laptop. |
| Tests | `test/*.test.js` | Plain `node:assert` scripts. `npm test` runs them all after `node --check server.js`. |

## Data

Postgres holds shops, users, sessions, each shop's settings document, orders, order items, payments (`transactions`, one per paid order, never rewritten) and the staff activity trail (`audit`). Shops from the earlier JSON files are imported on first start and the files are left in place; they stop being updated after that. Shops and their state are held in memory and written behind (`saveState` / `settled`), so one server process owns a database, and the server awaits `ready()` before it listens. Owners read the records at Owner → History (`src/history.js`).

## How a request flows

1. A person signs in with **shop code + username + password** (`/api/login`), or a shared device joins with the code (counter, kitchen, only while the shop allows it) or code + **owner PIN** (`/api/join`). Either way it gets a random session token, stored hashed and revocable (`src/auth.js`), and sends `Authorization: Bearer <token>`. Roles (owner, manager, counter, kitchen) map to permissions per route in `src/rbac.js`; an unlisted route is owner-only.
2. `gateway()` in `server.js` resolves the shop and runs the handler inside `runIn(tenant, ...)` (`src/tenant.js`, `AsyncLocalStorage`).
3. State modules (`orders`, `kitchen`, `insights`, `parser`, `pay`) read `menu`, `orders`, `soldOut` and `kitchenState` through proxies that resolve to the current shop. This is why one process can hold many shops without mixing data.
4. Voice turn: browser records 16 kHz mono WAV, `POST /api/turn`, Sarvam STT (translate mode, so text comes back in English), then `talk.js`: the counter agent (`agent/waiter.js`) changes the draft cart through tools and writes the reply; code alone does the read-back and sends the order; Sarvam TTS speaks it. WhatsApp and the streamed phone calls still use the one-shot `parser.js`.
   Live voice on the web counter and the customer page goes through `src/talk.js`: the draft cart is kept on the server with a revision number, "that's all" reads it back, and only a "yes" to that exact revision, heard to the end, sends the order, once. `payWhen` decides the rest as for a tapped order: `after` = ticket now, `before` = payment first, then the ticket. `web/src/lib/talk.ts` is the client half. The Android app sends no draft id and keeps the older `/api/turn` behaviour.
5. Order lifecycle (`src/orders.js`): `awaiting_payment` then `cooking` then `ready` then `delivered` (or `cancelled`). Shops pick payment timing: `before` (pay first, kitchen starts after payment) or `after` (kirana: slip goes to the team immediately, billed when packed). Pickup is by a 4-digit code.
6. Live updates to the web apps go over SSE (`/api/events`).

Prices always come from the shop's menu (`profiles/*.json`), never from a model. Model failures fall back to the rules parser and rules answerer, so the counter keeps working.

## Server modules (`src/`)

| File | Role |
|---|---|
| `orders.js` | Order state machine, FIFO pickup matching, shop profiles, the `tenants` map, persistence calls |
| `kitchen.js` | Chef scheduler: station mode (task = one dish line) or order mode; transfer and help-with-anything rules |
| `parser.js`, `agent/` | Text and cart to cart changes: shortcut, model (strict JSON, backup model), checks, apply. Offline rules fallback. See `docs/AGENT.md` |
| `llm.js`, `limiter.js` | Owner copilot call; concurrency gate with a bounded queue (fail fast, fall back) |
| `sarvam.js` | Sarvam STT and TTS, TTS cache |
| `insights.js` | Owner facts, suggestions, spoken briefing, rules-based answerer. All numbers computed here |
| `pay.js` | Payment adapter, modes below |
| `bankmail.js` | IMAP watcher for bank "credited Rs X" mails (email mode); matches exact paise, once only, DKIM/SPF checked |
| `tenants.js`, `tenant.js` | Shop registry, scrypt-hashed owner PINs, signed tokens, shop codes, pay-link tokens, request-scoped context |
| `store.js` | Atomic per-shop JSON persistence (tmp file + rename). Swappable for SQLite/Postgres |
| `plan.js` | What is made first: smart queue with a fairness cap, longest dish first, batching. Used by both the scheduler and the estimates |
| `eta.js` | Ready-time estimates, delay detection, busy level. One model shaped by the shop: dish-by-dish (canteen, tiffin, restaurant), whole-order (kirana, or kitchen mode "order"), instant (no queue). Learns per-dish and shop-wide |
| `usage.js` | Per-shop metering and daily quotas (STT, TTS, LLM) |
| `voice.js`, `telephony.js` | Phone agent, PCM/WAV helpers, pickup-time parsing |
| `whatsapp.js`, `sms.js` | WhatsApp via Twilio; SMS (mock by default, Exotel optional) |
| `demo.js` | Deterministic two weeks of sample orders for the test shop |
| `phrases.js`, `units.js`, `audio.js` | Reply templates per language, quantity formatting, WAV validation |

## Estimates and scheduling (`src/eta.js`)

- Time per dish: owner `prepMin` on the menu item, else a default per shop type (`DEFAULTS`: canteen 4, tiffin 5, restaurant 10, kirana 0.7 per line + 1.5 set-up), blended with what chefs really take (`learn`).
- Estimate = replay the queue through the workers now on shift (or the owner's "workers" setting) and add the new order; returned as a range, scaled by a learned shop-wide ratio (`calib`).
- Whole-order shops (kirana, kitchen mode "order") use one task per slip; dish-by-dish shops run each dish line as a task, in parallel. Instant shops have no queue.
- Each order is stamped (`predRaw`, `predMin`) when work starts; late = 30% plus 1 min past that. Owner limit `maxWaitMin` pauses new self-orders (0 = never).
- Customer surfaces: self-order page (busy chip, ready-by for the cart), `/track/<pay link token>` live tracker, pay screen. Staff: kitchen cards (ETA, Late), counter chip, owner Today estimate card.
- Range widens when recent estimates were off (`calib.err`); each hour of day gets its own correction (`calib.hours`). `forecast()` predicts orders and people needed per hour from the same weekday.

### Scheduling rules (`src/plan.js`, owner → Shop)

- `queue`: "smart" (default: a quick order may pass a bigger one that came within its extra work time) or "fifo". `capMin`: nothing waits behind quicker orders longer than this (0 = 10 min, restaurant 20).
- Within an order the longest dish starts first. Menu item `batch` = how many can be made at once; the chef gets one job covering several orders (`task.extra`). Whole-order shops only reorder slips.
- Among equally suited chefs, the one free longest gets the job.
- Pickup slots: `slotMin` (0 = off), `slotCap`. A slot order is held as `scheduled` and released just in time (`leadMs`), like a booked phone order.
- Late orders are listed first and shown red on the kitchen screen; owner Today names the dishes behind them.

## Payments (`PAYMENT_MODE`)

- `mock` (default): simulated checkout, "Simulate payment" button, no money. Keep this the default for hackathon judges.
- `razorpay`: needs `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `PUBLIC_URL`. `rzp_test_` keys are Test Mode (no money moves). Each shop order gets a Razorpay order. The counter QR opens `/pay/<token>`, which opens Razorpay Checkout. An order is paid only when Razorpay's API lists a `captured` payment for the exact amount. Never trust the browser. Test: `test/razorpay.test.js` against a stand-in API (`RAZORPAY_API_URL`).
- `email`: real UPI to `UPI_ID`, confirmed by the bank's credit e-mail. Built and unit-tested, never verified live (Union Bank sends no credit mail).

Pay page and confirm endpoint: `payRoute()` in `server.js`; `/pay/<token>` and `/pay/<token>/confirm`.

## Web app (`web/src`)

- `theme.css`: the whole design system as CSS tokens. Brand colours are only **sky `#00baf2`** and **navy `#012b72`** (tints allowed; near-black blue is rejected). Light = white page, blue as accent. Dark = navy page with white cards. `lib/theme.ts` and an inline script in `index.html` set `data-theme` on `<html>`. Mirrors `android/.../ui/theme/Theme.kt`.
- `components/Shell.tsx`: top bar, role gate (calls `/api/mode`, asks for PIN or shop code if there is no token), Theme menu item.
- `pages/Onboarding.tsx`: welcome, setup, join, shop type, details. `pages/Counter.tsx` has the cart, send sheet and `PaymentSheet`.
- `lib/api.ts` (fetch + bearer token), `session.tsx`, `tour.ts`/`useTour.ts` (guided tour), `audio.ts` (recording), `types.ts`.
- Font: Figtree variable. Touch targets at least 44px.

## Run it

```bash
docker compose up --build          # http://localhost:3000, many shops, test shop ZQ8N3B / owner PIN 123456
npm start                          # one shop (SHOP=canteen|tiffin|restaurant|kirana), reads .env
npm run start:multi                # many shops
npm run build:web                  # build web/dist (needed for npm start)
npm run dev:web                    # Vite dev server
npm test                           # all server tests
npm run demo | demo:kirana         # seeded sample data
```

Everything is optional in `.env` (see `.env.example` and the README tables). Key variables: `SARVAM_API_KEY` (speech), `GROQ_API_KEY` (parsing), `TENANCY`, `DEMO_SHOP`, `SIGNUP_KEY` (invite key to create a shop), `ADMIN_KEY`, `PAYMENT_MODE`, `PUBLIC_URL`, `TWILIO_*`, `VOICE_KEY`.

## Profiles and data

- `profiles/{canteen,tiffin,restaurant,kirana}.json`: menu, units, fulfilment mode, payment timing, words.
- `data/` (gitignored): `tenants.json` (registry), per-shop state, `secret.key`. Not in git; preserve it when deploying.

## Deployment (shop.golla.in)

- Runs on **Arena 21** (`ssh dead@arena21`), folder `/home/dead/chitragupta`, a git checkout of `origin/main`. Unit `chitragupta.service` runs `node --env-file=.env server.js` on port 3100, `Restart=always`.
- Update recipe: `git pull --ff-only`, `npm ci --omit=dev`, `cd web && npm ci && npm run build`, then restart. No sudo: restart with `kill -TERM $(systemctl show chitragupta -p MainPID --value)` (SIGTERM flushes state).
- shop.golla.in is a Cloudflare CNAME to the `arena21` tunnel. The laptop alternative is `deploy/laptop.sh` (pull, up, down, backup, cutover, rollback). Never serve from laptop and Arena 21 at once: data would split.
- Arena 21's `.env` is not in git. Current state: Razorpay Test Mode (`PAYMENT_MODE=razorpay` with `rzp_test_` keys), Sarvam and Groq on, WhatsApp on.
- Full notes: `deploy/README.md`, `docs/TEST_GUIDE.md`.

## Docs (`docs/`)

`PITCH.md`, `SCALING.md`, `SARVAM_PHONE_AGENT.md`, `WHATSAPP.md`, `TEST_GUIDE.md`, `ANDROID_DESIGN_SPEC.md`, `ANDROID_REWRITE_PLAN.md`.

## Gotchas

- Brand colours are fixed (sky and navy only). Do not introduce other blues.
- Tests use shop type `canteen` when they need a pay-first shop; `kirana` bills after packing, so no payment QR at checkout.
- Duplicate imports after a merge crash the server on start; `npm test` now begins with `node --check server.js`.
- `.claude/` is intentional in the repo. `.mcp.json`, `scripts/razorpay-mcp.sh`, the two design skills under `.claude/skills/` and the stray `undefined/` folder are untracked on purpose.
- Never commit `.env`, keys or tokens. Do not push to `upstream`.
