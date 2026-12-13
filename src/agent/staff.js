// The agents behind the counter: one for the kitchen, one for the owner. Each keeps a short conversation, sees the shop as
// it is now, and acts only through its tools, which go through the same functions as the buttons on those screens.
// Handing an order over and taking cash are not tools: they need the customer's pickup code, typed on the screen.
import { cur } from "../tenant.js";
import { menu, orders, soldOut, isOut, markOrderReady, markLine, allocateDish, markUnavailable, setSoldOut, setCatalog } from "../orders.js";
import { kitchenState } from "../orders.js";
import { chefsView, completeTask, setOnline } from "../kitchen.js";
import { queue } from "../plan.js";
import { etaAll, etaView, queueSummary } from "../eta.js";
import { daybook, findOrder, doneEver } from "./orderbook.js";
import { llmGate } from "../limiter.js";
import { allowed, track } from "../usage.js";
import { LANGUAGE } from "./prompt.js";
import { ask, clean, fn, TURN_MS } from "./ask.js";

const ROUNDS = 4, KEEP = 6, FORGET_MS = 10 * 60e3, MAX_CHATS = 200;
const chats = () => (cur().staffChats ||= new Map());

const COMMON = `Their words reach you as English text (translated from English, Hindi or Telugu) from a noisy room, so expect mishearings.
- You know the shop from the information in the last message and from your look-up tools. Use them before ever saying you do not know.
- Every change is made with a tool. Never say something was done unless a tool result in this turn shows it.
- If the words are clearly not meant for you, call ignore_speech.
- If you are not sure which order, item or person they mean, ask.
- Reply in the language named in the last message, in one or two short spoken sentences. No lists, no markdown, no emojis. Never invent numbers.`;
const item = () => ({ type: "string", enum: menu.items.map((i) => i.id) });
const lookups = () => [
  fn("look_up_day", "The orders, counts and items made on an earlier day.", { days_ago: { type: "number", description: "1 is yesterday" } }),
  fn("look_up_order", "One order by its number, from any day: its items, status and times.", { number: { type: "number" } }),
];
const lookup = (name, a, money) => (name === "look_up_day" ? { read: true, ...daybook(Math.max(0, Math.min(90, Math.floor(Number(a.days_ago) || 0))), money) }
  : name === "look_up_order" ? (findOrder(a.number, money) ? { read: true, ...findOrder(a.number, money) } : { read: true, note: "there is no order with that number" }) : null);
const ignore = () => fn("ignore_speech", "The words were not said to you. You stay silent. Ends your turn.");

/** One thing said to an agent. Returns { reply, ignored, via }; throws if no model could be reached before anything was done. */
async function turn({ key, lang, system, now, tools, run, text }) {
  if (!allowed("llm")) throw new Error("daily model limit reached");
  const all = chats(), t = Date.now();
  for (const [k, c] of all) if (t - c.at > FORGET_MS) all.delete(k);
  if (all.size >= MAX_CHATS) all.delete(all.keys().next().value);
  const chat = all.get(key) || { turns: [], at: t };
  const messages = [{ role: "system", content: system }, ...chat.turns.flat(), { role: "user", content: `[Reply in ${LANGUAGE[lang] || "English"}.\n${now}]\nThey said: ${text}` }], mine = messages.length;
  let reply = "", via = "", ignored = false, acted = false;
  try {
    for (let round = 0; round < ROUNDS && !ignored; round++) {
      const { msg, model } = await llmGate(() => ask(lang, messages, tools, t + TURN_MS)); via = model; if (!round) track("llm");
      if (!msg.tool_calls?.length) { reply = clean(msg.content); break; }
      messages.push({ role: "assistant", content: msg.content || "", tool_calls: msg.tool_calls });
      for (const call of msg.tool_calls) {
        const name = call.function?.name; let out;
        if (name === "ignore_speech") { ignored = !acted; out = { ok: true }; }
        else { try { out = run(name, JSON.parse(call.function?.arguments || "{}")); if (!out.error && !out.read) acted = true; if (out.read) delete out.read; } catch (e) { out = { error: e.message }; } }
        messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(out) });
      }
    }
  } catch (e) {
    if (!acted) throw e;
    console.warn(`agent: stopped after acting (${e.message})`);
  }
  if (ignored) return { reply: "", ignored: true, via };
  reply ||= acted ? "Done." : "Sorry, say that again?";
  const trace = messages.slice(mine).filter((m) => m.role === "tool" || m.tool_calls);
  all.delete(key); all.set(key, { at: t, turns: [...chat.turns, [{ role: "user", content: text }, ...trace, { role: "assistant", content: reply }]].slice(-KEEP) });
  return { reply, ignored: false, via };
}

