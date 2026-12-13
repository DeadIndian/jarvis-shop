import http from "node:http";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import QRCode from "qrcode";
import { existsSync } from "node:fs";
import { extname } from "node:path";
import { stt, tts, ttsStream, sarvamEnabled } from "./src/sarvam.js";
import { wavDuration } from "./src/audio.js";
import { createQr, verifyPaid, isMock, isEmail, isRazorpay, payMode, checkoutInfo, payUrl } from "./src/pay.js";
import { startMailWatcher } from "./src/bankmail.js";
import { runIn, isMulti, cur } from "./src/tenant.js";
import { loadState, saveState, ready, settled } from "./src/store.js";
import { audit } from "./src/db.js";
import { can, has, permissionsOf } from "./src/rbac.js";
import { asActor } from "./src/actor.js";
import { handleAccounts, handleRecords } from "./src/account-routes.js";
import * as auth from "./src/auth.js";
import { sampleState } from "./src/demo.js";
import { verifyPayToken, selfToken, verifySelf, payToken, createShop, shopByCode, getShop, listShops, publicShop, pinOkFor, setQuickJoin, locked, failed, cleared, signupAllowed, DEMO, demoOn, ensureDemoShop } from "./src/tenants.js";
import { allowed, track, usageView } from "./src/usage.js";
import { persist, owesAtPickup, startDue, phoneLeadMs, holdForPickup, flush, expireUnpaidPhone, tenants, loadTenant, unloadTenant, flushAll, orders, menu, profiles, soldOut, isOut, priceCart, createOrder, markPaid, settle, markOrderReady, markLine, markUnavailable, allocateDish, parseKitchen, cancelOrder, deliver, pinOk, setSoldOut, setShop, setPayWhen, setLimits, getLimits, openSlots, addReview, pinLocked, setCatalog, findDish } from "./src/orders.js";
import { lineText, unitPrice } from "./src/units.js";
import { schedule, completeTask, transferTask, setOnline, freeChef, setKitchen, kitchenView, chefsView } from "./src/kitchen.js";
import { agentEnabled } from "./src/agent/ask.js";
import { kitchenAgent, ownerAgent } from "./src/agent/staff.js";
import { facts, suggestions, briefing, answerRules, renderSuggestion, noHear, LANG_NAMES } from "./src/insights.js";
import { ask, llmProvider } from "./src/llm.js";
import { parse, applyTurn, notices, changes, primary as parserName } from "./src/parser.js";
import { fmtClock } from "./src/telephony.js";
import { say, replyLang, answerIn } from "./src/phrases.js";
import { estimateCart, etaAll, etaView, queueSummary, trackView, forecast } from "./src/eta.js";
import { queue as planQueue } from "./src/plan.js";
import { attachVoice, handlePhoneTool } from "./src/voice.js";
import { draftOf, placedOrder, tap, converse, catchUp, isInterruption } from "./src/talk.js";
import { handleWhatsApp, notifyPaid, notifyReady, whatsappEnabled } from "./src/whatsapp.js";

const types = { ".json": "application/json", ".woff2": "font/woff2", ".ico": "image/x-icon", ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".mjs": "text/javascript", ".wasm": "application/wasm", ".onnx": "application/octet-stream", ".webmanifest": "application/manifest+json" };
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "Content-Type, Authorization", "Access-Control-Allow-Methods": "GET,POST,OPTIONS" };
const json = (res, code, obj) => { res.writeHead(code, { "Content-Type": "application/json", ...CORS }); res.end(JSON.stringify(obj)); };
const body = (req) => new Promise((ok, no) => { const c = []; let n = 0; req.on("data", (d) => { n += d.length; if (n > 8e6) { no(new Error("request too large")); req.destroy(); } else c.push(d); }); req.on("end", () => ok(Buffer.concat(c))); req.on("error", no); });
const speak = async (text, lang) => { if (!sarvamEnabled() || !allowed("tts")) return null; try { const a = await tts(text, replyLang(lang)); track("tts", text.length); return a; } catch (e) { console.warn(e.message); return null; } };
// Spoken replies the web counter plays while they are still being generated: it gets a one-off address for the audio.
const speeches = new Map();
const speechUrl = (text, lang) => {
  if (!sarvamEnabled() || !allowed("tts")) return null;
  track("tts", text.length);
  const id = randomUUID(); speeches.set(id, { text, lang: replyLang(lang) }); setTimeout(() => speeches.delete(id), 60000).unref();
  return "/api/speech/" + id;
};
async function sendSpeech(res, id) {
  const s = speeches.get(id); if (!s) return json(res, 404, { error: "expired" });
  try {
    const stream = await ttsStream(s.text, s.lang);
    res.writeHead(200, { "Content-Type": "audio/mpeg", "Cache-Control": "no-store", ...CORS });
    for await (const chunk of stream) { if (res.destroyed) return; res.write(chunk); }   // interrupted: stop fetching
    res.end();
  } catch (e) { console.warn(e.message); if (res.headersSent) res.destroy(); else json(res, 502, { error: "speech failed" }); }
}
// speech-to-text with the shop's daily quota and usage metering
const listen = async (b64) => { if (!sarvamEnabled()) { const e = new Error("Voice key not set. Please type or tap instead."); e.noKey = true; throw e; } const buf = Buffer.from(b64, "base64"); const seconds = wavDuration(buf); if (!seconds) { const e = new Error("Recording was too short or invalid. Hold the microphone button a little longer and try again."); e.invalidAudio = true; throw e; } if (!allowed("stt")) { const e = new Error("daily voice limit reached - please type or tap instead"); e.limited = true; throw e; } track("stt"); track("sttSec", Math.round(seconds)); return stt(buf); };
const KITCHEN_LANG = process.env.KITCHEN_LANG || "en-IN";
// live updates (SSE) are scoped to ONE shop: each shop state owns its own set of connected devices
const emitTo = (t, type, data = {}) => { const m = `data: ${JSON.stringify({ type, ...data })}\n\n`; for (const c of t.clients) c.write(m); };
const emit = (type, data = {}) => emitTo(cur(), type, data);
setInterval(() => { for (const t of tenants.values()) for (const c of t.clients) if (!c.sessionId) c.write(": ping\n\n"); else auth.sessionAlive(c.sessionId).then((ok) => (ok ? c.write(": ping\n\n") : c.end())).catch(() => {}); }, 20000).unref();   // a signed-out or disabled device stops getting updates
// Counter speaker announces "order N is ready" in the customer's language whenever an order completes (from any path).
const wire = (t) => { t.hooks.ready = (o) => notifyReady(o) || emitTo(t, "ready", { number: o.number, lang: o.lang, text: t.menu.payWhen === "after" || o.payLater ? say(o.lang).readyPay(o.number) : say(o.lang).ready(o.number) }); };
// Run the scheduler and speak each new task on that chef's own device (SSE event addressed by chefId).
const together = (items) => ({ ...items[0], qty: Math.round(items.reduce((s, i) => s + i.qty, 0) * 100) / 100, note: items.map((i) => i.note).filter(Boolean).join(", ") || undefined });   // one dish made for several orders at once
const taskText = (a) => { const t = a.whole ? say(a.lang).newOrder(a.number, a.items.map((i) => lineText(i, true)).join(", ")) : say(a.lang).task(lineText(together(a.items), true), a.numbers.join(", ")); return a.from ? say(a.lang).transfer(a.from, t) : t; };
function dispatch() { const out = schedule(); for (const a of out) emit("task", { chefId: a.chefId, number: a.number, lang: a.lang, text: taskText(a) }); emit("update"); return out; }
const menuView = () => ({ shop: menu.shop, items: menu.items.map((i) => ({ ...i, soldOut: isOut(i.id) })) });
const profileView = () => ({ id: menu.id, kindLabel: menu.kindLabel, fulfil: menu.fulfil, payWhen: menu.payWhen, table: !!menu.table, words: menu.words, shops: Object.values(profiles).map((p) => ({ id: p.id, label: p.label })) });
const slipText = (o) => say(KITCHEN_LANG).newOrder(o.number, o.lines.map((l) => lineText(l, true)).join(", "));
// a chef hands their task to another ("any" = whoever is free first); a busy one is told it is queued
function passTask(id, to) {
  const r = transferTask(id, to || "any"); if (r.error) return r;
  dispatch();
  if (r.target) { const t = chefsView().find((c) => c.id === r.target); const got = t.task?.number === r.number;   // idle target already got it (spoken by dispatch)
    if (!got) emit("task", { chefId: r.target, number: r.number, lang: t.lang, text: say(t.lang).queued(chefsView().find((c) => c.id === id).name, r.items.map((i) => lineText(i, true)).join(", ")) }); }
  return { to: r.targetName || "anyone free" };
}
const view = (o) => ({ id: o.id, number: o.number, lines: o.lines, total: o.total, status: o.status, paidAt: o.paidAt, startedAt: o.startedAt, lang: o.lang, table: o.table, method: o.method, source: o.source, payLater: o.payLater || undefined, pickupAt: o.pickupAt, startAt: o.startAt, slot: o.slot, caller: o.caller ? "XXXXXX" + String(o.caller).slice(-4) : undefined });

