# Ordering on WhatsApp

Customers message the shop on WhatsApp, in Telugu, Hindi or English. They type, tap or send a voice note, and the order
goes into the same cart, kitchen and pickup-code flow as the counter. It runs on the
[Twilio WhatsApp sandbox](https://www.twilio.com/docs/whatsapp/sandbox). The code is in [`src/whatsapp.js`](../src/whatsapp.js).

## What the customer sees

1. Sends `join <sandbox code>` once, then `hi`.
2. Chooses **Voice** or **Text** replies. `voice` or `text`, typed or spoken, switches at any time.
3. Orders, for example *"two kilo rice and one kilo sugar"*, and corrects it, for example *"remove one kilo sugar"*.
4. Finishes with *"that's all"* (or the button).
5. Gets the order number and pickup code, and a message when the order is ready.

| | Text replies | Voice replies |
|---|---|---|
| Answers | text, with **That's all / Clear / Menu** buttons | audio only, spoken by Sarvam |
| `menu` | list of items and prices | read out |
| Payment link (pay-first shops) | in the order message | sent as its own message, because it cannot be spoken |
| Payment QR (pay-first at order; pay-after when ready) | picture | picture |

The voice-or-text question is always text. If speech generation fails, a voice customer gets the text instead.

| Shop type | After "that's all" |
|---|---|
| Pay after (`kirana`, `restaurant`) | the order goes to the team at once; pay on collection |
| Pay first (`canteen`, `tiffin`) | a payment link is sent; the kitchen starts once paid; unpaid orders lapse after `PAY_TTL_MIN` (15) minutes |

## How it works

```
Customer's WhatsApp ── text / voice note ──▶ Twilio ── POST /wa/webhook ──▶ server
                                                                              │ check signature, skip repeats
                                                                              │ voice note: ffmpeg → Sarvam speech-to-text
                                                                              │ parser → cart → order → kitchen
Customer's WhatsApp ◀── text / voice message ── Twilio ◀── Twilio REST API ───┘
                                        voice replies: Sarvam text-to-speech → ffmpeg → fetched from /wa/media/<id>.ogg
```

## Set up

1. In the Twilio Console, open the WhatsApp sandbox.
2. Set these in `.env`:

   | Variable | Meaning |
   |---|---|
   | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | from the Twilio Console; keep the token secret |
   | `TWILIO_WHATSAPP_FROM` | the sandbox number Twilio shows |
   | `PUBLIC_URL` | the public HTTPS address of this server, exactly as Twilio calls it |
   | `WA_SHOP` | shop code a new customer orders from (many-shop mode) |
   | `SARVAM_API_KEY` | needed for voice notes and voice replies |
   | `WA_BUTTONS` | `0` sends plain text instead of buttons and lists |

3. In the sandbox settings, set **When a message comes in** to `<PUBLIC_URL>/wa/webhook`, method **POST**.
4. Restart the server. The startup line shows `whatsapp=true`.

`ffmpeg` is needed for voice. The Docker image includes it.

## Limits

- **Sandbox only.** Each phone must send the `join` message first, and join again after 3 days. A real launch needs a
  WhatsApp Business sender, which Meta approves after business verification.
- **Trial accounts** have a limited message allowance. Check it in the Twilio Console.
- **Payment is simulated**, as elsewhere in this prototype.
- **Open chats are kept in memory**, so a restart clears carts and the voice-or-text choice. Placed orders are saved.
- Status messages can only be sent within 24 hours of the customer's last message.

## Safety

- Webhook calls without a valid `X-Twilio-Signature` are refused.
- Voice notes are downloaded only from Twilio's API address.
- Voice reply clips have random names and are removed after about 10 minutes.

## Test

`node test/whatsapp.test.js` replays signed webhook calls with Twilio and Sarvam faked, so it sends nothing. It needs
`ffmpeg`.
