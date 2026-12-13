// Which Groq keys and models can take an order right now? Run: node --env-file=.env scripts/check-groq.mjs
// Sends one tiny request per key and model. Prints the key's place in .env and its last 4 characters only.
import { groqKeys, groqModels } from "../src/groq.js";
let good = 0;
for (const [i, key] of groqKeys().entries()) for (const model of groqModels()) {
  const r = await fetch((process.env.GROQ_URL || "https://api.groq.com/openai/v1") + "/chat/completions", { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key }, body: JSON.stringify({ model, max_completion_tokens: 5, messages: [{ role: "user", content: "hi" }] }), signal: AbortSignal.timeout(8000) }).catch((e) => ({ status: e.name, text: async () => "" }));
  const org = (await r.text()).match(/org_\w+/)?.[0]; good += r.status === 200;
  console.log(`key ${i + 1} (…${key.slice(-4)})  ${model.padEnd(22)} ${r.status === 200 ? "ok" : "NOT WORKING: " + r.status}${org ? "  " + org.slice(0, 10) + "…" : ""}`);
}
console.log(`\n${good} working combinations from ${groqKeys().length} key(s)`);
