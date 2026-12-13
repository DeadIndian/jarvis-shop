// The signed-in endpoints for accounts (me, sign-out, staff, devices) and records (order history, payments, activity).
// Permissions are already checked by the gateway (src/rbac.js); everything here is limited to the current shop.
import * as auth from "./auth.js";
import { permissionsOf } from "./rbac.js";
import { getShop, publicShop, setQuickJoin, demoOn, DEMO } from "./tenants.js";
import { audit } from "./db.js";
import { settled } from "./store.js";
import { cur } from "./tenant.js";
import { orderHistory, paymentHistory, auditLog, ordersCsv } from "./history.js";

export async function handleAccounts(req, res, url, { json, body, who }) {
  const p = url.pathname, post = req.method === "POST";
  if (!/^\/api\/(me|logout|account\/password|staff|security)(\/|$)/.test(p)) return false;
  const read = async () => JSON.parse((await body(req)).toString() || "{}");
  // the test shop's PIN is public: a visitor must not be able to lock others out of it, or see who else is on it
  if (/^\/api\/(staff|security)/.test(p) && demoOn() && getShop(who.shop).code === DEMO.code) {
    if (post) json(res, 403, { error: "staff and security settings can't be changed in the demo shop. Create your own shop to try them." });
    else json(res, 200, p === "/api/staff" ? { users: [], me: null } : { quickJoin: true, sessions: [] });
    return true;
  }
  try {
    if (p === "/api/me") json(res, 200, { role: who.role, permissions: permissionsOf(who.role), user: who.userId ? { name: who.name, username: who.username } : null, shop: publicShop(getShop(who.shop)) });
    else if (post && p === "/api/logout") { await auth.endSession(who.shop, who.id); audit(who.shop, who, "signout"); json(res, 200, { ok: true }); }
    else if (post && p === "/api/account/password") {
      const b = await read();
      if (!who.userId) json(res, 400, { error: "a shared device has no password" });
      else if (!(await auth.checkPassword(who.shop, who.username, String(b.current || "")))) json(res, 403, { error: "your current password is wrong" });
      else { await auth.setPassword(who.shop, who.userId, b.password, who.id); audit(who.shop, who, "password.changed"); json(res, 200, { ok: true }); }
    }
    else if (p === "/api/staff" && post) { const u = await auth.createUser(who.shop, await read()); audit(who.shop, who, "staff.added", `${u.name} (${u.role})`); json(res, 200, { user: u }); }
    else if (p === "/api/staff") json(res, 200, { users: await auth.listUsers(who.shop), me: who.userId });
    else if (post && /^\/api\/staff\/u_\w+$/.test(p)) {
      const b = await read(), u = await auth.updateUser(who.shop, p.split("/").pop(), b);
      audit(who.shop, who, b.password != null ? "staff.password_reset" : "staff.changed", `${u.name} (${u.role}${u.active ? "" : ", disabled"})`); json(res, 200, { user: u });
    }
    else if (p === "/api/security" && !post) json(res, 200, { quickJoin: getShop(who.shop).quickJoin, sessions: (await auth.listSessions(who.shop)).map((s) => ({ ...s, current: s.id === who.id })) });
    else if (post && p === "/api/security/quick-join") {
      const on = !!(await read()).on; await setQuickJoin(who.shop, on); if (!on) await auth.endSharedSessions(who.shop);
      audit(who.shop, who, "security.shared_devices", on ? "allowed" : "not allowed"); json(res, 200, { quickJoin: on });
    }
    else if (post && /^\/api\/security\/sessions\/[0-9a-f]{64}\/end$/.test(p)) { const ok = await auth.endSession(who.shop, p.split("/")[4]); if (ok) audit(who.shop, who, "security.device_signed_out"); json(res, ok ? 200 : 404, { ok }); }
    else json(res, 404, { error: "not found" });
  } catch (e) { if (!e.expected) throw e; json(res, 400, { error: e.message }); }
  return true;
}

export async function handleRecords(req, res, url, { json, flush }) {
  const p = url.pathname;
  if (req.method !== "GET" || !["/api/history", "/api/history.csv", "/api/transactions", "/api/audit"].includes(p)) return false;
  flush(); await settled();                                   // changes are written a moment after they happen; get them in before reading
  const q = Object.fromEntries(url.searchParams), shop = cur().id;
  if (p === "/api/history.csv") { res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="orders.csv"', "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" }); res.end("﻿" + (await ordersCsv(shop, q))); }
  else json(res, 200, await (p === "/api/history" ? orderHistory(shop, q) : p === "/api/transactions" ? paymentHistory(shop, q) : auditLog(shop, q)));
  return true;
}
