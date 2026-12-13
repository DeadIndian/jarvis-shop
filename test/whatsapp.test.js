import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { Readable } from "node:stream";
Object.assign(process.env, { DATA_DIR: mkdtempSync(join(tmpdir(), "chitragupta-wa-")), SHOP: "kirana", PARSER: "rules", TENANCY: "single",
  TWILIO_ACCOUNT_SID: "ACtest", TWILIO_AUTH_TOKEN: "secret", TWILIO_WHATSAPP_FROM: "+14155238886", PUBLIC_URL: "https://shop.example", SARVAM_API_KEY: "" });

const sent = [], created = [];
globalThis.fetch = async (url, init) => {
  if (url.startsWith("https://content.twilio.com/")) { created.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ sid: "HX" + created.length }) }; }
  assert.ok(url.startsWith("https://api.twilio.com/"), "unexpected request " + url);
  sent.push(Object.fromEntries(init.body)); return { ok: true, json: async () => ({ sid: "SM" }) };
};
const { handleWhatsApp, notifyReady, notifyPaid } = await import("../src/whatsapp.js"), { loadTenant, orders, menu, expireUnpaidPhone } = await import("../src/orders.js");

const hooks = { tenantFor: async () => loadTenant("default"), onOrder: () => { hooks.notified = (hooks.notified || 0) + 1; } };
let n = 0;
async function send(fields, { sign = true, sid = "SM" + ++n } = {}) {
  const params = { From: "whatsapp:+919876543210", MessageSid: sid, NumMedia: "0", Body: "", ...fields };
  const sig = createHmac("sha1", "secret").update("https://shop.example/wa/webhook" + Object.keys(params).sort().map((k) => k + params[k]).join("")).digest("base64");
  const req = Readable.from([Buffer.from(new URLSearchParams(params).toString())]); Object.assign(req, { method: "POST", url: "/wa/webhook", headers: { "x-twilio-signature": sign ? sig : "nope" } });
  let status; await handleWhatsApp(req, { writeHead: (c) => (status = c), end: () => {} }, hooks);
  return status;
}
const last = () => { const m = sent.at(-1); return m.Body || m.MediaUrl || JSON.parse(m.ContentVariables || "{}")[1] || m.ContentSid; };

