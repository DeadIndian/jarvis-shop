// What the staff agents know about orders: a day's totals and every order in it. Money is included only for those who may see it.
import { orders, menu, kitchenState } from "../orders.js";

const DAY = 86400000, LIST = 20;   // more would crowd the free model quota; any order can still be looked up by number
const startOfDay = (ago = 0) => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime() - ago * DAY; };
const clock = (t) => new Date(t).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false });
const STATUS = { awaiting_payment: "waiting for payment", scheduled: "booked for later", cooking: "being prepared", ready: "ready, not yet collected", delivered: "handed over", cancelled: "cancelled" };
const mine = () => orders.filter((o) => (o.shop || "canteen") === menu.id);
const who = (id) => kitchenState.chefs.find((c) => c.id === id)?.name;
const add = (into, key, n) => (into[key] = Math.round(((into[key] || 0) + n) * 100) / 100);

export function describe(o, money) {
  return { number: o.number, status: STATUS[o.status] || o.status, ordered_at: clock(o.createdAt), ...(o.readyAt ? { ready_at: clock(o.readyAt) } : {}), ...(o.table ? { table: o.table } : {}),
    items: o.lines.map((l) => `${l.qty} ${l.name}${l.note ? ` (${l.note})` : ""}${l.unavailable ? " (unavailable)" : ""}${who(l.doneBy) ? ` by ${who(l.doneBy)}` : ""}`).join(", "),
    ...(money ? { total: o.total, paid: !!o.paidAt } : {}) };
}
export const findOrder = (number, money) => { const o = mine().findLast((x) => x.number === Number(number)); return o ? describe(o, money) : null; };

/** One day, `ago` days back: counts, what was made and by whom, and its orders (the latest ones when there are many). */
export function daybook(ago = 0, money = false) {
  const from = startOfDay(ago), list = mine().filter((o) => o.createdAt >= from && o.createdAt < from + DAY), count = (...s) => list.filter((o) => s.includes(o.status)).length;
  const made = {}, by = {};
  for (const o of list) if (o.status !== "cancelled") for (const l of o.lines) {
    const n = l.unavailable ? 0 : ["ready", "delivered"].includes(o.status) ? l.qty : l.done || 0; if (!n) continue;
    add(made, l.name, n); if (who(l.doneBy)) add((by[who(l.doneBy)] ||= {}), l.name, n);
  }
  return {
    date: new Date(from).toDateString(), orders_taken: list.length, orders_done: count("ready", "delivered"), handed_over: count("delivered"), ready_not_collected: count("ready"), being_prepared: count("cooking"),
    booked_for_later: count("scheduled"), waiting_for_payment: count("awaiting_payment"), cancelled: count("cancelled"), items_made: made, ...(Object.keys(by).length ? { made_by_staff: by } : {}),
    ...(money ? { sales_rupees: list.filter((o) => o.paidAt && o.status !== "cancelled").reduce((s, o) => s + o.total, 0) } : {}),
    orders: list.slice(-LIST).map((o) => describe(o, money)), ...(list.length > LIST ? { orders_not_listed: list.length - LIST } : {}),
  };
}
export const doneEver = () => mine().filter((o) => o.status === "ready" || o.status === "delivered").length;
