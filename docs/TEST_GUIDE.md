# Chitragupta for Shops: the pitch, and a guide to test everything yourself

Follow this top to bottom (about 90 minutes for all of it; parts 1 to 7 take about 30). Each step says what to do and what you
should see (**Expect**). If something differs, note the step number. Fix list at the end.

---

## The pitch (read this first)

**One line:** speak the order, and the shop does the rest.

**Who it's for:** India's small food stalls, tiffin points, restaurants and kirana (grocery) stores. One busy owner, paper slips,
phones ringing, three languages in the same shop.

**The problem.** Orders are shouted or scribbled, so items get missed. Payments are not tied to orders. Calls go unanswered
when hands are full. At night nobody knows what sold or what to prepare tomorrow. Billing apps need typing and menus, in English.

**What we built.** A voice-first system with four screens and four ways to order:

| Screen | Who uses it | What it does |
|---|---|---|
| **Counter** | the person at the till | Say or tap the order, see the bill, take payment (QR, cash), hand over with a pickup code |
| **Kitchen / Packing** | cooks, or pickers in a kirana | Gets one task at a time, read aloud in their language; says "done"; the counter is told at once |
| **Owner** | the shop owner | Today's sales and trends, a spoken daily briefing, ask questions in plain words, menu and stock, team, shop settings |
| **Admin** | us | All shops, orders, sales and voice usage |

| Ordering channel | How |
|---|---|
| At the counter | Voice ("two dosa and one tea"), typing, or tapping picture cards |
| WhatsApp | Customers text, tap or send a voice note, and get text or voice replies |
| Phone call | An AI voice agent answers forwarded calls, reads the menu, books a pickup time and reads out a pickup code |
| Walk-in on the owner's phone/Android app | The same app as a native Kotlin Android app |

**Why it works for a real shop**
- **Telugu, Hindi, English and mixes**, in and out (Sarvam speech, Groq understanding).
- **Prices never come from AI.** The AI only understands words; prices, totals and stock come from the shop's menu.
- **Payment is confirmed by the server**, never by the customer's word. **Pickup codes** make sure the right person collects the right order.
- **Four shop types** change the rules for you: canteen and tiffin (pay first, kitchen cooks), restaurant (pay after the meal, table numbers),
  kirana (pickers pack a slip, pay on collection).
- **Many shops on one server**, each with its own menu, stock, orders, team and owner PIN.
- **Works with no voice key at all** (typing and tapping), installable on a phone, responsive on phone, tablet and desktop, dark mode included.
- **The owner gets answers, not dashboards:** "How much did I sell today?", "What should I prepare tomorrow?", spoken back in their language.

**What is real vs simulated in this demo:** voice, understanding, WhatsApp and phone tools are real. **Payment is simulated** (a "Simulate payment" button).
The code also supports real UPI QR with confirmation from the bank's credit-alert e-mail.

---

## 0. Before you start

| You need | Where |
|---|---|
| The app | **https://shop.golla.in**, served from your laptop right now. The laptop must be on and online |
| Chrome (desktop) and, ideally, your phone | The microphone only works on HTTPS (it is) and needs you to click **Allow** |
| Test shop | code **`ZQ8N3B`**, owner PIN **`123456`** (a kirana store). It has **no sample orders**: the Owner numbers start at zero and fill up as you place and finish orders |
| Invite key (only to create a new shop) | `grep ^SIGNUP_KEY= deploy/local/env` in the repo folder |
| A second device or a second browser window | for the "two screens at once" steps |

**0.1** In a terminal: `cd ~/Projects/Hackathons/jarvis-shop && ./deploy/laptop.sh status`
**Expect:** `app: running`, a `{"ok":true,...}` line, `tunnel: active`.
If not: `./deploy/laptop.sh up` and `systemctl --user start shop-laptop-tunnel`.

**0.2** Open https://shop.golla.in in Chrome. **Expect:** a navy welcome screen with the bag-and-waveform logo, "Chitragupta for Shops",
**Get started**, **Show me how to sign in**, **Change server**, and a "Built by GOLLA BHARATH" line with your email and number. A light-blue card says **"Just looking? Try the demo shop"** with the code, the PIN and one-tap **Counter / Kitchen / Owner** buttons: press **Owner** and you are in with no sign-up (then go back with the swap menu > Start screen). On a wide screen the page is a split layout (pitch on the left, actions on the right); on a phone it is one column.