// ---- kitchen
const soldOutTool = () => fn("set_sold_out", "Mark a dish or item sold out, or available again.", { item: item(), sold_out: { type: "boolean" } });
function setOut(id, out, did) { if (!setSoldOut(id, !!out)) return { error: "no such item" }; did.menu = true; return { done: true, item: id, sold_out: !!out }; }

const orderLines = (o) => `#${o.number}${o.table ? ` table ${o.table}` : ""}: ${o.lines.map((l) => `${l.id} "${l.name}" ${Math.max(0, l.qty - (l.done || 0))} of ${l.qty} left${l.note ? ` (${l.note})` : ""}${l.chefId ? ` with ${kitchenState.chefs.find((c) => c.id === l.chefId)?.name}` : ""}`).join(", ")}`;

/** `chefId`: the person whose device this is ("" on the all-orders screen). `pass(to)` hands their task on. */
export async function kitchenAgent(text, { lang, chefId, pass }) {
  const me = kitchenState.chefs.find((c) => c.id === chefId), did = { menu: false, changed: false };
  const tools = [
    fn("mark_order_ready", "Everything in one order is ready.", { number: { type: "number" } }),
    fn("mark_dish_ready", "Some of one dish is ready, without saying which order: it goes to the oldest orders waiting for it.", { item: item(), qty: { type: "number", description: "0 for what the oldest order needs" } }),
    fn("mark_line_ready", "One dish of one particular order is ready.", { number: { type: "number" }, item: item(), qty: { type: "number", description: "0 for all of it" } }),
    fn("mark_unavailable", "An ordered item cannot be supplied: take it off that order's bill (only when the customer pays after).", { number: { type: "number" }, item: item() }),
    soldOutTool(), ...lookups(),
    ...(me ? [
      fn("finish_my_task", "The person speaking has finished the task they were given."),
      fn("pass_my_task", "Hand their current task to someone else.", { to: { type: "string", enum: ["any", ...kitchenState.chefs.filter((c) => c.id !== chefId).map((c) => c.id)] } }),
      fn("set_my_shift", "Start or end their shift.", { on: { type: "boolean" } })] : []),
    ignore(),
  ];
  const run = (name, a) => {
    const seen = lookup(name, a, false); if (seen) return seen;
    let out = { error: "no such tool" };
    if (name === "set_sold_out") out = setOut(a.item, a.sold_out, did);
    else if (name === "mark_order_ready") out = markOrderReady(Number(a.number)) ? { done: true, order_ready: a.number } : { error: "that order is not being prepared" };
    else if (name === "mark_dish_ready") { const r = allocateDish(a.item, a.qty > 0 ? a.qty : null); out = r.length ? { done: r.map((x) => ({ order: x.order.number, qty: x.given, whole_order_ready: x.completed })) } : { error: "nobody is waiting for that" }; }
    else if (name === "mark_line_ready") { const r = markLine(Number(a.number), a.item, a.qty); out = r ? { done: true, whole_order_ready: r.completed } : { error: "nothing left to mark there" }; }
    else if (name === "mark_unavailable") { const r = markUnavailable(Number(a.number), a.item); out = r.error ? r : { done: true, new_total: r.order.total }; }
    else if (name === "finish_my_task" && me) { const r = completeTask(chefId); out = r ? { done: true, order: r.order.number, whole_order_ready: r.completed } : { error: "they have no task" }; }
    else if (name === "pass_my_task" && me) { const r = pass(a.to); out = r.error ? r : { done: true, passed_to: r.to }; }
    else if (name === "set_my_shift" && me) out = setOnline(chefId, !!a.on) ? { done: true, on_shift: !!a.on } : { error: "no such person" };
    if (!out.error) did.changed = true;
    return out;
  };
  const mine = chefsView().find((c) => c.id === chefId), eta = etaAll(), wait = queueSummary();
  const waiting = (o) => `${orderLines(o)}${o.startedAt ? `, ${Math.round((Date.now() - o.startedAt) / 60000)} min so far` : ""}${etaView(o, eta).late ? " LATE" : ""}`;
  const now = [
    `Time now: ${new Date().toLocaleString("en-IN")}. A new order would take about ${wait.lo} to ${wait.hi} minutes.`,
    `TODAY: ${JSON.stringify(daybook(0, false))}. Orders done on all days on record: ${doneEver()}.`,
    me ? `Speaking: ${me.name} (${me.online ? "on shift" : "off shift"}). Their task: ${mine.task ? `orders ${mine.task.numbers.join(", ")}: ${mine.task.items.map((i) => `${i.qty} ${i.name}`).join(", ")}` : "none"}.` : "Speaking: someone at the screen that shows all orders.",
    `Being prepared, in the order to make them:\n${queue().map(waiting).join("\n") || "nothing"}`,
    `Ready to hand over: ${orders.filter((o) => o.status === "ready").map((o) => "#" + o.number).join(", ") || "none"}.`,
    `Staff: ${chefsView().map((c) => `${c.id} ${c.name} ${c.online ? (c.task ? "busy" : "free") : "off"}`).join(", ") || "none listed"}.`,
    `Sold out: ${menu.items.filter((i) => isOut(i.id)).map((i) => i.id).join(", ") || "nothing"}.`,
  ].join("\n");
  const system = `You are the voice helper in the ${menu.words?.station || "kitchen"} of "${menu.shop}". You are talking with the staff while their hands are busy.
MENU (id | name): ${menu.items.map((i) => `${i.id} | ${i.name}`).join("; ")}
GUIDELINES
${COMMON}
- "done" or "ready" from someone with a task means finish_my_task, unless they name another order or dish.
- After you finish a task the next one is announced by itself: do not read it out.
- You cannot hand orders to customers or take payment; tell them to use the button on the screen.`;
  const r = await turn({ key: "kitchen:" + (chefId || "board"), lang, system, now, tools, run, text });
  return { ...r, ...did };
}

