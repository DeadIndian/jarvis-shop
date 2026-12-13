// What the owner sees of the past: every order with its payment and timeline, the payment ledger, and the audit trail.
import { query } from "./db.js";

const PAGE = 50;
const time = (v, fallback) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : fallback);   // the columns are whole milliseconds
const range = (q) => [time(q.from, 0), time(q.to, 8.64e15)];
const page = (q) => Math.min(1e6, Math.max(0, Math.floor(Number(q.page) || 0)));
const STATUSES = ["awaiting_payment", "scheduled", "cooking", "ready", "delivered", "cancelled"];

function filter(shop, q) {
  const args = [], arg = (v) => "$" + args.push(v), [from, to] = range(q);
  const where = [`o.shop_id = ${arg(shop)}`, `o.created_at >= ${arg(from)}`, `o.created_at < ${arg(to)}`];
  if (STATUSES.includes(q.status)) where.push(`o.status = ${arg(q.status)}`);
  if (q.paid === "yes") where.push("o.paid_at IS NOT NULL"); else if (q.paid === "no") where.push("o.paid_at IS NULL AND o.status != 'cancelled'");
  const text = String(q.q || "").trim().slice(0, 40);
  if (text) where.push(`(o.number::text = ${arg(text.replace(/^#/, ""))} OR EXISTS (SELECT 1 FROM order_items i WHERE i.shop_id = o.shop_id AND i.order_id = o.id AND i.name ILIKE ${arg("%" + text.replace(/[\\%_]/g, "\\$&") + "%")}))`);
  return { sql: where.join(" AND "), args };
}
const orderRow = (r) => {
  const o = r.data;
  return { number: o.number, status: o.status, total: o.total, source: o.source || "counter", table: o.table, createdAt: o.createdAt ?? o.paidAt, startedAt: o.startedAt, paidAt: o.paidAt, readyAt: o.readyAt, deliveredAt: o.deliveredAt, cancelledAt: o.cancelledAt, expired: !!o.expired,
    createdBy: o.createdBy, paidBy: o.paidBy, deliveredBy: o.deliveredBy, cancelledBy: o.cancelledBy, review: o.review,
    lines: (o.lines || []).map((l) => ({ name: l.name, qty: l.qty, unit: l.unit, amount: l.amount ?? Math.round(l.qty * l.price), note: l.note, unavailable: l.unavailable })),
    payment: r.method ? { method: r.method, provider: r.provider, amount: r.amount, at: r.at } : null };
};
const SELECT = "SELECT o.data, t.method, t.provider, t.amount, t.at FROM orders o LEFT JOIN transactions t ON t.shop_id = o.shop_id AND t.order_id = o.id WHERE ";

export async function orderHistory(shop, q = {}, limit = PAGE) {
  const f = filter(shop, q), n = f.args.length;
  const [sum] = await query(`SELECT COUNT(*) AS orders, COALESCE(SUM(o.total) FILTER (WHERE o.paid_at IS NOT NULL), 0) AS collected, COALESCE(SUM(o.total) FILTER (WHERE o.paid_at IS NULL AND o.status != 'cancelled'), 0) AS pending, COUNT(*) FILTER (WHERE o.status = 'cancelled') AS cancelled FROM orders o WHERE ${f.sql}`, f.args);
  const rows = await query(`${SELECT}${f.sql} ORDER BY o.created_at DESC, o.number DESC LIMIT $${n + 1} OFFSET $${n + 2}`, [...f.args, limit, page(q) * limit]);
  return { orders: rows.map(orderRow), summary: sum, page: page(q), pages: Math.ceil(sum.orders / limit) };
}

export async function paymentHistory(shop, q = {}) {
  const [from, to] = range(q), args = [shop, from, to], where = "shop_id = $1 AND at >= $2 AND at < $3";
  const methods = await query(`SELECT method, provider, COUNT(*) AS count, SUM(amount) AS amount FROM transactions WHERE ${where} GROUP BY method, provider ORDER BY amount DESC`, args);
  const count = methods.reduce((s, m) => s + m.count, 0);
  const payments = await query(`SELECT id, order_number AS number, method, provider, amount, at, actor FROM transactions WHERE ${where} ORDER BY at DESC, id DESC LIMIT $4 OFFSET $5`, [...args, PAGE, page(q) * PAGE]);
  return { payments, methods, total: methods.reduce((s, m) => s + m.amount, 0), count, page: page(q), pages: Math.ceil(count / PAGE) };
}

export async function auditLog(shop, q = {}) {
  const [{ n }] = await query("SELECT COUNT(*) AS n FROM audit WHERE shop_id = $1", [shop]);
  const entries = await query("SELECT id, at, actor, role, action, detail FROM audit WHERE shop_id = $1 ORDER BY at DESC, id DESC LIMIT $2 OFFSET $3", [shop, PAGE, page(q) * PAGE]);
  return { entries, page: page(q), pages: Math.ceil(n / PAGE) };
}

// ---- spreadsheet export. A cell that starts like a formula is quoted so a spreadsheet will not run it.
const cell = (v) => { let s = v == null ? "" : String(v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const when = (ms) => (ms ? new Date(ms).toLocaleString("sv-SE") : "");
export async function ordersCsv(shop, q = {}) {
  const head = ["order", "placed", "status", "items", "total", "paid at", "method", "provider", "taken by", "billed by", "source"];
  const rows = (await orderHistory(shop, { ...q, page: 0 }, 10000)).orders.map((o) => [o.number, when(o.createdAt), o.status, o.lines.map((l) => `${l.qty} ${l.name}`).join("; "), o.total, when(o.paidAt), o.payment?.method, o.payment?.provider, o.createdBy, o.paidBy, o.source]);
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n";
}
