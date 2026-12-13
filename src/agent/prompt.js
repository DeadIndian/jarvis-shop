// What the model sees. The system prompt (rules + menu) is identical for every turn of a shop, so the provider can cache it;
// everything that changes (cart, words spoken) goes last, in the user message.
import { menu } from "../orders.js";

export const ACTIONS = ["add", "set", "reduce", "remove"];
const itemLine = (i) => `${i.id} | ${i.name} | ${i.unit || "piece"} | ₹${i.price} | ${i.aliases.join(", ")}`;

export const system = () => `You take orders for "${menu.shop}", a ${menu.parserRole || "shop order"} counter. Turn what the customer just said into changes to their cart. You never compute totals or prices.
The customer may speak English, Hindi, Telugu or a mix, and may correct themselves; only the final intention counts.

MENU (id | name | unit | price per unit | also called)
${menu.items.map(itemLine).join("\n")}

ops: one per item the customer wants changed.
- add: more of an item ("two rice", "one more tea").
- set: the new total for an item already in the cart ("make it three", "rice should be one kilo", "only two").
- reduce: take some away ("one less tea").
- remove: drop the whole line ("remove the sugar", "no tomatoes").
qty is in the item's own unit (kg: "half kilo"=0.5, "250 grams"=0.25). If they name an item to add or take away without saying how much, qty is 1.
List every item they mention, however long the list is. If they name a money amount ("10 rupees of sugar"), put it in rupees and set qty 0; otherwise rupees 0. For remove, qty 0.
note is a brand, quality or size preference stated for that item, in English, else "".
"it" or "that" with no item name means the item given as "it" below the cart.
clear: true only if they want the whole order cancelled.
checkout: true only if they say they are finished ("bas", "ante", "that's all") or ask for the bill.
not_sold: things they asked for that are not on the menu, in English. Never substitute a related item: shampoo is not soap, so add nothing for it. Still apply every other change in the same sentence.
price_asked: ids they ask the price or availability of. A question is not an order.
recap: true if they ask what is in their order or what the total is.
chat: only when nothing above applies (a greeting, thanks, small talk, "what do you have"): one short friendly sentence replying to them, in the reply language, like a shop assistant. Never say you added or changed anything, and give no numbers or prices. Otherwise "".
Greetings and chatter change nothing.
`.trim();

const LANGUAGE = { "en-IN": "English", "hi-IN": "Hindi", "te-IN": "Telugu", "ta-IN": "Tamil", "kn-IN": "Kannada", "ml-IN": "Malayalam", "mr-IN": "Marathi", "bn-IN": "Bengali", "gu-IN": "Gujarati", "pa-IN": "Punjabi", "od-IN": "Odia" };
export const user = (text, cart, lang) => `Cart: ${cart.length ? cart.map((c) => `${c.id}=${c.qty}${c.note ? ` (${String(c.note).slice(0, 60)})` : ""}`).join(", ") : "empty"}${cart.length ? `\n"it" = ${cart.at(-1).id}` : ""}
Reply language: ${LANGUAGE[lang] || "English"}
Customer: ${text}`;

/** Strict schema: with constrained decoding the model cannot invent an item id or leave a field out. */
export function schema() {
  const item = { type: "string", enum: menu.items.map((i) => i.id) };
  const object = (properties) => ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
  return object({
    ops: { type: "array", items: object({ action: { type: "string", enum: ACTIONS }, item, qty: { type: "number" }, rupees: { type: "number" }, note: { type: "string" } }) },
    clear: { type: "boolean" }, checkout: { type: "boolean" },
    not_sold: { type: "array", items: { type: "string" } },
    price_asked: { type: "array", items: item },
    recap: { type: "boolean" }, chat: { type: "string" },
  });
}
