// The live conversation end to end over HTTP (offline rules, no speech): draft order on the server, corrections, the read-back,
// the final yes, and exactly one kitchen ticket. Both doors: the counter and the customer's own phone.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";
const data = mkdtempSync(join(tmpdir(), "chitragupta-talk-")), PORT = 3960 + Math.floor(Math.random() * 30);
Object.assign(process.env, { DATA_DIR: data, SHOP: "canteen", PARSER: "rules", PAYMENT_MODE: "mock", TENANCY: "single", SARVAM_API_KEY: "", TOKEN_SECRET: "test" });
for (const [n, shop] of ["restaurant", "canteen"].entries()) {                      // the same dishes: paid on collection, and paid first
const payFirst = shop === "canteen", dir = mkdtempSync(join(tmpdir(), "chitragupta-talk-"));
const server = spawn("node", ["server.js"], { env: { ...process.env, SHOP: shop, DATA_DIR: dir, PORT: String(PORT + n) }, stdio: ["ignore", "ignore", "inherit"] });
const base = `http://127.0.0.1:${PORT + n}`;
const post = async (p, o) => { const r = await fetch(base + p, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(o || {}) }); return { status: r.status, ...(await r.json()) }; };
const get = async (p) => (await fetch(base + p)).json();
const tickets = async () => (await get("/api/kitchen")).orders.filter((o) => o.status === "cooking");
const DEMO = [{ id: "masala_dosa", qty: 2, note: "1 without onion" }];
try {
  for (let i = 0; i < 50; i++) { try { if ((await fetch(base + "/api/health")).ok) break; } catch {} await new Promise((r) => setTimeout(r, 200)); }
  assert.equal((await post("/api/self/-/speak", { key: "welcome", lang: "en-IN" })).text, "Hi! What can I get you?");

  for (const door of ["self", "counter"]) {
    const id = door === "self" ? { session: (await get("/api/self/-")).session } : { draft: "draft-" + door + "-1" }, at = door === "self" ? "/api/self/-" : "/api";
    const talk = (text, more) => post(at + "/turn", { ...id, text, lang: "en-IN", ...more }), before = (await tickets()).length;

    let r = await talk("Two masala dosas, one without onion, and one coffee.");
    assert.deepEqual(r.cart, [...DEMO, { id: "cold_coffee", qty: 1 }], JSON.stringify(r)); assert.match(r.reply, /without onion/); assert.equal(r.ask, 0);
    r = await talk("Make that two coffees.");
    assert.deepEqual(r.cart, [...DEMO, { id: "cold_coffee", qty: 2 }]); assert.doesNotMatch(r.reply, /Dosa/, "a correction does not read the whole order");
    r = await talk("That's all.");
    const first = r.ask; assert.ok(first > 0); assert.match(r.reply, /2 Masala Dosa \(1 without onion\) and 2 Cold Coffee.*210 rupees.*Shall I place/);

    // interrupted: the coffees go, the dosas and their note stay, and the new order is read back
    r = await talk("Wait, no coffee.", { heard: 0 });
    assert.deepEqual(r.cart, DEMO); assert.ok(r.ask > first); assert.match(r.reply, /Removed Cold Coffee.*2 Masala Dosa \(1 without onion\).*120 rupees.*Shall I place/);
    assert.equal((await tickets()).length, before, "nothing is sent before the yes");

    // a yes to the old read-back, or before hearing this one, is not a yes
    for (const heard of [first, 0, undefined]) { const n = await talk("Yes.", { heard }); assert.equal(n.action, "none"); assert.match(n.reply, /Shall I place/); }
    assert.equal((await tickets()).length, before);
    const ask = r.ask;
    const missed = await talk("Yes", { heard: 0, missed: true }); assert.match(missed.reply, /2 Masala Dosa \(1 without onion\)/, "an answer that was never played is read in full");

    // the final yes, twice at the same moment and then again
    const both = await Promise.all([talk("Yes.", { heard: ask }), talk("Yes, please.", { heard: ask })]);
    const again = await talk("yes yes", { heard: ask }), other = await talk("one more coffee", { heard: ask }), tap = await post(at + "/checkout", { ...id, cart: [{ id: "chai", qty: 1 }] });
    const number = (x) => x.placed.number || x.placed.order.number;
    for (const x of [...both, again, other]) { assert.equal(x.action, "placed"); assert.equal(number(x), number(both[0])); }
    assert.equal(tap.number || tap.order.number, number(both[0]), "the button cannot make a second one either");
    if (payFirst) {                                                                    // the ticket waits for the money, then there is one
      assert.equal((await tickets()).length, before, "pay first: no ticket before the payment");
      const p = both[0].placed; if (door === "self") { assert.match(both[0].reply, /payment page/); assert.equal((await post(p.payUrl + "/confirm")).ok, true); await post(p.payUrl + "/confirm"); }
      else { assert.match(both[0].reply, /scan the QR/); assert.ok(p.qr); await post(`/api/order/${p.order.id}/mock-pay`); await get("/api/order/" + p.order.id); await get("/api/order/" + p.order.id); }
      assert.equal((await talk("yes", { heard: ask })).action, "placed");
    } else assert.match(both[0].reply, /pay when you collect/);
    const now = await tickets(); assert.equal(now.length, before + 1, "exactly one ticket");
    const o = now.find((x) => x.number === number(both[0])); assert.deepEqual(o.lines.map((l) => [l.id, l.qty, l.note]), [["masala_dosa", 2, "1 without onion"]]); assert.equal(o.total, 120); assert.equal(!!o.paidAt, payFirst);
  }

  // an edit after the read-back (also a tap) takes the confirmation away
  { const id = { draft: "draft-edit-1" }, talk = (text, more) => post("/api/turn", { ...id, text, lang: "en-IN", ...more });
    await talk("one samosa"); let r = await talk("no"); assert.ok(r.ask, "\"anything else?\" \"no\" reads the order back");
    const old = r.ask, t = await post("/api/cart", { ...id, id: "chai", qty: 1 }); assert.deepEqual(t.cart.map((c) => c.id), ["samosa", "chai"]);
    r = await talk("yes", { heard: old }); assert.equal(r.action, "none"); assert.match(r.reply, /Added 1 Chai\..*Samosa and 1 Chai.*25 rupees/);
    r = await talk("no", { heard: r.ask }); assert.match(r.reply, /what should I change/);
    r = await talk("remove the samosa"); assert.match(r.reply, /Removed Samosa.*1 Chai.*Shall I place/);
    r = await talk("what do you have?"); assert.match(r.reply, /We have Chai, Samosa, /); assert.doesNotMatch(r.reply, /Shall I/, "one question at a time");
    r = await talk("yes", { heard: r.ask }); assert.equal(r.action, "none");
    r = await talk("I don't want anything."); assert.deepEqual(r.cart.map((c) => c.id), ["chai"], "nothing more is not a cancellation"); assert.ok(r.ask);
    // quiet after an answer that was talked over: it is said again; quiet with nothing new: silence
    const c = await post("/api/confirm", { ...id, lang: "en-IN", missed: true }); assert.match(c.reply, /Shall I place/);
    assert.equal((await post("/api/confirm", { ...id, lang: "en-IN" })).reply, ""); }

  // which of two? only then is there a question, and nothing changes until it is answered
  { const id = { draft: "draft-which-1" }, talk = (text) => post("/api/turn", { ...id, text, lang: "en-IN" });
    await talk("two masala dosas, one without onion"); const r = await talk("remove one dosa");
    assert.match(r.reply, /Which one: plain Masala Dosa or Masala Dosa without onion\?/); assert.deepEqual(r.cart, DEMO); }

  // paid on collection: the pay page says so until it is ready, then takes the (pretend) money
  if (!payFirst) { const o = (await tickets()).at(-1), { payToken } = await import("../src/tenants.js"), pay = `/pay/${payToken("default", o.id)}`;
    assert.match(await (await fetch(base + pay)).text(), /not paid yet/); assert.equal((await get("/api/order/" + o.id)).order.paidAt, null);
    await post("/api/ready", { number: o.number }); assert.match(await (await fetch(base + pay)).text(), /id="pay"/);
    assert.equal((await post(pay + "/confirm")).ok, true); assert.equal((await get("/api/order/" + o.id)).order.status, "delivered"); }
  // an unpaid order that is cancelled gives the draft back, and can be confirmed again
  if (payFirst) { const id = { draft: "draft-again-1" }, talk = (text, more) => post("/api/turn", { ...id, text, lang: "en-IN", ...more });
    await talk("one chai"); const ask = (await talk("that's all")).ask, a = await talk("yes", { heard: ask }); await post(`/api/order/${a.placed.order.id}/cancel`);
    const b = await talk("yes", { heard: ask }); assert.equal(b.action, "placed"); assert.notEqual(b.placed.order.id, a.placed.order.id); }
  console.log(`talk http ok (${shop})`);
} finally { server.kill(); }
}

