# Chitragupta for Shops

**Speak the order. The shop does the rest.**

A voice-first ordering assistant for India's small food stalls, restaurants and kirana stores, in Telugu, Hindi and English.

**Theme:** Livelihoods and small business

**[Live app](https://shop.golla.in/)** &nbsp;·&nbsp; **[Android APK](../../releases/latest)** &nbsp;·&nbsp; **[Run it with one command](#run-it)**

---

## The problem

A small shop is often run by one busy owner with paper slips and memory. In the rush, orders are shouted or scribbled,
so items get missed. Payments are not linked to orders. Calls go unanswered while hands are full. At night, nobody can say
what sold or what to prepare tomorrow. Billing apps ask for typing and tapping through menus, often in English.

## What you do by speaking

| Task | Today | With Chitragupta |
|---|---|---|
| **Take an order** | write it down, or tap through a menu | Say *"two dosa and one tea"*. The cart and total appear. Say *"remove one tea"* to correct it and *"that's all"* to hear the order read back. Say *"yes"* and the order is sent: to the kitchen at once if the shop is set to pay on collection, or to the payment QR first if it is set to pay first. |
| **Tell the kitchen** | shout, or pass a slip | The order reaches the cook's phone and is read aloud in their language. The cook says *"done"* and gets the next task. |
| **Mark an order ready** | call it out | Say *"order 104 ready"* or *"2 dosa ready"*. The counter announces it. |
| **Check the business** | count slips | Ask *"How much did I sell today?"* or *"What should I prepare tomorrow?"* and hear the answer. |
| **Take a phone order** | stop work to answer | A voice agent answers forwarded calls, reads the menu, books a pickup time and reads out a pickup code. |

Tapping and typing work everywhere as a backup, for noisy moments or when no voice key is set.

### Also built in
- **Prices come from the shop's menu**, never from an AI model.
- **Payment before cooking** where the shop wants it: the server confirms payment, not the customer's word. Payments are simulated in this prototype.
- **Pickup codes**, so the right person collects the right order.
- **Many shops on one server:** each has its own menu, stock and orders, joined with a shop code.

## Run it

You need Docker. No keys and no `.env` file are needed.

```bash
git clone https://github.com/VishalGopu/jarvis-shop.git
cd jarvis-shop
docker compose up --build
```

Open **http://localhost:3000**. A short guided tour shows you around (skip it at any time).

Docker runs the app for **many shops**: each has a shop code, and the owner has a PIN. A test shop is ready for you, a
kirana store with two weeks of sample orders:

| Shop code | Owner PIN |
|---|---|
| `ZQ8N3B` | `123456` |

### Two-minute tour without keys
Without a key, **spoken input is off** (the app says "Voice key not set"), so type the same words instead.

1. Press **Get started**, **Join a shop**, then **Use test shop**. Choose **Counter** and press **Join**.
2. Tap the keyboard icon and send `two kilo rice and one kilo sugar`, then press **Send**. Note the pickup code.
3. Use the swap icon (top right) to open **Kitchen**, choose **Just show all orders** and press **Ready** on your order (the newest, at the bottom).
4. Switch back to **Counter**, tap the ready order, enter the pickup code and take the payment.
5. Switch to **Owner**, enter the PIN and tap **How much did I sell today?**

Press **Create a shop** instead to make your own, for example a food stall where customers pay by QR before the kitchen
starts. For a single shop without codes, set `TENANCY=single` in `.env`. To leave out the test shop, for example on a
public server, set `DEMO_SHOP=0`.

### Turn on voice
```bash
cp .env.example .env     # set SARVAM_API_KEY
docker compose up --build
```
Then tap the microphone, speak, and tap again. Browsers allow the microphone only on `localhost` or over HTTPS.

## Order on WhatsApp

Customers can order by text, voice note or tap, and choose **voice** or **text** replies. It runs on the Twilio WhatsApp
sandbox. Flow, setup and limits are in **[docs/WHATSAPP.md](docs/WHATSAPP.md)**.

## API keys and environment variables

**All are optional.** The app starts with none of them. To set them, copy [`.env.example`](.env.example) to `.env`.
That file has the common ones; add any other from the tables below.

### API keys
| Variable | Service | Turns on |
|---|---|---|
| `SARVAM_API_KEY` | [Sarvam AI](https://dashboard.sarvam.ai) | spoken input and Sarvam voices |
| `GROQ_API_KEY` | Groq | hosted model for orders and owner questions; used first when set |
| `GROQ_API_KEYS` | Groq | more keys (comma separated), used when the first is spent. Check them with `node --env-file=.env scripts/check-groq.mjs` |
| `LLAMA_KEY` | your own model server | needed only if that server asks for a key |
| `EMAIL_IMAP_USER`, `EMAIL_IMAP_PASS` | your mailbox | real payments, with `PAYMENT_MODE=email` (Gmail needs an app password) |
| `EXOTEL_SID`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN` | Exotel | text messages, with `SMS_PROVIDER=exotel` |

### Secrets you choose
| Variable | Purpose |
|---|---|
| `VOICE_KEY` | protects the phone order endpoints; calls are refused without it |
| `SIGNUP_KEY` | invite key needed to create a shop |
| `ADMIN_KEY` | turns on the admin API |
| `TOKEN_SECRET` | signs login tokens (generated into the data folder if unset) |

### Settings
| Variable | Purpose (default) |
|---|---|
| `PORT` | web port (`3000`; fixed in Docker) |
| `TZ` | time zone for pickup times (`Asia/Kolkata`) |
| `DATA_DIR` | where data is saved (`./data`; set by Docker) |
| `TENANCY` | `multi` for many shops, `single` for one (`multi` in Docker, one shop with `npm start`) |
| `DEMO_SHOP` | `1` creates the test shop in multi-shop mode and shows its code on the join screen (on in Docker) |
| `SHOP` | shop type in one-shop mode: `canteen`, `tiffin`, `restaurant` or `kirana` |
| `PARSER` | order parser: `groq`, `llama`, `ollama`, `sarvam` or `rules` (chosen from the keys and addresses set) |
| `COPILOT_LLM` | model for owner questions (chosen the same way) |
| `AGENT` | `off` replaces the conversational counter agent with the one-shot parser (see `docs/AGENT.md`) |
| `GROQ_MODEL`, `GROQ_URL` | Groq model (`openai/gpt-oss-20b`) and API address |
| `LLAMA_URL` | address of a llama.cpp model server |
| `OLLAMA_URL`, `OLLAMA_MODEL` | address and model for Ollama |
| `LLM_CONCURRENCY`, `LLM_QUEUE`, `LLM_TIMEOUT_MS` | model requests at once, queue size and timeout |
| `LIMIT_STT_DAY`, `LIMIT_TTS_CHARS_DAY`, `LIMIT_LLM_DAY` | daily limits per shop |
| `KITCHEN_LANG` | default kitchen language (`en-IN`) |
| `TTS_SPEAKER` | Sarvam voice for replies |
| `PAYMENT_MODE` | `mock` (default, simulated), `razorpay` (Razorpay; `rzp_test_` keys are Test Mode, no money moves) or `email` (real UPI, confirmed by the bank's credit e-mail) |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | your Razorpay keys, in `razorpay` mode. `PUBLIC_URL` must also be set: the counter QR opens the order's pay page there |
| `UPI_ID` | the UPI ID that receives the money, in `email` mode |
| `BANK_ALERT_DOMAIN`, `EMAIL_REQUIRE_AUTH` | only mails from this domain count (`sbi.co.in`); mails must pass DKIM/SPF (`1`) |
| `EMAIL_IMAP_HOST`, `EMAIL_POLL_SEC`, `EMAIL_FOLDER` | mail server (`imap.gmail.com`), seconds between checks (`5`), folder (`INBOX`) |
| `PAY_TTL_MIN` | minutes before an unpaid phone order is cancelled (`15`) |
| `VOICE_PORT`, `VOICE_SHOPS` | separate port for phone endpoints; shop codes allowed to take calls |
| `PHONE_SHOP` | send every phone order to this shop code |
| `PHONE_AGENT_NUMBER`, `PUBLIC_URL` | number owners forward calls to; public app address |
| `PHONE_LEAD_MIN` | minutes before pickup that cooking starts (`30`) |
| `PHONE_PAY` | pay-first shops: `link` texts callers a payment link, `counter` has them pay at pickup (`link` once `SMS_PROVIDER` and `PUBLIC_URL` are set) |
| `SMS_PROVIDER` | `mock` (default, only logs) or `exotel` |
| `EXOTEL_SENDER`, `EXOTEL_HOST`, `EXOTEL_DLT_ENTITY_ID`, `EXOTEL_DLT_TEMPLATE_ID`, `SMS_PAY_TEMPLATE` | Exotel sender and Indian SMS registration details |
| `SIGNUPS_PER_HOUR` | new shops allowed per address (`10`) |
| `TENANT_IDLE_MS` | unload an unused shop from memory after this long (`900000`) |
| `TRUST_PROXY` | set to `1` behind a reverse proxy |

## Live app

**The latest version is deployed on `arena21`**, serving **https://shop.golla.in/** with WhatsApp ordering on. It runs in
multi-shop mode. Try it with the test shop: code `ZQ8N3B`, owner PIN `123456`.
Creating a new shop there needs an invite key; [run it with Docker](#run-it) to create your own.

The [Android APK](../../releases/latest) connects to the same server. Install it (allow "install unknown apps"), then join
with a shop code. Counter and Kitchen need only the code; Owner also needs the PIN.

### Updating the server
On `arena21` the app is the `chitragupta` systemd service, running a copy of the code (not a git checkout) from
`~/chitragupta`. Its `.env` and `data/` stay on the server.

1. Back up `~/chitragupta`.
2. Copy `server.js`, `src`, `public`, `profiles`, `test`, `scripts`, `package.json` and `package-lock.json` into it.
   Run `npm ci --omit=dev` if dependencies changed.
3. `sudo systemctl restart chitragupta`, then check that `curl localhost:3100/api/health` answers.

## How it works

```
 Counter phone      Kitchen phone      Owner phone            Caller (any phone)
  speak, QR, code    spoken tasks       ask and listen          calls the shop
        \                 |                 /                        |
         \                |                /                 Sarvam voice agent
          ────── Node.js server (live updates, JSON files) ──────  menu · check · book
                 |                  |                  |
          Sarvam speech        Order parser       Payment adapter
        speech ↔ text       model, or rules      demo mode / UPI + bank mail
```

1. The microphone audio goes to the server, which turns it into English text and detects the language.
2. The parser maps the text to items on **this shop's menu** with quantities and notes.
3. The server prices the cart, takes payment and sends tasks to the kitchen.
4. The reply is spoken back in the speaker's language.

## Services it depends on

| Service | Used for | If it is missing or fails |
|---|---|---|
| **Sarvam AI** speech-to-text (Saaras) | understanding speech | type or tap the order |
| **Sarvam AI** text-to-speech (Bulbul) | spoken replies | the browser's own voice is used |
| **Groq** or a self-hosted **Sarvam 30B** model | understanding free-form orders and open questions | built-in rules handle common orders and questions |
| **Sarvam voice agent** | phone calls | the counter, kitchen and owner screens keep working |
| **Your bank's credit-alert e-mail** (read over IMAP) | knowing that a UPI payment arrived | demo mode simulates payment; `npm run check-mail` shows how your bank's mails are read |
| **Twilio** WhatsApp sandbox | ordering on WhatsApp | the web app, Android app and phone orders keep working |

## Shop types

| Type | Who prepares | When the customer pays | Flow |
|---|---|---|---|
| `canteen` | cooks | when ordering | speak → pay → cook → announce |
| `tiffin` | cooks | when ordering; phone orders at pickup | counter: speak → pay → cook · phone: book → cook → pay |
| `restaurant` | cooks, with table numbers | after the meal | speak → cook → serve → bill |
| `kirana` | picker | after packing | speak → pick and pack → UPI or cash |

Each type is a file in `profiles/` with its items, units, spoken names and payment rules.

## Develop

### Without Docker
```bash
npm install
cp .env.example .env          # optional
npm start                     # one shop, http://localhost:3000
TENANCY=multi DEMO_SHOP=1 npm start   # many shops with the test shop, as in Docker
```
In multi-shop mode, create a shop from the app. If you set `SIGNUP_KEY`, create shops with
`POST /api/shops` and `{"name","profile","pin","key"}`.

### Demo data
```bash
npm run demo          # canteen with two weeks of sample orders
npm run demo:kirana   # the same for a kirana store
```
Each run writes fresh orders, dated up to today, into `demo-data/` or `demo-kirana/`, then starts the server. Your real
`data/` folder is not touched.

### Data storage
Shops, staff accounts, orders, payments and the activity trail are stored in Postgres. `docker compose up` starts one for
you. Elsewhere, set `DATABASE_URL`; without it, local development and tests use an embedded Postgres in `data/pg` (a
development dependency, so it is not there after `npm ci --omit=dev`). The server holds shop state in memory and writes it
behind, so run one server per database. See [docs/SCALING.md](docs/SCALING.md).

Sign-in is built in, with no outside service: passwords are stored as salted scrypt hashes, and each sign-in gets a random
session token, stored only as a hash, that can be revoked.

## Accounts and roles

The owner creates a sign-in with the shop, then adds people under Owner → Team. Staff sign in with the shop code, a username
and a password.

| Role | Can |
|---|---|
| Owner | everything, including staff, security, shop settings and the activity trail |
| Manager | orders, kitchen setup, menu, sales and order history |
| Counter | take orders, take payment, hand over |
| Kitchen | see and finish tasks, mark items sold out, take payment on hand-over |

Owner → History lists every order with its status, timeline and who handled it, a payments ledger, and a CSV download.
Shared counter or kitchen phones can also join with just the shop code; the owner switches that off under Owner → Shop.

### Phone orders
The owner forwards missed calls to the voice agent's number. The agent uses three tools on this server (`get_menu`,
`check_order`, `book_order`). Setup, prompt, forwarding codes and costs are in
**[docs/SARVAM_PHONE_AGENT.md](docs/SARVAM_PHONE_AGENT.md)**.

### Self-hosted model (optional)
```bash
huggingface-cli download sarvamai/sarvam-30b-gguf --local-dir sarvam-30b-gguf     # Q4_K_M, ~19.6 GB
llama-server -m sarvam-30b-gguf/sarvam-30b-Q4_K_M.gguf-00001-of-00006.gguf --alias sarvam-30b -ngl 99 -c 8192 --jinja --host <ip> --port 18080 --api-key <secret>
```
Set `LLAMA_URL` and `LLAMA_KEY`. If that machine is unreachable, set `PARSER=rules` to skip the wait.

### Android app
Kotlin and Jetpack Compose. Needs JDK 21 and the Android SDK (platform 37).
```bash
cd android
echo "sdk.dir=$HOME/Android/Sdk" > local.properties
./gradlew assembleDebug -PserverUrl=https://your.host    # app/build/outputs/apk/debug/app-debug.apk
```

### Tests
```bash
npm test      # offline tests: order flow, kitchen, many shops, phone and WhatsApp orders, payment and pickup codes
```

### Project layout
| Path | Contents |
|---|---|
| `server.js`, `src/` | server: orders, kitchen scheduling, parser, speech, payment and SMS adapters, phone tools |
| `web/` | web app (React + TypeScript + Vite): Onboarding, Counter, Kitchen, Owner, Admin. `npm run dev:web` for the dev server, `npm run build:web` to build into `web/dist` (the Docker image does this itself) |
| `android/` | native Android app |
| `profiles/` | shop types |
| `docs/` | WhatsApp and phone agent setup, scaling notes, pitch |
| `test/`, `scripts/`, `voice-lab/` | tests, demo data and load test, speech accuracy script |

## Prototype status
**Working:** voice ordering with a speech key, kitchen scheduling, pickup codes, many shops, phone orders, WhatsApp ordering (Twilio sandbox), owner briefing, Android app.

**Simulated:** payments.

**Not yet:** real SMS, a verified WhatsApp Business number, spoken reviews, the same dish batched across orders.
