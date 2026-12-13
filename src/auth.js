// Staff accounts and sign-in sessions. A session is a random token kept (hashed) in the database, so it can be ended at any time:
// signing out, disabling a person or changing a password takes effect on the next request.
import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { db } from "./db.js";
import { ROLES } from "./rbac.js";

const hash = (secret, salt) => new Promise((ok, no) => scrypt(String(secret), salt, 32, (e, k) => (e ? no(e) : ok(k.toString("hex")))));
const sha = (t) => createHash("sha256").update(t).digest("hex");
const view = (u) => u && { id: u.id, username: u.username, name: u.name, role: u.role, active: !!u.active, createdAt: u.created_at, lastLoginAt: u.last_login_at };
const fail = (message) => { throw Object.assign(new Error(message), { expected: true }); };

export function checkAccount({ username, name, password, role }) {
  const u = String(username || "").trim().toLowerCase(), n = String(name || "").trim();
  if (!/^[a-z0-9._-]{3,30}$/.test(u)) fail("username must be 3 to 30 letters, numbers, dots or dashes");
  if (n.length < 2 || n.length > 40) fail("name must be 2 to 40 characters");
  if (!ROLES.includes(role)) fail("choose a role");
  if (String(password || "").length < 8 || String(password).length > 200) fail("password must be at least 8 characters");
  return { username: u, name: n, role };
}
export async function createUser(shopId, input) {
  const a = checkAccount(input), salt = randomBytes(16).toString("hex"), passHash = await hash(input.password, salt), id = "u_" + randomBytes(8).toString("hex");
  if (db().prepare("SELECT 1 FROM users WHERE shop_id = ? AND username = ?").get(shopId, a.username)) fail("that username is already taken in this shop");
  db().prepare("INSERT INTO users (id, shop_id, username, name, role, salt, pass_hash, created_at) VALUES (?,?,?,?,?,?,?,?)").run(id, shopId, a.username, a.name, a.role, salt, passHash, Date.now());
  return getUser(shopId, id);
}
const row = (shopId, id) => db().prepare("SELECT * FROM users WHERE shop_id = ? AND id = ?").get(shopId, id);
export const getUser = (shopId, id) => view(row(shopId, id));
export const listUsers = (shopId) => db().prepare("SELECT * FROM users WHERE shop_id = ? ORDER BY active DESC, role = 'owner' DESC, name").all(shopId).map(view);

/** Owner changes a person: name, role, active or password. The shop always keeps at least one active owner once it has one. */
export async function updateUser(shopId, id, patch) {
  const u = row(shopId, id); if (!u) fail("no such person");
  const next = { name: patch.name != null ? String(patch.name).trim() : u.name, role: patch.role ?? u.role, active: patch.active != null ? (patch.active ? 1 : 0) : u.active };
  if (next.name.length < 2 || next.name.length > 40) fail("name must be 2 to 40 characters");
  if (!ROLES.includes(next.role)) fail("choose a role");
  if (u.role === "owner" && u.active && (next.role !== "owner" || !next.active) && db().prepare("SELECT COUNT(*) n FROM users WHERE shop_id = ? AND role = 'owner' AND active = 1").get(shopId).n < 2) fail("the shop needs at least one owner");
  if (patch.password != null) await setPassword(shopId, id, patch.password);
  db().prepare("UPDATE users SET name = ?, role = ?, active = ? WHERE id = ?").run(next.name, next.role, next.active, id);
  if (next.role !== u.role || next.active !== u.active) endUserSessions(id);
  return getUser(shopId, id);
}
export async function setPassword(shopId, id, password, keepSession) {
  if (!row(shopId, id)) fail("no such person");
  if (String(password || "").length < 8 || String(password).length > 200) fail("password must be at least 8 characters");
  const salt = randomBytes(16).toString("hex");
  db().prepare("UPDATE users SET salt = ?, pass_hash = ? WHERE id = ?").run(salt, await hash(password, salt), id);
  endUserSessions(id, keepSession);
}
export async function checkPassword(shopId, username, password) {
  const u = db().prepare("SELECT * FROM users WHERE shop_id = ? AND username = ?").get(shopId, String(username || "").trim().toLowerCase());
  const got = await hash(password, u?.salt || "no-such-user");              // same work for an unknown name, so timing does not reveal who exists
  if (!u || !u.active || !timingSafeEqual(Buffer.from(got, "hex"), Buffer.from(u.pass_hash, "hex"))) return null;
  db().prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(Date.now(), u.id);
  return view(u);
}

export const signedIn = (userId) => db().prepare("UPDATE users SET last_login_at = ? WHERE id = ?").run(Date.now(), userId);

// ---- sessions
export function startSession(shopId, role, { userId = null, device = "", days = 30 } = {}) {
  const token = randomBytes(32).toString("base64url"), now = Date.now();
  db().prepare("DELETE FROM sessions WHERE expires_at < ?").run(now);
  db().prepare("INSERT INTO sessions (id, shop_id, user_id, role, device, created_at, last_seen_at, expires_at) VALUES (?,?,?,?,?,?,?,?)").run(sha(token), shopId, userId, role, String(device).slice(0, 120), now, now, now + days * 864e5);
  return token;
}
/** The person or device behind a token, or null. */
export function session(token) {
  if (!token) return null; const id = sha(String(token)), now = Date.now();
  const s = db().prepare("SELECT s.*, u.name AS user_name, u.role AS user_role, u.active AS user_active, u.username FROM sessions s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ?").get(id);
  if (!s || s.expires_at < now || (s.user_id && !s.user_active)) return null;
  if (now - s.last_seen_at > 60e3) db().prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run(now, id);
  const role = s.user_role || s.role;
  return { id, shop: s.shop_id, role, userId: s.user_id, username: s.username || null, name: s.user_name || (role === "owner" ? "Owner (PIN)" : `Shared ${role} device`) };
}
export const listSessions = (shopId) => db().prepare("SELECT s.id, s.role, s.device, s.created_at, s.last_seen_at, u.name FROM sessions s LEFT JOIN users u ON u.id = s.user_id WHERE s.shop_id = ? AND s.expires_at > ? ORDER BY s.last_seen_at DESC LIMIT 100").all(shopId, Date.now())
  .map((s) => ({ id: s.id, role: s.role, device: s.device, name: s.name, createdAt: s.created_at, lastSeenAt: s.last_seen_at }));
export const endSession = (shopId, id) => db().prepare("DELETE FROM sessions WHERE shop_id = ? AND id = ?").run(shopId, id).changes > 0;
export const endUserSessions = (userId, keep = "") => db().prepare("DELETE FROM sessions WHERE user_id = ? AND id != ?").run(userId, keep || "");
export const endSharedSessions = (shopId) => db().prepare("DELETE FROM sessions WHERE shop_id = ? AND user_id IS NULL AND role IN ('counter','kitchen')").run(shopId);
export const sessionAlive = (id) => !!db().prepare("SELECT 1 FROM sessions s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.expires_at > ? AND (s.user_id IS NULL OR u.active = 1)").get(id, Date.now());
