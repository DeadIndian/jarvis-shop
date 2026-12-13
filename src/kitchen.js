// Kitchen scheduler. Chefs are configured (count, language, dishes). Each online chef holds ONE task at a time.
// WHICH work comes first (and what is batched together) is decided in plan.js; this file decides WHO does it.
//  mode "station": a task = one dish line of one order, or a batch of the same dish across orders. Per chef, in this order of preference:
//                    1. dishes they OWN  2. dishes they ALSO help with when idle  3. any dish (if "help with anything" is on)
//  mode "order":   a task = a whole order (any idle chef).
// Among chefs equally suited, the one who has been free longest gets the work, so nobody is buried while another stands idle.
// Finishing a task frees the chef and the scheduler immediately hands them the next one.
// A chef can TRANSFER the current task: to a specific online chef (it waits for them if they are busy) or to "anyone else".
import { orders, kitchenState as K, persist, finish, menu, etaHooks } from "./orders.js";
import { units, queue, need } from "./plan.js";
const lineView = (l) => ({ id: l.id, name: l.name, qty: need(l), total: l.qty, done: l.done || 0, unit: l.unit, note: l.note, unavailable: !!l.unavailable });
const LANGS = new Set(["en-IN", "hi-IN", "te-IN"]);
const dishes = () => new Set(menu.items.map((i) => i.id));
// a task covers one order, plus (for a batch) the same dish on others: [{ number, lineIds }]
export const parts = (task) => (task ? [{ number: task.number, lineIds: task.lineIds }, ...(task.extra || [])] : []);
const orderOf = (number) => orders.find((x) => x.number === number);
const linesOf = (task) => parts(task).flatMap((p) => { const o = orderOf(p.number); return o ? o.lines.filter((l) => p.lineIds.includes(l.id)).map((l) => ({ o, l })) : []; });
const find = (id) => K.chefs.find((c) => c.id === id);

export function chefsView() {
  return K.chefs.map((c) => {
    const ls = linesOf(c.task), o = c.task && orderOf(c.task.number);
    const items = ls.map(({ o: x, l }) => ({ ...lineView(l), number: x.number }));
    const queued = [];                                   // transferred to this chef, waiting until they are free
    for (const x of queue()) { const mine = x.lines.filter((l) => l.pinTo === c.id && need(l) > 0 && !l.chefId); if (mine.length) queued.push({ number: x.number, from: mine[0].pinFrom || "", items: mine.map(lineView) }); }
    return { id: c.id, name: c.name, lang: c.lang, skills: c.skills, also: c.also, helpAny: c.helpAny, online: c.online, task: c.task ? { number: c.task.number, numbers: parts(c.task).map((p) => p.number), since: c.task.since, table: o?.table, items } : null, queued };
  });
}
export const kitchenView = () => ({ mode: K.mode, chefs: chefsView(), fulfil: menu.fulfil, words: menu.words });

const drop = (c) => { c.task = null; c.freeSince = Date.now(); };
function release(c) {
  if (c.task) { linesOf(c.task).forEach(({ l }) => { if (l.chefId === c.id) l.chefId = null; }); drop(c); }
}
// drop finished tasks, stale assignments, and transfers aimed at a chef who is gone/offline
export function sync() {
  for (const c of K.chefs) if (c.task) {
    const keep = [];
    for (const p of parts(c.task)) {
      const o = orderOf(p.number), ls = o ? o.lines.filter((l) => p.lineIds.includes(l.id)) : [];
      if (!o || o.status !== "cooking" || ls.every((l) => need(l) <= 0)) ls.forEach((l) => { if (l.chefId === c.id) l.chefId = null; });
      else keep.push(p);
    }
    if (!keep.length) drop(c);
    else if (keep.length !== parts(c.task).length) c.task = { ...keep[0], since: c.task.since, ...(keep.length > 1 ? { extra: keep.slice(1) } : {}) };
  }
  for (const o of orders) for (const l of o.lines) {
    if (l.chefId && !K.chefs.some((c) => c.id === l.chefId && parts(c.task).some((p) => p.number === o.number))) l.chefId = null;
    if (l.pinTo && !K.chefs.some((c) => c.id === l.pinTo && c.online)) { delete l.pinTo; delete l.pinFrom; }
  }
}

