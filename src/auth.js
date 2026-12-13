// Staff accounts and sign-in sessions. A session is a random token kept (hashed) in the database, so it can be ended at any time:
// signing out, disabling a person or changing a password takes effect on the next request.
import { randomBytes, createHash, scrypt, timingSafeEqual } from "node:crypto";
import { query, exec } from "./db.js";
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
  const added = await exec("INSERT INTO users (id, shop_id, username, name, role, salt, pass_hash, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (shop_id, username) DO NOTHING", [id, shopId, a.username, a.name, a.role, salt, passHash, Date.now()]);
  if (!added) fail("that username is already taken in this shop");
  return getUser(shopId, id);
}
const row = async (shopId, id) => (await query("SELECT * FROM users WHERE shop_id = $1 AND id = $2", [shopId, id]))[0];
export const getUser = async (shopId, id) => view(await row(shopId, id));
export const listUsers = async (shopId) => (await query("SELECT * FROM users WHERE shop_id = $1 ORDER BY active DESC, (role = 'owner') DESC, name", [shopId])).map(view);

/** Owner changes a person: name, role, active or password. The shop always keeps at least one active owner once it has one. */
export async function updateUser(shopId, id, patch) {
  const u = await row(shopId, id); if (!u) fail("no such person");
  const next = { name: patch.name != null ? String(patch.name).trim() : u.name, role: patch.role ?? u.role, active: patch.active != null ? !!patch.active : u.active };
  if (next.name.length < 2 || next.name.length > 40) fail("name must be 2 to 40 characters");
  if (!ROLES.includes(next.role)) fail("choose a role");
  if (u.role === "owner" && u.active && (next.role !== "owner" || !next.active) && (await query("SELECT COUNT(*) AS n FROM users WHERE shop_id = $1 AND role = 'owner' AND active", [shopId]))[0].n < 2) fail("the shop needs at least one owner");
  if (patch.password != null) await setPassword(shopId, id, patch.password);
  await exec("UPDATE users SET name = $1, role = $2, active = $3 WHERE id = $4", [next.name, next.role, next.active, id]);
  if (next.role !== u.role || next.active !== u.active) await endUserSessions(id);
  return getUser(shopId, id);
}
export async function setPassword(shopId, id, password, keepSession) {
  if (!(await row(shopId, id))) fail("no such person");
  if (String(password || "").length < 8 || String(password).length > 200) fail("password must be at least 8 characters");
  const salt = randomBytes(16).toString("hex");
  await exec("UPDATE users SET salt = $1, pass_hash = $2 WHERE id = $3", [salt, await hash(password, salt), id]);
  await endUserSessions(id, keepSession);
}
export async function checkPassword(shopId, username, password) {
  const u = (await query("SELECT * FROM users WHERE shop_id = $1 AND username = $2", [shopId, String(username || "").trim().toLowerCase()]))[0];
  const got = await hash(password, u?.salt || "no-such-user");              // same work for an unknown name, so timing does not reveal who exists
  if (!u || !u.active || !timingSafeEqual(Buffer.from(got, "hex"), Buffer.from(u.pass_hash, "hex"))) return null;
  await signedIn(u.id);
  return view(u);
}

export const signedIn = (userId) => exec("UPDATE users SET last_login_at = $1 WHERE id = $2", [Date.now(), userId]);

// ---- sessions
export async function startSession(shopId, role, { userId = null, device = "", days = 30 } = {}) {
  const token = randomBytes(32).toString("base64url"), now = Date.now();
  await exec("DELETE FROM sessions WHERE expires_at < $1", [now]);
  await exec("INSERT INTO sessions (id, shop_id, user_id, role, device, created_at, last_seen_at, expires_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)", [sha(token), shopId, userId, role, String(device).slice(0, 120), now, now, now + days * 864e5]);
  return token;
}
/** The person or device behind a token, or null. */
export async function session(token) {
  if (!token) return null; const id = sha(String(token)), now = Date.now();
  const s = (await query("SELECT s.*, u.name AS user_name, u.role AS user_role, u.active AS user_active, u.username FROM sessions s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = $1", [id]))[0];
  if (!s || s.expires_at < now || (s.user_id && !s.user_active)) return null;
  if (now - s.last_seen_at > 60e3) await exec("UPDATE sessions SET last_seen_at = $1 WHERE id = $2", [now, id]);
  const role = s.user_role || s.role;
  return { id, shop: s.shop_id, role, userId: s.user_id, username: s.username || null, name: s.user_name || (role === "owner" ? "Owner (PIN)" : `Shared ${role} device`) };
}
export const listSessions = async (shopId) => (await query("SELECT s.id, s.role, s.device, s.created_at, s.last_seen_at, u.name FROM sessions s LEFT JOIN users u ON u.id = s.user_id WHERE s.shop_id = $1 AND s.expires_at > $2 ORDER BY s.last_seen_at DESC LIMIT 100", [shopId, Date.now()]))
  .map((s) => ({ id: s.id, role: s.role, device: s.device, name: s.name, createdAt: s.created_at, lastSeenAt: s.last_seen_at }));
export const endSession = async (shopId, id) => (await exec("DELETE FROM sessions WHERE shop_id = $1 AND id = $2", [shopId, id])) > 0;
export const endUserSessions = (userId, keep = "") => exec("DELETE FROM sessions WHERE user_id = $1 AND id != $2", [userId, keep || ""]);
export const endSharedSessions = (shopId) => exec("DELETE FROM sessions WHERE shop_id = $1 AND user_id IS NULL AND role IN ('counter','kitchen')", [shopId]);
export const sessionAlive = async (id) => (await query("SELECT 1 FROM sessions s LEFT JOIN users u ON u.id = s.user_id WHERE s.id = $1 AND s.expires_at > $2 AND (s.user_id IS NULL OR u.active)", [id, Date.now()])).length > 0;
