// Order pipeline: the checks on model output, cart changes, the offline rules and the backup model. No network.
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
process.env.DATA_DIR = mkdtempSync(tmpdir() + "/agent-"); process.env.SHOP = "kirana"; process.env.TENANCY = "single";

const P = await import("../src/parser.js"), { guard } = await import("../src/agent/guard.js"), { rulesParse } = await import("../src/agent/rules.js"), { say } = await import("../src/phrases.js");
const model = (ops, extra = {}) => JSON.stringify({ ops: ops.map(([action, item, qty, rupees = 0]) => ({ action, item, qty, rupees, note: "" })), clear: false, checkout: false, not_sold: [], price_asked: [], ...extra });
const run = (cart, raw) => { const turn = guard(raw), result = P.applyTurn(cart, turn); return { turn, ...result, said: P.notices(say("en-IN"), turn, result) }; };
const two = [{ id: "rice", qty: 2 }, { id: "sugar", qty: 3 }];

assert.deepEqual(run(two, model([["set", "rice", 3]])).cart[0], { id: "rice", qty: 3 }, "set replaces, it does not add");
assert.deepEqual(run(two, model([["remove", "sugar", 0]])).cart, [{ id: "rice", qty: 2 }], "remove drops the whole line");
assert.equal(run(two, model([["reduce", "sugar", 1]])).cart[1].qty, 2);
assert.equal(run([], model([["add", "sugar", 0, 22]])).cart[0].qty, 0.5, "money amounts become quantities in code");
{ const r = run(two, model([["add", "rice", 500]])); assert.equal(r.changed, false); assert.match(r.said, /at most 50 kilo Rice/); }
{ const r = run([], model([["add", "rice", 1]], { not_sold: ["shampoo"] })); assert.match(r.said, /do not sell shampoo/); assert.equal(r.cart.length, 1); }
{ const r = run([], model([], { price_asked: ["milk"] })); assert.match(r.said, /Milk is 28 rupees per packet/); assert.deepEqual(r.cart, []); }
assert.deepEqual(guard(JSON.stringify({ ops: [{ action: "add", item: "soap", qty: 1, rupees: 0, note: "shampoo" }], not_sold: ["shampoo"] })).ops, [], "no stand-ins for things we do not sell");
assert.match(run([], model([["remove", "rice", 0]])).said, /not in your order/);
assert.deepEqual(run([], model([["add", "diamonds", 1], ["steal", "rice", 1], ["add", "rice", -2]])).cart, [], "invented items, actions and quantities are dropped");
assert.equal(run([], model([["add", "rice", 0]])).cart[0].qty, 1, "no quantity means one");
assert.deepEqual(run(two, model([["remove", "sugar", 0], ["add", "sugar", 0]])).cart, [{ id: "rice", qty: 2 }], "a stray entry does not re-add a removed item");
assert.deepEqual(run(two, model([["set", "sugar", 0]])).cart, [{ id: "rice", qty: 2 }]);
{ const r = run([], model([["add", "rice", 20]])); assert.match(r.said, /only have 12 kilo Rice left/); assert.deepEqual(r.cart, []); }
assert.throws(() => guard("sorry, I cannot help")); assert.throws(() => guard('{"items":{}}'));
for (const l of ["hi-IN", "te-IN"]) for (const k of ["notSold", "price", "tooMuch", "notInCart"]) assert.equal(typeof say(l)[k], "function");

// offline rules understand corrections too
const offline = (text, cart) => P.applyTurn(cart, rulesParse(text, cart)).cart;
assert.equal(offline("make it three kilo rice", [{ id: "rice", qty: 2 }])[0].qty, 3);
assert.equal(offline("make it three", [{ id: "rice", qty: 2 }])[0].qty, 3);
assert.deepEqual(offline("remove the sugar", two), [{ id: "rice", qty: 2 }]);
assert.equal(offline("remove one kilo sugar", two)[1].qty, 2);