const T = await import("../src/talk.js"), P = await import("../src/parser.js"), { emptyTurn } = await import("../src/agent/guard.js");
for (const y of ["Yes.", "Yeah, go ahead", "Okay", "Yes, that's right, thank you.", "Place the order", "Yes, put it.", "हाँ", "జీ అవును".split(" ")[1], "Haan ji"]) assert.equal(T.isYes(y), true, y);
for (const n of ["", "Thank you.", "Yes but no coffee", "Is that right?", "yes, one more coffee", "No", "Don't place the order", "What is right?", "The order", "okay wait"]) assert.equal(T.isYes(n), false, n);
assert.ok(T.isInterruption("Wait, no coffee.") && !T.isInterruption("You have 2 Masala Dosa.") && !T.isInterruption("Removed Cold Coffee."));

// any words that mean yes: the model judges, the code decides whether that yes may count
{ const { draftOf } = T, real = globalThis.fetch; process.env.PARSER = "groq"; process.env.GROQ_API_KEY = "x"; process.env.AGENT = "off"; let turn = {}, prompt = "";
  globalThis.fetch = async (u, o) => { prompt = JSON.parse(o.body).messages[1].content; return { ok: true, json: async () => ({ choices: [{ message: { content: JSON.stringify({ ops: [], clear: false, checkout: false, not_sold: [], price_asked: [], recap: false, chat: "", offer: [], unclear: [], answer: "none", ...turn }) } }] }) }; };
  const fresh = async (id) => { const d = draftOf(id); d.cart = [{ id: "chai", qty: 2 }]; d.rev = 1; return [d, (await T.converse(d, "that's all", { lang: "en-IN" })).ask]; };
  const say = (d, text, t, heard) => { turn = t; return T.converse(d, text, { lang: "en-IN", heard }); };
  let [d, ask] = await fresh("m1"); assert.equal((await say(d, "Go for it boss", { answer: "yes" }, ask)).action, "place"); assert.match(prompt, /just read back/);
  [d, ask] = await fresh("m2"); assert.equal((await say(d, "Go for it boss", { answer: "yes" }, 0)).action, "none", "not before the read-back was heard");
  [d, ask] = await fresh("m3"); let r = await say(d, "go for it, with a samosa", { answer: "yes", ops: [{ action: "add", item: "samosa", qty: 1, rupees: 0, note: "", note_qty: 0 }] }, ask); assert.equal(r.action, "none"); assert.match(r.reply, /Samosa.*Shall I place/, "a change is read back, whatever else was said");
  [d, ask] = await fresh("m4"); assert.match((await say(d, "that isn't right", { answer: "no" }, ask)).reply, /what should I change/);
  [d, ask] = await fresh("m5"); assert.match((await say(d, "let me think", { answer: "wait" }, ask)).reply, /go ahead/);
  [d, ask] = await fresh("m6"); r = await say(d, "I don't want anything.", { clear: true }, ask); assert.equal(d.cart.length, 1); assert.equal(r.action, "none");
  d = draftOf("m7"); d.cart = [{ id: "chai", qty: 2 }]; d.rev = 1; assert.equal((await say(d, "go for it", { answer: "yes" }, 1)).action, "none", "no read-back, no order"); assert.doesNotMatch(prompt, /just read back/);
  assert.ok(T.isInterruption("Go for it", d) && !T.isInterruption("You have two chai, that is twenty rupees", d) && !T.isInterruption("Two chai", d));
  globalThis.fetch = real; process.env.PARSER = "rules"; }

