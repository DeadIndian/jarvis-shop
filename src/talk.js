// The live conversation at the counter: what has been ordered so far, and what to say next.
//
// The draft cart lives here, on the server; the screens only show it. Every edit gives it a new revision (`rev`). When the
// customer is done the order is read back (`asked` = the revision that was read), and only a "yes" to exactly that revision,
// from someone who heard it to the end, sends the order. Any edit makes a new revision, so it has to be read back again.
import { cur } from "./tenant.js";
import { menu, orders, persist, priceCart, isOut } from "./orders.js";
import { parse, isFinished, applyTurn, notices, changes, question, withQty } from "./parser.js";
import { lineText } from "./units.js";
import { say } from "./phrases.js";
import { agentEnabled, agentTurn } from "./agent/waiter.js";

const KEEP_MS = 60 * 60e3, MAX_DRAFTS = 500;
/** The draft order of one conversation, created on first use. */
export function draftOf(id) {
  const all = cur().drafts, now = Date.now(), ids = Object.keys(all);
  for (const k of ids) if (now - all[k].at > KEEP_MS) delete all[k];
  if (!all[id] && ids.length >= MAX_DRAFTS) delete all[ids.sort((a, b) => all[a].at - all[b].at)[0]];
  const d = (all[id] ||= { cart: [], rev: 0, asked: 0, closing: false, told: [], said: null, last: "", reply: "", pending: null, order: null });
  d.at = now; return d;
}
/** The order this draft became, if it was sent (a cancelled one may be sent again). */
export const placedOrder = (d) => (d.order && orders.find((o) => o.id === d.order && o.status !== "cancelled")) || null;

function save(d, cart, remember = true) {
  if (JSON.stringify(cart) === JSON.stringify(d.cart)) return;
  if (remember) d.undo = [...(d.undo || []), d.cart].slice(-10);
  const before = new Map(d.cart.map((c) => [c.id, c.qty + (c.note || "")])), touched = cart.filter((c) => before.get(c.id) !== c.qty + (c.note || ""));
  if (touched.length) d.last = touched.at(-1).id;
  d.cart = cart; d.rev++; d.asked = 0; if (!cart.length) d.closing = false;
  persist();
}
/** A tap on the screen: this item is now `qty` (0 takes it off), with `note` if one was typed. No item empties the cart. */
export function tap(d, { id, qty, note, clear }) {
  if (placedOrder(d)) return;
  if (clear) return save(d, []);
  const item = menu.items.find((i) => i.id === id), have = d.cart.find((c) => c.id === id); if (!item) return;
  const n = Math.min(50, Math.max(0, Math.round((Number(qty) || 0) * 100) / 100));
  if (n > (have?.qty || 0) && isOut(id)) return;
  let line = n ? (have ? withQty(have, n) : { id, qty: n }) : null;
  if (line && typeof note === "string") { const { note: _, ...plain } = line; line = note.trim() ? { ...plain, note: note.trim().slice(0, 60) } : plain; }
  save(d, have ? d.cart.flatMap((c) => (c.id === id ? (line ? [line] : []) : [c])) : line ? [...d.cart, line] : d.cart);
}

