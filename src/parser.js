// Order understanding, as a fixed workflow (one model call, code on both sides of it):
//
//   words + cart -> 1. shortcuts -> 2. model (agent/prompt, agent/model) -> 3. checks (agent/guard) -> turn
//                                        └─ fails ──> offline rules (agent/rules)
//   turn -> 4. apply to cart and explain (agent/cart)
//
// PARSER env: groq (default when GROQ_API_KEY is set) | llama (Sarvam 30B) | ollama | sarvam | rules.
import { callModel } from "./agent/model.js";
import { guard, emptyTurn } from "./agent/guard.js";
import { rulesParse } from "./agent/rules.js";
import { llmGate } from "./limiter.js";
import { allowed, track } from "./usage.js";
import { menu, isOut } from "./orders.js";

export { applyTurn, notices, changes, question, withQty } from "./agent/cart.js";
export function primary() { return process.env.PARSER || (process.env.GROQ_API_KEY ? "groq" : process.env.LLAMA_URL ? "llama" : process.env.OLLAMA_URL ? "ollama" : "rules"); }

// "That's all" ends an order. Models sometimes miss it, so these finishing phrases are recognised here, whatever the model says.
// "I don't want anything" is how "ఇంకేమీ వద్దు" (nothing more) comes back from translation: it ends the order, it does not cancel it.
const FINISH = "(?:that['’]?s (?:all|it|enough)|that is (?:all|it|enough)|that(?:['’]ll| will) be all|nothing (?:else|more)|no more|(?:i )?(?:don['’]?t|do not) (?:want|need) any(?:thing(?: else| more)?| more))", TAIL = "(?:[\\s,.!]+(?:thank you|thanks|please))?[\\s.!]*$";
const ENDS_FINISHED = new RegExp("\\b" + FINISH + TAIL, "i");
const ENDS_BAS = /[,.।]\s*(?:bas|बस|ante|అంతే)[\s.!।]*$/i;          // Hindi and Telugu "that's all", at the end of a sentence
/** The whole sentence says they are done ordering. */
export const isFinished = (text) => ONLY_FINISHED.test(text);
const ONLY_FINISHED = new RegExp("^\\s*(?:(?:ok|okay|yes|no)[\\s,.!]+)?(?:" + FINISH + "|i['’]?m done|done)" + TAIL, "i");

// "Do you have milk?" or "how much is rice?" asks; it never orders, whatever the model makes of it
const ASKS = /^\s*(?:(?:hi|hello|bhaiya|brother|and|also|ok(?:ay)?)[\s,]+)?(?:do you (?:have|sell|keep)|have you got|is there|how much (?:is|are|for|does)|what(?:'s| is) the (?:price|rate|cost))\b[^.!?]*\?*\s*$/i;
// "What do you have?": when nobody picked anything to offer, the shop's most ordered items are offered
const ASKS_MENU = /\b(menu|what (?:all )?(?:do|have) you|what(?:'s| is) (?:there|available|good)|recommend|suggest|which items)\b/i;
const withOffer = (text, turn) => (turn.offer.length || turn.ops.length || turn.priceAsked.length || turn.unclear.length || turn.recap || !ASKS_MENU.test(text) || /\b(my|order|total)\b/i.test(text) ? turn
  : { ...turn, offer: menu.items.filter((i) => !isOut(i.id)).sort((a, b) => (b.pop || 0) - (a.pop || 0)).slice(0, 4).map((i) => i.id) });
const onlyAsking = (text, turn) => (ASKS.test(text) && !/\b(give|add|want|send|pack)\b/i.test(text)
  ? { ...turn, ops: [], priceAsked: [...new Set([...turn.priceAsked, ...turn.ops.map((o) => o.id)])] } : turn);

// Taking away "one dosa" when one of them is special: which one is the customer's to say. A choice the model made on its own is dropped, so we ask.
const said = (text, note) => /[^\x00-\x7f’‘“”]/.test(text) || /\b(plain|normal|regular|other)\b/i.test(text) || note.toLowerCase().split(/\W+/).some((w) => w.length > 2 && !["without", "with", "extra", "less", "plain"].includes(w) && text.toLowerCase().includes(w));
const onlySaid = (text, turn) => ({ ...turn, ops: turn.ops.map((o) => (["reduce", "remove"].includes(o.action) && o.note && !said(text, o.note) ? { ...o, note: "", action: "reduce", qty: o.qty || 1 }
  : o.action === "reduce" && !o.note && /\b(plain|normal|regular)\b/i.test(text) ? { ...o, note: "plain" } : o)) });
/** `before`: { text, question } when the customer is answering something we had to ask. `asked`: the order was just read back, so the
 *  model also judges whether this means yes, no or wait (turn.answer). */
export async function parse(text, cart = [], lang = "en-IN", before = null, asked = false) {
  const t0 = Date.now(), name = primary(), done = (turn, via) => ({ ...turn, via, ms: Date.now() - t0 });
  if (!asked && ONLY_FINISHED.test(text)) return done({ ...emptyTurn(), checkout: true }, "shortcut");
  if (name === "rules") return done(withOffer(text, rulesParse(text, cart)), "rules");
  try {
    if (!allowed("llm")) throw new Error("daily model limit reached");
    const { raw, model } = await llmGate(() => callModel(name, text, cart, lang, before, asked)); track("llm");   // shared model: bounded concurrency, metered per shop
    const turn = withOffer(text, onlySaid(text, onlyAsking(text, guard(raw))));
    if (asked && ONLY_FINISHED.test(text)) turn.clear = false;                       // "nothing more" never empties the order
    return done({ ...turn, answer: asked ? turn.answer : "none", checkout: turn.checkout || ENDS_FINISHED.test(text) || ENDS_BAS.test(text) }, model);
  } catch (e) { console.warn(`parser ${name} failed (${e.message}); using rules`); return done(withOffer(text, onlyAsking(text, rulesParse(text, cart))), "rules(fallback)"); }
}
