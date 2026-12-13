// The gate between the model and the cart: nothing from a model is used until it has been checked here.
import { menu } from "../orders.js";
import { ACTIONS } from "./prompt.js";

export const emptyTurn = () => ({ ops: [], clear: false, checkout: false, notSold: [], priceAsked: [], recap: false, chat: "" });
const r2 = (x) => Math.round(x * 100) / 100;

export function guard(raw) {
  const o = JSON.parse(String(raw).match(/\{[\s\S]*\}/)?.[0] || "null");
  if (!o || !Array.isArray(o.ops)) throw new Error("model reply did not match the schema");
  const byId = new Map(menu.items.map((i) => [i.id, i]));
  const ops = [];
  for (const x of o.ops) {
    const item = byId.get(x?.item); if (!item || !ACTIONS.includes(x.action)) continue;
    let qty = Number(x.qty) || 0;
    if (Number(x.rupees) > 0 && item.price > 0) qty = Number(x.rupees) / item.price;   // "ten rupees of sugar": the sum is ours, not the model's
    qty = r2(qty);
    let action = x.action;
    if (qty < 0) continue;
    if (qty === 0 && action === "set") action = "remove";                                  // "make it zero"
    if (qty === 0 && action !== "remove") {
      if (o.ops.some((y) => y !== x && y?.item === x.item && y.action === "remove")) continue;   // a stray extra entry for a removed item
      qty = 1;                                                                             // no quantity said means one
    }
    ops.push({ action, id: item.id, qty, note: String(x.note || "").trim().slice(0, 60) });
  }
  const notSold = (Array.isArray(o.not_sold) ? o.not_sold : []).map((s) => String(s).replace(/[^\p{L}\p{M}\p{N} '&-]/gu, "").trim().slice(0, 40)).filter(Boolean).slice(0, 5);
  // a stand-in the model added "for" something we do not sell (noted as that thing) is dropped
  const standIn = (x) => x.note && notSold.some((n) => n.toLowerCase().includes(x.note.toLowerCase()) || x.note.toLowerCase().includes(n.toLowerCase()));
  const chat = String(o.chat || "").trim().slice(0, 160);
  return { recap: o.recap === true, chat: /[0-9₹]|rupee/i.test(chat) ? "" : chat,   // small talk may never state a figure
    ops: ops.filter((x) => !standIn(x)), clear: o.clear === true, checkout: o.checkout === true,
    notSold,
    priceAsked: (Array.isArray(o.price_asked) ? o.price_asked : []).filter((id) => byId.has(id)).slice(0, 5) };
}