// Hand out tasks to idle online chefs. Returns the new assignments so the server can speak them to the right devices.
export function schedule() {
  sync(); const out = [];
  const idle = () => K.chefs.filter((c) => c.online && !c.task).sort((a, b) => (a.freeSince || 0) - (b.freeSince || 0));
  const assign = (c, u) => {
    const from = u.parts.find((p) => p.l.pinFrom)?.l.pinFrom || "", now = Date.now(), by = new Map();
    for (const { o, l } of u.parts) {
      l.chefId = c.id; if (!l.startAt) l.startAt = now; delete l.pinTo; delete l.pinFrom; delete l.avoid;
      if (u.parts.length > 1 && u.qty) l.batchQty = u.qty; else delete l.batchQty;          // so learning knows these were made together
      if (!by.has(o.number)) by.set(o.number, { number: o.number, lineIds: [] });
      by.get(o.number).lineIds.push(l.id);
    }
    const [first, ...extra] = by.values(); c.task = { ...first, since: now, ...(extra.length ? { extra } : {}) };
    const items = u.parts.map(({ o, l }) => ({ ...lineView(l), number: o.number }));
    out.push({ chefId: c.id, name: c.name, lang: c.lang, number: first.number, numbers: [...by.keys()], whole: K.mode === "order", from, items });
  };
  // a chef is allowed unless the task was just transferred away from them — and that only holds while someone else is online
  const allowed = (c, u) => { const no = (id) => u.parts.some((p) => (p.l.avoid || []).includes(id)); return !no(c.id) || !K.chefs.some((x) => x.online && x.id !== c.id && !no(x.id)); };
  let left = [];
  for (const u of units()) {                                                                       // 0. transferred to a specific chef
    const pin = u.parts.find((p) => p.l.pinTo)?.l.pinTo;
    if (!pin) { left.push(u); continue; }
    const c = idle().find((x) => x.id === pin); if (c) assign(c, u);
  }
  const pass = (match) => { const rest = []; for (const u of left) { const c = idle().find((x) => allowed(x, u) && match(x, u.parts[0].l.id)); c ? assign(c, u) : rest.push(u); } left = rest; };
  if (K.mode === "order") pass(() => true);
  else {
    pass((c, dish) => c.skills.includes(dish));          // 1. owns the dish
    pass((c, dish) => c.also.includes(dish));            // 2. also helps with it
    pass((c) => c.helpAny);                              // 3. anyone allowed to help
  }
  if (out.length) persist(); return out;
}

export function completeTask(chefId) {
  const c = find(chefId); if (!c?.task) return null;
  const work = parts(c.task).map((p) => ({ o: orderOf(p.number), ids: p.lineIds })).filter((p) => p.o);
  if (!work.length) { drop(c); return null; }
  work.forEach(({ o, ids }, i) => o.lines.filter((l) => ids.includes(l.id)).forEach((l) => { l.done = l.qty; l.chefId = null; l.doneBy = chefId; l.doneAt = Date.now(); if (!l.batchQty || i === 0) etaHooks.line?.(o, l); }));
  drop(c); const done = work.map(({ o }) => ({ order: o, completed: finish(o) })); persist();                  // a batch can finish several orders at once
  return { order: (done.find((d) => d.completed) || done[0]).order, completed: done.some((d) => d.completed), all: done };
}

// Hand the current task to another chef ("to" = chef id) or back to the pool for anyone else ("any").
export function transferTask(fromId, to) {
  const c = find(fromId); if (!c?.task) return { error: "no active task" };
  let target = null;
  if (to !== "any") { target = find(to); if (!target || !target.online || target.id === fromId) return { error: "that chef is not on shift" }; }
  else if (!K.chefs.some((x) => x.online && x.id !== fromId)) return { error: "no other chef is on shift" };
  const lines = linesOf(c.task).map((p) => p.l);
  lines.forEach((l) => { l.chefId = null; if (target) { l.pinTo = target.id; l.pinFrom = c.name; } else { l.avoid = [...new Set([...(l.avoid || []), fromId])]; l.pinFrom = c.name; } });
  const items = lines.map(lineView), number = c.task.number; drop(c); persist();
  return { ok: true, target: target?.id || null, targetName: target?.name || null, number, items };
}

export function setOnline(chefId, on) { const c = find(chefId); if (!c) return false; c.online = !!on; if (!on) release(c); persist(); return true; }
export function freeChef(chefId) { const c = find(chefId); if (!c) return false; release(c); persist(); return true; }   // manager "reassign"

export function setKitchen({ mode, chefs }) {
  if (menu.fulfil === "pack") mode = "order";   // pickers always take whole slips
  if ((mode === "station" || mode === "order") && mode !== K.mode) { K.chefs.forEach(release); K.mode = mode; }
  if (Array.isArray(chefs)) {
    const next = []; const used = new Set();
    chefs.slice(0, 12).forEach((c, i) => {
      let id = c.id && !used.has(c.id) ? c.id : null; if (!id) { let n = 1; while (used.has("c" + n) || K.chefs.some((x) => x.id === "c" + n && x.id !== c.id)) n++; id = "c" + n; }
      used.add(id); const old = find(id); const dset = dishes(), skills = [...new Set((c.skills || []).filter((d) => dset.has(d)))];
      next.push({ id, name: String(c.name || `Chef ${i + 1}`).slice(0, 30), lang: LANGS.has(c.lang) ? c.lang : "en-IN", skills,
        also: [...new Set((c.also || []).filter((d) => dset.has(d) && !skills.includes(d)))], helpAny: c.helpAny !== false, online: old?.online || false, task: old?.task || null, freeSince: old?.freeSince || 0 });
    });
    K.chefs.filter((c) => !used.has(c.id)).forEach(release);
    K.chefs = next;
  }
  persist(); return kitchenView();
}
