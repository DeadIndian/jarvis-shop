# Chitragupta for Shops

**Speak the order. The shop does the rest.**

India Runs on Voice (Scaler × Wispr Flow) · Small business track

---

## 1. The problem

It is 8 pm. One person is at the counter of a kirana. A customer is reading out a list, the phone is ringing, and
the helper needs to know what to pack. Both hands are busy. The order goes on a paper slip, or stays in someone's head.

- Items get missed, because orders are shouted or scribbled.
- Phone calls go unanswered during the rush.
- At night nobody can say what sold, or what to stock tomorrow.
- Billing apps expect typing and menus, often in English.

> Say: "The shop already runs on voice. We did not ask it to change."

## 2. The product, by voice

| Moment | What is said | What happens |
|---|---|---|
| Order | "do kilo cheeni, ek kilo chawal" | cart and total, read back |
| Correct | "cheeni hata do", "make it three" | the cart changes, not a second entry |
| Not stocked | "and one shampoo" | "We do not sell shampoo" |
| Kitchen or picker | "order 104 ready" | the order moves to ready; the customer is told in their language |
| Owner | "How much did I sell today?" | a spoken answer from the shop's own orders |

Also built: orders by phone call and on WhatsApp (sandbox), pickup codes, ready-time estimates, Android app.

## 3. Problem and market

- About **13 million kirana stores** ([distributors' body estimate](https://knnindia.co.in/news/newsdetails/sectors/others/distributors-body-claim-2-lakh-kirana-stores-shut-down-because-of-quick-commerce-companies)),
  holding about **91% of India's grocery market** in 2025 ([Redseer](https://redseer.com/reports/why-indias-mass-grocery-still-leans-on-kirana-stores/)).
- About **81 lakh street vendors** have taken PM SVANidhi loans
  ([PIB](https://www.pib.gov.in/PressReleasePage.aspx?PRID=2339164&reg=48&lang=2)), many of them food stalls.
- Kiranas are under pressure from quick commerce. Taking an order by phone or WhatsApp quickly is how a neighbourhood
  shop keeps its regulars.

**First target:** busy kiranas and food stalls with one to three staff.
**What it could be worth (our assumption, not a forecast):** 1 lakh shops paying ₹299 a month is about ₹36 crore a year.

## 4. Competition, and why voice wins

Voice billing already exists. We are not the first, and we do not claim to be.

| | What they do (from their own sites) | Where we differ |
|---|---|---|
| [VoiceKhata](https://voicekhata.com/) | speak a GST bill, 10 languages, free | they record a sale; we run the order until it is handed over |
| [SpeakBill](https://speakbill.com/) | voice GST billing, stock, WhatsApp receipts | same |
| [Petpooja](https://www.petpooja.com/poss/restaurant-billing-software) | full restaurant point of sale | built around screens; ours is built around speech |
| Paper slip | free and instant | loses items, tells the owner nothing |

**Where they beat us today:** GST invoices, printing, more languages, real users.

**Why voice wins here:** hands are busy, the list is long, the language is mixed, and helpers do not need training.

**Moat (still to be earned):** each shop's own item names and prices, the whole team working inside one order flow,
and preparation times learned from that shop.

**Adoption:** onboard one street or market at a time, set the menu up for the owner on the first visit, keep tapping as
a backup, start free.

## 5. Technical depth

```
words + cart → shortcut → model (strict JSON; backup model) → checks → cart → spoken reply
                              └ both fail → offline rules
```

- The model only says what the customer meant. Code checks it and does every price and quantity sum.
- It cannot invent an item: ids are fixed by the schema.
- 19 real counter phrases in English, Hindi and Telugu are scored by `scripts/eval-orders.mjs`. We tuned on these.
- Speech in and out: Sarvam (Saaras, Bulbul). Understanding: gpt-oss on Groq.
- Kitchen scheduling, ready-time estimates, pickup-code handover, many shops on one server
  (load tested at 200 shops without the speech and model services). Details: [AGENT.md](AGENT.md).

## 6. Risks and how we handle them

| Risk | Today | Next |
|---|---|---|
| Noisy shop, mishearing | reply read back; quantities capped; tap to fix | test in real shops, confirm unsure items |
| Model down or rate limited | backup model, then offline rules | paid tier |
| Speech service down | type or tap | second speech provider |
| False "I paid" | the server confirms with the payment provider (Razorpay Test Mode now) | go live with a payment provider |
| Speech cost per shop | daily limit per shop | measure real cost in a pilot |
| Privacy of customers' voices and numbers | audio is not stored by the order flow | consent notice, retention policy |
| Owner does not keep using it | free tier, works the way they already do | weekly use as the pilot's main measure |

## 7. Business model (to be tested)

Free for tap and typed orders. A monthly plan around ₹299 for voice, phone and WhatsApp orders and owner insights.
We have not yet measured speech cost per shop, so the price is not final.

## 8. Where we are, and the ask

**Working:** the voice order flow, kitchen, owner answers, many shops. **Test mode:** payments. **Sandbox:** WhatsApp.
**Not yet:** pilot shops, GST invoices, printing.

**Next:** a pilot with 10 shops for four weeks, measuring missed items, unanswered calls and weekly use.
