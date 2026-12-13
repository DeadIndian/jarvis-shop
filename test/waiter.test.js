// The counter agent against a scripted model: its tools change the real cart, the conversation is kept, and the rules
// that do not depend on the model hold (no order without a heard read-back; the parser takes over when models are down).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs"; import { tmpdir } from "node:os"; import { join } from "node:path";

let script = [], seen = [];
const model = createServer((req, res) => {
  let b = ""; req.on("data", (c) => (b += c)).on("end", () => {
    const body = JSON.parse(b); seen.push(body);
    const next = body.tools && script.shift();
    if (!next) { res.writeHead(500); return res.end(); }
    const message = typeof next === "string" ? { content: next } : { content: "", tool_calls: next.map(([name, args], i) => ({ id: "c" + seen.length + i, type: "function", function: { name, arguments: JSON.stringify(args || {}) } })) };
    res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ choices: [{ message }] }));
  });
});
await new Promise((r) => model.listen(0, r));
Object.assign(process.env, { DATA_DIR: mkdtempSync(join(tmpdir(), "chitragupta-waiter-")), SHOP: "canteen", TENANCY: "single", PARSER: "groq", GROQ_API_KEY: "test", GROQ_API_KEYS: "", SARVAM_API_KEY: "", GROQ_URL: `http://127.0.0.1:${model.address().port}` });
await (await import("../src/store.js")).ready();
const { draftOf, converse } = await import("../src/talk.js");
const d = draftOf("test-conversation");
const say = (text, more) => converse(d, text, { lang: "en-IN", ...more });
const add = (item, qty) => ["change_order", { ops: [{ action: "add", item, qty }] }];

script = [[add("chai", 2)], "Two Chai, anything else?"];
let r = await say("two chai");
assert.deepEqual(d.cart, [{ id: "chai", qty: 2 }]);
assert.equal(r.reply, "Two Chai, anything else?");

script = [[["undo_last_change"]], "Taken off."];
seen = []; await say("cancel that");
assert.deepEqual(d.cart, []);
assert.ok(seen[0].messages.some((m) => m.tool_calls), "the next turn sees the earlier tool calls");

// a change claimed without a tool call is sent back once
script = ["Added one Chai.", [add("chai", 1)], "One Chai added."];
r = await say("one chai please");
assert.deepEqual(d.cart, [{ id: "chai", qty: 1 }]);

// an invented price is not spoken
script = ["That is only 999 rupees."];
r = await say("is it cheap?");
assert.ok(!r.reply.includes("999"));

// send_order without a read-back reads it back instead
script = [[["send_order"]]];
r = await say("just send it quickly");
assert.equal(r.action, "none");
assert.equal(r.ask, d.rev);
assert.equal((await say("yes", { heard: d.rev })).action, "place");

// any words for yes: the model judges, but only a heard read-back can be confirmed
script = [[["send_order"]]];
await say("that's all");
assert.equal((await say("go for it boss", { heard: d.rev })).action, "place");

// after the agent asks something new, "yes" answers that, not the read-back
await say("that's all");
script = ["Would you like a samosa too?"];
await say("what goes well with chai", { heard: d.rev });
script = [[add("samosa", 1)], "One Samosa added."];
assert.equal((await say("yes", { heard: d.rev })).action, "none");
assert.ok(d.cart.some((c) => c.id === "samosa"));

// talk that is not for us: silence, and it is not remembered
const before = d.chat.length, had = JSON.stringify(d.cart);
script = [[["ignore_speech"]]];
r = await say("did you watch the match yesterday");
assert.deepEqual([r.action, r.reply, d.chat.length, JSON.stringify(d.cart)], ["ignored", "", before, had]);

// every model down: the offline parser still takes the order
script = [];
r = await say("one chai");
assert.equal(d.cart.find((c) => c.id === "chai").qty, 2);

model.close();
console.log("waiter ok");
process.exit(0);