> Tip: to reset the "first visit" tours at any time, open `https://shop.golla.in/?tour`.

---

## 1. Welcome, tour and signing in

**1.1 Tour.** Press **Show me how to sign in**. **Expect:** a dimmed screen with a card ("1 of 2"), **Next**, **Skip tour**. Press Next, then Got it.
Press it again and press **Skip tour** (or Esc, or tap outside). **Expect:** it closes each time.

**1.2 Join as Counter.** (The demo card in 0.2 is the shortcut; this is the full path.) **Get started** > **Join a shop**; the **Use test shop** button fills in the code for you, or type it. Type `ZQ8N3B` in lowercase. **Expect:** the box shows capitals and wide spacing.
Press **Join** before choosing a role. **Expect:** Join stays disabled. Choose **Counter**, press **Join**.
**Expect:** the Counter opens, the top left says **Test Shop**, a grid of picture cards for Rice, Atta, Sugar, Dal and so on.

**1.3 Wrong code.** Press the swap icon (top right) > **Start screen**. You land on the role picker. Press **Leave this shop**, then **Get started** > **Join a shop**,
enter `AAAAAA`, choose Counter, **Join**. **Expect:** a red banner such as "unknown shop"; you are not signed in.

**1.4 Join as Owner, with the PIN pad.** Enter `ZQ8N3B`, choose **Owner**. **Expect:** a dotted PIN pad appears. Tap digits with the mouse, then try your keyboard,
and Backspace. Enter `123456`, **Join**. **Expect:** the Owner screen opens.
> Do not guess wrong PINs repeatedly: 5 wrong tries lock that shop for 5 minutes.

**1.5 Wrong PIN once.** Sign out (Owner > **Shop** tab > **Disconnect this device** > confirm), join again as Owner with `000000`.
**Expect:** a red error and the PIN dots reset. Then join with `123456`.

**1.6 Role switcher.** In the top-right menu pick **Counter**, then **Kitchen**, then **Owner**. **Expect:** each opens; Counter and Kitchen need no PIN,
Owner asks for the PIN pad in a popup (cancel it with Esc or by tapping outside, which keeps you where you were).
The same menu has **Take the tour**, **Change server** (leave it alone) and **Start screen**.

---

## 2. Set up the team (Owner > Team)

The test shop is a kirana, so staff are called **Pickers** and the station is **Packing**.

**2.1** Open **Owner > Team**. **Expect:** "Packing team", **Add picker**. If there are none: "No pickers yet".
**2.2** **Add picker**: name `Ravi`, language **English**, **Save**. Add `Lakshmi` with **తెలుగు**. **Expect:** two rows, each with an on-shift switch.
**2.3** Turn **both** on shift. **Expect:** the switches turn blue, the rows show the language.
**2.4** Tap **Ravi** to edit, rename to `Ravi K`, Save. Tap **Lakshmi**, press **Remove**, then add her back. **Expect:** list updates each time.

(Station vs whole-order splitting only appears for kitchen shops: you will see it in part 9.)

---

## 3. Counter: take an order without a microphone

Open **Counter**.

**3.1 Tap to add.** Tap the **Rice** card twice, **Milk** once. **Expect:** cards get a blue border and a quantity badge; cart rows appear at the top;
the navy total bar updates ("2 items", the sum). Each tap adds the item's step (kg and litre items step by 0.5, packets and pieces by 1).
**3.2 Steppers.** Use **+**, **-** and **x** on a cart row. **Expect:** quantity and amount change; **x** removes it.
**3.3 Note.** Tap the grey "₹60/kg · Add note" under an item, type `basmati`, Save. **Expect:** the note shows in that row.
**3.4 Type an order.** Tap the keyboard icon (bottom left). **Expect:** a "Type the order" box. Send: `two kilo sugar and one packet salt`.
**Expect:** a light-blue bubble with the quote and a reply like "Got it. 2 kilo Sugar, 1 packet Salt. Total ... rupees. Anything else?", and the cart updated.
**3.5 Correct it.** Send `remove the salt`, then `make it three kilo sugar`. **Expect:** cart changes accordingly.
**3.6 Other languages.** Send `ek kilo chini aur do eggs` (Hindi mix), then `రెండు కిలోల బియ్యం` (Telugu). **Expect:** a reply in that language and the items added.
**3.7 Clear.** Press **Clear** in the total bar. **Expect:** cart empties.
**3.8 Sold-out and low stock** (set up in part 7, then come back and check the cards).

