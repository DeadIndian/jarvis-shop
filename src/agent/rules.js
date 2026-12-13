import { menu } from "../orders.js";
import { emptyTurn } from "./guard.js";

// Offline parser, used when no model is configured or every model call fails. It understands quantities with units ("half kilo rice", "250 grams dal", "2 packets maggi", "rice 2 kg")
const NUM = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, ek: 1, do: 2, teen: 3, char: 4, paanch: 5, half: 0.5, aadha: 0.5, adha: 0.5, quarter: 0.25, paav: 0.25, pav: 0.25 };
const QTY = "(\\d+(?:\\.\\d+)?|" + Object.keys(NUM).join("|") + ")\\s*(kgs?|kilos?|kilograms?|gms?|grams?|ml|l|litres?|liters?|packets?|packs?|pieces?|plates?|dozen)?\\s*(?:of\\s+)?";
const ADJ = "(ripe|fresh|raw|organic|small|big|large|loose|green|cold|hot|sweet|less sugar|no sugar|extra spicy)";
const BRAND = "tata|aashirvaad|amul|fortune|saffola|nestle|britannia|parle|surf|lux|dettol";
const ADJ_BEFORE = new RegExp("\\b(" + ADJ.slice(1, -1) + "|" + BRAND + ")\\s+$"); const BEFORE = new RegExp(QTY + "(?:" + ADJ + "\\s+)?$"), AFTER = new RegExp("^\\s*(?:(?:[:x-]|by)\\s*)?" + QTY), ADJ_AFTER = new RegExp("^[^,.;]{0,12}?\\b" + ADJ + "\\b");
const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function toUnit(n, u, item) {
  u = (u || "").replace(/s$/, ""); if (u === "dozen") return n * 12;
  if (["g", "gm", "gram"].includes(u) || u === "ml") return item.unit === "kg" || item.unit === "litre" ? n / 1000 : n;
  return n;
}
export function rulesParse(text, cart = []) {
  const t = text.toLowerCase(), items = {}, note = {};
  const pairs = menu.items.flatMap((m) => [m.name, ...m.aliases].map((a) => ({ m, a: a.toLowerCase() }))).sort((x, y) => y.a.length - x.a.length);
  const used = [], hits = [];
  for (const { m, a } of pairs) {
    if (m.id in items) continue;
    const re = /^[\x00-\x7f]+$/.test(a) ? new RegExp(`(?<![a-z])${esc(a)}(?:e?s)?(?![a-z])`) : new RegExp(esc(a)); const mm = re.exec(t); if (!mm) continue;
    const s0 = mm.index, e0 = s0 + mm[0].length; if (used.some(([x, y]) => s0 < y && e0 > x)) continue; used.push([s0, e0]);
    const b = BEFORE.exec(t.slice(Math.max(0, s0 - 40), s0)), f = !b && AFTER.exec(t.slice(e0, e0 + 30));
    const g = b || f; const q = g ? toUnit(isNaN(+g[1]) ? NUM[g[1]] : +g[1], g[2], m) : null;
    items[m.id] = q == null ? null : Math.round(q * 100) / 100; const n = (b && b[3]) || ADJ_BEFORE.exec(t.slice(Math.max(0, s0 - 16), s0))?.[1] || ADJ_AFTER.exec(t.slice(e0, e0 + 24))?.[1]; if (n) note[m.id] = n; hits.push(m.id);
  }
  const turn = emptyTurn(), found = Object.keys(items);
  const reducing = /\b(reduce|decrease|subtract|less)\b/.test(t), removing = /\b(remove|cancel|delete|take out|without)\b/.test(t);
  const setting = /\b(make (it|that)|change|should be|instead|only)\b/.test(t), asking = /\b(price|cost|rate|how much)\b/.test(t);
  turn.clear = /\b(cancel (everything|all|order)|clear|reset)\b/.test(t);
  turn.checkout = !removing && !reducing && /\b(pay|bill|that's all|that is all|that's it|done|bas|checkout|nothing else|total)\b/.test(t);
  for (const id of found) {
    const qty = items[id], have = cart.some((c) => c.id === id);
    if (asking && qty == null) turn.priceAsked.push(id);
    else if (reducing || removing) turn.ops.push({ action: qty == null && removing ? "remove" : "reduce", id, qty: qty ?? 1, note: "" });
    else turn.ops.push({ action: setting && have && qty != null ? "set" : "add", id, qty: qty ?? 1, note: note[id] || "" });
  }
  // "make it three": no item named, so it means the last line of the cart
  const n = !found.length && setting && cart.length && new RegExp(QTY).exec(t.replace(/^.*?\b(make (it|that)|change (it|that)( to)?|should be)\b/, ""));
  if (n) { const last = cart.at(-1), item = menu.items.find((i) => i.id === last.id); if (item) turn.ops.push({ action: "set", id: last.id, qty: toUnit(isNaN(+n[1]) ? NUM[n[1]] : +n[1], n[2], item), note: "" }); }
  return turn;
}
