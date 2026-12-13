// Applies a checked turn to the cart. Plain code, no model: the same turn and cart always give the same result.
import { menu, isOut } from "../orders.js";
import { fmtQty, lineText } from "../units.js";

const MAX = 50;                                            // more than this of one item is almost certainly a mishearing
const r2 = (x) => Math.round(x * 100) / 100;
const divisible = (item) => item.unit === "kg" || item.unit === "litre";

// A special request can be for only some of a line: "1 without onion" on two dosas. The number in front says how many; no number means all.
const norm = (s) => s.toLowerCase().replace(/\b(without|with no)\b/g, "no").replace(/[^\p{L}\p{M}\p{N} ]/gu, "").replace(/s\b/g, "").replace(/\s+/g, " ").trim();
const PLAIN = /^(the )?(plain|normal|regular|ordinary|simple|other)\b/i;
const notesOf = (c) => String(c?.note || "").split(/,\s*/).filter(Boolean).map((s) => { const m = /^(\d+) (.+)$/.exec(s); return m && +m[1] > 0 && +m[1] < c.qty ? { n: +m[1], text: m[2] } : { n: c.qty, text: s }; });
const noteText = (notes, qty) => notes.filter((x) => x.n > 0).map((x) => (x.n >= qty ? x.text : `${x.n} ${x.text}`)).join(", ");
/** The note of a line after `op` takes it from `have` to `next`, or null when the line is mixed and nobody said which ones are meant. */
function noteAfter(have, op, next, amount) {
  const notes = notesOf(have), same = op.note && notes.find((x) => norm(x.text) === norm(op.note)), mixed = notes.some((x) => x.n < have.qty);
  const put = (n) => { if (!op.note) return; if (same) same.n = n; else notes.push({ n, text: op.note }); };
  if (op.action === "note") { if (!op.note) return ""; put(Math.min(next, op.noteQty || next)); }
  else if (op.action === "add") put(Math.min(next, (same?.n || 0) + (op.noteQty || amount)));
  else if (op.action === "set") {
    if (next < (have?.qty || 0) && op.note) return noteText([{ n: op.noteQty || next, text: op.note }], next);
    if (next < (have?.qty || 0) && mixed) return null;
    notes.forEach((x) => { if (x.n >= have.qty) x.n = next; }); put(Math.min(next, op.noteQty || next));
  } else if (mixed) {                                        // reduce
    if (same) same.n -= amount; else if (!PLAIN.test(op.note)) return null;
  }
  return noteText(notes, next);
}
/** A tap sets a quantity outright: the ones without a request go first. */
export const withQty = (c, qty) => { const note = noteText(notesOf(c).map((x) => ({ ...x, n: x.n >= c.qty ? qty : Math.min(x.n, qty) })), qty); return { id: c.id, qty, ...(note ? { note } : {}) }; };

export function applyTurn(cart, turn) {
  const byId = new Map(menu.items.map((i) => [i.id, i]));
  const lines = new Map((turn.clear ? [] : cart).map((c) => [c.id, { qty: c.qty, note: c.note }]));
  const soldOut = [], tooMuch = [], notInCart = [], short = [], which = [];
  let changed = turn.clear && cart.length > 0;
  for (const op of turn.ops) {
    const item = byId.get(op.id); if (!item) continue;
    const have = lines.get(op.id);
    if (["reduce", "remove", "note"].includes(op.action) && !have) { notInCart.push(item.name); continue; }
    // "remove the one without onion" takes away only those
    const part = op.action === "remove" && op.note && notesOf(have).some((x) => x.n < have.qty);
    if (op.action === "remove" && !part) { lines.delete(op.id); changed = true; continue; }
    const noted = part && (PLAIN.test(op.note) ? have.qty - notesOf(have).reduce((s, x) => s + x.n, 0) : notesOf(have).find((x) => norm(x.text) === norm(op.note))?.n);
    const amount = part ? Math.max(1, noted || 1) : divisible(item) ? op.qty : Math.max(1, Math.round(op.qty));
    const next = r2(op.action === "set" ? amount : op.action === "add" ? (have?.qty || 0) + amount : op.action === "note" ? have.qty : have.qty - amount);
    if (next > (have?.qty || 0) && isOut(op.id)) { soldOut.push(item.name); continue; }
    if (next > MAX) { tooMuch.push(`${fmtQty(MAX, item.unit, true)} ${item.name}`); continue; }
    if (item.stock != null && next > (have?.qty || 0) && next > item.stock) { short.push(`${fmtQty(item.stock, item.unit, true)} ${item.name}`); continue; }
    const note = divisible(item) || next <= 0 ? op.note || have?.note : noteAfter(have, part ? { ...op, action: "reduce" } : op, next, amount);
    if (note === null) { which.push({ id: op.id, notes: notesOf(have).map((x) => x.text) }); continue; }
    if (next > 0) lines.set(op.id, { qty: next, note }); else lines.delete(op.id);
    changed ||= next !== have?.qty || (note || "") !== (have?.note || "");
  }
  return { cart: [...lines].map(([id, c]) => ({ id, qty: c.qty, ...(c.note ? { note: c.note } : {}) })), changed, soldOut, tooMuch, notInCart, short, which };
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
    question(P, turn, result),
  ].filter(Boolean).join(" ");
}

/** The one thing that must be asked back: which item, or which of two that differ only in a request. "What do you have?" is answered here too. */
export function question(P, { offer: ids = [], unclear = [] }, result) {
  const name = (id) => menu.items.find((i) => i.id === id)?.name, mixed = result.which[0], offer = ids.filter((id) => !isOut(id)).map(name);
  if (mixed) return P.which(P.either([`${P.plain} ${name(mixed.id)}`, ...mixed.notes.map((n) => `${name(mixed.id)} ${n}`)]));
  if (unclear.length) return P.which(P.either(unclear.map(name)));
  return offer.length ? P.have(P.list(offer)) : "";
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
    else if (c.qty > was.qty && (!c.note || c.note === was.note)) more.push(P.moreOf(amount(c, r2(c.qty - was.qty)), fmtQty(c.qty, item(c.id).unit, true)));    // what went in, and what that makes
    else if (c.qty !== was.qty || c.note !== was.note) changed.push(line(c));
  }
  const removed = before.filter((c) => item(c.id) && !now.has(c.id)).map((c) => item(c.id).name);
  return [added.length && P.put(P.list(added)), ...more, changed.length && P.nowIs(P.list(changed)), removed.length && P.removed(P.list(removed))].filter(Boolean).join(" ");
}