// ---- owner
/** `facts` is what the insight screens show (src/insights.js). `may.edit`: this person may change the menu and the team. */
export async function ownerAgent(text, { lang, who, facts, may }) {
  const did = { menu: false, changed: false };
  const tools = [...lookups(), ...(may.edit ? [
    soldOutTool(),
    fn("update_item", "Change the price or the stock of one menu item.", { item: item(), price: { type: "number", description: "new price in rupees; leave out to keep" }, stock: { type: "number", description: "units in stock now; leave out to keep" } }, ["item"]),
    fn("set_staff_shift", "Put a member of staff on or off shift.", { staff: { type: "string", enum: kitchenState.chefs.map((c) => c.id).concat("none") }, on: { type: "boolean" } })] : []),
    ignore(),
  ];
  const run = (name, a) => {
    const seen = lookup(name, a, true); if (seen) return seen;
    let out = { error: "no such tool" };
    if (!may.edit) return out;
    if (name === "set_sold_out") out = setOut(a.item, a.sold_out, did);
    else if (name === "update_item") {
      const set = { ...(a.price > 0 ? { price: a.price } : {}), ...(a.stock >= 0 ? { stock: a.stock } : {}) };
      const r = !menu.items.some((i) => i.id === a.item) ? { error: "no such item" } : !Object.keys(set).length ? { error: "nothing to change" } : setCatalog(menu.items.map((i) => (i.id === a.item ? { ...i, ...set } : i)));
      if (r.ok) did.menu = true; out = r.ok ? { done: true, item: a.item, ...set } : r;
    } else if (name === "set_staff_shift") out = setOnline(a.staff, !!a.on) ? { done: true, staff: a.staff, on_shift: !!a.on } : { error: "no such person" };
    if (!out.error) did.changed = true;
    return out;
  };
  const { hourly, ...week } = facts.week;
  const now = [
    `Time now: ${new Date().toLocaleString("en-IN")}.`,
    `TODAY, order by order: ${JSON.stringify(daybook(0, true))}. Orders done on all days on record: ${doneEver()}.`,
    `Menu (id | name | price | stock): ${menu.items.map((i) => `${i.id} | ${i.name} | ₹${i.price} | ${soldOut.has(i.id) ? "sold out" : i.stock ?? "not counted"}`).join("; ")}`,
    `Staff: ${kitchenState.chefs.map((c) => `${c.id} ${c.name} ${c.online ? "on shift" : "off"}`).join(", ") || "none listed"}.`,
    `FACTS (rupees; hours on a 24-hour clock): ${JSON.stringify({ today: facts.today, yesterday: facts.yesterday, last7days: week, tomorrowPrep: facts.tomorrow, slowestHour: facts.waitPeak, feedback: facts.feedback, soldOut: facts.soldOut, ordersBeingPrepared: facts.cooking, stockLeft: facts.stock })}`,
  ].join("\n");
  const system = `You are Chitragupta, the trusted business partner of the owner of "${menu.shop}", a small ${menu.kindLabel || "shop"} in India. You answer questions about the shop from the FACTS and make changes when asked.
GUIDELINES
${COMMON}
- If neither the FACTS, today's orders nor a look-up has the answer, say you do not have that yet. You may add one practical suggestion that follows from them.
- Before changing a price, say the old and the new price and ask; change it only when they agree.${may.edit ? "" : "\n- This person may not change anything: answer only."}`;
  const r = await turn({ key: "owner:" + who, lang, system, now, tools, run, text });
  return { ...r, ...did };
}
