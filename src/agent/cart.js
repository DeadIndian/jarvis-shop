// Applies a checked turn to the cart. Plain code, no model: the same turn and cart always give the same result.
import { menu, isOut } from "../orders.js";
import { fmtQty, lineText } from "../units.js";

const MAX = 50;                                            // more than this of one item is almost certainly a mishearing
const r2 = (x) => Math.round(x * 100) / 100;
const divisible = (item) => item.unit === "kg" || item.unit === "litre";

export function applyTurn(cart, turn) {
  const byId = new Map(menu.items.map((i) => [i.id, i]));
  const lines = new Map((turn.clear ? [] : cart).map((c) => [c.id, { qty: c.qty, note: c.note }]));
  const soldOut = [], tooMuch = [], notInCart = [], short = [];
  let changed = turn.clear && cart.length > 0;
  for (const op of turn.ops) {
    const item = byId.get(op.id); if (!item) continue;
    const have = lines.get(op.id);
    if ((op.action === "reduce" || op.action === "remove") && !have) { notInCart.push(item.name); continue; }
    if (op.action === "remove") { lines.delete(op.id); changed = true; continue; }
    const amount = divisible(item) ? op.qty : Math.max(1, Math.round(op.qty));
    const next = r2(op.action === "set" ? amount : op.action === "add" ? (have?.qty || 0) + amount : have.qty - amount);
    if (next > (have?.qty || 0) && isOut(op.id)) { soldOut.push(item.name); continue; }
    if (next > MAX) { tooMuch.push(`${fmtQty(MAX, item.unit, true)} ${item.name}`); continue; }
    if (item.stock != null && next > (have?.qty || 0) && next > item.stock) { short.push(`${fmtQty(item.stock, item.unit, true)} ${item.name}`); continue; }
    if (next > 0) lines.set(op.id, { qty: next, note: op.note || have?.note }); else lines.delete(op.id);
    changed ||= next !== have?.qty || Boolean(op.note && op.note !== have?.note);
  }
  return { cart: [...lines].map(([id, c]) => ({ id, qty: c.qty, ...(c.note ? { note: c.note } : {}) })), changed, soldOut, tooMuch, notInCart, short };
}

/** Everything the customer must be told besides the new cart, in their language ("" when there is nothing). */
export function notices(P, turn, result) {
  const asked = turn.priceAsked.map((id) => menu.items.find((i) => i.id === id)).filter(Boolean);
  return [
    result.soldOut.length && P.soldout(result.soldOut.join(", ")),
    turn.notSold.length && P.notSold(turn.notSold.join(", ")),
    result.short.length && P.short(result.short.join(", ")),
    result.tooMuch.length && P.tooMuch(result.tooMuch.join(", ")),
    result.notInCart.length && P.notInCart(result.notInCart.join(", ")),
    ...asked.map((i) => (isOut(i.id) ? P.soldout(i.name) : P.price(i.name, i.price, i.unit || "piece"))),
  ].filter(Boolean).join(" ");
}

/** What just changed, said the way a person would ("Added 2 kilo Rice."), instead of reading the whole order back. */
export function changes(P, before, after) {
  const item = (id) => menu.items.find((i) => i.id === id), line = (c) => { const i = item(c.id); return lineText({ qty: c.qty, unit: i.unit, name: i.name, note: c.note }, true); };
  const old = new Map(before.map((c) => [c.id, c])), now = new Map(after.map((c) => [c.id, c]));
  const amount = (c, qty) => lineText({ qty, unit: item(c.id).unit, name: item(c.id).name }, true);
  const added = [], more = [], changed = [];
  for (const c of after) {
    const was = old.get(c.id);
    if (!item(c.id)) continue;
    if (!was) added.push(line(c));
    else if (c.qty > was.qty) more.push(P.moreOf(amount(c, r2(c.qty - was.qty)), fmtQty(c.qty, item(c.id).unit, true)));    // what went in, and what that makes
    else if (c.qty !== was.qty || c.note !== was.note) changed.push(line(c));
  }
  const removed = before.filter((c) => item(c.id) && !now.has(c.id)).map((c) => item(c.id).name);
  return [added.length && P.put(P.list(added)), ...more, changed.length && P.nowIs(P.list(changed)), removed.length && P.removed(P.list(removed))].filter(Boolean).join(" ");
}
