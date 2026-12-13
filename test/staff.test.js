// The kitchen and owner agents against a scripted model: their tools act on the real shop.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";

let script = [], seen = [];
const model = createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)).on("end", () => {
    seen.push(JSON.parse(b)); const next = script.shift();
    if (!next) { res.writeHead(500); return res.end(); }
    const message = typeof next === "string" ? { content: next } : { content: "", tool_calls: next.map(([name, args], i) => ({ id: "c" + seen.length + i, type: "function", function: { name, arguments: JSON.stringify(args || {}) } })) };
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ choices: [{ message }] }));
  });
});
await new Promise((r) => model.listen(0, r));
Object.assign(process.env, { DATA_DIR: mkdtempSync(join(tmpdir(), "chitragupta-staff-")), SHOP: "canteen", TENANCY: "single", PARSER: "groq", GROQ_API_KEY: "test", GROQ_API_KEYS: "", SARVAM_API_KEY: "", GROQ_URL: `http://127.0.0.1:${model.address().port}` });
await (await import("../src/store.js")).ready();
const O = await import("../src/orders.js");
const { setKitchen, schedule } = await import("../src/kitchen.js");
const { kitchenAgent, ownerAgent } = await import("../src/agent/staff.js");
const { facts } = await import("../src/insights.js");

setKitchen({ mode: "order", chefs: [{ id: "c1", name: "Ravi" }] });
const { setOnline } = await import("../src/kitchen.js"); setOnline("c1", true);
const o = O.createOrder([{ id: "chai", qty: 2 }]); O.markPaid(o); schedule();
const kitchen = (text) => kitchenAgent(text, { lang: "en-IN", chefId: "c1", pass: () => ({ error: "no one else" }) });

script = [[["finish_my_task"]], "Marked."];
let r = await kitchen("that one is done");
assert.equal(o.status, "ready");
assert.ok(r.changed);

// what was done is in front of the agent, and a look-up changes nothing
script = [[["look_up_order", { number: o.number }]], "One order done today."];
seen = []; r = await kitchen("how many orders are done until now");
assert.match(seen[0].messages.at(-1).content, /"orders_done":1.*"items_made":\{"[^"]*Chai[^"]*":2\}.*by Ravi/);
assert.ok(!r.changed);
assert.ok(!seen[0].messages.at(-1).content.includes("sales_rupees"), "the kitchen is not told the money");

script = [[["set_sold_out", { item: "samosa", sold_out: true }]], "Samosa is off."];
seen = []; r = await kitchen("no more samosas");
assert.ok(r.menu && O.isOut("samosa"));
assert.ok(seen[0].messages.some((m) => m.tool_calls), "it remembers what it did before");

script = [[["ignore_speech"]]];
assert.ok((await kitchen("did you see the match")).ignored);

script = [[["update_item", { item: "chai", price: 15 }]], "Chai is 15 rupees now."];
r = await ownerAgent("yes make it 15", { lang: "en-IN", who: "owner", facts: facts(), may: { edit: true } });
assert.equal(O.menu.items.find((i) => i.id === "chai").price, 15);

// someone who may not edit cannot change anything, whatever the model tries
script = [[["update_item", { item: "chai", price: 99 }]], "I cannot change that."];
r = await ownerAgent("make chai 99", { lang: "en-IN", who: "viewer", facts: facts(), may: { edit: false } });
assert.equal(O.menu.items.find((i) => i.id === "chai").price, 15);
assert.ok(!r.changed);

model.close();
console.log("staff ok");
process.exit(0);
