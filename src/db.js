// The database: one SQLite file (data/chitragupta.db) through Node's built-in node:sqlite, so there is nothing to install or run.
// Orders, their items, payments and the audit trail are real rows that are never deleted; a shop's settings (catalog, kitchen,
// limits) stay one document per shop. Shops saved by the earlier JSON-file storage are imported the first time they are read.
import { DatabaseSync } from "node:sqlite";
import { readFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { isMulti } from "./tenant.js";

export const dataDir = () => process.env.DATA_DIR || fileURLToPath(new URL("../data/", import.meta.url));
const SCHEMA = `
CREATE TABLE IF NOT EXISTS shops (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, profile TEXT NOT NULL, salt TEXT NOT NULL, pin_hash TEXT NOT NULL, plan TEXT NOT NULL DEFAULT '{}', quick_join INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), username TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','manager','counter','kitchen')), salt TEXT NOT NULL, pass_hash TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, last_login_at INTEGER, UNIQUE (shop_id, username));
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), user_id TEXT REFERENCES users(id), role TEXT NOT NULL, device TEXT, created_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS shop_state (shop_id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS orders (shop_id TEXT NOT NULL, id TEXT NOT NULL, number INTEGER NOT NULL, status TEXT NOT NULL, total REAL NOT NULL, source TEXT, method TEXT, created_at INTEGER NOT NULL, paid_at INTEGER, cancelled_at INTEGER, data TEXT NOT NULL, PRIMARY KEY (shop_id, id));
CREATE INDEX IF NOT EXISTS orders_by_time ON orders (shop_id, created_at DESC);
CREATE TABLE IF NOT EXISTS order_items (shop_id TEXT NOT NULL, order_id TEXT NOT NULL, line INTEGER NOT NULL, item_id TEXT NOT NULL, name TEXT NOT NULL, qty REAL NOT NULL, unit TEXT, price REAL NOT NULL, amount REAL NOT NULL, PRIMARY KEY (shop_id, order_id, line));
CREATE TABLE IF NOT EXISTS transactions (id INTEGER PRIMARY KEY, shop_id TEXT NOT NULL, order_id TEXT NOT NULL, order_number INTEGER NOT NULL, method TEXT NOT NULL, provider TEXT NOT NULL, amount REAL NOT NULL, at INTEGER NOT NULL, actor TEXT, UNIQUE (shop_id, order_id));
CREATE INDEX IF NOT EXISTS transactions_by_time ON transactions (shop_id, at DESC);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, shop_id TEXT NOT NULL, at INTEGER NOT NULL, user_id TEXT, actor TEXT NOT NULL, role TEXT, action TEXT NOT NULL, detail TEXT);
CREATE INDEX IF NOT EXISTS audit_by_time ON audit (shop_id, at DESC);
`;

let conn = null, seen = new Map();                            // seen: what each order looked like when last written, so only changes are written again
export function db() {
  if (conn) return conn;
  mkdirSync(dataDir(), { recursive: true });
  conn = new DatabaseSync(join(dataDir(), "chitragupta.db"));
  conn.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  conn.exec(SCHEMA);
  importShops(conn);
  return conn;
}
export const closeDb = () => { conn?.close(); conn = null; seen = new Map(); };

export function tx(fn) {
  const d = db(); d.exec("BEGIN IMMEDIATE");
  try { const r = fn(d); d.exec("COMMIT"); return r; } catch (e) { d.exec("ROLLBACK"); throw e; }
}

// ---- import from the earlier file storage (the files are left where they are, as a backup)
const readJson = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
function importShops(d) {
  if (d.prepare("SELECT 1 FROM shops LIMIT 1").get()) return;
  const reg = readJson(join(dataDir(), "tenants.json"));
  // shops from before staff accounts keep "join with the shop code" on, so their counter and kitchen devices keep working
  const add = d.prepare("INSERT INTO shops (id, code, name, profile, salt, pin_hash, plan, quick_join, created_at) VALUES (?,?,?,?,?,?,?,1,?)");
  for (const s of Object.values(reg?.shops || {})) add.run(s.id, s.code, s.name, s.profile, s.salt, s.pinHash, JSON.stringify(s.plan || {}), s.createdAt || Date.now());
}
const legacyFile = (id) => (isMulti() ? join(dataDir(), "tenants", id + ".json") : join(dataDir(), "state.json"));

// ---- per-shop state
export function loadState(id) {
  const row = db().prepare("SELECT data FROM shop_state WHERE shop_id = ?").get(id);
  if (!row) { const old = readJson(legacyFile(id)); if (!old) return null; saveState(id, old, "imported"); return loadState(id); }
  const orders = db().prepare("SELECT data FROM orders WHERE shop_id = ? ORDER BY number").all(id).map((r) => JSON.parse(r.data));
  return { ...JSON.parse(row.data), orders };
}
export function saveState(id, state, provider) {
  const { orders = [], ...rest } = state, written = [];
  tx((d) => {
    d.prepare("INSERT INTO shop_state (shop_id, data, updated_at) VALUES (?,?,?) ON CONFLICT (shop_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at").run(id, JSON.stringify(rest), Date.now());
    for (const o of orders) {
      const key = id + "/" + o.id, json = JSON.stringify(o); if (seen.get(key) === json) continue;
      saveOrder(d, id, o, json, provider); written.push([key, json]);
    }
  });
  for (const [k, v] of written) seen.set(k, v);
}
function saveOrder(d, shop, o, json, provider) {
  d.prepare(`INSERT INTO orders (shop_id, id, number, status, total, source, method, created_at, paid_at, cancelled_at, data) VALUES (?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT (shop_id, id) DO UPDATE SET status = excluded.status, total = excluded.total, method = excluded.method, paid_at = excluded.paid_at, cancelled_at = excluded.cancelled_at, data = excluded.data`)
    .run(shop, o.id, o.number, o.status, o.total ?? 0, o.source || "counter", o.method || null, o.createdAt ?? o.paidAt ?? Date.now(), o.paidAt || null, o.cancelledAt || null, json);
  d.prepare("DELETE FROM order_items WHERE shop_id = ? AND order_id = ?").run(shop, o.id);
  const item = d.prepare("INSERT INTO order_items (shop_id, order_id, line, item_id, name, qty, unit, price, amount) VALUES (?,?,?,?,?,?,?,?,?)");
  (o.lines || []).forEach((l, i) => item.run(shop, o.id, i, String(l.id), l.name || String(l.id), l.qty, l.unit || null, l.price ?? 0, l.amount ?? Math.round(l.qty * (l.price ?? 0))));
  // the ledger: one payment per order, written once and never rewritten
  if (o.paidAt) d.prepare("INSERT OR IGNORE INTO transactions (shop_id, order_id, order_number, method, provider, amount, at, actor) VALUES (?,?,?,?,?,?,?,?)")
    .run(shop, o.id, o.number, o.method || "upi", provider || (o.method === "cash" ? "cash" : process.env.PAYMENT_MODE || "mock"), o.total ?? 0, o.paidAt, o.paidBy || null);
}

// ---- audit trail: who did what
export const audit = (shop, who, action, detail = "") =>
  db().prepare("INSERT INTO audit (shop_id, at, user_id, actor, role, action, detail) VALUES (?,?,?,?,?,?,?)").run(shop, Date.now(), who?.userId || null, who?.name || "system", who?.role || null, action, String(detail).slice(0, 200));