---

## 4. The kirana flow end to end (pay after, pickers pack)

**4.1 Send an order.** Add Rice and Milk. The total bar shows a **Pay after** chip and the button says **Send** (not Checkout). Press **Send**.
**Expect:** a popup with the **order number**, a **pickup code** (4 digits) and "Sent to the team". Write the code down. It closes by itself after ~12 seconds, or press **Done**.
**4.2 Open the packing screen on a second window** (or the swap menu > **Kitchen**). **Expect:** "Who are you?" with Ravi K and Lakshmi (Online).
Pick **Ravi K**. **Expect:** a navy slip card "Slip #N" with the minutes waited and your items, each with **Got it** and **None**.
**4.3** Press **Got it** on one item and **None** on the other. **Expect:** the first greys out and strikes through; the second shows "Not available".
**4.4** Press **All packed**. **Expect:** a green banner "Order #N complete. Announced at the counter." and the counter speaks ("order N ready").
**4.5 Back on the Counter.** **Expect:** a chip at the top: "#N ready · collect ₹..." (and an audio announcement if your browser allows sound).
**4.6 Hand over.** Tap the chip. **Expect:** a popup listing the items, "₹... to collect", a code box, and buttons **Show payment QR**, **Cash received**, **Customer has no code**.
Try the buttons: they stay disabled until you type 3+ digits.
- Type a **wrong** code, press **Cash received**. **Expect:** red "wrong pickup code".
- Type the **right** code, press **Show payment QR**. **Expect:** a "Final bill" popup with a QR, "Waiting for payment", and **Simulate payment (demo)**. Press it.
  **Expect:** "₹... received, Verified by server", the order status, **Done**.
- Make another order and use **Cash received** with the right code. **Expect:** green "Cash received. Order #N handed over."
- Make another and press **Customer has no code**. **Expect:** the box greys out; the buttons enable; works without a code.

**4.7 Pass on / Repeat (picker screen).** With two orders waiting, as Ravi press **Pass on** > **Lakshmi** (or **Anyone free**). **Expect:** "Passed to Lakshmi". Press **Repeat**. **Expect:** the task is read aloud.
**4.8 Not me.** Press **Not me**, then **Just show all orders** (the manager board). **Expect:** all orders, picker cards (Idle/busy, **Free up**), sold-out chips, upcoming phone orders, and a mic at the bottom.

---

## 5. Voice (the headline feature)

Use Chrome and **Allow** the microphone. The mic button is the big blue circle: **tap, speak, tap again**.
It rings while listening, shows a spinner while thinking, and stops by itself at about 28 seconds.

**5.1 Counter, English.** Tap, say "two kilo rice and one kilo sugar", tap. **Expect:** your words quoted, items added, and the assistant **speaks** the reply.
**5.2 Corrections.** Say "remove one kilo sugar", then "make rice three kilo", then "that's all".
**Expect:** the cart changes, and "that's all" triggers **checkout**: for the kirana it sends the order straight to the team; for pay-first shops it opens the QR (part 9).
**5.3 Hindi and Telugu.** Say "ek kilo chini aur do ande dena" and "నాకు రెండు కిలోల బియ్యం కావాలి". **Expect:** items matched and the reply in that language.
**5.4 Too short.** Tap and tap again immediately. **Expect:** "That was too short. Tap, speak, then tap again."
**5.5 Mic blocked.** In Chrome, click the lock > block the microphone, try the mic. **Expect:** a red "Microphone: ..." message. Re-allow it afterwards.
**5.6 Kitchen voice (manager board).** On the Kitchen board tap the mic and say "order 104 ready" (use a real order number), or "rice ready". **Expect:** green banner "Ready: #N".
**5.7 Picker voice.** As a picker with a task, tap the mic and say "done". **Expect:** the task completes, the next arrives.
**5.8 Owner voice.** See 7.4.

