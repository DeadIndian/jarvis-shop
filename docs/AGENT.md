# Order understanding

## The counter agent (live voice: counter and customer page)

`src/agent/waiter.js`. Each draft order is its own conversation. Every turn the model sees the guidelines and menu, the last
eight turns with their tool calls, the cart, sold-out items and the language, then works through tools: `change_order`,
`undo_last_change`, `clear_order`, `read_back_order`, `send_order`, `get_wait_time`.

Held by code, whatever the model does: cart changes pass the same checks as before; the read-back is generated, not written
by the model; an order is sent only after a yes to a read-back that was heard; a figure the model invents is not spoken.

Models: Groq (`GROQ_MODEL`, then `GROQ_FALLBACK_MODEL`) then Sarvam 105B for English; Sarvam first for other languages.
If all fail, the one-shot parser below answers. `AGENT=off` or `PARSER=rules` turns the agent off. Test: `test/waiter.test.js`.

## The one-shot parser (WhatsApp, streamed phone calls, fallback)

One spoken or typed sentence becomes changes to the cart. It is a **fixed workflow with one model call**, not a
free-running agent: the task is narrow, a customer is waiting, and every step has to be predictable.

```
words + current cart
   │
1. shortcut      "that's all" needs no model
   │
2. model         menu + rules (same every turn, cacheable) + cart + words → strict JSON
   │             gpt-oss-20b → gpt-oss-120b → offline rules
3. checks        known items and actions only; money amounts turned into quantities by code
   │
4. apply         add · set · reduce · remove, stock and size limits, then tell the customer what was not done
   ▼
new cart + spoken reply
```

| Step | File | Why |
|---|---|---|
| Orchestration | `src/parser.js` | one readable path, one fallback |
| Prompt and schema | `src/agent/prompt.js` | the model sees the cart, so "make it three" and "remove the sugar" work; item ids are an enum |
| Model calls | `src/agent/model.js` | per-model rate limits, so a second model adds headroom |
| Checks | `src/agent/guard.js` | model output is never trusted as is |
| Cart | `src/agent/cart.js` | prices, quantities and limits are code, not the model |
| Offline | `src/agent/rules.js` | the counter keeps taking orders without a model |

The counter, phone agent and WhatsApp all use this same path.

## Measuring it
- `test/agent.test.js`: checks, cart changes, offline rules and the backup model, with no network.
- `scripts/eval-orders.mjs`: real counter phrases in English, Hindi and Telugu against the real model.
  On 13 December 2026, 19 of 19 passed. These are the cases we tuned on, not an independent test set.

## Sources
- Anthropic, [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents):
  use the simplest pattern that works, add checks between steps, measure before adding more.
- Groq, [Structured outputs](https://console.groq.com/docs/structured-outputs): strict mode guarantees the schema.
- Groq, [Prompt caching](https://console.groq.com/docs/prompt-caching): a fixed prefix is cached and does not count
  against rate limits.
- OpenAI, [A practical guide to building agents](https://openai.com/business/guides-and-resources/a-practical-guide-to-building-ai-agents/):
  layered guardrails.

## Limits
- No memory of earlier sentences beyond the cart itself.
- The free Groq tier allows only a few orders a minute per model before the offline rules take over.
