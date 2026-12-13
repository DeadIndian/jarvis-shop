// Model calls. Each provider returns the model's raw text; guard.js decides whether to believe it.
// Groq tries a second model when the first is rate limited or failing: limits are per model, so this buys real headroom.
import { chat } from "../sarvam.js";
import { system, user, schema } from "./prompt.js";

const post = async (url, headers, body, ms, name) => {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`${name} ${r.status}`);
  return r.json();
};
const jsonOnly = () => `${system()}\nReply with ONLY one line of JSON matching this schema: ${JSON.stringify(schema())}`;   // providers without constrained decoding
const messages = (sys, ...said) => [{ role: "system", content: sys }, { role: "user", content: user(...said) }];

async function groqModel(model, said, ms) {
  const j = await post((process.env.GROQ_URL || "https://api.groq.com/openai/v1") + "/chat/completions", { Authorization: "Bearer " + process.env.GROQ_API_KEY },
    { model, temperature: 0, max_completion_tokens: 2000, reasoning_effort: "low", messages: messages(system(), ...said),
      response_format: { type: "json_schema", json_schema: { name: "order_turn", strict: true, schema: schema() } } }, ms, `groq ${model}`);
  return j.choices[0].message.content;
}

const providers = {
  async groq(...said) {
    const chain = [process.env.GROQ_MODEL || "openai/gpt-oss-20b", process.env.GROQ_FALLBACK_MODEL || "openai/gpt-oss-120b"];
    let last;
    for (const model of [...new Set(chain)]) {
      try { return { raw: await groqModel(model, said, 5000), model }; }
      catch (e) { last = e; console.warn(`model call failed: ${e.message}`); }
    }
    throw last;
  },
  async llama(...said) { // Sarvam 30B chat template, thinking disabled via a prefilled empty think block
    const p = `<|start_of_turn|><|system|>\n${jsonOnly()}<|end_of_turn|>\n<|start_of_turn|><|user|>\n${user(...said)}<|nothink|><|end_of_turn|>\n<|start_of_turn|><|assistant|>\n<think></think>\n`;
    const h = process.env.LLAMA_KEY ? { Authorization: "Bearer " + process.env.LLAMA_KEY } : {};
    const j = await post(process.env.LLAMA_URL + "/completion", h, { prompt: p, n_predict: 1200, temperature: 0, stop: ["<|end_of_turn|>"] }, 8000, "llama");
    return { raw: j.content, model: "sarvam-30b" };
  },
  async ollama(...said) {
    const model = process.env.OLLAMA_MODEL || "qwen3.8:27b";
    const j = await post((process.env.OLLAMA_URL || "http://localhost:11434") + "/api/chat", {}, { model, stream: false, think: false, keep_alive: "10m", format: schema(), options: { temperature: 0, num_predict: 1200 }, messages: messages(system(), ...said) }, 15000, "ollama");
    return { raw: j.message.content, model };
  },
  async sarvam(...said) { return { raw: await chat(messages(jsonOnly(), ...said)), model: "sarvam" }; },
};

export const callModel = (name, ...said) =>   /* said: text, cart, lang, and what came just before when it was a question */
  { if (!providers[name]) throw new Error(`unknown parser ${name}`); return providers[name](...said); };