---

## 6. Two screens at once, and the offline banner

**6.1 Live updates.** Counter on one window and Kitchen board on another. Send an order. **Expect:** it appears on the Kitchen board within a second or two without refreshing (and a beep on the board).
**6.2 Offline.** On the Counter, turn off Wi-Fi (or Chrome DevTools > Network > Offline). **Expect:** a yellow "Offline. Trying to reconnect...". Turn it back on. **Expect:** it disappears.
**6.3 Install as an app.** In Chrome's address bar press the install icon (or menu > Install Chitragupta). **Expect:** a standalone window. On a phone: browser menu > Add to Home screen.

---

## 7. Owner

Open **Owner** (PIN `123456`).

**7.1 Today.** Place and finish a few orders first (parts 3 and 4), otherwise this is mostly zeros and "There are no orders yet". **Expect:** four tiles (Sales, Orders with "vs yesterday" chips, Average wait, Busiest hour), "Top items today", a navy "Chitragupta says" briefing, suggestions, a 7-day bar chart, stock "days left", best sellers.
**7.2 Briefing aloud.** Press the speaker icon on the briefing. **Expect:** it is read to you. Change the language selector (English/हिन्दी/తెలుగు). **Expect:** the briefing and the question chips change language.
**7.3 Ask by chip.** Tap **How much did I sell today?**. **Expect:** a question line, "Thinking...", then an answer card, spoken aloud.
**7.4 Ask by typing and by voice.** Type "which item sells most?" and press send. Then tap the small mic and say "when is it busiest?". **Expect:** both answered.
**7.5 Menu tab.** Pick **Menu**.
- **Add item**: name `Test Jaggery`, price `55`, unit `kg`, step `0.5`, stock `4`, other names `gud, bellam`. Save. **Expect:** "Menu saved." and a picture card appears.
- Tap it to **edit**, change the price, Save. Use **Delete item** on it later.
- Flip the **Available** switch off on Rice. **Expect:** "Sold out". On the Counter the Rice card is greyed and cannot be added, with a "Sold out" tag.
- Give an item stock `2`. **Expect:** on the Counter its card shows "Only 2 left". Put things back after.
- Say or type "one kilo gud" on the Counter. **Expect:** it matches Test Jaggery through its other names.
**7.6 Team tab.** Done in part 2. In a kitchen shop it also has "How tasks are split: By dish / Whole orders".
**7.7 Shop tab.** **Expect:** the shop name, the **shop code**, **Copy** (toast "Shop code copied.") and **Share** (share sheet on phones), the **Phone orders** card (assistant number and three dial buttons),
the shop-type chips, today's voice and model usage, the server address, and **Disconnect this device**.
Do not switch the shop type unless you want to test it (it asks to confirm, and is refused while orders are in progress).

---

## 8. Responsive and dark mode

**8.1 Desktop.** Full screen on the Counter. **Expect:** menu on the left, the bill and mic as a panel on the right. **Owner:** tabs become a left rail.
**8.2 Phone width.** Press F12 > the phone icon, choose iPhone 12 / Pixel 7, reload. **Expect:** one column, bottom tabs on Owner, no horizontal scrolling, nothing hidden behind the notch area.
**8.3 Resize** the window slowly from wide to narrow. **Expect:** the layout changes at about 1000px and 720px without breakage.
**8.4 Dark mode.** Switch your OS to dark. **Expect:** all screens turn dark navy with the same accents.

---

## 9. Create your own shop and test the pay-first flow

