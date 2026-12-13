// How well the model understands real counter talk. Run: node --env-file=.env scripts/eval-orders.mjs [pause-ms]
// Uses the real model (and its rate limit, shared with a running server), so it pauses between cases.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
process.env.DATA_DIR = mkdtempSync(tmpdir() + "/eval-"); process.env.SHOP = "kirana"; process.env.TENANCY = "single";
const { parse, applyTurn } = await import("../src/parser.js");

const R = (qty) => ({ id: "rice", qty }), S = (qty) => ({ id: "sugar", qty });
// [words, cart before, expected { item: qty } after, extra check on the turn]
const CASES = [
  ["two kilo rice and one kilo sugar", [], { rice: 2, sugar: 1 }],
  ["make it three kilo rice", [R(2), S(1)], { rice: 3, sugar: 1 }],
  ["make it three", [R(1), S(1)], { rice: 1, sugar: 3 }],
  ["remove the sugar", [S(3)], {}],
  ["change sugar to... no, rice should be one kilo", [R(2)], { rice: 1 }],
  ["one kilo less sugar", [S(3)], { sugar: 2 }],
  ["cancel everything, just give me one kilo sugar", [R(2)], { sugar: 1 }],
  ["one kilo rice and one bottle of shampoo", [], { rice: 1 }, (t) => t.notSold.length === 1],
  ["remove the sugar and add one shampoo", [R(3), S(1)], { rice: 3 }, (t) => t.notSold.length === 1],
  ["ten rupees worth of sugar", [], { sugar: 0.23 }],
  ["do you have milk? how much is it?", [], {}, (t) => t.priceAsked.includes("milk")],
  ["same as yesterday", [], {}],
  ["hello, one minute", [R(1)], { rice: 1 }],
  ["500 kilo rice", [], {}],
  ["half dozen eggs and two maggi, not three, two", [], { eggs: 6, maggi: 2 }],
  ["ek kilo chawal aur aadha kilo cheeni, bas", [], { rice: 1, sugar: 0.5 }, (t) => t.checkout],
  ["రెండు కిలోల బియ్యం, ఒక కిలో పంచదార", [], { rice: 2, sugar: 1 }],
  ["भैया चीनी हटा दो", [R(1), S(2)], { rice: 1 }],
  ["Give me a quarter kilo of toor dal, that's it", [], { toor_dal: 0.25 }, (t) => t.checkout],
];
const pause = Number(process.argv[2] ?? 9000), tally = {};
let passed = 0;
for (const [words, before, want, check] of CASES) {
  const turn = await parse(words, before), got = Object.fromEntries(applyTurn(before, turn).cart.map((c) => [c.id, c.qty]));
  const ok = JSON.stringify(Object.entries(got).sort()) === JSON.stringify(Object.entries(want).sort()) && (!check || check(turn));
  passed += ok; tally[turn.via] = (tally[turn.via] || 0) + 1;
  console.log(`${ok ? "pass" : "FAIL"}  ${String(turn.ms).padStart(5)}ms  ${turn.via.padEnd(20)} ${words}${ok ? "" : `\n        got ${JSON.stringify(got)} turn ${JSON.stringify(turn.ops)}`}`);
  await new Promise((r) => setTimeout(r, pause));
}
console.log(`\n${passed}/${CASES.length} passed`, tally);
process.exit(0);
