import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path"; import { spawn } from "node:child_process";
// a shop saved by the earlier file storage, to check it is imported
const dir = mkdtempSync(join(tmpdir(), "chitragupta-auth-")); mkdirSync(join(dir, "tenants"));
const { scryptSync } = await import("node:crypto");
writeFileSync(join(dir, "tenants.json"), JSON.stringify({ shops: { s_old: { id: "s_old", name: "Old Canteen", profile: "canteen", code: "OLD234", salt: "ab", pinHash: scryptSync("1111", "ab", 32).toString("hex"), createdAt: 1 } } }));
writeFileSync(join(dir, "tenants", "s_old.json"), JSON.stringify({ orders: [{ id: "ORD101", number: 101, status: "delivered", total: 40, lines: [{ id: "chai", name: "Chai", qty: 2, price: 20 }], createdAt: 1000, paidAt: 2000 }], shop: "canteen" }));

// runs on the embedded Postgres; give two EMPTY databases in these variables to run it against a real server
const db = (name) => (process.env[name] ? { DATABASE_URL: process.env[name] } : {});
const port = 3900 + Math.floor(Math.random() * 90), base = `http://127.0.0.1:${port}`;
const srv = spawn(process.execPath, ["server.js"], { env: { PATH: process.env.PATH, DATA_DIR: dir, TENANCY: "multi", PORT: String(port), PAYMENT_MODE: "mock", ...db("TEST_DATABASE_URL") }, stdio: ["ignore", "ignore", "inherit"] });
process.on("exit", () => srv.kill());
for (let i = 0; ; i++) { try { await fetch(base + "/api/health"); break; } catch { if (i > 400) throw new Error("server did not start"); await new Promise((r) => setTimeout(r, 50)); } }
const call = async (method, path, token, b) => { const r = await fetch(base + path, { method, headers: { ...(token ? { Authorization: "Bearer " + token } : {}), "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; } return { status: r.status, data }; };
const get = (p, t) => call("GET", p, t), post = (p, t, b = {}) => call("POST", p, t, b);

// ---- the old shop keeps working: PIN and code still sign in, and its orders are in the history
const pinOwner = (await post("/api/join", null, { code: "OLD234", role: "owner", pin: "1111" })).data.token; assert.ok(pinOwner);
let h = (await get("/api/history", pinOwner)).data; assert.equal(h.orders.length, 1); assert.equal(h.orders[0].payment.provider, "imported"); assert.equal(h.summary.collected, 40);
assert.equal((await post("/api/join", null, { code: "OLD234", role: "counter" })).status, 200, "old shops keep code-only devices");

// ---- a new shop with an owner account: staff sign in, the code alone does not
assert.equal((await post("/api/shops", null, { name: "Bad", profile: "canteen", pin: "1234", username: "asha", ownerName: "Asha", password: "short" })).status, 400);
const made = (await post("/api/shops", null, { name: "New Canteen", profile: "canteen", pin: "246810", username: "Asha", ownerName: "Asha", password: "correct horse" })).data, code = made.shop.code, owner = made.token;
assert.equal((await post("/api/join", null, { code, role: "counter" })).status, 403);
assert.equal((await post("/api/login", null, { code, username: "asha", password: "wrong password" })).status, 403);
assert.ok((await post("/api/login", null, { code, username: "ASHA", password: "correct horse" })).data.token);
const add = (role) => post("/api/staff", owner, { username: role + "1", name: role + " person", password: "password-" + role, role });
const ids = {}, tok = {};
for (const role of ["manager", "counter", "kitchen"]) { ids[role] = (await add(role)).data.user.id; tok[role] = (await post("/api/login", null, { code, username: role + "1", password: "password-" + role })).data.token; }
assert.equal((await add("counter")).status, 400, "duplicate username");

// ---- what each role may do
for (const [role, path, want] of [["counter", "/api/history", 403], ["kitchen", "/api/history", 403], ["manager", "/api/history", 200], ["manager", "/api/staff", 403], ["manager", "/api/audit", 403], ["counter", "/api/insights", 403], ["counter", "/api/staff", 403], ["owner", "/api/staff", 200], ["owner", "/api/audit", 200]])
  assert.equal((await get(path, role === "owner" ? owner : tok[role])).status, want, `${role} GET ${path}`);
assert.equal((await post("/api/shop/limits", tok.manager)).status, 403, "settings are the owner's");
assert.equal((await get("/api/history", null)).status, 401);

// ---- an order and its payment are recorded with the people who did them
const item = (await get("/api/config", tok.counter)).data.menu.items[0];
const order = (await post("/api/checkout", tok.counter, { cart: [{ id: item.id, qty: 2 }] })).data.order;
await post(`/api/order/${order.id}/mock-pay`, tok.counter); await get(`/api/order/${order.id}`, tok.counter);
h = (await get("/api/history?q=" + order.number, owner)).data;
assert.equal(h.orders[0].createdBy, "counter person"); assert.equal(h.orders[0].paidBy, "counter person"); assert.equal(h.orders[0].payment.amount, order.total); assert.equal(h.orders[0].payment.provider, "mock");
const t = (await get("/api/transactions", owner)).data; assert.equal(t.count, 1); assert.equal(t.total, order.total); assert.equal(t.payments[0].actor, "counter person");
assert.equal((await get("/api/history?q=" + encodeURIComponent("%"), owner)).data.orders.length, 0, "search text is literal");
assert.match((await get("/api/history.csv", owner)).data, new RegExp(`\n${order.number},`));
const actions = (await get("/api/audit", owner)).data.entries.map((e) => e.action);
for (const a of ["shop.created", "staff.added", "order.placed", "signin", "signin.failed"]) assert.ok(actions.includes(a), a);

// ---- ending access takes effect at once
await post(`/api/staff/${ids.counter}`, owner, { active: false });
assert.equal((await get("/api/config", tok.counter)).status, 401);
assert.equal((await post("/api/login", null, { code, username: "counter1", password: "password-counter" })).status, 403);
await post("/api/logout", tok.kitchen); assert.equal((await get("/api/config", tok.kitchen)).status, 401);
assert.equal((await post("/api/account/password", tok.manager, { current: "nope-nope", password: "another long one" })).status, 403);
assert.equal((await post("/api/account/password", tok.manager, { current: "password-manager", password: "another long one" })).status, 200);
const me = (await get("/api/staff", owner)).data.me; assert.equal((await post(`/api/staff/${me}`, owner, { role: "counter" })).status, 400, "last owner stays");

// ---- one shop never sees another
assert.equal((await get("/api/history", pinOwner)).data.orders.length, 1);
assert.equal((await post(`/api/staff/${ids.manager}`, pinOwner, { active: false })).status, 400);
// ---- the public test shop cannot be locked by a visitor
const stopped = new Promise((r) => srv.once("exit", r)); srv.kill(); await stopped;   // it saves before it exits
const demo = spawn(process.execPath, ["server.js"], { env: { PATH: process.env.PATH, DATA_DIR: mkdtempSync(join(tmpdir(), "chitragupta-demo-")), TENANCY: "multi", PORT: String(port), DEMO_SHOP: "1", ...db("TEST_DATABASE_URL_DEMO") }, stdio: ["ignore", "ignore", "inherit"] });
process.on("exit", () => demo.kill());
for (let i = 0; ; i++) { try { await fetch(base + "/api/health"); break; } catch { if (i > 400) throw new Error("server did not start"); await new Promise((r) => setTimeout(r, 50)); } }
const visitor = (await post("/api/join", null, { code: "ZQ8N3B", role: "owner", pin: "123456" })).data.token;
assert.equal((await post("/api/security/quick-join", visitor, { on: false })).status, 403);
assert.equal((await post("/api/staff", visitor, { username: "x1x", name: "Xx", password: "password-x", role: "owner" })).status, 403);
assert.deepEqual((await get("/api/security", visitor)).data.sessions, []);
assert.ok((await get("/api/history", visitor)).data.summary.orders > 100, "the sample orders, with their fractional times, are saved");
demo.kill(); console.log("auth ok");