**9.1 Create.** Sign out (Owner > Shop > Disconnect). **Get started** > **Create a shop** > pick **Canteen / food stall** > **Next**.
Enter a name (for example `My Canteen`), a 4 to 6 digit PIN twice, **Create shop**.
**Expect:** a red banner "signups need an invite key" and a new **Invite key** box. Paste the key from step 0 and press **Create shop** again.
**Expect:** "My Canteen is ready" with a **shop code**, **Copy** and **Share**.
(Without a key the server refuses to create shops: that protects the public server.)
**9.2** Press **Open my shop**. **Expect:** the Owner screen. Its menu is the canteen starter menu.
**9.3 Team.** Owner > Team > **Add chef**: `Anil`, English, tick a few dishes under **Owns**, set **Take any other dish...** on, Save. Switch him on shift. Add `Sita` with Telugu.
**9.4 Pay first.** Counter: say or type "two masala dosa and one tea", press **Checkout**. **Expect:** a popup "Order #N", the amount, a **QR**, "Waiting for payment", **Simulate payment (demo)**, **Edit order**, **Cancel order**.
- **Edit order** closes the popup and keeps your cart. **Cancel order** empties it.
- Press **Checkout** again, then **Simulate payment**. **Expect:** "₹... received, Verified by server", a pickup code, "Being prepared"; the cart is cleared.
**9.5 Cook.** Kitchen > **Anil**. **Expect:** a "Your task" card with only the dishes he owns, and a spoken instruction (the browser needs one tap first; the on-shift switch beeps to unlock sound).
Press **Done**. **Expect:** "Done. Next task coming." The other dish goes to **Sita**.
**9.6 Switch to "Whole orders"** (Owner > Team > **Whole orders**). Place another order. **Expect:** one chef gets the whole order as one task.
**9.7 Ready and handover.** When all tasks are done, **Expect:** the Counter announces "order N ready" and shows the chip. Tap it > paid shops need only a pickup code (or **Hand over without code**) > **Hand over**.
**9.8 Owner reports** now include these orders (Today tab; stats may take a refresh).
**9.9 Try the other types** if you like (a second shop each): **Restaurant** has a **Table no.** box on the counter and pays after; **Tiffin** is pay first at the counter.

---

## 10. Phone orders (voice agent), tested without a phone call

The Sarvam voice agent calls three server tools. You can drive the same tools by hand. In a terminal, in the repo folder:

```bash
VK=$(grep ^VOICE_KEY= deploy/local/env | cut -d= -f2-)
curl -s "https://shop.golla.in/phone/menu?shop=ZQ8N3B" -H "Authorization: Bearer $VK"
curl -s -X POST https://shop.golla.in/phone/check -H "Authorization: Bearer $VK" -H 'Content-Type: application/json' \
  -d '{"shop":"ZQ8N3B","order_text":"two kilo rice and one milk"}'
curl -s -X POST https://shop.golla.in/phone/book -H "Authorization: Bearer $VK" -H 'Content-Type: application/json' \
  -d '{"shop":"ZQ8N3B","order_text":"two kilo rice and one milk","pickup_in_minutes":15,"caller":"+919999999999","call_id":"test-1"}'
```
**Expect:** the first lists the menu, the second returns items and a total, the third returns an order number and a pickup time (and a pickup code).
Run the third again with the same `call_id`: **Expect:** the same order (it will not duplicate).
Try without the header: **Expect:** 401. Try `"pickup_in_minutes":120`: **Expect:** it is booked for later and shown under "Upcoming phone orders" on the Kitchen board with a 📞.
Open the Counter/Kitchen: **Expect:** the order is marked 📞 and, when ready, the counter chip has the phone icon. Phone orders pay at pickup.

**Real call (optional).** Call the agent number **08064260509** from your phone and order in Hindi or Telugu. This depends on the Sarvam agent's tool URL being set to
`https://shop.golla.in/...` in the Sarvam console; I cannot see that setting. If the agent says it cannot reach tools, check that URL there.

---

## 11. WhatsApp ordering

Needs your Twilio sandbox. (Twilio Console > Messaging > Try it out > WhatsApp sandbox.)