// first model rate limited -> second model answers; both down -> rules
const { wakeAll } = await import("../src/groq.js"); process.env.GROQ_API_KEY = "k"; const realFetch = globalThis.fetch, asked = []; process.env.PARSER = "groq";
globalThis.fetch = async (url, o) => { const { model: m, messages } = JSON.parse(o.body); asked.push(m); assert.match(messages[1].content, /Cart: rice=2/); return m.endsWith("-20b") ? { ok: false, status: 429 } : { ok: true, json: async () => ({ choices: [{ message: { content: model([["set", "rice", 1]]) } }] }) }; };
{ const t = await P.parse("rice should be one kilo", [{ id: "rice", qty: 2 }]); assert.equal(t.via, "openai/gpt-oss-120b"); assert.equal(asked.length, 2); assert.equal(t.ops[0].action, "set"); }
globalThis.fetch = async () => ({ ok: false, status: 429 }); wakeAll();
assert.equal((await P.parse("two kilo rice")).via, "rules(fallback)");
// several keys: the best model on every key first, a spent or wrong key is left alone for a while, and no key is ever logged
{ const { groq } = await import("../src/groq.js"), calls = [], logs = [], warn = console.warn; console.warn = (...a) => logs.push(a.join(" ")); wakeAll();
  Object.assign(process.env, { GROQ_API_KEY: "k-spent", GROQ_API_KEYS: "k-wrong, k-good,k-spent" });
  globalThis.fetch = async (u, o) => { const key = o.headers.Authorization.slice(7), { model: m } = JSON.parse(o.body); calls.push(key + " " + m.split("/")[1]); return key === "k-good" ? { ok: true, json: async () => ({ choices: [{ message: { content: "hi" } }] }) } : { ok: false, status: key === "k-spent" ? 429 : 401 }; };
  assert.equal((await groq(() => ({}))).model, "openai/gpt-oss-20b"); assert.deepEqual(calls, ["k-spent gpt-oss-20b", "k-wrong gpt-oss-20b", "k-good gpt-oss-20b"]);
  calls.length = 0; await groq(() => ({})); assert.deepEqual(calls, ["k-good gpt-oss-20b"], "straight to the one that works");
  calls.length = 0; globalThis.fetch = async (u, o) => { calls.push(JSON.parse(o.body).model); throw new Error("no network"); }; wakeAll(); await assert.rejects(groq(() => ({}))); assert.equal(calls.length, 9);
  assert.ok(logs.length && !logs.some((l) => /k-(spent|wrong|good)/.test(l))); console.warn = warn; wakeAll(); delete process.env.GROQ_API_KEYS; }
globalThis.fetch = realFetch;
console.log("agent ok");
// replies say what changed; small talk can never state a figure
{ const P = await import("../src/parser.js"), en = say("en-IN");
  assert.equal(P.changes(en, [{ id: "sugar", qty: 1 }], [{ id: "rice", qty: 2 }]), "Added 2 kilo Rice. Removed Sugar.");
  assert.equal(P.changes(en, [{ id: "rice", qty: 2 }], [{ id: "rice", qty: 1 }]), "Okay, 1 kilo Rice now.");
  assert.equal(guard(JSON.stringify({ ops: [], chat: "Rice is 10 rupees today!" })).chat, "");
  assert.equal(guard(JSON.stringify({ ops: [], chat: "Hello! What can I get you?" })).chat, "Hello! What can I get you?"); }
// a question never changes the order, even when the model says it should
{ const P = await import("../src/parser.js"), real = globalThis.fetch; process.env.PARSER = "groq"; wakeAll();
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ choices: [{ message: { content: model([["add", "milk", 1]]) } }] }) });
  const q = await P.parse("Do you have milk?"); assert.deepEqual(q.ops, []); assert.deepEqual(q.priceAsked, ["milk"]);
  assert.equal((await P.parse("Do you have milk? Add one.")).ops.length, 1);
  globalThis.fetch = real; }
// adding more of something says what went in and what that makes
{ const P = await import("../src/parser.js");
  assert.equal(P.changes(say("en-IN"), [{ id: "rice", qty: 2 }], [{ id: "rice", qty: 3 }]), "Added 1 kilo Rice more, 3 kilo in all."); }
// a short or unclear word does not switch the language; a picked language always wins
{ const { answerIn } = await import("../src/phrases.js");
  assert.equal(answerIn("gu-IN", "Okay.", "te-IN"), "te-IN");
  assert.equal(answerIn("en-IN", "Beam.", "te-IN"), "te-IN");
  assert.equal(answerIn("en-IN", "add two kilo rice please", "te-IN"), "en-IN");
  assert.equal(answerIn("te-IN", "Remove the sugar.", "en-IN"), "te-IN");
  assert.equal(answerIn("en-IN", "add two kilo rice please", "en-IN", "te-IN"), "te-IN");
  assert.equal(answerIn("en-IN", "hello", "en-IN", "constructor"), "en-IN"); }
// every language can say every ordering reply
{ const { say: inLang } = await import("../src/phrases.js");
  for (const code of ["en-IN", "hi-IN", "te-IN", "ta-IN", "kn-IN", "ml-IN", "mr-IN", "bn-IN", "gu-IN", "pa-IN", "od-IN"]) {
    const P = inLang(code);
    for (const k of ["selfWelcome", "put", "nowIs", "removed", "short", "notSold", "tooMuch", "notInCart", "soldout", "sent", "pay", "selfTap", "ready"]) assert.ok(P[k]("XY7").includes("XY7"), code + " " + k);
    assert.ok(P.moreOf("A1", "B2").includes("A1") && P.moreOf("A1", "B2").includes("B2") && P.price("N", 5, "kg").includes("5") && P.recap("S9", 8).includes("S9"), code);
    assert.ok(P.list(["a", "b"]).includes("b") && P.more[0] && P.fix && P.unknown && P.empty && P.cleared && P.noAudio, code); } }
{ const { answerIn: pick } = await import("../src/phrases.js");
  assert.equal(pick("ta-IN", "add two kilo rice", "en-IN"), "ta-IN");
  assert.equal(pick("gu-IN", "Okay.", "te-IN"), "te-IN"); }
