// WhatsApp ordering through Twilio. Customers type, tap a button or send a voice note, and choose spoken or text replies.
// The order goes into the same cart, order and kitchen flow as the counter. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_FROM and
// PUBLIC_URL, then point the Twilio sandbox "When a message comes in" webhook at <PUBLIC_URL>/wa/webhook (POST).
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { runIn, isMulti } from "./tenant.js";
import { allowed, track } from "./usage.js";
import { stt, tts, sarvamEnabled } from "./sarvam.js";
import { wrapWav } from "./telephony.js";
import { parse, applyTurn, notices } from "./parser.js";
import { say, replyLang } from "./phrases.js";
import { menu, orders, priceCart, createOrder, isOut, persist } from "./orders.js";
import { payToken } from "./tenants.js";
import { createQrPng } from "./pay.js";
import { lineText, unitPrice } from "./units.js";

const env = (k) => (process.env[k] || "").trim();
export const whatsappEnabled = () => !!(env("TWILIO_ACCOUNT_SID") && env("TWILIO_AUTH_TOKEN") && env("TWILIO_WHATSAPP_FROM"));
const basic = () => "Basic " + Buffer.from(`${env("TWILIO_ACCOUNT_SID")}:${env("TWILIO_AUTH_TOKEN")}`).toString("base64");
const publicUrl = () => env("PUBLIC_URL").replace(/\/$/, "");
const waAddr = (s) => (s.startsWith("whatsapp:") ? s : "whatsapp:" + s);
const log = (...a) => console.log("[whatsapp]", ...a);

const SESSION_MS = 6 * 36e5, MAX_AUDIO = 4e6, MAX_SECONDS = 60;
const sessions = new Map();   // sender -> { shop, cart, lang, at }
const seen = new Set();       // message ids already handled (Twilio may deliver one twice)
const templates = new Map();  // template key -> Content SID

// ---- sending ----------------------------------------------------------------------------------------------------
async function post(url, init) {
  const r = await fetch(url, { ...init, method: "POST", headers: { Authorization: basic(), ...init.headers }, signal: AbortSignal.timeout(10000) });
  if (!r.ok) throw new Error(`Twilio ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}
const message = (to, fields) => post(`https://api.twilio.com/2010-04-01/Accounts/${env("TWILIO_ACCOUNT_SID")}/Messages.json`,
  { headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ From: waAddr(env("TWILIO_WHATSAPP_FROM")), To: waAddr(to), ...fields }) });

/** SID of a button / list template, created once. Not submitted for approval: allowed within 24 h of the customer's message. */
async function template(key, types, variables) {
  const name = "chitragupta_" + createHash("sha1").update(key + JSON.stringify(types)).digest("hex").slice(0, 16);
  if (!templates.has(name)) templates.set(name, (await post("https://content.twilio.com/v1/Content",
    { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ friendly_name: name, language: "en", types, ...(variables ? { variables } : {}) }) })).sid);
  return templates.get(name);
}

/** Sends one message. `buttons` = [[id, title]] (up to 3). Falls back to plain text. Never throws. */
export async function sendWhatsApp(to, text, buttons) {
  try {
    if (buttons?.length && env("WA_BUTTONS") !== "0") {
      try {
        const actions = buttons.map(([id, title]) => ({ id, title }));
        const sid = await template("quick", { "twilio/quick-reply": { body: "🛒 {{1}}", actions }, "twilio/text": { body: "🛒 {{1}}" } }, { 1: "Your order" });
        await message(to, { ContentSid: sid, ContentVariables: JSON.stringify({ 1: text.replace(/\s*\n\s*/g, " ") }) });   // template variables cannot hold line breaks
        return { ok: true };
      } catch (e) { console.warn("[whatsapp] buttons failed, sending text:", e.message); }
    }
    await message(to, { Body: text });
    return { ok: true };
  } catch (e) { console.warn("[whatsapp] send failed:", e.message); return { ok: false, error: e.message }; }
}

