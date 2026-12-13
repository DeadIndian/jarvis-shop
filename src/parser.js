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

export { applyTurn, notices, changes } from "./agent/cart.js";
export function primary() { return process.env.PARSER || (process.env.GROQ_API_KEY ? "groq" : process.env.LLAMA_URL ? "llama" : process.env.OLLAMA_URL ? "ollama" : "rules"); }

// "That's all" ends an order. Models sometimes miss it, so these finishing phrases are recognised here, whatever the model says.
const FINISH = "(?:that['’]?s (?:all|it)|that is (?:all|it)|nothing else)", TAIL = "(?:[\\s,.!]+(?:thank you|thanks|please))?[\\s.!]*$";
const ENDS_FINISHED = new RegExp("\\b" + FINISH + TAIL, "i");
const ENDS_BAS = /[,.।]\s*(?:bas|बस|ante|అంతే)[\s.!।]*$/i;          // Hindi and Telugu "that's all", at the end of a sentence
const ONLY_FINISHED = new RegExp("^\\s*(?:(?:ok|okay|yes|no)[\\s,.!]+)?(?:" + FINISH + "|i['’]?m done|done)" + TAIL, "i");

// "Do you have milk?" or "how much is rice?" asks; it never orders, whatever the model makes of it
const ASKS = /^\s*(?:(?:hi|hello|bhaiya|brother|and|also|ok(?:ay)?)[\s,]+)?(?:do you (?:have|sell|keep)|have you got|is there|how much (?:is|are|for|does)|what(?:'s| is) the (?:price|rate|cost))\b[^.!?]*\?*\s*$/i;
const onlyAsking = (text, turn) => (ASKS.test(text) && !/\b(give|add|want|send|pack)\b/i.test(text)
  ? { ...turn, ops: [], priceAsked: [...new Set([...turn.priceAsked, ...turn.ops.map((o) => o.id)])] } : turn);

export async function parse(text, cart = [], lang = "en-IN") {
  const t0 = Date.now(), name = primary(), done = (turn, via) => ({ ...turn, via, ms: Date.now() - t0 });
  if (ONLY_FINISHED.test(text)) return done({ ...emptyTurn(), checkout: true }, "shortcut");
  if (name === "rules") return done(rulesParse(text, cart), "rules");
  try {
    if (!allowed("llm")) throw new Error("daily model limit reached");
    const { raw, model } = await llmGate(() => callModel(name, text, cart, lang)); track("llm");   // shared model: bounded concurrency, metered per shop
    const turn = onlyAsking(text, guard(raw));
    return done({ ...turn, checkout: turn.checkout || ENDS_FINISHED.test(text) || ENDS_BAS.test(text) }, model);
  } catch (e) { console.warn(`parser ${name} failed (${e.message}); using rules`); return done(onlyAsking(text, rulesParse(text, cart)), "rules(fallback)"); }
}
