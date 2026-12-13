// What the owner sees of the past: every order with its payment and timeline, the payment ledger, and the audit trail.
import { db } from "./db.js";

const PAGE = 50;
const range = (q) => { const from = Number(q.from) || 0, to = Number(q.to) || 8.64e15; return [from, to]; };
const page = (q) => Math.max(0, Math.floor(Number(q.page) || 0));
const STATUSES = ["awaiting_payment", "scheduled", "cooking", "ready", "delivered", "cancelled"];

function filter(shop, q) {
  const [from, to] = range(q), where = ["o.shop_id = ?", "o.created_at >= ?", "o.created_at < ?"], args = [shop, from, to];
  if (STATUSES.includes(q.status)) { where.push("o.status = ?"); args.push(q.status); }
  if (q.paid === "yes") where.push("o.paid_at IS NOT NULL"); else if (q.paid === "no") where.push("o.paid_at IS NULL AND o.status != 'cancelled'");
  const text = String(q.q || "").trim().slice(0, 40);
  if (text) {
    where.push("(CAST(o.number AS TEXT) = ? OR EXISTS (SELECT 1 FROM order_items i WHERE i.shop_id = o.shop_id AND i.order_id = o.id AND i.name LIKE ? ESCAPE '\\'))");
    args.push(text.replace(/^#/, ""), "%" + text.replace(/[\\%_]/g, "\\$&") + "%");
  }
  return { sql: where.join(" AND "), args };
}
const orderRow = (r) => {
  const o = JSON.parse(r.data);
  return { number: o.number, status: o.status, total: o.total, source: o.source || "counter", table: o.table, createdAt: o.createdAt ?? o.paidAt, startedAt: o.startedAt, paidAt: o.paidAt, readyAt: o.readyAt, deliveredAt: o.deliveredAt, cancelledAt: o.cancelledAt, expired: !!o.expired,
    createdBy: o.createdBy, paidBy: o.paidBy, deliveredBy: o.deliveredBy, cancelledBy: o.cancelledBy, review: o.review,
    lines: (o.lines || []).map((l) => ({ name: l.name, qty: l.qty, unit: l.unit, amount: l.amount ?? Math.round(l.qty * l.price), note: l.note, unavailable: l.unavailable })),
    payment: r.method ? { method: r.method, provider: r.provider, amount: r.amount, at: r.at } : null };
};
const SELECT = "SELECT o.data, t.method, t.provider, t.amount, t.at FROM orders o LEFT JOIN transactions t ON t.shop_id = o.shop_id AND t.order_id = o.id WHERE ";

export function orderHistory(shop, q = {}, limit = PAGE) {
  const f = filter(shop, q);
  const sum = db().prepare(`SELECT COUNT(*) orders, COALESCE(SUM(CASE WHEN o.paid_at IS NOT NULL THEN o.total END), 0) collected, COALESCE(SUM(CASE WHEN o.paid_at IS NULL AND o.status != 'cancelled' THEN o.total END), 0) pending, COALESCE(SUM(o.status = 'cancelled'), 0) cancelled FROM orders o WHERE ${f.sql}`).get(...f.args);
  const rows = db().prepare(SELECT + f.sql + " ORDER BY o.created_at DESC, o.number DESC LIMIT ? OFFSET ?").all(...f.args, limit, page(q) * limit);
  return { orders: rows.map(orderRow), summary: { ...sum }, page: page(q), pages: Math.ceil(sum.orders / limit) };
}

export function paymentHistory(shop, q = {}) {
  const [from, to] = range(q), args = [shop, from, to], where = "shop_id = ? AND at >= ? AND at < ?";
  const methods = db().prepare(`SELECT method, provider, COUNT(*) count, SUM(amount) amount FROM transactions WHERE ${where} GROUP BY method, provider ORDER BY amount DESC`).all(...args).map((r) => ({ ...r }));
  const count = methods.reduce((s, m) => s + m.count, 0);
  const rows = db().prepare(`SELECT id, order_number AS number, method, provider, amount, at, actor FROM transactions WHERE ${where} ORDER BY at DESC, id DESC LIMIT ? OFFSET ?`).all(...args, PAGE, page(q) * PAGE).map((r) => ({ ...r }));
  return { payments: rows, methods, total: methods.reduce((s, m) => s + m.amount, 0), count, page: page(q), pages: Math.ceil(count / PAGE) };
}

export function auditLog(shop, q = {}) {
  const total = db().prepare("SELECT COUNT(*) n FROM audit WHERE shop_id = ?").get(shop).n;
  const entries = db().prepare("SELECT id, at, actor, role, action, detail FROM audit WHERE shop_id = ? ORDER BY at DESC, id DESC LIMIT ? OFFSET ?").all(shop, PAGE, page(q) * PAGE).map((r) => ({ ...r }));
  return { entries, page: page(q), pages: Math.ceil(total / PAGE) };
}

// ---- spreadsheet export. A cell that starts like a formula is quoted so a spreadsheet will not run it.
const cell = (v) => { let s = v == null ? "" : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const when = (ms) => (ms ? new Date(ms).toLocaleString("sv-SE") : "");
export function ordersCsv(shop, q = {}) {
  const head = ["order", "placed", "status", "items", "total", "paid at", "method", "provider", "taken by", "billed by", "source"];
  const rows = orderHistory(shop, { ...q, page: 0 }, 10000).orders.map((o) => [o.number, when(o.createdAt), o.status, o.lines.map((l) => `${l.qty} ${l.name}`).join("; "), o.total, when(o.paidAt), o.payment?.method, o.payment?.provider, o.createdBy, o.paidBy, o.source]);
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n";
}