// Twilio sends audio and pictures by fetching it from a public address, so each clip is kept in memory for a few minutes under a random name.
const clips = new Map(), CLIP_MS = 10 * 60e3;
function keepClip(buf, ext = "ogg") {
  for (const [k, c] of clips) if (Date.now() - c.at > CLIP_MS || clips.size > 100) clips.delete(k);
  const id = randomBytes(16).toString("hex"); clips.set(id, { buf, type: ext === "png" ? "image/png" : "audio/ogg", at: Date.now() });
  return `${publicUrl()}/wa/media/${id}.${ext}`;
}

async function sendVoice(to, text, lang) {
  if (!sarvamEnabled() || !publicUrl() || !allowed("tts")) return false;
  try {
    const wav = await tts(text, replyLang(lang)); track("tts", text.length); if (!wav) return false;
    const ogg = await ffmpeg(Buffer.from(wav, "base64"), ["-c:a", "libopus", "-b:a", "32k", "-ac", "1", "-f", "ogg"]);
    await message(to, { MediaUrl: keepClip(ogg) });
    return true;
  } catch (e) { console.warn("[whatsapp] voice reply failed:", e.message); return false; }
}

/** The payment QR as a picture. It comes on top of the link, so a failure here only costs the picture. */
async function sendPayQr(to, o) {
  if (!publicUrl()) return;
  try {
    const png = await createQrPng(o); persist();
    const amount = o.payPaise ? (o.payPaise / 100).toFixed(2) : o.total;      // in email mode the exact paise identify the payment
    await message(to, { Body: `Scan to pay ₹${amount} for order #${o.number}`, MediaUrl: keepClip(png, "png") });
  } catch (e) { console.warn("[whatsapp] payment QR failed:", e.message); }
}

/**
 * A reply in the customer's chosen form: audio only for voice customers, text only for the others. `link` is the one thing
 * that cannot be spoken, so voice customers get it as a message of its own. If speech fails they get the text instead.
 */
async function reply(to, c, text, spoken, buttons, link) {
  if (c.voice && spoken && (await sendVoice(to, spoken, c.lang))) return link ? sendWhatsApp(to, link) : { ok: true };
  return sendWhatsApp(to, text, buttons);
}
const askMode = (to) => sendWhatsApp(to, "How should I reply? / जवाब कैसे दूँ? / ఎలా సమాధానం ఇవ్వాలి?", [["voice", "🔊 Voice"], ["text", "💬 Text"]]);
const scriptLang = (s) => (/[\u0C00-\u0C7F]/.test(s) ? "te-IN" : /[\u0900-\u097F]/.test(s) ? "hi-IN" : null);   // typed Telugu or Hindi is answered in kind

const CART_BUTTONS = [["done", "That's all"], ["clear", "Clear"], ["menu", "Menu"]];

/** Greets in the chosen form: voice customers hear it, text customers get the menu. */
async function welcome(to, c) {
  if (c.voice && (await sendVoice(to, say(c.lang).greet(menu.shop), c.lang))) return;
  return sendMenu(to);
}
const readMenu = () => menu.items.filter((i) => !isOut(i.id)).map((i) => `${i.name}, ${i.price}`).join(". ") + ".";

/** The menu as a tap-to-add list (WhatsApp allows 10 rows), or as text when it is longer or lists fail. */
async function sendMenu(to) {
  const items = menu.items.filter((i) => !isOut(i.id));
  const text = `*${menu.shop}*\n` + items.map((i) => `• ${i.name} ${unitPrice(i)}`).join("\n") + "\n\nType or send a voice note, e.g. \"two " + (items[0]?.aliases?.[0] || items[0]?.name || "tea") + "\".";
  if (items.length && items.length <= 10 && env("WA_BUTTONS") !== "0") {
    try {
      const rows = items.map((i) => ({ id: "add:" + i.id, item: i.name.slice(0, 24), description: unitPrice(i) }));
      const sid = await template("menu", { "twilio/list-picker": { body: `${menu.shop}: tap an item, or just send a voice note.`, button: "Menu", items: rows }, "twilio/text": { body: menu.shop } });
      return await message(to, { ContentSid: sid });
    } catch (e) { console.warn("[whatsapp] list failed, sending text:", e.message); }
  }
  return sendWhatsApp(to, text);
}

