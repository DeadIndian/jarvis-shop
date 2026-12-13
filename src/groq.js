// Groq with fallback across models and keys. GROQ_API_KEY is the first key, GROQ_API_KEYS any number of others (comma separated).
// Limits are per key's organisation and per model, so the best model is tried with every key before the next model is.
const list = (s) => String(s || "").split(",").map((x) => x.trim()).filter(Boolean);
export const groqKeys = () => [...new Set([...list(process.env.GROQ_API_KEY), ...list(process.env.GROQ_API_KEYS)])];
export const groqModels = () => [...new Set([process.env.GROQ_MODEL || "openai/gpt-oss-20b", ...list(process.env.GROQ_FALLBACK_MODEL || "openai/gpt-oss-120b,qwen/qwen3.8-27b")])];
const URL = () => (process.env.GROQ_URL || "https://api.groq.com/openai/v1") + "/chat/completions";
const resting = new Map();                                   // "key model" -> when it may be asked again
export const wakeAll = () => resting.clear();
const rests = (k) => (resting.get(k) || 0) > Date.now(), rest = (k, seconds) => resting.set(k, Date.now() + Math.min(600, seconds) * 1000);

/** The first answer anybody gives: { text, model }. `request(model)` is the body to send. Gives up after `total` ms. */
export async function groq(request, { each = 4000, total = 9000 } = {}) {
  const keys = groqKeys(), end = Date.now() + total; let last = new Error("every Groq model is resting");
  for (const model of groqModels()) for (const [i, key] of keys.entries()) {
    const id = key + " " + model, left = end - Date.now(); if (rests(id) || rests(key)) continue;
    if (left < 300) throw last;
    const name = `groq key ${i + 1} ${model}`;               // keys are never written to the log, only their place in the list
    try {
      const r = await fetch(URL(), { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key }, body: JSON.stringify({ model, ...request(model) }), signal: AbortSignal.timeout(Math.min(each, left)) });
      if (r.ok) { const message = (await r.json()).choices[0].message; return { text: message.content, message, model }; }
      last = new Error(`${name} ${r.status}`);
      if (r.status === 429) rest(id, Number(r.headers?.get?.("retry-after")) || 5);
      else if (r.status === 401 || r.status === 403) rest(key, 600);          // a wrong or withdrawn key
      else if (r.status === 400) { console.warn(`model call failed: ${last.message}`); break; }   // this model cannot do it, whatever the key
    } catch (e) { last = new Error(`${name} ${e.name === "TimeoutError" ? "took too long" : e.message}`); rest(id, 15); }
    console.warn(`model call failed: ${last.message}`);
  }
  throw last;
}
