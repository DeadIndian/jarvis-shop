// Shop registry for multi-shop mode, plus the signed links that need no sign-in (pay, track, self-order). Staff accounts and sessions
// are in auth.js, roles and permissions in rbac.js.
import { randomBytes, createHmac, scrypt, timingSafeEqual } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import { db, dataDir, closeDb } from "./db.js";
import { profiles } from "./orders.js";
import { isMulti } from "./tenant.js";

export { ROLES, can } from "./rbac.js";
export const resetRegistry = () => { closeDb(); secret = null; };

const shopRow = (s) => s && { id: s.id, code: s.code, name: s.name, profile: s.profile, salt: s.salt, pinHash: s.pin_hash, plan: JSON.parse(s.plan), quickJoin: !!s.quick_join, createdAt: s.created_at };
const ALPHA = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => { let c; do { c = Array.from(randomBytes(6), (b) => ALPHA[b % ALPHA.length]).join(""); } while (shopByCode(c)); return c; };
const hashPin = (pin, salt) => new Promise((ok, no) => scrypt(String(pin), salt, 32, (e, k) => (e ? no(e) : ok(k.toString("hex")))));   // async: hashing must not block the event loop for other shops

export async function createShop({ name, profile, pin }, code, { quickJoin = true } = {}) {   // code: only for the test shop, never from a signup request
  name = String(name || "").trim();
  if (name.length < 2 || name.length > 40) throw new Error("shop name must be 2-40 characters");
  if (!profiles[profile]) throw new Error("unknown shop type");
  if (!/^\d{4,6}$/.test(String(pin || ""))) throw new Error("owner PIN must be 4-6 digits");
  const id = "s_" + randomBytes(5).toString("hex"), salt = randomBytes(8).toString("hex"), pinHash = await hashPin(pin, salt);
  db().prepare("INSERT INTO shops (id, code, name, profile, salt, pin_hash, quick_join, created_at) VALUES (?,?,?,?,?,?,?,?)").run(id, code || newCode(), name, profile, salt, pinHash, quickJoin ? 1 : 0, Date.now());
  return getShop(id);
}

// ---- test shop: a published code and owner PIN, so anyone can try an install without signing up (only when DEMO_SHOP is on)
export const DEMO = { code: "ZQ8N3B", pin: "123456", name: "Test Shop", profile: "kirana" };
export const demoOn = () => isMulti() && /^(1|true|yes|on)$/i.test(process.env.DEMO_SHOP || "");
/** Creates the test shop once. Returns it when newly created, null when it already exists. */
export const ensureDemoShop = async () => (shopByCode(DEMO.code) ? null : createShop(DEMO, DEMO.code));

export const getShop = (id) => shopRow(db().prepare("SELECT * FROM shops WHERE id = ?").get(String(id))) || null;
export const shopByCode = (code) => shopRow(db().prepare("SELECT * FROM shops WHERE code = ?").get(String(code || "").trim().toUpperCase())) || null;
export const listShops = () => db().prepare("SELECT * FROM shops ORDER BY created_at").all().map(shopRow);
export const setQuickJoin = (id, on) => db().prepare("UPDATE shops SET quick_join = ? WHERE id = ?").run(on ? 1 : 0, id);
export const pinOkFor = async (shop, pin) => { try { return timingSafeEqual(Buffer.from(await hashPin(pin, shop.salt), "hex"), Buffer.from(shop.pinHash, "hex")); } catch { return false; } };
export const publicShop = (s) => ({ id: s.id, name: s.name, profile: s.profile, code: s.code, createdAt: s.createdAt });

// ---- signed tokens
let secret = null;
function key() {
  if (secret) return secret; if (process.env.TOKEN_SECRET) return (secret = process.env.TOKEN_SECRET);
  const f = join(dataDir(), "secret.key"); if (existsSync(f)) return (secret = readFileSync(f, "utf8").trim());
  mkdirSync(dataDir(), { recursive: true }); secret = randomBytes(32).toString("hex"); writeFileSync(f, secret, { mode: 0o600 }); return secret;
}
const b64 = (x) => Buffer.from(x).toString("base64url"), mac = (p) => createHmac("sha256", key()).update(p).digest("base64url");
/** Signed, stateless link token for paying one order: no login needed, valid only for that shop + order. */
export const payToken = (shopId, orderId) => { const p = b64(JSON.stringify({ s: shopId, o: orderId })); return p + "." + mac("pay." + p); };
/** Signed start-of-ordering stamp for the self-order page: proves when this customer began, so the time limit cannot be dodged by the browser. */
export const selfToken = (shopId, t = Date.now(), x = 0, n = randomBytes(6).toString("hex")) => { const p = b64(JSON.stringify({ s: shopId, t, n, ...(x ? { x: 1 } : {}) })); return p + "." + mac("self." + p); };
export function verifySelf(token) {
  const [p, sig] = String(token || "").split("."); if (!p || !sig) return null;
  const want = mac("self." + p); if (sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try { const d = JSON.parse(Buffer.from(p, "base64url").toString()); return d.s && d.t ? { shop: d.s, at: d.t, ext: !!d.x, id: d.n || String(d.t) } : null; } catch { return null; }
}
export function verifyPayToken(token) {
  const [p, sig] = String(token || "").split("."); if (!p || !sig) return null;
  const want = mac("pay." + p); if (sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  try { const d = JSON.parse(Buffer.from(p, "base64url").toString()); return d.s && d.o ? { shop: d.s, order: d.o } : null; } catch { return null; }
}
// ---- brute-force / abuse throttles (in memory; per process)
const fails = new Map(), signups = new Map();
export const locked = (k) => { const f = fails.get(k); return !!f && f.n >= 5 && Date.now() < f.until; };
export const failed = (k) => { const f = fails.get(k) || { n: 0 }; f.n++; f.until = Date.now() + 5 * 60e3; fails.set(k, f); };
export const cleared = (k) => fails.delete(k);
export function signupAllowed(ip) { const now = Date.now(), a = (signups.get(ip) || []).filter((t) => now - t < 36e5); if (a.length >= (+process.env.SIGNUPS_PER_HOUR || 10)) return false; a.push(now); signups.set(ip, a); return true; }
