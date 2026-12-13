// One model reply with tools, for every agent here. English goes to Groq first (every key and model, see ../groq.js),
// Indian languages to Sarvam first: it writes them far better. Either one covers for the other.
import { chatMessage } from "../sarvam.js";
import { primary } from "../parser.js";
import { groq, groqKeys } from "../groq.js";

export const agentEnabled = () => process.env.AGENT !== "off" && primary() !== "rules" && !!(groqKeys().length || process.env.SARVAM_API_KEY);
export const CALL_MS = 8000, TURN_MS = 12000;

export async function ask(lang, messages, tools, deadline) {
  const left = () => Math.min(CALL_MS, deadline - Date.now());
  const request = (model) => ({ temperature: 0.2, max_completion_tokens: 2000, reasoning_effort: model.startsWith("openai/") ? "low" : "none", messages, tools });
  const sarvam = async (ms) => ({ message: await chatMessage(messages, { temperature: 0.2, max_tokens: 1000, reasoning_effort: null, tools }, ms), model: "sarvam-105b" });
  const all = [groqKeys().length && (() => groq(request, { total: left() })), process.env.SARVAM_API_KEY && (() => sarvam(left()))].filter(Boolean);
  if (lang !== "en-IN") all.reverse();
  let last = new Error("no model available");
  for (const provider of all) {
    if (left() < 500) break;
    try {
      const { message: msg, model } = await provider();
      if (!msg || (!msg.content && !msg.tool_calls?.length)) throw new Error(`${model} gave an empty reply`);
      return { msg, model };
    } catch (e) { last = e; console.warn(`agent: ${e.message}`); }
  }
  throw last;
}

export const clean = (s) => String(s || "").replace(/<think>[\s\S]*?<\/think>/g, "").replace(/[*#`]+/g, "").replace(/_/g, " ").replace(/\p{Extended_Pictographic}/gu, "").replace(/\s+/g, " ").trim().slice(0, 400);
export const fn = (name, description, properties = {}, required = Object.keys(properties)) => ({ type: "function", function: { name, description, parameters: { type: "object", additionalProperties: false, properties, required } } });