**11.1 Check the webhook.** In the sandbox settings, **When a message comes in** must be `https://shop.golla.in/wa/webhook`, method **POST**.
**11.2 Join the sandbox.** From WhatsApp send `join <your-sandbox-word>` to **+1 415 523 8886**. **Expect:** Twilio's "connected" reply.
**11.3** Send `hi`. **Expect:** a welcome and a question: **Voice** or **Text** replies (buttons).
**11.4 Text.** Choose Text, then send `two kilo rice and one kilo sugar`. **Expect:** a cart summary with **That's all / Clear / Menu** buttons.
Send `remove the sugar`, then `menu`. **Expect:** the cart updates; `menu` lists items and prices.
**11.5 Finish.** Tap **That's all**. The shop (`WA_SHOP` = `ZQ8N3B`) is a kirana, so **Expect:** an order number, pickup code, and it appears on the Kitchen/Packing screen. When a picker marks it ready, **Expect:** a WhatsApp message "ready".
**11.6 Voice.** Send `voice` to switch replies to audio, then record a **voice note** ("one packet milk"). **Expect:** it is understood and the reply comes back as a voice message.
**11.7 Pay-first shop link.** If you point `WA_SHOP` at a pay-first shop, the finish step sends a payment link (open it: a simulated checkout; press pay). Skip unless you want to.
Limits: sandbox users must rejoin every 3 days; open chats reset when the server restarts.

---

## 12. Admin screen

`/admin` needs an admin key, and this server has none set, so it says "admin key required". To test:

```bash
echo 'ADMIN_KEY=choose-a-long-secret' >> deploy/local/env
docker compose -f deploy/compose.yml up -d --force-recreate
```
Open https://shop.golla.in/admin, enter the key, press **Load**. **Expect:** "N shops, M loaded in memory" and a table: shop, type, orders today, sales today, voice calls today, total orders.
A wrong key shows "admin key required".

---

## 13. Android app (Kotlin)

The native app lives in `android/`. A debug and a release APK were built earlier in `android/app/build/outputs/apk/`; I have **not** tested them against this server.

1. Phone connected with USB debugging: `adb install -r android/app/build/outputs/apk/release/app-release.apk`, or send the file to the phone and open it.
2. Open **Chitragupta** (package `com.chitragupta.shop`). If it asks for a server, use `https://shop.golla.in`.
3. Repeat the join (part 1), a counter order (part 3 and 4), the mic (part 5), and Owner (part 7). **Expect:** the same behaviour and look as the web app, which copies its theme.
If it is out of date, rebuild with `cd android && ./gradlew assembleDebug`.

---

## 14. Safety and edge cases worth poking

- **Direct links:** open `https://shop.golla.in/counter` in a private window with no login. **Expect:** it sends you to the start screen (401 redirect).
- **Unknown route:** `https://shop.golla.in/nothing` shows the start screen. `https://shop.golla.in/api/nothing` shows `{"error":"not found"}`.
- **Signed-out token:** after **Disconnect**, press Back in the browser. **Expect:** no data is shown without joining again.
- **WhatsApp security:** `curl -i -X POST https://shop.golla.in/wa/webhook -d Body=hi` returns **403**.
- **Idempotence:** double-click **Checkout** or **Send** quickly. **Expect:** one order only.
- **Changing a shop's type with orders in progress** is refused with a clear message.

---

## 15. Running and rolling back the deployment

```bash
./deploy/laptop.sh status      # is the app and the tunnel up
./deploy/laptop.sh logs        # live server log (Ctrl+C to leave)
./deploy/laptop.sh backup      # tar of the laptop's data into deploy/backups/
./deploy/laptop.sh rollback    # point shop.golla.in back at Arena 21 (the old server, unchanged)
./deploy/laptop.sh cutover     # point it at the laptop again (fetches fresh Arena 21 data first)
```
After a rollback, test https://shop.golla.in again: it is the old Arena 21 build (no new React app). Arena 21 never stopped running.

---

## 16. What I could not verify for you

- The microphone paths (parts 5 and 7.4) need a real person talking into Chrome.
- A real WhatsApp round trip and a real phone call (parts 10 and 11) need your phone and your Twilio and Sarvam consoles.
- The Android APKs (part 13).
- Real UPI payments: this demo uses simulated payments.

Keep a list of anything that looks wrong, with its step number, and send it to me.