// requests that are for only some of a line
const op = (action, qty, note = "", noteQty = 0) => ({ action, id: "masala_dosa", qty, note, noteQty }), run = (cart, ...ops) => P.applyTurn(cart, { ...emptyTurn(), ops });
const D = (qty, note) => [{ id: "masala_dosa", qty, ...(note ? { note } : {}) }];
assert.deepEqual(run([], op("add", 1), op("add", 1, "without onion")).cart, D(2, "1 without onion"), "said as two parts, kept as one line");
assert.deepEqual(run(D(1, "without onion"), op("add", 1)).cart, D(2, "1 without onion"), "one more is a plain one");
assert.deepEqual(run(D(2, "1 without onion"), op("set", 3)).cart, D(3, "1 without onion"));
assert.deepEqual(run(D(2, "1 without onion"), op("reduce", 1, "plain")).cart, D(1, "without onion"));
assert.deepEqual(run(D(2, "1 without onion"), op("remove", 0, "no onion")).cart, D(1));
assert.deepEqual(run(D(2, "1 without onion"), op("note", 0, "extra spicy", 1)).cart, D(2, "1 without onion, 1 extra spicy"));
assert.deepEqual(run(D(2, "1 without onion"), op("note", 0, "without onion")).cart, D(2, "without onion"));
assert.deepEqual(run(D(2, "1 without onion"), op("note", 0)).cart, D(2));
{ const r = run(D(2, "1 without onion"), op("reduce", 1)); assert.equal(r.changed, false); assert.equal(r.which.length, 1); }
assert.deepEqual(P.withQty(D(3, "1 without onion")[0], 1), D(1, "without onion")[0]);
console.log("talk ok");
process.exit(0);