// ---- What the customer means is judged by the model (turn.answer). Only the plainest answers ("yes", "no", "wait") are recognised
// here first: they are instant that way, and an order can still be confirmed when the model cannot be reached.
const set = (s) => new Set(s.split(" "));
const YES = set("keep yes yeah yep yup ya ok okay sure fine alright confirm confirmed correct right perfect proceed haan han ha ji theek thik sahi avunu sare हाँ हां जी ठीक सही ओके అవును ఔను సరే ఓకే"), NO = set("no nope nah nahi nahin नहीं नही కాదు వద్దు లేదు kaadu vaddu ledu");
const POLITE = set("it is its it's it’s its that that's that’s thats s the order this my please place send do go ahead now thank you thanks and all good great sir madam i to kitchen looks sounds just put book make give done will be है garu గారు");
const MORE = set("nothing else more enough anything none"), HOLD = set("wait stop hold on one a minute second moment just sorry please hey"), PAUSE = set("wait stop hold minute second moment");
const wordsOf = (text) => String(text).toLowerCase().replace(/[^\p{L}\p{M}\p{N}'’\s]/gu, " ").split(/\s+/).filter(Boolean);
const only = (words, ...sets) => words.length > 0 && words.length <= 10 && words.every((w) => sets.some((s) => s.has(w)));
export const isYes = (text) => { const w = wordsOf(text); return !/\?|^\s*(is|do you|can you)\b/i.test(text) && only(w, YES, POLITE) && (w.some((x) => YES.has(x)) || /\b(go ahead|place (it|the order|my order|order)|send it|keep it|keep (the|my|this) order|do it)\b/.test(w.join(" "))); };
const isNo = (text) => { const w = wordsOf(text); return only(w, NO, MORE, POLITE, HOLD) && w.some((x) => NO.has(x) || x === "nothing" || x === "none"); };
const isHold = (text) => { const w = wordsOf(text); return only(w, HOLD) && w.some((x) => PAUSE.has(x)); };
// What the app itself says around now, in English (speech comes back translated), to tell its own voice in the mic from a customer
const DIGIT = { one: "1", two: "2", three: "3", four: "4", five: "5", six: "6", seven: "7", eight: "8", nine: "9", ten: "10" };
const stems = (text) => wordsOf(text).map((w) => DIGIT[w] || w.replace(/s$/, ""));
function soundsLikeUs(d, text) {
  const E = say("en-IN"), names = menu.items.map((i) => i.name).join(" "), ours = new Set(stems([recapOf(E, d), names, d.reply, E.hi(), E.put(""), E.nowIs(""), E.removed(""), E.moreOf("", ""), E.more.join(" "), E.change, "total cost have has your order is are shall should would like"].join(" ")));
  const w = stems(text); return w.filter((x) => ours.has(x)).length >= w.length / 2;
}
/** Speech that overlapped our own: is it the customer? */
export const isInterruption = (text, d) => (d && !soundsLikeUs(d, text)) || isYes(text) || isNo(text) || isHold(text) || /^\W*(no|not|wait|stop|hold on|remove|cancel|actually|sorry|don'?t)\b/i.test(text);

const recapOf = (P, d) => { const p = priceCart(d.cart); return `${P.recap(P.list(p.lines.map((l) => lineText(l, true))), p.total)} ${P.ask}`; };
const join = (...parts) => parts.filter(Boolean).join(" ");
/** What was answered last was heard (or at least begun), unless the screen says it never got to play it. */
const settle = (d, missed) => { if (!missed && d.said) d.told = d.said; d.said = null; };
/** Closes a turn: remembers what is being said, and whether it asks for the final yes. */
function answer(d, reply, { ask = false, pending = null, action = "none" } = {}) {
  d.said = d.cart; d.reply = reply; d.pending = pending; if (ask) { d.asked = d.rev; d.closing = true; }
  return { reply, action, ask: ask ? d.rev : 0 };
}

/**
 * One thing the customer said -> what to answer. `heard` is the revision whose read-back they had heard when they began to
 * speak; `missed` says that our last answer was never played. Returns action "place" when the order may be sent.
 */
export async function converse(d, text, opts) {
  const r = await decide(d, text, opts);
  // the conversation the agent sees next time, whoever answered this turn
  const { trace = [], ...out } = r;
  if (out.action === "ignored") return out;                                     // not said to us: no part of the conversation
  d.chat = [...(d.chat || []), [{ role: "user", content: text }, ...trace, { role: "assistant", content: out.reply || "(the order was sent)" }]].slice(-12);
  return out;
}
async function decide(d, text, { lang, heard = 0, missed = false }) {
  const P = say(lang);
  settle(d, missed);
  const asked = d.closing && d.cart.length > 0 && d.asked === d.rev;
  // the read-back once in full; someone who cut it short only hears the total and the question again
  const again = () => answer(d, asked && !missed ? join(P.total(priceCart(d.cart).total), P.ask) : join(changes(P, d.told, d.cart), recapOf(P, d)), { ask: true });
  const yes = isYes(text);
  if (yes && asked) return heard === d.rev ? { reply: "", action: "place", ask: 0 } : again();
  if (isHold(text)) return answer(d, P.sure);
  const agent = agentEnabled();
  if (agent && d.cart.length && isFinished(text)) return again();               // "that's all": the read-back is always ours
  if (isNo(text) && d.cart.length && (!agent || asked)) {                        // with the agent, a "no" to its own question is its business
    if (asked && !wordsOf(text).some((w) => MORE.has(w) || w === "all")) { d.asked = 0; return answer(d, P.change); }
    return again();                                                              // "anything else?" "no"
  }
  if (agent) {
    const send = () => {                                                          // the model may ask; only this decides
      if (d.closing && d.cart.length && d.asked === d.rev && heard === d.rev) return { reply: "", action: "place", ask: 0 };      // any change resets `asked`
      return d.cart.length ? again() : answer(d, P.empty);
    };
    try {
      return await agentTurn(d, text, { P, lang, missed, save, send, ignore: () => ({ reply: "", action: "ignored", ask: 0 }), answer: (reply) => { if (reply.includes("?")) d.asked = 0; return answer(d, reply); },     // a new question: "yes" now answers that one
        // they have heard this very list: only the total and the question again, unless they ask to hear it
        readBack: (extra) => (!d.cart.length ? answer(d, join(extra, P.empty)) : asked && heard === d.rev && !/\?|\b(again|repeat|what|which|list|read|tell)\b/i.test(text)
          ? answer(d, join(extra, P.total(priceCart(d.cart).total), P.ask), { ask: true }) : answer(d, join(extra, recapOf(P, d)), { ask: true })) });
    } catch (e) { console.warn(`agent unavailable (${e.message}); using the parser`); }
    if (placedOrder(d)) return { reply: "", action: "place", ask: 0 };
  }
  if (yes) return d.closing ? again() : answer(d, d.cart.length ? P.sure : P.empty);

  const t = await parse(text, [...d.cart].sort((a, b) => (a.id === d.last) - (b.id === d.last)), lang, d.pending, asked), meta = { via: t.via, ms: t.ms };
  if (placedOrder(d)) return { reply: "", action: "place", ask: 0, ...meta };    // sent from the screen meanwhile
  const had = new Set(d.cart.map((c) => c.id)), result = applyTurn(d.cart, t); save(d, result.cart);                     // the cart as it is now: taps made meanwhile are in it
  const said = changes(P, d.told, d.cart), extra = notices(P, t, result), asking = !!question(P, t, result), open = d.closing && d.asked === d.rev;
  const reply = (...a) => ({ ...answer(...a), ...meta });
  if (t.clear && !d.cart.length) return reply(d, join(extra, P.cleared));
  // Yes in any words. Never together with a change or an open question, and only to the read-back they heard.
  if (open && !result.changed && !extra && !said) {
    if (t.answer === "yes") return heard === d.rev ? { reply: "", action: "place", ask: 0, ...meta } : { ...again(), ...meta };
    if (t.answer === "no") { d.asked = 0; return reply(d, P.change); }
    if (t.answer === "wait") return reply(d, P.sure);
  }
  if (asking) d.asked = 0;                                                       // another question is open now: a "yes" to it is not the final yes
  if (asking) return reply(d, join(said, extra), { pending: t.offer.length && !t.unclear.length && !result.which.length ? null : { text, question: question(P, t, result) } });
  if (!d.cart.length) return reply(d, said || t.checkout || t.recap ? join(extra, said, P.empty) : extra || t.chat || P.unknown);
  if (said && (d.closing || t.checkout)) return reply(d, join(extra, said, recapOf(P, d)), { ask: true });
  if (open && !t.recap) return reply(d, join(extra || (t.checkout ? "" : t.chat), missed ? recapOf(P, d) : heard === d.rev && !t.checkout ? P.ask : join(P.total(priceCart(d.cart).total), P.ask)), { ask: true });
  if (t.checkout || t.recap || d.closing) return reply(d, join(extra, recapOf(P, d)), { ask: true });
  if (said) return reply(d, join(extra, said, d.cart.some((c) => !had.has(c.id)) ? P.more[0] : ""));
  return reply(d, extra || t.chat || P.unknown);
}

/** After a quiet moment: say what was never heard (taps, or an answer the customer talked over). */
export function catchUp(d, lang, missed) {
  const P = say(lang); settle(d, missed);
  const said = changes(P, d.told, d.cart);
  if (d.closing && d.cart.length && (said || missed)) return answer(d, join(said, recapOf(P, d)), { ask: true });
  return said || missed ? answer(d, said || d.reply, { pending: d.pending }) : { reply: "", action: "none", ask: 0 };
}
