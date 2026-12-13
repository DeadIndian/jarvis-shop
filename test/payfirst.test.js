import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
import { EventEmitter } from "node:events";
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "chitragupta-payfirst-")); process.env.SHOP = "tiffin"; process.env.PARSER = "rules"; process.env.VOICE_KEY = "k"; process.env.PUBLIC_URL = "https://shop.example/";
Object.assign(process.env, { TWILIO_ACCOUNT_SID: "ACtest", TWILIO_AUTH_TOKEN: "tok", TWILIO_WHATSAPP_FROM: "+14155238886", WA_SHOP: "" });
const sent = [];     // what Twilio was asked to send
globalThis.fetch = async (url, init) => (sent.push(Object.fromEntries(new URLSearchParams(String(init.body)))), { ok: true, json: async () => ({ sid: "SM" + sent.length }) });
const { handlePhoneTool, toMobile } = await import("../src/voice.js"), { loadTenant, orders, expireUnpaidPhone, menu } = await import("../src/orders.js");
const { handleWhatsApp } = await import("../src/whatsapp.js"), { createHmac } = await import("node:crypto");
const { verifyPayToken } = await import("../src/tenants.js");
assert.equal(menu.payWhen, "before", "tiffin shops are pay-first");
assert.equal(toMobile("09876543210"), "+919876543210"); assert.equal(toMobile("+91 98765 43210"), "+919876543210"); assert.equal(toMobile("12345"), null); assert.equal(toMobile("a@b.com"), null);

const hooks = { tenantFor: async () => loadTenant("default"), onOrder: () => { hooks.notified = (hooks.notified || 0) + 1; } };
async function call(path, body) {
  const req = new EventEmitter(); req.method = "POST"; req.url = path; req.headers = { authorization: "Bearer k" };
  let out; const res = { writeHead() {}, end: (t) => (out = JSON.parse(t)) }; const done = handlePhoneTool(req, res, hooks); req.emit("data", Buffer.from(JSON.stringify(body))); req.emit("end"); await done; return out;
}
// a caller who has never written on WhatsApp cannot be sent anything: they pay at pickup
const cold = await call("/phone/book", { shop: "X", order_text: "two idli", pickup_in_minutes: 20, caller: "09000000000" });
assert.ok(cold.ok, JSON.stringify(cold)); assert.match(cold.message, /pays at the counter/); assert.equal(orders[0].status, "cooking"); assert.equal(sent.length, 0); assert.equal(hooks.notified, 1);
// once they have, the link and QR go to their WhatsApp
async function write(from) {
  const f = { MessageSid: "SM" + from, From: "whatsapp:" + from, Body: "hi" }, body = new URLSearchParams(f).toString();
  const req = new EventEmitter(); req.method = "POST"; req.url = "/wa/webhook";
  req.headers = { "x-twilio-signature": createHmac("sha1", "tok").update("https://shop.example/wa/webhook" + Object.keys(f).sort().map((k) => k + f[k]).join("")).digest("base64") };
  req[Symbol.asyncIterator] = async function* () { yield Buffer.from(body); };
  await handleWhatsApp(req, { writeHead() {}, end() {} }, hooks);
}
await write("+919876543210"); sent.length = 0;
const ok = await call("/phone/book", { shop: "X", order_text: "two idli", pickup_in_minutes: 20, caller: "09876543210", call_id: "p1" });
assert.ok(ok.ok, JSON.stringify(ok)); assert.equal(ok.payment, "link_sent"); assert.equal(orders.length, 2); const o = orders[1];
assert.equal(o.status, "awaiting_payment", "reserved, not cooking, until paid"); assert.equal(o.source, "phone"); assert.equal(o.caller, "+919876543210"); assert.equal(o.wa, "whatsapp:+919876543210"); assert.equal(hooks.notified, 1, "kitchen is told only after payment");
assert.equal(sent.length, 2); assert.equal(sent[0].To, "whatsapp:+919876543210"); const m = sent[0].Body.match(/https:\/\/shop\.example\/pay\/(\S+)/); assert.ok(m, "the message carries the pay link"); assert.match(sent[1].MediaUrl, /\.png$/, "and the QR follows");
assert.deepEqual(verifyPayToken(m[1]), { shop: "default", order: o.id }); assert.equal(verifyPayToken(m[1] + "x"), null, "tampered token is refused");
const again = await call("/phone/book", { shop: "X", order_text: "two idli", pickup_in_minutes: 20, caller: "09876543210", call_id: "p1" });
assert.equal(again.order_number, o.number); assert.equal(orders.length, 2, "a retried call sends no second order"); assert.equal(sent.length, 2);
assert.equal(expireUnpaidPhone(Date.now() + 5 * 60e3).length, 0, "not yet"); assert.equal(expireUnpaidPhone(Date.now() + 20 * 60e3).length, 1, "unpaid phone orders expire");
assert.equal(o.status, "cancelled");
console.log("pay-first phone ok");