// ---- reaching someone who did not just write --------------------------------------------------------------------
// WhatsApp lets a business write freely only for 24 hours after the person's own last message (and the sandbox only to numbers
// that joined it). Kept in memory: after a restart they have to write again.
const inbound = new Map(), WINDOW_MS = 24 * 36e5;                   // "whatsapp:+91..." -> when they last wrote
export const canWhatsApp = (mobile) => whatsappEnabled() && !!publicUrl() && Date.now() - (inbound.get(waAddr(mobile || "")) || 0) < WINDOW_MS;

/** The payment link and QR for an order taken by phone. The order then gets its "paid" and "ready" messages there too. */
export async function sendPayMessage(mobile, order, text) {
  const to = waAddr(mobile);
  if (!(await sendWhatsApp(to, text)).ok) return false;
  Object.assign(order, { wa: to, waVoice: false }); persist();
  await sendPayQr(to, order);
  return true;
}

// ---- receiving --------------------------------------------------------------------------------------------------
/** X-Twilio-Signature: HMAC-SHA1 over the public URL followed by the sorted POST fields. */
export function validSignature(url, params, given) {
  const data = url + [...params.keys()].sort().map((k) => k + params.get(k)).join("");
  const want = Buffer.from(createHmac("sha1", env("TWILIO_AUTH_TOKEN")).update(data).digest("base64")), got = Buffer.from(String(given || ""));
  return want.length === got.length && timingSafeEqual(want, got);
}

const ffmpeg = (audio, args) => new Promise((ok, no) => {
  const p = spawn("ffmpeg", ["-loglevel", "error", "-i", "pipe:0", ...args, "pipe:1"]);
  const out = []; let err = "";
  p.on("error", no); p.stdout.on("data", (d) => out.push(d)); p.stderr.on("data", (d) => (err += d)); p.stdin.on("error", () => {});
  p.on("close", (code) => (code === 0 ? ok(Buffer.concat(out)) : no(new Error("ffmpeg: " + err.slice(0, 200)))));
  p.stdin.end(audio);
});