assert.equal(await send({ Body: "two kilo rice" }, { sign: false }), 403, "unsigned requests are refused"); assert.equal(sent.length, 0);
assert.equal(await send({ Body: "two kilo rice" }, { sid: "SMdup" }), 200); assert.match(last(), /How should I reply/);
await send({ ButtonPayload: "text" }); assert.match(last(), /Total ₹120/, "the first message is answered after the choice");
assert.equal(sent.at(-1).To, "whatsapp:+919876543210"); assert.ok(sent.at(-1).ContentSid, "cart has buttons"); assert.doesNotMatch(sent.at(-1).ContentVariables, /\\n/);
const count = sent.length; await send({ Body: "two kilo rice" }, { sid: "SMdup" }); assert.equal(sent.length, count, "a repeated delivery is ignored");
await send({ Body: "one kilo sugar" }); assert.match(last(), /Rice.*Sugar/s); assert.equal(created.length, 2, "each set of buttons is created once");
assert.equal(orders.length, 0, "nothing is ordered before the customer finishes");
await send({ ButtonPayload: "done" }); assert.equal(orders.length, 1);
const o = orders[0]; assert.equal(o.source, "whatsapp"); assert.equal(o.wa, "whatsapp:+919876543210"); assert.match(last(), new RegExp(o.pin));
assert.equal(menu.payWhen, "after"); assert.equal(hooks.notified, 1, "the helper is told at once");
await send({ ButtonPayload: "done" }); assert.equal(orders.length, 1, "an empty cart is not ordered again");
await send({ ListId: "add:" + menu.items[0].id }); assert.match(last(), /Total/);
await send({ ButtonPayload: "clear" }); await send({ ButtonPayload: "done" }); assert.equal(orders.length, 1);
await send({ Body: "flying carpet" }); assert.match(last(), /couldn't find/);
await send({ NumMedia: "1", MediaContentType0: "audio/ogg", MediaUrl0: "https://api.twilio.com/x" }); assert.match(last(), /switched off/);
o.status = "ready"; const at = sent.length; notifyReady(o); await new Promise((r) => setTimeout(r, 200));
assert.match(sent[at].Body || sent[at].ContentVariables, /packed[\s\S]*Pickup code/); assert.match(sent[at + 1].MediaUrl, /\.png$/, "pay on collection: the QR comes with the ready message");
notifyPaid({ number: 1, lang: "en-IN" }); notifyReady({ number: 1 }); const quiet = sent.length; await new Promise((r) => setTimeout(r, 10)); assert.equal(sent.length, quiet, "other orders send nothing");

// pay-first shop: a pay link is sent, nothing is cooked until paid, and an unpaid order lapses
const { setShop } = await import("../src/orders.js"); o.status = "delivered"; assert.ok(!setShop("tiffin").error); assert.equal(menu.payWhen, "before", "tiffin is pay-first");
await send({ Body: "menu" }); await send({ ListId: "add:" + menu.items[0].id }); await send({ Body: "that's all" });
const t = orders.at(-1); assert.equal(t.status, "awaiting_payment"); assert.match(sent.at(-2).Body, /https:\/\/shop\.example\/pay\//); assert.equal(hooks.notified, 1);
assert.match(sent.at(-1).MediaUrl, /\/wa\/media\/[0-9a-f]{32}\.png$/, "with the payment QR"); assert.match(sent.at(-1).Body, /Scan to pay ₹/);
const qrPath = new URL(sent.at(-1).MediaUrl).pathname;
assert.deepEqual(expireUnpaidPhone(Date.now() + 36e5).map((x) => x.number), [t.number]);

// voice replies: a spoken clip Twilio can fetch, then the text
process.env.SARVAM_API_KEY = "k";
const wav = (await import("../src/telephony.js")).wrapWav(Buffer.alloc(16000), 16000).toString("base64"), twilio = globalThis.fetch;
const spoken = []; globalThis.fetch = async (url, init) => (url.startsWith("https://api.sarvam.ai/") ? (spoken.push(JSON.parse(init.body).text), { ok: true, json: async () => ({ audios: [wav] }) }) : twilio(url, init));
let before = sent.length; await send({ Body: "voice" }); assert.match(sent[before].MediaUrl, /^https:\/\/shop\.example\/wa\/media\/[0-9a-f]{32}\.ogg$/); assert.match(spoken[0], /Welcome/);
before = sent.length; await send({ ListId: "add:" + menu.items[0].id }); assert.equal(sent.length, before + 1, "audio only"); assert.ok(sent[before].MediaUrl); assert.match(spoken.at(-1), /rupees/);
const get = async (url) => { let status, body, type; await handleWhatsApp({ method: "GET", url, headers: {} }, { writeHead: (c, h) => { status = c; type = h["Content-Type"]; }, end: (b) => (body = b) }, hooks); return { status, body, type }; };
const clip = await get(new URL(sent[before].MediaUrl).pathname); assert.equal(clip.status, 200); assert.equal(clip.type, "audio/ogg"); assert.equal(clip.body.subarray(0, 4).toString(), "OggS");
assert.equal((await get("/wa/media/" + "0".repeat(32) + ".ogg")).status, 404);
const qr = await get(qrPath); assert.equal(qr.type, "image/png"); assert.equal(qr.body.subarray(1, 4).toString(), "PNG");
before = sent.length; await send({ Body: "menu" }); await send({ Body: "that's all" });
assert.equal(sent.length, before + 4, "pay-first voice order: spoken menu, spoken total, link, QR");
const pay = sent.filter((m) => /\/pay\//.test(m.Body || "")).at(-1); assert.match(pay.Body, /^https:\/\/shop\.example\/pay\/\S+$/, "the link is sent alone");
before = sent.length; await send({ Body: "text" }); assert.doesNotMatch(sent.slice(before).map((m) => m.Body || m.ContentVariables || "").join(), /₹₹/); await send({ ListId: "add:" + menu.items[0].id }); assert.ok(sent.slice(before).every((m) => !m.MediaUrl), "text replies send no audio");
console.log("whatsapp ok");