// handing an order over: the customer's pickup code must match. Without it, only the owner can hand over: from an owner device, or by typing the owner PIN.
// (the counter says "your pickup code is on the screen" and never speaks the code)
const codeError = async (o, b, role, req) => {
  if (b.override) {
    if (role === "owner") return null;
    const shop = isMulti() ? getShop(cur().id) : null, key = "ovr:" + (shop?.id || "") + ":" + clientIp(req);
    if (!shop || !b.ownerPin) return "Only the owner can hand over without the code. Ask for the owner PIN.";
    if (locked(key)) return "Too many wrong owner PINs. Try again in a few minutes.";
    if (!(await pinOkFor(shop, b.ownerPin))) { failed(key); return "Wrong owner PIN."; }
    cleared(key); return null;
  }
  if (pinOk(o.number, b.pin)) return null;
  return pinLocked(o.number) ? "Too many wrong codes. The owner must hand this order over." : "wrong pickup code";
};
// One customer turn: audio(wav b64) | text -> updated cart + spoken reply, for a client that keeps its own cart (the Android app).
async function customerTurn(res, { text: typed, audio, cart = [], lang: hint, picked, add: payload_add, stream, last }) {
  const t = {}; let text = typed || "", lang = answerIn(hint, "", hint, picked);
  if (audio) { const s = Date.now(); let r; try { r = await listen(audio); } catch (e) { if (!e.limited && !e.invalidAudio && !e.noKey) throw e; return json(res, 200, { heard: "", reply: e.invalidAudio ? say(lang).noAudio : e.message, lang, cart, ...pricedView(cart), audio: null, action: "none", limited: !!e.limited, timings: t }); } text = r.text; lang = answerIn(r.lang, r.text, lang, picked); t.stt = Date.now() - s; }
  const P = say(lang);
  const voice = async (msg) => { const s = Date.now(); const out = stream ? { audio: null, audioUrl: speechUrl(msg, lang) } : { audio: await speak(msg, lang) }; t.tts = Date.now() - s; if (audio) console.log(`turn: stt ${t.stt} ms, understand ${t.parse ?? 0} ms, speech ${stream ? "streamed" : t.tts + " ms"}`); return out; };
  const reply = async (msg, extra = {}) => json(res, 200, { heard: text, reply: msg, lang, cart, ...pricedView(cart), ...(await voice(msg)), timings: t, ...extra });
  if (!text && !payload_add) return reply(P.unknown);
  const p = payload_add ? { ops: [{ action: "add", id: payload_add.id, qty: payload_add.qty, note: "" }], clear: false, checkout: false, notSold: [], priceAsked: [], recap: false, chat: "", via: "tap", ms: 0 } : await parse(text, [...cart].sort((a, b) => (a.id === last) - (b.id === last)), lang); t.parse = p.ms;
  Object.assign(t, { via: p.via });
  const result = applyTurn(cart, p), next = result.cart, pv = pricedView(next), extra = notices(P, p, result), withExtra = (msg) => [extra, msg].filter(Boolean).join(" ");
  const answer = async (msg, action, extra = {}) => json(res, 200, { heard: text, reply: msg, lang, cart: next, ...pv, action, ...extra, ...(payload_add && action === "none" ? { audio: null } : await voice(msg)), timings: t });   // taps are silent and instant
  if (p.checkout) return pv.lines.length ? answer(withExtra(menu.payWhen === "after" ? P.sent(pv.total) : P.pay(pv.total)), "checkout") : reply(withExtra(P.empty));
  if (p.clear && !next.length) return answer(withExtra(P.cleared), "clear");
  // say what changed, not the whole order; read it all back only when asked
  const said = changes(P, cart, next), recap = p.recap ? (pv.lines.length ? P.recap(P.list(pv.lines.map((l) => lineText(l, true))), pv.total) : P.empty) : "";
  const brief = [extra, said, recap].filter(Boolean).join(" ");                 // what must be heard, without the closing question
  const ask = said && !recap && (next.length ? (cart.length ? P.more[Math.floor(Math.random() * P.more.length)] : `${P.fix} ${P.more[0]}`) : P.empty);
  const msg = [brief, ask].filter(Boolean).join(" ");
  if (!result.changed) return reply(msg || p.chat || P.unknown);
  return answer(msg, "none", { brief });
}
// The live conversation, on the counter and on the customer's own phone: the draft order is kept here (src/talk.js), and
// `place` turns it into one kitchen ticket after the customer's final yes.
const draftView = (d) => ({ cart: d.cart, rev: d.rev, ...pricedView(d.cart) });
const spoken = async (msg, lang, stream) => (!msg ? { audio: null } : stream ? { audio: null, audioUrl: speechUrl(msg, lang) } : { audio: await speak(msg, lang) });
// what the counter shows for an order just sent: the pickup code, or in a pay-first shop the payment QR
const counterPlaced = async (o) => (o.status === "awaiting_payment" ? { order: view(o), qr: await createQr(o), payUrl: isRazorpay() ? payUrl(o) : undefined, estimate: estimateCart(o.lines) } : { order: view(o), pin: o.pin });
// Staff agents answer like the customer's: in the language spoken, kept through short words ("ok", "done"). `usual` is used
// until they have spoken; typed text keeps the screen's language.
function staffLang(key, heard, text, usual) {
  const kept = (cur().staffLang ||= new Map()), lang = heard ? answerIn(heard, text, kept.get(key) || usual) : replyLang(usual);
  kept.set(key, lang); return lang;
}
async function liveTurn(res, d, b, place, details = counterPlaced) {
  const t = {}; let text = String(b.text || "").slice(0, 300), lang = answerIn(b.lang, "", b.lang, b.picked);
  if (b.audio) {
    const s = Date.now(); let r;
    try { r = await listen(b.audio); } catch (e) { if (!e.limited && !e.invalidAudio && !e.noKey) throw e; return json(res, 200, { heard: "", reply: e.invalidAudio ? "" : e.message, lang, ...draftView(d), audio: null, action: "none", ask: 0, limited: !e.invalidAudio, timings: t }); }
    text = r.text; lang = answerIn(r.lang, r.text, lang, b.picked); t.stt = Date.now() - s;
    if (!text || (b.over && !isInterruption(text, d))) return json(res, 200, { heard: "", reply: "", lang, ...draftView(d), audio: null, action: "none", ask: 0, lost: !!b.over, timings: t });   // noise, or the app hearing itself
  }
  let r = await converse(d, text, { lang, heard: Number(b.heard) || 0, missed: !!b.missed }), order = null, placed = null;
  if (r.action === "ignored") return json(res, 200, { heard: "", reply: "", lang, ...draftView(d), audio: null, action: "none", ask: 0, lost: true, timings: t });   // other people talking
  if (r.action === "place" || placedOrder(d)) {
    const out = placedOrder(d) ? { order: placedOrder(d) } : place(d, lang);      // nothing is awaited between the check and the order, so two "yes" cannot both get here
    if (out.order) { order = out.order; const P = say(lang); r = { reply: owesAtPickup(order) ? P.booked(order.number) : order.status !== "awaiting_payment" ? P.paid(order.number, "screen") : order.source === "self" ? P.payNow(order.total) : P.pay(order.total), action: "placed", ask: 0 };
      try { placed = await details(order); } catch (e) { console.warn(`[pay] ${e.message}`); cancelOrder(order.id); r = { reply: P.payFailed, action: "none", ask: 0 }; }   // no payment page, no order: they can say yes again
    } else r = { reply: out.error, action: "none", ask: 0 };
  }
  t.parse = r.ms || 0; const s = Date.now(), voice = await spoken(r.reply, lang, b.stream); t.tts = Date.now() - s;
  if (b.audio) console.log(`turn: stt ${t.stt} ms, understand ${t.parse} ms, speech ${b.stream ? "streamed" : t.tts + " ms"}`);
  return json(res, 200, { heard: text, reply: r.reply, lang, ...draftView(d), action: r.action, ask: r.ask, ...(placed ? { placed } : {}), ...voice, timings: t });
}
async function liveCatchUp(res, d, b) {
  if (placedOrder(d)) return json(res, 200, { text: "", reply: "", ask: 0, ...draftView(d) });
  const lang = answerIn(b.lang, "", b.lang, b.picked), r = catchUp(d, lang, !!b.missed);
  return json(res, 200, { reply: r.reply, ask: r.ask, lang, ...draftView(d), ...(await spoken(r.reply, lang, b.stream)) });
}
/** One order from a confirmed draft. The shop's own switch decides, as for a tapped order: pay on collection = the kitchen gets its
 *  ticket now; pay first = the order waits for the payment, and the ticket follows it. */
