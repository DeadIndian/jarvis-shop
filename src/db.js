// The database is Postgres. Set DATABASE_URL to the server; without it (tests and local development) an embedded Postgres
// (PGlite, a development dependency) keeps its files in data/pg, so there is nothing to install.
//
// Orders, their items, payments and the audit trail are rows that are never deleted; a shop's settings (catalog, kitchen,
// limits) are one JSON document per shop. The running server holds shops and their state in memory and writes changes
// behind, so ONE server process owns a database. Shops saved by the earlier JSON-file storage are imported on first start.
import { readFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { isMulti } from "./tenant.js";

export const dataDir = () => process.env.DATA_DIR || fileURLToPath(new URL("../data/", import.meta.url));
const SCHEMA = `
CREATE TABLE IF NOT EXISTS shops (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, profile TEXT NOT NULL, salt TEXT NOT NULL, pin_hash TEXT NOT NULL, plan JSON NOT NULL DEFAULT '{}', quick_join BOOLEAN NOT NULL DEFAULT FALSE, created_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), username TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','manager','counter','kitchen')), salt TEXT NOT NULL, pass_hash TEXT NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE, created_at BIGINT NOT NULL, last_login_at BIGINT, UNIQUE (shop_id, username));
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), user_id TEXT REFERENCES users(id), role TEXT NOT NULL, device TEXT, created_at BIGINT NOT NULL, last_seen_at BIGINT NOT NULL, expires_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS shop_state (shop_id TEXT PRIMARY KEY, data JSON NOT NULL, updated_at BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS orders (shop_id TEXT NOT NULL, id TEXT NOT NULL, number BIGINT NOT NULL, status TEXT NOT NULL, total DOUBLE PRECISION NOT NULL, source TEXT, method TEXT, created_at BIGINT NOT NULL, paid_at BIGINT, cancelled_at BIGINT, data JSONB NOT NULL, PRIMARY KEY (shop_id, id));
CREATE INDEX IF NOT EXISTS orders_by_time ON orders (shop_id, created_at DESC);
CREATE TABLE IF NOT EXISTS order_items (shop_id TEXT NOT NULL, order_id TEXT NOT NULL, line INTEGER NOT NULL, item_id TEXT NOT NULL, name TEXT NOT NULL, qty DOUBLE PRECISION NOT NULL, unit TEXT, price DOUBLE PRECISION NOT NULL, amount DOUBLE PRECISION NOT NULL, PRIMARY KEY (shop_id, order_id, line), FOREIGN KEY (shop_id, order_id) REFERENCES orders (shop_id, id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS transactions (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id TEXT NOT NULL, order_id TEXT NOT NULL, order_number BIGINT NOT NULL, method TEXT NOT NULL, provider TEXT NOT NULL, amount DOUBLE PRECISION NOT NULL, at BIGINT NOT NULL, actor TEXT, UNIQUE (shop_id, order_id), FOREIGN KEY (shop_id, order_id) REFERENCES orders (shop_id, id));
CREATE INDEX IF NOT EXISTS transactions_by_time ON transactions (shop_id, at DESC);
CREATE TABLE IF NOT EXISTS audit (id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY, shop_id TEXT NOT NULL, at BIGINT NOT NULL, user_id TEXT, actor TEXT NOT NULL, role TEXT, action TEXT NOT NULL, detail TEXT);
CREATE INDEX IF NOT EXISTS audit_by_time ON audit (shop_id, at DESC);
`;

// ---- connection: both drivers give query(sql, params) -> { rows, count } and tx(fn)
async function connect() {
  const url = process.env.DATABASE_URL;
  if (url) {
    const { default: pg } = await import("pg");
    pg.types.setTypeParser(20, Number);                                       // BIGINT (times in ms, counts) as numbers
    const pool = new pg.Pool({ connectionString: url, max: Number(process.env.DB_POOL) || 10 });
    pool.on("error", (e) => console.error("database connection lost:", e.message));
    const shape = (r) => ({ rows: r.rows || [], count: r.rowCount || 0 });
    return {
      query: async (sql, p) => shape(await pool.query(sql, p)),
      exec: (sql) => pool.query(sql),
      tx: async (fn) => {
        const c = await pool.connect();
        try { await c.query("BEGIN"); const r = await fn(async (sql, p) => shape(await c.query(sql, p))); await c.query("COMMIT"); return r; }
        catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
        finally { c.release(); }
      },
      close: () => pool.end(),
    };
  }
  let PGlite; try { ({ PGlite } = await import("@electric-sql/pglite")); } catch { throw new Error("DATABASE_URL is not set: point it at a Postgres database (see .env.example)"); }
  mkdirSync(dataDir(), { recursive: true });
  const lite = await PGlite.create(join(dataDir(), "pg"));
  const shape = (r) => ({ rows: r.rows, count: r.affectedRows || r.rows.length });
  return { query: async (sql, p) => shape(await lite.query(sql, p)), exec: (sql) => lite.exec(sql), tx: (fn) => lite.transaction((t) => fn(async (sql, p) => shape(await t.query(sql, p)))), close: () => lite.close() };
}

let conn = null, opening = null, hydrated = false;
export const shopRows = new Map();                            // id -> shop, the registry held in memory (see tenants.js)
const states = new Map();                                     // id -> the shop's state as last saved, as JSON text
let seen = new Map();                                         // what each order looked like when last written, so only changes are written again

/** Connects, creates the tables and reads shops and their state into memory. The server waits for this before it listens. */
export function ready() {
  return (opening ||= (async () => {
    conn = await connect();
    await conn.exec(SCHEMA);
    await importShops();
    for (const r of (await conn.query("SELECT * FROM shops ORDER BY created_at")).rows) shopRows.set(r.id, shopFromRow(r));
    await hydrate();
    hydrated = true;
  })().catch((e) => { opening = null; throw e; }));
}
export const shopFromRow = (s) => ({ id: s.id, code: s.code, name: s.name, profile: s.profile, salt: s.salt, pinHash: s.pin_hash, plan: s.plan, quickJoin: s.quick_join, createdAt: s.created_at });
export async function query(sql, params = []) { await ready(); return (await conn.query(sql, params)).rows; }
export async function exec(sql, params = []) { await ready(); return (await conn.query(sql, params)).count; }
export async function closeDb() {
  if (opening) { await opening.catch(() => {}); await settled().catch(() => {}); await conn?.close(); }
  conn = null; opening = null; hydrated = false; shopRows.clear(); states.clear(); pending.clear(); seen = new Map();
}

// ---- import from the earlier file storage (the files are left where they are, as a backup)
const readJson = (f) => { try { return JSON.parse(readFileSync(f, "utf8")); } catch (e) { if (e.code === "ENOENT") return null; throw e; } };
async function importShops() {
  if ((await conn.query("SELECT 1 FROM shops LIMIT 1")).rows.length) return;
  const reg = readJson(join(dataDir(), "tenants.json"));
  // shops from before staff accounts keep "join with the shop code" on, so their counter and kitchen devices keep working
  for (const s of Object.values(reg?.shops || {}))
    await conn.query("INSERT INTO shops (id, code, name, profile, salt, pin_hash, plan, quick_join, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE,$8)", [s.id, s.code, s.name, s.profile, s.salt, s.pinHash, JSON.stringify(s.plan || {}), s.createdAt || Date.now()]);
}
const legacyFile = (id) => (isMulti() ? join(dataDir(), "tenants", id + ".json") : join(dataDir(), "state.json"));

// ---- per-shop state: read from memory, written to the database behind
async function hydrate() {
  const orders = new Map();
  for (const r of (await conn.query("SELECT shop_id, id, data FROM orders ORDER BY shop_id, number")).rows) {
    if (!orders.has(r.shop_id)) orders.set(r.shop_id, []);
    orders.get(r.shop_id).push(r.data); seen.set(r.shop_id + "/" + r.id, JSON.stringify(r.data));
  }
  for (const r of (await conn.query("SELECT shop_id, data FROM shop_state")).rows) states.set(r.shop_id, JSON.stringify({ ...r.data, orders: orders.get(r.shop_id) || [] }));
}
export function loadState(id) {
  if (!hydrated && process.env.DATABASE_URL) throw new Error("database is not ready yet");   // never mistake "not read yet" for "empty shop"
  const json = states.get(id); if (json) return JSON.parse(json);
  const old = readJson(legacyFile(id)); if (!old) return null;
  saveState(id, old, "imported"); return old;
}
const pending = new Map();                                    // shop id -> payment provider to record, for shops with unwritten changes
let writing = null, retry = null;
export function saveState(id, state, provider) {
  states.set(id, JSON.stringify(state)); pending.set(id, provider || pending.get(id));
  pump().catch((e) => { console.error("could not save to the database, will retry:", e.message); retry ||= setTimeout(() => { retry = null; pump().catch(() => {}); }, 5000); });
}
/** Resolves once every saved change is in the database. */
export const settled = () => pump();
function pump() {
  return (writing ||= (async () => {
    await ready();                                            // also keeps the first write from starting before `writing` is set
    try {
      while (pending.size) {
        const [id, provider] = pending.entries().next().value; pending.delete(id);
        try { await write(id, states.get(id), provider); } catch (e) { if (!pending.has(id)) pending.set(id, provider); throw e; }
      }
    } finally { writing = null; }
  })());
}
async function write(id, json, provider) {
  const { orders = [], ...rest } = JSON.parse(json), written = [];
  await conn.tx(async (q) => {
    await q("INSERT INTO shop_state (shop_id, data, updated_at) VALUES ($1,$2,$3) ON CONFLICT (shop_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at", [id, JSON.stringify(rest), Date.now()]);
    for (const o of orders) {
      const key = id + "/" + o.id, text = JSON.stringify(o); if (seen.get(key) === text) continue;
      await saveOrder(q, id, o, text, provider); written.push([key, text]);
    }
  });
  for (const [k, v] of written) seen.set(k, v);
}
const whole = (v) => (v ? Math.round(v) : null);        // times are whole milliseconds in the tables; estimates and sample data can carry fractions
async function saveOrder(q, shop, o, text, provider) {
  await q(`INSERT INTO orders (shop_id, id, number, status, total, source, method, created_at, paid_at, cancelled_at, data) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
    ON CONFLICT (shop_id, id) DO UPDATE SET status = excluded.status, total = excluded.total, method = excluded.method, paid_at = excluded.paid_at, cancelled_at = excluded.cancelled_at, data = excluded.data`,
  [shop, o.id, o.number, o.status, o.total ?? 0, o.source || "counter", o.method || null, Math.round(o.createdAt ?? o.paidAt ?? Date.now()), whole(o.paidAt), whole(o.cancelledAt), text]);
  await q("DELETE FROM order_items WHERE shop_id = $1 AND order_id = $2", [shop, o.id]);
  for (const [i, l] of (o.lines || []).entries())
    await q("INSERT INTO order_items (shop_id, order_id, line, item_id, name, qty, unit, price, amount) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)", [shop, o.id, i, String(l.id), l.name || String(l.id), l.qty, l.unit || null, l.price ?? 0, l.amount ?? Math.round(l.qty * (l.price ?? 0))]);
  // the ledger: one payment per order, written once and never rewritten
  if (o.paidAt) await q("INSERT INTO transactions (shop_id, order_id, order_number, method, provider, amount, at, actor) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (shop_id, order_id) DO NOTHING",
    [shop, o.id, o.number, o.method || "upi", provider || (o.method === "cash" ? "cash" : process.env.PAYMENT_MODE || "mock"), o.total ?? 0, whole(o.paidAt), o.paidBy || null]);
}

// ---- audit trail: who did what. Never fails the request it describes.
export const audit = (shop, who, action, detail = "") =>
  exec("INSERT INTO audit (shop_id, at, user_id, actor, role, action, detail) VALUES ($1,$2,$3,$4,$5,$6,$7)", [shop, Date.now(), who?.userId || null, who?.name || "system", who?.role || null, action, String(detail).slice(0, 200)])
    .catch((e) => console.error("audit not saved:", e.message));