async function transcribe(url) {
  if (!/^https:\/\/api\.twilio\.com\//.test(url)) throw new Error("unexpected media address");   // the account password goes with this request
  const r = await fetch(url, { headers: { Authorization: basic() }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error("media " + r.status);
  const audio = Buffer.from(await r.arrayBuffer()); if (!audio.length || audio.length > MAX_AUDIO) throw new Error("voice note too long");
  const pcm = await ffmpeg(audio, ["-t", String(MAX_SECONDS), "-ac", "1", "-ar", "16000", "-f", "s16le"]);   // voice notes are OGG/Opus; speech-to-text wants PCM track("stt"); track("sttSec", Math.round(pcm.length / 32000));
  return stt(wrapWav(pcm, 16000));
}

/** One customer message inside the current shop. */
async function turn(from, session, f, hooks, tenant) {
  let text = (f.get("Body") || "").trim(), heard = "";
  const tapped = f.get("ListId") || f.get("ButtonPayload") || "";
  const choice = (tapped || text).toLowerCase().replace(/^\W+|[.!]+$/g, "");

  // voice or text: asked once at the start; "voice" / "text" switches at any time
  if (choice === "voice" || choice === "text") {
    session.voice = choice === "voice";
    const first = session.pending; delete session.pending;
    if (first && !/^(hi|hello|hey|start|menu|namaste|namaskaram)\W*$/i.test(first.get("Body") || "")) return turn(from, session, first, hooks, tenant);
    return welcome(from, session);
  }
  if (session.voice === undefined) { session.pending = f; return askMode(from); }   // keep the first message and answer it after the choice

  session.lang = scriptLang(text) || session.lang;
  if (!tapped && Number(f.get("NumMedia")) > 0) {
    if (!String(f.get("MediaContentType0")).startsWith("audio/")) return sendWhatsApp(from, "Please type your order or send a voice note.");
    if (!sarvamEnabled()) return sendWhatsApp(from, "Voice notes are switched off here. Please type your order.");
    if (!allowed("stt")) return sendWhatsApp(from, "The shop's voice limit for today is reached. Please type your order.");
    const r = await transcribe(f.get("MediaUrl0")); text = r.text; session.lang = r.lang || session.lang; heard = text ? `🎤 "${text}"\n` : "";
    const spokenChoice = text.toLowerCase().replace(/^\W+|\W+$/g, "");   // "voice" / "text" can be said as well as typed
    if (spokenChoice === "voice" || spokenChoice === "text") { session.voice = spokenChoice === "voice"; return welcome(from, session); }
    if (!text) return reply(from, session, say(session.lang).unknown, say(session.lang).unknown);
  }
  const lang = session.lang, P = say(lang), command = (tapped || text).toLowerCase().replace(/[.!]+$/, "");
  if (command === "menu" && session.voice) return reply(from, session, heard + readMenu(), readMenu());   // read out
  if (command === "menu") return sendMenu(from);
  if (/^(hi|hello|hey|start|namaste|namaskaram)$/.test(command)) return welcome(from, session);

  const none = { ops: [], clear: false, checkout: false, notSold: [], priceAsked: [] };
  let p;
  if (tapped.startsWith("add:")) p = { ...none, ops: [{ action: "add", id: tapped.slice(4), qty: 1, note: "" }] };
  else if (command === "done") p = { ...none, checkout: true };
  else if (command === "clear") p = { ...none, clear: true };
  else p = await parse(text, session.cart);

  const result = applyTurn(session.cart, p), next = result.cart, extra = notices(P, p, result);
  session.cart = next;
  if (p.clear && !next.length) return reply(from, session, heard + P.cleared, P.cleared);
  const priced = priceCart(next), sold = extra ? extra + "\n" : "";
  const list = priced.lines.map((l) => `• ${lineText(l, true)} — ₹${l.amount}`).join("\n");

  if (p.checkout) return checkout(from, session, hooks, tenant, heard + sold);
  if (!result.changed) return reply(from, session, heard + (extra || P.unknown), extra || P.unknown);
  if (!priced.lines.length) return reply(from, session, heard + sold + P.empty, [extra, P.empty].filter(Boolean).join(" "));
  const spoken = (extra ? extra + " " : "") + P.added(priced.lines.map((l) => lineText(l, true)).join(", "), priced.total);
  return reply(from, session, `${heard}${sold}${list}\n*Total ₹${priced.total}*`, spoken, CART_BUTTONS);
}

async function checkout(from, session, hooks, tenant, prefix) {
  const lang = session.lang, P = say(lang);
  if (!session.cart.length) return reply(from, session, prefix + P.empty, P.empty);
  if (menu.payWhen === "before" && !publicUrl()) return sendWhatsApp(from, prefix + "Online payment is not set up. Please order at the counter.");
  let o; try { o = createOrder(session.cart, replyLang(lang)); } catch (e) { return sendWhatsApp(from, `${prefix}Could not place the order: ${e.message}.`); }
  Object.assign(o, { source: "whatsapp", wa: from, waVoice: !!session.voice }); persist(); session.cart = [];
  const list = o.lines.map((l) => `• ${lineText(l, true)} — ₹${l.amount}`).join("\n");
  if (o.status !== "awaiting_payment") {                       // pay-after shop: the team starts now, the customer pays at pickup
    hooks.onOrder?.(tenant, o);
    return reply(from, session, `${prefix}Order *#${o.number}* placed.\n${list}\n*Total ₹${o.total}*, pay when you collect.\nPickup code: *${o.pin}*`, `${P.sent(o.total)} ${P.placed(o.number, o.pin)}`);
  }
  const link = `${publicUrl()}/pay/${payToken(tenant.id, o.id)}`;
  await reply(from, session, `${prefix}Order *#${o.number}*\n${list}\n*Total ₹${o.total}*\nPay here to confirm: ${link}`, P.payLink(o.total), undefined, link);
  return sendPayQr(from, o);
}

/** Tells a WhatsApp customer about their own order, in the form they chose. Does nothing for other orders. */
const notify = (o, text, spoken) => reply(o.wa, { voice: o.waVoice, lang: o.lang }, `${text}\nPickup code: *${o.pin}*`, spoken);
export function notifyPaid(o) { if (o.wa) notify(o, say(o.lang).paid(o.number), say(o.lang).paid(o.number, o.pin)); }
export function notifyReady(o) {
  if (!o.wa) return;
  const owes = (menu.payWhen === "after" || o.payLater) && !o.paidAt, text = owes ? say(o.lang).readyPay(o.number) : say(o.lang).ready(o.number);
  notify(o, text, `${text} ${say(o.lang).placed(o.number, o.pin)}`).then(() => (owes ? sendPayQr(o.wa, o) : null));
}

/** Which shop this sender is ordering from: "shop <code>" picks one, WA_SHOP is the default. */
function sessionFor(from) {
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.at > SESSION_MS) sessions.delete(k);
  if (!sessions.has(from)) sessions.set(from, { shop: env("WA_SHOP"), cart: [], lang: "en-IN", at: now });
  const s = sessions.get(from); s.at = now; return s;
}

async function handle(f, hooks) {
  const from = f.get("From"), session = sessionFor(from);
  const pick = (f.get("Body") || "").trim().match(/^shop\s+([a-z0-9]{4,12})$/i);
  if (pick) { Object.assign(session, { shop: pick[1].toUpperCase(), cart: [] }); delete session.pending; }
  const tenant = isMulti() && !session.shop ? null : await hooks.tenantFor(session.shop);
  if (!tenant) { if (pick) session.shop = env("WA_SHOP"); return sendWhatsApp(from, "Please send *shop* followed by the shop code, for example: shop ZQ8N3B"); }
  return runIn(tenant, () => (!pick ? turn(from, session, f, hooks, tenant) : session.voice === undefined ? askMode(from) : welcome(from, session)));
}

const queues = new Map();   // one message at a time per sender, so quick messages do not overwrite each other's cart

export async function handleWhatsApp(req, res, hooks) {
  const plain = (code, text, type = "text/plain") => { res.writeHead(code, { "Content-Type": type }); res.end(text); };
  if (!whatsappEnabled()) return plain(404, "not found");
  const clip = req.url.match(/^\/wa\/media\/([0-9a-f]{32})\.(?:ogg|png)$/);
  if (clip) { const c = clips.get(clip[1]); if (!c) return plain(404, "not found"); res.writeHead(200, { "Content-Type": c.type, "Content-Length": c.buf.length }); return res.end(req.method === "HEAD" ? undefined : c.buf); }
  if (req.url.split("?")[0] !== "/wa/webhook") return plain(404, "not found");
  if (req.method !== "POST") return plain(405, "use POST");
  const chunks = []; let n = 0;
  for await (const d of req) { n += d.length; if (n > 64e3) return plain(413, "too large"); chunks.push(d); }
  const f = new URLSearchParams(Buffer.concat(chunks).toString());
  if (!validSignature(publicUrl() + req.url, f, req.headers["x-twilio-signature"])) { log("rejected: bad signature (is PUBLIC_URL the address set in Twilio?)"); return plain(403, "bad signature"); }
  plain(200, "<Response/>", "text/xml");   // answer at once; replies are sent separately
  const id = f.get("MessageSid"), from = f.get("From");
  if (!from || !id || seen.has(id)) return;
  seen.add(id); if (seen.size > 1000) seen.delete(seen.values().next().value);
  inbound.delete(from); inbound.set(from, Date.now()); if (inbound.size > 5000) inbound.delete(inbound.keys().next().value);
  const done = (queues.get(from) || Promise.resolve()).then(() => handle(f, hooks))
    .catch((e) => { console.warn("[whatsapp] failed:", e.message); return sendWhatsApp(from, "Sorry, something went wrong. Please send that again."); })
    .finally(() => { if (queues.get(from) === done) queues.delete(from); });
  queues.set(from, done);
  return done;
}