function sendDraft(d, lang, table = "", extra = {}) {
  let o; try { o = createOrder(d.cart, replyLang(lang), table, extra); } catch (e) { const out = d.cart.filter((c) => isOut(c.id)).map((c) => menu.items.find((i) => i.id === c.id)?.name); return { error: out.length ? say(lang).soldout(out.join(", ")) : e.message }; }
  d.order = o.id; persist();
  return { order: o };
}
const counterDraft = (id) => (/^[\w-]{8,40}$/.test(String(id || "")) ? draftOf("c:" + id) : null);
async function app(req, res, url, role, who) {
  try {
    const kit = { json, body, who, flush, emit };
    if (who && (await handleAccounts(req, res, url, kit))) return;
    if (await handleRecords(req, res, url, kit)) return;
    if (url.pathname === "/api/config") return json(res, 200, { menu: menuView(), profile: profileView(), sarvam: sarvamEnabled(), mock: isMock(), payMode: payMode(), parser: parserName() });

    // One customer turn: audio(wav b64) | text -> updated cart + spoken reply
    if (req.method === "POST" && url.pathname === "/api/turn") {
      const b = JSON.parse((await body(req)).toString()), d = counterDraft(b.draft); if (!d) return await customerTurn(res, b);   // no draft: the Android app, which keeps its own cart
      return await liveTurn(res, d, b, (x, lang) => { const r = sendDraft(x, lang, b.table); if (r.order?.status === "cooking") { dispatch(); emit("order", { order: view(r.order), text: slipText(r.order) }); } return r; });
    }
    if (req.method === "POST" && url.pathname === "/api/cart") { const b = JSON.parse((await body(req)).toString()), d = counterDraft(b.draft); if (!d) return json(res, 400, { error: "no draft order" }); tap(d, b); return json(res, 200, draftView(d)); }

    if (req.method === "POST" && url.pathname === "/api/checkout") {
      const { cart, lang, table, draft } = JSON.parse((await body(req)).toString()), d = counterDraft(draft);
      let o = d && placedOrder(d); const again = !!o;                                   // already sent: show that order, never make a second one
      if (!o) { try { o = createOrder(d ? d.cart : cart, replyLang(lang), table); } catch (e) { return json(res, 409, { error: e.message }); } if (d) { d.order = o.id; persist(); } }
      if (menu.payWhen === "after" || o.payLater) { if (!again) { dispatch(); emit("order", { order: view(o), text: slipText(o) }); } return json(res, 200, { order: view(o), qr: null, payLater: true, pin: o.pin, estimate: etaAll()[o.id] || null }); }   // slip goes straight to the team; billed when packed
      { const qr = await createQr(o); return json(res, 200, { order: view(o), qr, payUrl: isRazorpay() ? payUrl(o) : undefined, estimate: estimateCart(o.lines) }); }
    }

    let m;
    if (req.method === "GET" && (m = url.pathname.match(/^\/api\/order\/(ORD\d+)$/))) {
      const o = orders.find((x) => x.id === m[1]); if (!o) return json(res, 404, { error: "no such order" });
      let announce = null;
      if (o.status === "awaiting_payment" && (await verifyPaid(o))) { markPaid(o); dispatch(); emit("order", { order: view(o), text: slipText(o) }); const msg = say(o.lang).paid(o.number, menu.payWhen === "after" ? null : "screen"); announce = { text: msg, audio: await speak(msg, o.lang) }; }
      else if (o.status === "ready" && !o.paidAt && (menu.payWhen === "after" || o.payLater) && (await verifyPaid(o))) { settle(o, "upi"); emit("update"); const msg = say(o.lang).paid(o.number); announce = { text: msg, audio: await speak(msg, o.lang) }; }
      return json(res, 200, { order: view(o), announce, pin: o.paidAt && menu.payWhen !== "after" && !o.payLater ? o.pin : null });
    }
    if (req.method === "POST" && (m = url.pathname.match(/^\/api\/order\/(ORD\d+)\/mock-pay$/))) {
      if (!isMock()) return json(res, 403, { error: "mock pay disabled" });
      const o = orders.find((x) => x.id === m[1]); if (o) o.mockPaid = true; return json(res, 200, { ok: !!o });
    }

    // pay-after shops: bill a finished order at the counter (UPI QR for the final amount, or cash)
    if (req.method === "POST" && (m = url.pathname.match(/^\/api\/order\/(ORD\d+)\/(bill|cash)$/))) {
      const o = orders.find((x) => x.id === m[1]); if (!o) return json(res, 404, { error: "no such order" });
      const bb = JSON.parse((await body(req)).toString() || "{}");
      { const e = await codeError(o, bb, role, req); if (e) return json(res, 403, { error: e }); }          // the customer shows their code before paying and collecting
      if ((menu.payWhen !== "after" && !o.payLater) || o.status !== "ready" || o.paidAt) return json(res, 409, { error: "order is not waiting for payment" });
      if (m[2] === "cash") { settle(o, "cash"); emit("update"); return json(res, 200, { order: view(o) }); }
      { const qr = await createQr(o); return json(res, 200, { order: view(o), qr, payUrl: isRazorpay() ? payUrl(o) : undefined }); }
    }
    if (req.method === "POST" && url.pathname === "/api/line/unavailable") {
      const { number, lineId } = JSON.parse((await body(req)).toString()); const r = markUnavailable(number, lineId); if (r.error) return json(res, 409, r);
      dispatch(); return json(res, 200, { ok: true, total: r.order.total, completed: r.completed });
    }
    // owner: switch shop type, edit the catalog (price, unit, stock, voice aliases)
    if (req.method === "POST" && url.pathname === "/api/shop/limits") { const b = JSON.parse((await body(req)).toString() || "{}"); const r = setLimits({ orderMin: Number(b.orderMin), payMin: Number(b.payMin), extMin: b.extMin == null ? null : Number(b.extMin), maxWaitMin: b.maxWaitMin == null ? null : Number(b.maxWaitMin), workers: b.workers == null ? null : Number(b.workers), queue: b.queue, capMin: b.capMin == null ? null : Number(b.capMin), slotMin: b.slotMin == null ? null : Number(b.slotMin), slotCap: b.slotCap == null ? null : Number(b.slotCap) }); return json(res, r.error ? 409 : 200, r); }
    if (req.method === "POST" && url.pathname === "/api/shop/pay-when") { const r = setPayWhen(JSON.parse((await body(req)).toString()).payWhen); if (r.error) return json(res, 409, r); dispatch(); emit("menu"); return json(res, 200, { profile: profileView(), menu: menuView() }); }
    if (req.method === "POST" && url.pathname === "/api/shop") { const r = setShop(JSON.parse((await body(req)).toString()).profile); if (r.error) return json(res, 409, r); dispatch(); emit("menu"); return json(res, 200, { profile: profileView(), menu: menuView() }); }
    if (req.method === "POST" && url.pathname === "/api/catalog") { const r = setCatalog(JSON.parse((await body(req)).toString()).items); if (r.error) return json(res, 400, r); emit("menu"); return json(res, 200, { menu: menuView() }); }

    if (req.method === "GET" && url.pathname === "/api/kitchen") {                            // late orders first, then in the order they should be made, then the finished ones
      const map = etaAll(), rows = [...planQueue(), ...orders.filter((o) => o.status === "ready").sort((a, b) => a.readyAt - b.readyAt)].map((o) => ({ ...view(o), ...etaView(o, map) }));
      return json(res, 200, { orders: rows.sort((a, b) => b.late - a.late), queue: queueSummary(), upcoming: orders.filter((o) => o.status === "scheduled").sort((a, b) => a.pickupAt - b.pickupAt).map(view), ...kitchenView() });
    }

    // Chef marks things ready: tap (number [+ lineId]) or voice ("order 104 ready", "dosa ready", "5 dosa ready").
    // Dishes are allocated FIFO to the oldest PAID orders; an order is announced (in its customer's language) once ALL its items are done.
    if (req.method === "POST" && url.pathname === "/api/ready") {
      const { audio, text: typed, dish, number, lineId, qty } = JSON.parse((await body(req)).toString());
      let heard = typed || "", results = [];
      if (number && lineId) { const r = markLine(number, lineId, qty); if (r) results.push(r); }
      else if (number) { const r = markOrderReady(number); if (r) results.push(r); }
      else {
        if (audio) heard = (await listen(audio)).text;
        const k = parseKitchen(heard); if (dish) k.dishes.push({ id: dish, qty: null });
        if (k.numbers.length) k.numbers.forEach((n) => { const r = markOrderReady(n); if (r) results.push(r); });
        else k.dishes.forEach((d) => results.push(...allocateDish(d.id, d.qty)));
      }
      if (!results.length) return json(res, 200, { heard, results: [], announcements: [] });
      dispatch();
      const announcements = results.filter((x) => x.completed).map((r) => ({ number: r.order.number, lang: r.order.lang, text: say(r.order.lang).ready(r.order.number) }));
      return json(res, 200, { heard, results: results.map((r) => ({ number: r.order.number, status: r.order.status, completed: r.completed })), announcements });
    }
    if (req.method === "POST" && (m = url.pathname.match(/^\/api\/order\/(ORD\d+)\/cancel$/))) {
      const o = orders.find((x) => x.id === m[1]); if (!o) return json(res, 404, { error: "no such order" });
      if (o.status === "awaiting_payment" && (await verifyPaid(o))) { markPaid(o); dispatch(); emit("order", { order: view(o), text: slipText(o) }); return json(res, 409, { error: "already paid", order: view(o) }); }
      const ok = !!cancelOrder(o.id); if (ok) dispatch(); return json(res, ok ? 200 : 409, { ok: o.status === "cancelled", status: o.status });
    }
    if (req.method === "POST" && url.pathname === "/api/deliver") { const b = JSON.parse((await body(req)).toString()), number = Number(b.number), o = orders.find((x) => x.number === number); if (!o) return json(res, 404, { error: "no such order" }); { const e = await codeError(o, b, role, req); if (e) return json(res, 403, { error: e }); } const ok = !!deliver(number); if (ok) dispatch(); return json(res, 200, { delivered: ok }); }

    if (url.pathname === "/api/events") { res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive", ...CORS }); res.write("retry: 2000\n\n"); const t = cur(); res.sessionId = who?.id; t.clients.add(res); req.on("close", () => t.clients.delete(res)); return; }
    if (req.method === "POST" && url.pathname === "/api/soldout") { const { id, soldOut: v } = JSON.parse((await body(req)).toString()); const ok = setSoldOut(id, !!v); if (ok) emit("menu"); return json(res, ok ? 200 : 400, { ok }); }
    // what changed by tapping, said aloud like a spoken change
    if (req.method === "POST" && url.pathname === "/api/confirm") { const b = JSON.parse((await body(req)).toString()), d = counterDraft(b.draft); if (d) return await liveCatchUp(res, d, b);
      const { before = [], cart = [], lang = "en-IN", welcome } = b; const text = welcome ? say(lang).hi(menu.shop) : changes(say(lang), before, cart); return json(res, 200, { text, audio: text ? await speak(text, lang) : null }); }
    if (req.method === "POST" && url.pathname === "/api/tts") { const { text, lang } = JSON.parse((await body(req)).toString()); return json(res, 200, { audio: await speak(String(text || "").slice(0, 300), lang || KITCHEN_LANG) }); }

    // the kitchen's agent: talk to it, and it marks things ready, passes work on and marks dishes sold out
    if (req.method === "POST" && url.pathname === "/api/kitchen/agent") {
      const b = JSON.parse((await body(req)).toString()); let text = String(b.text || "").slice(0, 300);
      const me = chefsView().find((c) => c.id === b.chef), chefId = me?.id || "";
      let heard = null;
      if (b.audio) { try { const s = await listen(b.audio); text = s.text; heard = s.lang; } catch (e) { if (!e.limited && !e.invalidAudio && !e.noKey) throw e; return json(res, 200, { heard: "", reply: e.invalidAudio ? "" : e.message }); } }
      if (!text) return json(res, 200, { heard: "", reply: "" });
      const lang = staffLang("kitchen:" + (who?.id || "") + ":" + chefId, heard, text, me?.lang || KITCHEN_LANG); let r = null;
      if (agentEnabled()) try { r = await kitchenAgent(text, { lang, chefId, pass: (to) => passTask(chefId, to) }); } catch (e) { console.warn(`kitchen agent unavailable (${e.message})`); }
      if (!r) {                                                                    // no model: the plain phrases still work
        const k = parseKitchen(text), results = [];
        if (k.numbers.length) k.numbers.forEach((n) => { const x = markOrderReady(n); if (x) results.push(x); });
        else if (k.dishes.length) k.dishes.forEach((d) => results.push(...allocateDish(d.id, d.qty)));
        else if (chefId && /\b(done|finish(ed)?|ready|complete(d)?|over)\b/i.test(text)) { const x = completeTask(chefId); if (x) results.push(x); }
        r = { reply: results.length ? "Done." : "Say “done”, or an order number or dish and “ready”.", changed: !!results.length };
      }
      if (r.ignored) return json(res, 200, { heard: "", reply: "" });
      if (r.menu) emit("menu");
      if (r.changed) { dispatch(); emit("update"); if (who) audit(who.shop, who, "kitchen.voice_action", text.slice(0, 80)); }
      return json(res, 200, { heard: text, reply: r.reply, lang, audio: await speak(r.reply, lang) });
    }

    // ---- kitchen setup + chef devices
    if (url.pathname === "/api/kitchen/config") { if (req.method === "POST") { const v = setKitchen(JSON.parse((await body(req)).toString())); dispatch(); return json(res, 200, v); } return json(res, 200, kitchenView()); }
    if (req.method === "POST" && (m = url.pathname.match(/^\/api\/chefs\/([\w-]+)\/(online|complete|free|transfer)$/))) {
      const [, id, act] = m; const b = JSON.parse((await body(req)).toString() || "{}");
      if (act === "online") { if (!setOnline(id, b.online !== false)) return json(res, 404, { error: "no such chef" }); dispatch(); return json(res, 200, { chefs: chefsView() }); }
      if (act === "free") { if (!freeChef(id)) return json(res, 404, { error: "no such chef" }); dispatch(); return json(res, 200, { chefs: chefsView() }); }
      if (act === "transfer") {
        const r = passTask(id, b.to); if (r.error) return json(res, 409, r);
        return json(res, 200, { ok: true, to: r.to, chefs: chefsView() });
      }
      let heard = b.text || ""; if (b.audio) heard = (await listen(b.audio)).text;   // chef can say "done"
      if ((b.audio || b.text != null) && !/\b(done|finish(ed)?|ready|complete(d)?|over)\b/i.test(heard)) return json(res, 200, { heard, completed: false, reason: "not a done phrase" });
      const r = completeTask(id); if (!r) return json(res, 200, { heard, completed: false, reason: "no active task" });
      dispatch(); return json(res, 200, { heard, completed: true, order: view(r.order), orderReady: r.completed });
    }

    // ---- owner copilot: insights, spoken briefing, voice/text Q&A grounded in real order data
    const OL = ["en-IN", "hi-IN", "te-IN"];
    if (url.pathname === "/api/insights") { const f = facts(); return json(res, 200, { facts: f, suggestions: suggestions(f), forecast: forecast() }); }
    if (url.pathname === "/api/briefing") {
      const lang = OL.includes(url.searchParams.get("lang")) ? url.searchParams.get("lang") : "en-IN"; const f0 = facts(), b = briefing(f0, lang);
      return json(res, 200, { ...b, tips: suggestions(f0).map((x) => renderSuggestion(x, lang)), lang, audio: url.searchParams.get("audio") === "1" ? await speak(b.text, lang) : null });
    }
    if (req.method === "POST" && url.pathname === "/api/copilot") {
      const { audio, text: typed, lang: sel } = JSON.parse((await body(req)).toString()); const t = {};
      let q = typed || "", lang = OL.includes(sel) ? sel : "en-IN", heardIn = null;
      if (audio) { const s0 = Date.now(); let r = { text: "", lang: null }; try { r = await listen(audio); } catch (e) { if (!e.invalidAudio) throw e; } q = r.text; heardIn = r.lang; if (OL.includes(r.lang)) lang = r.lang; t.stt = Date.now() - s0; }   // answer in the language the owner spoke
      if (q.trim() && agentEnabled()) try {
        const spoken = staffLang("owner:" + (who?.id || ""), heardIn, q, OL.includes(sel) ? sel : "en-IN");
        const s1 = Date.now(), r = await ownerAgent(q.slice(0, 300), { lang: spoken, who: who?.id || "owner", facts: facts(), may: { edit: !who || has(who.role, "menu:edit") } }); t.llm = Date.now() - s1;
        if (r.ignored) return json(res, 200, { heard: "", answer: "", lang: spoken, source: "agent", audio: null, timings: t });
        if (r.menu) emit("menu");
        if (r.changed) { dispatch(); emit("update"); if (who) audit(who.shop, who, "menu.changed", q.slice(0, 80)); }
        const s2 = Date.now(), a = await speak(r.reply, spoken); t.tts = Date.now() - s2;
        return json(res, 200, { heard: q, answer: r.reply, lang: spoken, source: "agent", audio: a, timings: t });
      } catch (e) { console.warn(`owner agent unavailable (${e.message})`); }
      const f = facts(); const open = /should|suggest|advice|offer|why|idea|improve|चाहिए|सलाह|ऑफर|क्यों|ఆఫర్|ఎందుకు|సలహా|కొనాలి|చేయాలి/i.test(q) || q.trim().split(/\s+/).length > 7;   // open-ended: let the model reason, fixed rules only for plain fact questions
      let answer = q.trim() && !open ? answerRules(q, f, lang) : null, source = "rules";
      if (!q.trim()) answer = noHear(lang);
      else if (answer == null && llmProvider()) {
        const s1 = Date.now();
        try {
          const { hourly, ...week } = f.week; const compact = { today: f.today, yesterday: f.yesterday, last7days: { ...week, busiestHourFrom24: f.week.peakHour }, tomorrowPrepSuggestion: f.tomorrow, slowestHour: f.waitPeak, soldOut: f.soldOut, ordersBeingCookedNow: f.cooking, stockLeft: f.stock };
          answer = await ask(`You are Chitragupta, the trusted business partner of the owner of "${f.shop}", a small ${f.kind || "shop"} in India. Answer the owner's question using ONLY the FACTS below (amounts are in rupees; hours use a 24-hour clock). Speak like a helpful friend: 1-3 short sentences, plain words, no markdown, no lists, no emojis. Never invent numbers. If the FACTS do not contain the answer, say you do not have that information yet. You may add one practical suggestion that follows from the FACTS. Reply in ${LANG_NAMES[lang]}.\nFACTS: ${JSON.stringify(compact)}`, q);
          if (answer) source = "llm";
        } catch (e) { console.warn("copilot LLM failed:", e.message); answer = null; }
        t.llm = Date.now() - s1;
      }
      if (!answer && q.trim()) answer = answerRules(q, f, lang);   // model unavailable: best fixed answer
      if (!answer) answer = briefing(f, lang).text;                // nothing matched and no model: give the briefing instead of silence
      const s2 = Date.now(); const a = await speak(answer, lang); t.tts = Date.now() - s2;
      return json(res, 200, { heard: q, answer, lang, source, audio: a, timings: t });
    }

    // Owner's daily summary (numbers from the order log; text now, LLM-written + multilingual next)
    if (url.pathname === "/api/summary") {
      const paid = orders.filter((o) => o.paidAt); const rev = paid.reduce((s, o) => s + o.total, 0);
      const tally = {}; paid.forEach((o) => o.lines.forEach((l) => (tally[l.name] = (tally[l.name] || 0) + l.qty)));
      const top = Object.entries(tally).sort((a, b) => b[1] - a[1]).slice(0, 3);
      const waits = paid.filter((o) => o.deliveredAt).map((o) => (o.deliveredAt - o.paidAt) / 60000);
      const hours = {}; paid.forEach((o) => { const h = new Date(o.paidAt).getHours(); hours[h] = (hours[h] || 0) + 1; });
      const peak = Object.entries(hours).sort((a, b) => b[1] - a[1])[0];
      const text = paid.length ? `Today you served ${paid.length} orders and earned ${rev} rupees. Top items: ${top.map(([n, q]) => `${n} (${q})`).join(", ")}.${waits.length ? ` Average wait after payment was ${(waits.reduce((a, b) => a + b, 0) / waits.length).toFixed(1)} minutes.` : ""}${peak ? ` Busiest hour: ${peak[0]}:00.` : ""}` : "No paid orders yet today.";
      return json(res, 200, { text, stats: { orders: paid.length, revenue: rev, top, peakHour: peak?.[0] ?? null }, audio: await speak(text, "en-IN") });
    }

    // owner: this shop's code (to pair more devices), plan limits and today's usage
    if (url.pathname === "/api/shop-info") { const meta = isMulti() ? getShop(cur().id) : null, selfPath = isMulti() ? (meta?.code ? `/order/${meta.code}` : null) : "/order/-";
      // the customer's order page as a QR, at the address this owner is using
      const origin = url.searchParams.get("origin") || "", selfQr = selfPath && /^https?:\/\/[^\s\/?#]{1,200}$/.test(origin) ? await QRCode.toDataURL(origin + selfPath, { width: 800, margin: 2 }) : null;
      return json(res, 200, { selfQr, name: menu.shop, code: meta?.code || null, multi: isMulti(), limits: getLimits(), selfPath, phone: phoneInfo(meta?.code), usage: usageView(cur()) }); }
    return json(res, 404, { error: "not found" });
  } catch (e) {
    if (e.invalidAudio) return json(res, 400, { error: e.message });
    if (e.limited) return json(res, 429, { error: e.message });
    if (e.noKey) return json(res, 503, { error: e.message });
    if (e instanceof SyntaxError) return json(res, 400, { error: "bad request" });
    console.error(e); json(res, 500, { error: e.message });
  }
}

// The React app (web/) is built into web/dist: `npm run build:web`, or automatically by the Docker image.
const WEB = new URL("./web/dist/", import.meta.url);
const hasBuild = existsSync(new URL("index.html", WEB));
if (!hasBuild) console.warn("web/dist is missing: run `npm run build:web` (or `npm run dev:web` for the dev server on :5173). The API still works.");
async function serveStatic(res, pathname) {
  if (pathname.includes("..")) return json(res, 400, {});
  if (!hasBuild) return json(res, 404, { error: "web app not built: run npm run build:web" });
  const send = (file, buf) => { res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Cache-Control": file.startsWith("/assets/") ? "public, max-age=31536000, immutable" : file.startsWith("/vad/") ? "public, max-age=86400" : "no-cache" }); res.end(buf); };
  const path = pathname === "/" ? "/index.html" : pathname;
  try { return send(path, await readFile(new URL("." + path, WEB))); }
  catch (e) {
    if (e.code !== "ENOENT" && e.code !== "EISDIR") throw e;
    if ((extname(pathname) === "" || pathname.startsWith("/review/") || pathname.startsWith("/track/")) && !pathname.startsWith("/api/")) return send("/index.html", await readFile(new URL("index.html", WEB)));   // client-side routes: /counter, /kitchen, /owner, /admin
    return json(res, 404, { error: "not found" });
  }
}

// ---- gateway: static files, signup/join (multi-shop mode), then authenticate -> pick the shop -> run the app inside that shop's context
// The visitor's own address, for per-customer limits. Behind a Cloudflare tunnel every request arrives from this machine, and
// Cloudflare names the real visitor in a header; it is believed only from the machine itself, so others cannot forge it.
const LOCAL = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const clientIp = (req) => (LOCAL.has(req.socket.remoteAddress) && req.headers["cf-connecting-ip"]) || (process.env.TRUST_PROXY ? String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() : "") || req.socket.remoteAddress || "?";
const summary = (id) => { const t = tenants.get(id), st = t || loadState(id) || {}, d0 = new Date().setHours(0, 0, 0, 0), list = (t ? t.orders : st.orders) || [], today = list.filter((o) => (o.paidAt || o.createdAt) >= d0 && o.status !== "cancelled");
  return { ordersToday: today.length, revenueToday: today.filter((o) => o.paidAt).reduce((s, o) => s + o.total, 0), ordersTotal: list.length, usage: (t ? t.usage : st.usage) || {}, loaded: !!t }; };
// ---- pay link (sent on WhatsApp): no login, the signed token names the shop and the order. PAYMENT_MODE=mock shows a simulated checkout; email shows the UPI QR and waits for the bank's credit mail.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const payPage = (res, code, inner) => { res.writeHead(code, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pay for your order</title><style>
:root{color-scheme:light dark}body{margin:0;font:18px system-ui,sans-serif;background:#f3f6fb;color:#0b1b3a;display:flex;justify-content:center;padding:18px}@media(prefers-color-scheme:dark){body{background:#0b1220;color:#e8eefc}.card{background:#141c2e!important}}
.card{background:#fff;border-radius:20px;padding:22px;max-width:420px;width:100%;box-shadow:0 6px 24px #0002}h1{font-size:22px;margin:0 0 4px}.mut{opacity:.7;font-size:15px}.row{display:flex;justify-content:space-between;margin:8px 0}.tot{font-size:30px;font-weight:800;margin:14px 0}
button{width:100%;font:inherit;font-weight:700;border:0;border-radius:14px;padding:16px;background:#00baf2;color:#012b72;margin-top:10px;cursor:pointer}button[disabled]{opacity:.6}.ok{color:#16a34a;font-size:48px;text-align:center}.demo{background:#fff7e0;color:#7a5b00;border-radius:10px;padding:8px 10px;font-size:14px;margin-top:14px}</style></head><body><div class="card">${inner}</div></body></html>`); };
async function payRoute(req, res, p) {
  const m = p.match(/^\/pay\/([^/]+)(\/confirm)?$/), tok = m && verifyPayToken(m[1]);
  if (!tok) return payPage(res, 404, "<h1>Link not valid</h1><p class='mut'>This payment link is not valid. Ask the shop for a new one.</p>");
  let t; if (isMulti()) { const meta = getShop(tok.shop); if (!meta) return payPage(res, 404, "<h1>Shop not found</h1>"); t = loadTenant(meta.id, { name: meta.name, profile: meta.profile, plan: meta.plan }); } else t = loadTenant("default");
  if (!t.hooks.ready) wire(t);
  return await runIn(t, async () => {
    const o = orders.find((x) => x.id === tok.order); if (!o) return payPage(res, 404, "<h1>Order not found</h1>");
    const items = o.lines.map((l) => `<div class="row"><span>${esc(lineText(l, true))}</span><span>₹${l.amount}</span></div>`).join(""), when = o.pickupAt ? fmtClock(o.pickupAt) : "";
    const done = `<div class="ok">✔</div><h1 style="text-align:center">Payment received</h1><p style="text-align:center">Order <b>#${o.number}</b>${when ? ` · pickup <b>${esc(when)}</b>` : ""}</p><p class="mut" style="text-align:center">Show this code at ${esc(menu.shop)}: <b style="font-size:26px;letter-spacing:4px">${esc(o.pin)}</b></p><p style="text-align:center"><a href="/track/${esc(m[1])}" style="color:#012b72;font-weight:700">Track your order</a></p><p style="text-align:center"><a href="/review/${esc(m[1])}" style="color:#012b72;font-weight:700">Rate your order (optional, once you have collected it)</a></p>`;
    const due = o.status === "awaiting_payment" || (o.status === "ready" && !o.paidAt && owesAtPickup(o));
    if (m[2]) {                                                                            // POST /pay/<token>/confirm
      if (req.method !== "POST") return json(res, 405, { error: "use POST" });
      if (!due) return json(res, 200, { ok: o.status !== "cancelled", status: o.status, number: o.number });
      if (isMock()) o.mockPaid = true;                                                     // demo checkout: the button is the payment
      let paidOk = false; try { paidOk = await verifyPaid(o); } catch (e) { console.log(`[pay] ${e.message}`); return json(res, 502, { ok: false, error: "Could not check the payment just now. Try again in a moment." }); }
      if (!paidOk) return json(res, 402, { ok: false, error: isMock() ? "payment not confirmed" : "Payment not received yet. It can take a minute after you pay." });
      await paid(t, o);
      return json(res, 200, { ok: true, status: o.status, number: o.number, pin: o.pin });
    }
    if (o.status === "cancelled") return payPage(res, 410, "<h1>Link expired</h1><p class='mut'>This order was not paid in time and was cancelled. Please call the shop again.</p>");
    if (!due) return o.paidAt ? payPage(res, 200, done) : payPage(res, 200, `<h1>${esc(menu.shop)}</h1><p class="mut">Order #${o.number} is not paid yet. Please pay at the counter when it is ready.</p>`);
    const email = isEmail(), card = isRazorpay(), qr = email ? await createQr(o) : "";       // email mode: the UPI QR for this order, paid when the bank's credit mail arrives
    let info; if (card) { try { info = await checkoutInfo(o); } catch (e) { console.log(`[razorpay] ${e.message}`); return payPage(res, 502, "<h1>Payment is not available</h1><p class='mut'>The shop could not start the payment. Please try again in a minute.</p>"); } }
    const confirmJs = `const msg=document.getElementById("msg"),done=${JSON.stringify(done)};async function confirmPay(btn){msg.textContent="Confirming…";try{const r=await fetch(location.pathname+"/confirm",{method:"POST"});const j=await r.json();if(j.ok){document.querySelector(".card").innerHTML=done}else{msg.textContent=j.error||"Payment failed";if(btn)btn.disabled=false}}catch(e){msg.textContent="Network problem, try again";if(btn)btn.disabled=false}}`;
    const action = email ? `<img src="${qr}" alt="UPI QR" style="width:100%;border-radius:12px;background:#fff"><p class="mut" id="msg">Scan with any UPI app. This page updates when your payment arrives.</p>`
      : card ? `<button id="pay">Pay ₹${o.total}</button><p class="mut" id="msg"></p>${info.test ? `<div class="demo">Test mode: Razorpay simulates the payment. No money is charged.</div>` : ""}<script src="https://checkout.razorpay.com/v1/checkout.js"></script>`
      : `<button id="pay">Pay ₹${o.total}</button><p class="mut" id="msg"></p><div class="demo">Demo checkout: this simulates a payment. No money is charged.</div>`;
    const script = card ? `<script>${confirmJs}const pb=document.getElementById("pay");pb.onclick=function(){pb.disabled=true;msg.textContent="";const i=${JSON.stringify(info)};const rz=new Razorpay({key:i.key,order_id:i.order,amount:i.amount,currency:"INR",name:i.name,description:"Order #${o.number}",timeout:${o.status === "ready" ? 600 : Math.max(60, Math.round(Math.max(0, (o.createdAt + getLimits().payMin * 60e3 - Date.now()) / 1000)))},theme:{color:"#00baf2"},handler:function(){confirmPay(pb)},modal:{ondismiss:function(){pb.disabled=false}}});rz.on("payment.failed",function(e){msg.textContent=(e.error&&e.error.description)||"Payment failed";pb.disabled=false});rz.open()};</script>`
      : `<script>${confirmJs}const pb=document.getElementById("pay");if(pb)pb.onclick=function(){this.disabled=true;msg.textContent="Processing…";confirmPay(this)};</script>${email ? `<script>setInterval(async()=>{try{const r=await fetch(location.pathname+"/confirm",{method:"POST"});const j=await r.json();if(j.ok)document.querySelector(".card").innerHTML=${JSON.stringify(done)}}catch(e){}},4000)</script>` : ""}`;
    const leftMs = o.createdAt + getLimits().payMin * 60e3 - Date.now(), clock = !email && o.source === "self" && o.status === "awaiting_payment" ? `<p class="mut" id="left"></p><script>(function(){var end=Date.now()+${Math.max(0, leftMs)},el=document.getElementById("left");function t(){var s=Math.max(0,Math.round((end-Date.now())/1000));el.textContent=s>0?"Pay within "+Math.floor(s/60)+":"+String(s%60).padStart(2,"0"):"Time is up. Ask for a new order.";}t();setInterval(t,1000)})()</script>` : "";
    return payPage(res, 200, `<h1>${esc(menu.shop)}</h1><p class="mut">Order #${o.number}${when ? ` · pickup ${esc(when)}` : ""}</p>${items}<div class="tot">₹${o.total}</div>${clock}
${action}
${script}`);
  });
}
// ---- customer self-order page: no login. The page opens at /order/<shop code>; the signed session stamp starts the "time to order" clock.
const selfHits = new Map();
const speakHits = new Map();
const voiceHits = new Map();
const voiceAllowed = (key, max, within = 36e5) => { const now = Date.now(), a = (voiceHits.get(key) || []).filter((t) => now - t < within); if (a.length >= max) return false; a.push(now); voiceHits.set(key, a); return true; };
const speakAllowed = (ip) => { const now = Date.now(), a = (speakHits.get(ip) || []).filter((t) => now - t < 36e5); if (a.length >= 40) return false; a.push(now); speakHits.set(ip, a); return true; };
const selfAllowed = (ip) => { const now = Date.now(), a = (selfHits.get(ip) || []).filter((t) => now - t < 36e5); if (a.length >= (+process.env.SELF_ORDERS_PER_HOUR || 20)) return false; a.push(now); selfHits.set(ip, a); return true; };
async function selfRoute(req, res, p) {
  const m = p.match(/^\/api\/self\/([^/]+)(\/checkout|\/extend|\/speak|\/estimate|\/turn|\/confirm|\/cart)?$/); if (!m) return json(res, 404, { error: "not found" });
  const t = shopTenant(decodeURIComponent(m[1]).toUpperCase()); if (!t) return json(res, 404, { error: "This shop code is not valid." });
  return await runIn(t, async () => {
    const L = getLimits();
    if (!m[2]) {                                                                               // GET: the menu and a fresh ordering session
      if (req.method !== "GET") return json(res, 405, { error: "use GET" });
      const items = menu.items.map((i) => ({ id: i.id, name: i.name, price: i.price, unit: i.unit, step: i.step, soldOut: isOut(i.id) }));
      return json(res, 200, { shop: menu.shop, items, payWhen: menu.payWhen, payOnline: menu.payWhen !== "after", orderMin: L.orderMin, payMin: L.payMin, extMin: L.extMin, queue: queueSummary(), slots: openSlots(queueSummary().hi + 2), session: selfToken(t.id), now: Date.now() });
    }
    if (req.method !== "POST") return json(res, 405, { error: "use POST" });
    const b = JSON.parse((await body(req)).toString() || "{}");
    if (m[2] === "/estimate") { const estimate = estimateCart(priceCart(b.cart).lines); return json(res, 200, { queue: queueSummary(), estimate, slots: openSlots(estimate.hi + 2) }); }   // what the customer sees while choosing
    if (m[2] === "/speak") {                                                                  // fixed phrases only, spoken in the customer's language (cached speech; falls back to the phone's own voice)
      if (!speakAllowed(clientIp(req))) return json(res, 429, { error: "Too many requests." });
      const P = say(b.lang), text = b.key === "welcome" ? P.hi(menu.shop) : b.key === "final" ? P.selfFinal(menu.shop) : b.key === "timeup" ? P.selfTimeUp(menu.shop, L.extMin) : null;
      return text ? json(res, 200, { text, audio: await speak(text, b.lang) }) : json(res, 400, { error: "unknown phrase" });
    }
    const s = verifySelf(b.session);
    if (!s || s.shop !== t.id) return json(res, 400, { error: "Please start again.", restart: true });
    const d = draftOf("s:" + s.id);
    const placed = (o) => ({ number: o.number, pin: o.pin, total: o.total, pickupAt: o.pickupAt, estimate: estimateCart(o.lines), ...(owesAtPickup(o) ? { payLater: true, trackUrl: `/track/${payToken(t.id, o.id)}`, reviewUrl: `/review/${payToken(t.id, o.id)}` } : { payUrl: `/pay/${payToken(t.id, o.id)}` }) });
    if (m[2] === "/turn" || m[2] === "/confirm" || m[2] === "/cart") {                                            // ordering by voice. No login, so it is capped.
      const took = Date.now() - s.at; if (took > (L.orderMin + (s.ext ? L.extMin : 0)) * 60e3 + 5000) return json(res, 410, { error: "Time's up. Please start again.", restart: true });
      if (m[2] === "/cart") { tap(d, { id: b.id, qty: b.qty }); return json(res, 200, draftView(d)); }
      if (!voiceAllowed("ip:" + clientIp(req), +process.env.SELF_VOICE_PER_HOUR || 150) || !voiceAllowed("session:" + t.id + s.id, 60) || !voiceAllowed("shop:" + t.id, +process.env.SELF_VOICE_PER_DAY || 500, 864e5))
        return json(res, 429, { error: "Voice is busy just now. Please tap the items instead." });
      if (m[2] === "/confirm") return await liveCatchUp(res, d, b);
      if (typeof b.audio === "string" && b.audio.length > 1.4e6) return json(res, 413, { error: "That was too long. Please say it in shorter parts." });
      return await liveTurn(res, d, b, (x, lang) => {
        const q = queueSummary(); if (q.paused) return { error: `The kitchen is very busy right now (about ${q.lo} to ${q.hi} minutes). Please try again in a few minutes.` };
        if (!selfAllowed(clientIp(req))) return { error: "Too many orders from this device. Try again later." };
        const r = sendDraft(x, lang, "", { source: "self", orderMs: took }); if (r.order?.status === "cooking") voiceHooks.onOrder(t, r.order); return r;
      }, placed);
    }
    if (m[2] === "/extend") {                                                                 // "yes, I will finish": one short extension, once
      const used = Date.now() - s.at; if (s.ext) return json(res, 409, { error: "The extra time was already used.", final: true });
      if (used < L.orderMin * 60e3 - 15e3 || used > (L.orderMin + 5) * 60e3) return json(res, 409, { error: "Extra time is only for when your time is up.", restart: used > L.orderMin * 60e3 });
      return json(res, 200, { session: selfToken(t.id, s.at, 1, s.id), extMin: L.extMin });
    }
    const took = Date.now() - s.at, allow = (L.orderMin + (s.ext ? L.extMin : 0)) * 60e3; if (took > allow + 5000) return json(res, 410, { error: "Time's up. Please start again.", restart: true });
    if (placedOrder(d)) return json(res, 200, placed(placedOrder(d)));                          // already sent: the same order again, never a second ticket
    if (d.rev) b.cart = d.cart;                                                               // the draft kept here is the order, whatever the page thinks
    if (!selfAllowed(clientIp(req))) return json(res, 429, { error: "Too many orders from this device. Try again later." });
    const slot = Number(b.slot) || 0, lead = slot ? estimateCart(priceCart(b.cart).lines).hi + 2 : 0;   // a pickup slot: start work this long before it
    if (slot && !openSlots(Math.max(0, lead - 2)).some((x) => x.at === slot)) return json(res, 409, { error: "That pickup time is no longer available. Please choose another.", slots: openSlots(lead) });
    if (!slot) { const q = queueSummary(); if (q.paused) return json(res, 503, { error: `The kitchen is very busy right now (about ${q.lo} to ${q.hi} minutes). Please try again in a few minutes.`, busy: true, queue: q }); }
    if (orders.filter((o) => o.source === "self" && o.status === "awaiting_payment").length >= 40) return json(res, 429, { error: "The shop is very busy. Please try again in a minute." });
    let o; try { o = createOrder(b.cart, replyLang(b.lang), "", { source: "self", orderMs: took, ...(slot ? { slot, pickupAt: slot, leadMs: lead * 60e3 } : {}) }); } catch (e) { return json(res, 409, { error: e.message }); }
    if (d.rev) { d.order = o.id; persist(); }
    if (menu.payWhen === "after") { if (o.slot) holdForPickup(o, o.pickupAt, Date.now(), o.leadMs); voiceHooks.onOrder(t, o); }
    return json(res, 200, placed(o));
  });
}
// ---- review page (no login): the same signed link that pays an order opens its review. Spoken questions are fixed phrases in the customer's language.
async function reviewRoute(req, res, p) {
  const m = p.match(/^\/api\/review\/([^/]+)(\/speak)?$/), tok = m && verifyPayToken(m[1]);
  if (!tok) return json(res, 404, { error: "This review link is not valid." });
  let t; if (isMulti()) { const meta = getShop(tok.shop); if (!meta) return json(res, 404, { error: "Shop not found." }); t = loadTenant(meta.id, { name: meta.name, profile: meta.profile, plan: meta.plan }); } else t = loadTenant("default");
  if (!t.hooks.ready) wire(t);
  return await runIn(t, async () => {
    const o = orders.find((x) => x.id === tok.order); if (!o) return json(res, 404, { error: "Order not found." });
    if (req.method === "GET") return json(res, 200, { shop: menu.shop, number: o.number, status: o.status, reviewed: !!o.review, canReview: o.status === "delivered" });
    if (req.method !== "POST") return json(res, 405, { error: "use GET or POST" });
    const b = JSON.parse((await body(req)).toString() || "{}");
    if (m[2]) {
      if (!speakAllowed(clientIp(req))) return json(res, 429, { error: "Too many requests." });
      const P = say(b.lang), text = b.key === "ask" ? P.reviewAsk(menu.shop) : b.key === "sorry" ? P.reviewSorry : b.key === "thanks" ? P.reviewThanks : null;
      return text ? json(res, 200, { text, audio: await speak(text, b.lang) }) : json(res, 400, { error: "unknown phrase" });
    }
    const r = addReview(o, b); if (r.error) return json(res, r.review ? 409 : 400, { error: r.error });
    emit("update"); return json(res, 200, { ok: true });
  });
}
// ---- live order tracker (no login): the signed link that pays an order also follows it. Ready-time range, delay, and the pickup code on the customer's own screen.
async function trackRoute(req, res, p) {
  const m = p.match(/^\/api\/track\/([^/]+)$/), tok = m && verifyPayToken(m[1]);
  if (!tok || req.method !== "GET") return json(res, 404, { error: "This tracking link is not valid." });
  let t; if (isMulti()) { const meta = getShop(tok.shop); if (!meta) return json(res, 404, { error: "Shop not found." }); t = loadTenant(meta.id, { name: meta.name, profile: meta.profile, plan: meta.plan }); } else t = loadTenant("default");
  if (!t.hooks.ready) wire(t);
  return await runIn(t, async () => {
    const o = orders.find((x) => x.id === tok.order); if (!o) return json(res, 404, { error: "Order not found." });
    return json(res, 200, { shop: menu.shop, number: o.number, lines: o.lines.map((l) => ({ name: l.name, qty: l.qty, unit: l.unit })), total: o.total, paid: !!o.paidAt, payLater: menu.payWhen === "after" || !!o.payLater, pin: o.paidAt || o.payLater || menu.payWhen === "after" ? o.pin : null, review: `/review/${m[1]}`, ...trackView(o) });
  });
}
// changes worth keeping a trail of (sign-ins and staff changes are recorded where they happen)
const AUDITED = [[/^\/api\/checkout$/, "order.placed"], [/\/cancel$/, "order.cancelled"], [/\/cash$/, "order.cash"], [/\/bill$/, "order.billed"], [/^\/api\/deliver$/, "order.handed_over"],
  [/^\/api\/catalog$/, "menu.changed"], [/^\/api\/shop$/, "shop.type_changed"], [/^\/api\/shop\/limits$/, "shop.limits_changed"], [/^\/api\/shop\/pay-when$/, "shop.payment_timing_changed"], [/^\/api\/kitchen\/config$/, "kitchen.setup_changed"], [/^\/api\/soldout$/, "menu.sold_out_changed"]];
async function gateway(req, res) {
  const url = new URL(req.url, "http://x"), p = url.pathname;
  if (req.method === "OPTIONS") { res.writeHead(204, { ...CORS, ...(req.headers["access-control-request-private-network"] === "true" ? { "Access-Control-Allow-Private-Network": "true" } : {}) }); return res.end(); }
  try {
    if (p === "/api/health") return json(res, 200, { ok: true, multi: isMulti(), shopsLoaded: tenants.size });
    if (p === "/api/mode") return json(res, 200, { multi: isMulti(), types: Object.values(profiles).map((x) => ({ id: x.id, label: x.label })), demo: demoOn() ? { code: DEMO.code, pin: DEMO.pin } : null });
    if (req.method === "GET" && p.startsWith("/api/speech/")) return await sendSpeech(res, p.slice(12));   // the address itself is the key: an audio player sends no headers
    if (p.startsWith("/phone/")) return await handlePhoneTool(req, res, voiceHooks);
    if (p.startsWith("/pay/")) return await payRoute(req, res, p);
    if (p.startsWith("/api/self/")) return await selfRoute(req, res, p);
    if (p.startsWith("/api/review/")) return await reviewRoute(req, res, p);
    if (p.startsWith("/api/track/")) return await trackRoute(req, res, p);
    if (p.startsWith("/wa/")) return await handleWhatsApp(req, res, { ...voiceHooks, tenantFor: shopTenant });   // not limited by the phone-order settings
    if (!p.startsWith("/api/")) return await serveStatic(res, p);
    let tenant, role = "owner", who = null;
    if (isMulti()) {
      const device = String(req.headers["user-agent"] || "");
      const signedIn = async (shop, role, user) => ({ token: await auth.startSession(shop.id, role, { userId: user?.id, device, days: role === "owner" || role === "manager" ? 30 : 90 }), role, permissions: permissionsOf(role), user: user ? { name: user.name, username: user.username } : null });
      if (req.method === "POST" && p === "/api/shops") {                               // create a shop, with the owner's own account when a username is given
        const b = JSON.parse((await body(req)).toString() || "{}");
        if (process.env.SIGNUP_KEY && b.key !== process.env.SIGNUP_KEY) return json(res, 403, { error: "signups need an invite key" });
        if (!signupAllowed(clientIp(req))) return json(res, 429, { error: "too many signups from this address, try later" });
        const account = b.username ? { username: b.username, name: b.ownerName, password: b.password, role: "owner" } : null;
        let shop, user = null;
        try { if (account) auth.checkAccount(account); shop = await createShop(b, undefined, { quickJoin: !account }); if (account) { user = await auth.createUser(shop.id, account); await auth.signedIn(user.id); } }
        catch (e) { return json(res, 400, { error: e.message }); }
        audit(shop.id, user ? { userId: user.id, name: user.name, role: "owner" } : null, "shop.created", shop.name);
        return json(res, 200, { shop: publicShop(shop), ...(await signedIn(shop, "owner", user)) });
      }
      if (req.method === "POST" && p === "/api/login") {                               // a person signs in with shop code + username + password
        const b = JSON.parse((await body(req)).toString() || "{}"), key = "login:" + clientIp(req) + ":" + String(b.code || "").toUpperCase() + ":" + String(b.username || "").toLowerCase();
        if (locked(key)) return json(res, 429, { error: "too many wrong attempts, wait a few minutes" });
        const shop = shopByCode(b.code), user = await auth.checkPassword(shop?.id || "", b.username, String(b.password || ""));
        if (!shop || !user) { failed(key); if (shop) audit(shop.id, null, "signin.failed", String(b.username || "")); return json(res, 403, { error: "wrong shop code, username or password" }); }
        cleared(key); audit(shop.id, { userId: user.id, name: user.name, role: user.role }, "signin");
        return json(res, 200, { ...(await signedIn(shop, user.role, user)), shop: { name: shop.name, profile: shop.profile } });
      }
      if (req.method === "POST" && p === "/api/join") {                                // shared device: shop code (+ owner PIN for the owner screen)
        const b = JSON.parse((await body(req)).toString() || "{}"), key = clientIp(req) + ":" + String(b.code || "").toUpperCase();
        if (locked(key)) return json(res, 429, { error: "too many wrong attempts, wait a few minutes" });
        const shop = shopByCode(b.code);
        if (!shop || !["owner", "counter", "kitchen"].includes(b.role) || (b.role === "owner" && !(await pinOkFor(shop, b.pin)))) { failed(key); return json(res, 403, { error: !shop ? "unknown shop code" : "wrong PIN" }); }
        if (b.role !== "owner" && !shop.quickJoin) return json(res, 403, { error: "this shop needs a staff sign-in. Ask the owner for your username and password." });
        cleared(key); const who = await signedIn(shop, b.role, null); audit(shop.id, { name: b.role === "owner" ? "Owner (PIN)" : `Shared ${b.role} device`, role: b.role }, "device.joined", b.role);
        return json(res, 200, { ...who, shop: { name: shop.name, profile: shop.profile } });
      }
      if (p.startsWith("/api/admin/")) {                                               // platform operator view
        if (!process.env.ADMIN_KEY || req.headers["x-admin-key"] !== process.env.ADMIN_KEY) return json(res, 403, { error: "admin key required" });
        if (p === "/api/admin/shops") return json(res, 200, { shops: listShops().map((s) => ({ ...publicShop(s), ...summary(s.id) })), loaded: tenants.size });
        return json(res, 404, { error: "not found" });
      }
      const header = req.headers.authorization || ""; who = await auth.session(header.startsWith("Bearer ") ? header.slice(7) : url.searchParams.get("t"));
      if (!who) return json(res, 401, { error: "please sign in" });
      if (!can(who.role, req.method, p)) return json(res, 403, { error: "your role cannot do that" });
      const meta = getShop(who.shop); if (!meta) return json(res, 401, { error: "shop no longer exists" });
      role = who.role; tenant = loadTenant(who.shop, { name: meta.name, profile: meta.profile, plan: meta.plan });
      const action = AUDITED.find(([re]) => req.method === "POST" && re.test(p))?.[1];          // record who did what, once it has succeeded
      if (action) res.on("finish", () => { if (res.statusCode < 300) audit(who.shop, who, action, p.match(/ORD\d+/)?.[0]?.replace("ORD", "order #") || ""); });
    } else tenant = loadTenant("default");
    if (!tenant.hooks.ready) wire(tenant);
    return await runIn(tenant, () => asActor(who, () => app(req, res, url, role, who)));
  } catch (e) {
    if (e.message === "request too large") return json(res, 413, { error: e.message });
    if (e instanceof SyntaxError) return json(res, 400, { error: "bad request" });
    console.error(e); if (!res.headersSent) json(res, 500, { error: e.message });
  }
}
await ready();                                            // connect to the database and read the shops before anything uses them
// first start with DEMO_SHOP on: create the test shop and give it sample orders
if (demoOn()) { const shop = await ensureDemoShop(); if (shop) saveState(shop.id, sampleState(shop.profile)); console.log(`Demo shop ready: code ${DEMO.code}, owner PIN ${DEMO.pin}`); }
const server = http.createServer(gateway);
server.listen(process.env.PORT || 3000, "0.0.0.0", () => console.log(`Chitragupta for Shops on :${process.env.PORT || 3000}  mode=${isMulti() ? "multi-shop" : "single-shop"}  sarvam=${sarvamEnabled()}  parser=${parserName()}  whatsapp=${whatsappEnabled()}`));
if (isEmail()) startMailWatcher((m) => console.log(`[bank mail] ${m}`));   // real payments: watch the mailbox for the bank's credit alerts
// Phone orders: a telephony provider streams each call to /voice?shop=<code>&key=<VOICE_KEY> (see src/voice.js)
// VOICE_PORT puts the call endpoint on its own port, so a public tunnel can expose just that and not the whole shop API
const voiceServer = process.env.VOICE_PORT ? http.createServer((q, r) => (q.url.startsWith("/phone/") ? handlePhoneTool(q, r, voiceHooks) : (r.writeHead(404), r.end()))).listen(process.env.VOICE_PORT, "0.0.0.0") : server;
// Phone orders are tied to the shop codes in VOICE_SHOPS (comma separated). Empty = any shop (single-shop installs).
const phoneShopOk = (code) => { const list = (process.env.VOICE_SHOPS || "").split(",").map((s) => s.trim().toUpperCase()).filter(Boolean); return !list.length || list.includes(String(code || "").toUpperCase()); };
const phoneInfo = (code) => { const n = String(process.env.PHONE_AGENT_NUMBER || "").replace(/\D/g, ""); if (!n || !process.env.VOICE_KEY || (isMulti() && !phoneShopOk(code))) return null;
  return { number: n, on: `**61*${n}**15#`, busy: `**67*${n}#`, unreachable: `**62*${n}#`, off: "##61#" }; };
const shopTenant = (code) => {
  let t;
  if (isMulti()) { const shop = shopByCode(code); if (!shop) return null; t = loadTenant(shop.id, { name: shop.name, profile: shop.profile, plan: shop.plan }); }
  else t = loadTenant("default");
  if (!t.hooks.ready) wire(t);
  return t;
};
/** Money has arrived for an order paid away from the counter. */
async function paid(t, o) {
  if (o.status === "ready") { settle(o, "upi"); emit("update"); return; }                            // the bill of an order paid on collection
  markPaid(o); if (o.source === "phone" && o.pickupAt) holdForPickup(o, o.pickupAt);
  await voiceHooks.onOrder(t, o); notifyPaid(o);                                                     // tells the kitchen now, or schedules it if pickup is later
}
const voiceHooks = {
  tenantFor: async (code) => {
    code = process.env.PHONE_SHOP || code;      // send every phone order to this shop, whatever code the voice agent sends
    return isMulti() && !phoneShopOk(code) ? null : shopTenant(code);
  },
  onOrder: (t, o) => runIn(t, () => {
    if (o.status === "scheduled") { emit("upcoming", { order: view(o), lang: KITCHEN_LANG, text: say(KITCHEN_LANG).phoneAhead(o.number, fmtClock(o.pickupAt), o.lines.map((l) => lineText(l, true)).join(", "), Math.max(1, Math.round((o.pickupAt - o.startAt) / 60e3))) }); emit("update"); return; }   // booked well ahead: tell the kitchen now, start it later
    dispatch(); emit("order", { order: view(o), text: slipText(o) });
  }),
};
attachVoice(voiceServer, voiceHooks);

// idle shops are flushed and unloaded so memory follows ACTIVE shops, not registered ones
if (isMulti()) setInterval(() => { const idle = +process.env.TENANT_IDLE_MS || 15 * 60e3; for (const [id, t] of tenants) if (Date.now() - t.lastUsed > idle && t.clients.size === 0 && !runIn(t, () => orders.some((o) => o.status === "scheduled"))) unloadTenant(id); }, 60e3).unref();   // a shop with phone orders waiting stays loaded so they start on time
// Start scheduled phone orders when their time comes: put them in the kitchen and remind everyone.
setInterval(() => { for (const t of tenants.values()) runIn(t, () => { if (expireUnpaidPhone().length) emit("update"); const due = startDue(); if (!due.length) return; for (const o of due) emit("reminder", { order: view(o), lang: KITCHEN_LANG, text: say(KITCHEN_LANG).phoneRemind(o.number, fmtClock(o.pickupAt)) }); dispatch(); }); }, 15000).unref();
// A QR scanned straight from a WhatsApp chat opens no page that would ask whether it was paid, so real UPI payments are checked here.
if (isEmail()) setInterval(() => { for (const t of tenants.values()) runIn(t, async () => {
  for (const o of orders.filter((x) => x.wa && x.payPaise && !x.paidAt && (x.status === "awaiting_payment" || (x.status === "ready" && owesAtPickup(x))))) {
    try { if (await verifyPaid(o) && !o.paidAt) await paid(t, o); } catch (e) { console.log(`[pay] ${e.message}`); }
  }
}); }, 5000).unref();
// shops with orders booked for later are loaded at boot, so they still start on time after a restart
if (isMulti()) for (const s of listShops()) if (loadState(s.id)?.orders?.some((o) => o.status === "scheduled")) shopTenant(s.code);
// load the shops that take phone orders at boot, so orders scheduled before a restart still start on time
(async () => { if (!process.env.VOICE_KEY) return; if (!isMulti()) return void voiceHooks.tenantFor(""); for (const s of listShops()) if (phoneShopOk(s.code)) await voiceHooks.tenantFor(s.code); })().catch((e) => console.error("phone shop preload failed:", e.message));

function pricedView(cart) { const p = priceCart(cart); return { lines: p.lines, total: p.total }; }

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, async () => {   // write what is still in memory, but never hang on a database that is down
  server.close(); flushAll(); await Promise.race([settled().catch((e) => console.error("could not save before stopping:", e.message)), new Promise((r) => setTimeout(r, 5000))]); process.exit(0);
});
