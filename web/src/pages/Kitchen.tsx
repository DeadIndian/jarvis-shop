import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Shell, useEvents, useShell } from "../components/Shell";
import { Sheet, useDialogs } from "../components/Sheet";
import { Empty, QueueChip, Skeleton, Status, clockTime, etaText, mins } from "../components/ui";
import { Icon } from "../components/Icon";
import { MicButton } from "../components/MicButton";
import { useTour } from "../lib/useTour";
import { get, ls, post } from "../lib/api";
import { beep, say, speakText } from "../lib/audio";
import { fmtQty, lineText } from "../lib/units";
import type { Chef, Dict, MenuItem, Order, Queue } from "../lib/types";

export function Kitchen() {
  const [who, setWhoState] = useState<string | null>(ls.get("kwho") || null);
  const setWho = (w: string | null) => { setWhoState(w); ls.set("kwho", w ?? ""); };
  return <Shell role="kitchen" className={`kitchen ${who === "board" ? "wide" : ""}`}>{() => <KitchenBody who={who} setWho={setWho} />}</Shell>;
}

function KitchenBody({ who, setWho }: { who: string | null; setWho: (w: string | null) => void }) {
  const { show, clear, setShop } = useShell(), { askText, confirm } = useDialogs();
  const [queue, setQueue] = useState<Queue | null>(null), [orders, setOrders] = useState<Order[]>([]), [upcoming, setUpcoming] = useState<Order[]>([]), [chefs, setChefs] = useState<Chef[]>([]);
  const [mode, setMode] = useState("station"), [menu, setMenu] = useState<MenuItem[]>([]), [fulfil, setFulfil] = useState("kitchen"), [W, setW] = useState<Dict>({});
  const [payAfter, setPayAfter] = useState(false), [loaded, setLoaded] = useState(false), [failed, setFailed] = useState(false), [heard, setHeard] = useState(""), [, tick] = useState(0);
  const [pass, setPass] = useState<Chef | null>(null);
  const staff = W.staff || "Chef", pack = fulfil === "pack", chefName = (id: string) => chefs.find((c) => c.id === id)?.name;
  const items = (list: Dict[]) => list.map((l) => lineText(l)).join(", ");

  const load = useCallback(async () => {
    try {
      const k = await get("/api/kitchen"); if (k.error) throw new Error(k.error);
      const cfg = await get("/api/config");
      setOrders(k.orders); setQueue(k.queue || null); setUpcoming(k.upcoming || []); setChefs(k.chefs); setMode(k.mode); setFulfil(k.fulfil || "kitchen"); setW(k.words || {});
      setMenu(cfg.menu.items); setPayAfter(cfg.profile?.payWhen === "after"); setShop(cfg.menu.shop); setLoaded(true); setFailed(false);
    } catch (e) { show("Can't reach the shop: " + (e as Error).message); setFailed(true); }
  }, [setShop, show]);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 15000); return () => clearInterval(t); }, []);   // refreshes the "x min" chips
  useEffect(() => { document.title = "Chitragupta " + (W.station || "Kitchen"); }, [W.station]);
  useEffect(() => { if (loaded && who && who !== "board" && !chefs.some((c) => c.id === who)) setWho(null); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [loaded, chefs, who]);
  useTour("kitchen", [
    { sel: "#main", title: "Orders land here", body: "Each order appears the moment it is paid, with what to make and how long it has waited." },
    { sel: ["#chefDock", "#boardDock"], title: "Say it when it's ready", body: "Tap the mic and tell it, like “order 104 ready” or “what’s next?”, or tap the button on an order. The counter is told straight away." },
  ], loaded, 1200);
  useEvents((e) => {
    if (e.type === "task" && e.chefId === who) { beep(); speakText(e.text, e.lang); }               // spoken ONLY on that chef's device
    if (e.type === "order" && who === "board") { beep(); speakText(e.text, e.lang); }     // the all-orders screen reads every new order out
    if (e.type === "upcoming" || e.type === "reminder") { beep(); speakText(e.text, e.lang); }      // phone order booked for later / time to start it: every kitchen device
    load();
  });

  const me = chefs.find((c) => c.id === who), board = who === "board";
  async function act(url: string, body: Dict = {}) { try { const r = await post(url, body); if (r.error) show(r.error); return r; } catch (e) { show("Failed: " + (e as Error).message); return { error: (e as Error).message }; } finally { load(); } }
  async function complete() {
    const r = await act(`/api/chefs/${who}/complete`, {}); if (r.error) return;
    setHeard("");
    if (r.completed) show(r.orderReady ? `Order #${r.order.number} complete. Announced at the counter.` : "Done. Next task coming.", "success");
    else show("Nothing to complete.", "info");
  }
  // whatever is said goes to the kitchen's agent, which does it and answers aloud
  async function talk(audio: string) {
    const r = await act("/api/kitchen/agent", { audio, chef: board ? "" : who }); if (r.error || !r.reply) return;
    setHeard(r.heard ? `“${r.heard}” — ${r.reply}` : r.reply); say(r.audio, r.reply, r.lang);
  }
  async function ready(body: Dict) {
    const r = await act("/api/ready", body); if (r.error) return;
    if (!r.results?.length) return show("Nothing to mark.", "info");
  }
  // Handing over always needs the customer's pickup code (shown on THEIR screen, never spoken). Lost code: only the owner's PIN overrides.
  async function handOver(number: number, path: string, doneMsg: string, id?: string) {
    const url = path.replace("{id}", id || "");
    const pin = await askText("Order #" + number + ": pickup code", "Ask the customer to show the code on their phone", "", { inputMode: "numeric", maxLength: "6" }); if (pin === null) return;
    let r = await post(url, { number, pin });
    if (r.error && !/wrong pickup code/.test(r.error)) { show(r.error, "error"); return; }
    if (r.error) {
      show("That code does not match this order.", "error");
      if (!(await confirm("Customer lost the code?", "Only the owner can hand this order over without it. Continue with the owner PIN?", "Use owner PIN"))) return;
      const op = await askText("Owner PIN", "Owner PIN for order #" + number, "", { inputMode: "numeric", maxLength: "6" }); if (op === null) return;
      r = await post(url, { number, override: true, ownerPin: op });
    }
    show(r.delivered || r.order ? doneMsg : r.error || "Not handed over", r.delivered || r.order ? "success" : "error"); load();
  }
  const deliver = (number: number) => handOver(number, "/api/deliver", `Order #${number} handed over.`);
  const cash = (o: Order) => handOver(o.number, "/api/order/{id}/cash", `Cash received. Order #${o.number} handed over.`, o.id);
  const taskOrders = (t: Dict) => ((t.numbers as number[] | undefined) || [t.number]).map((n) => "#" + n).join(" + ");   // a batch is one job for several orders
  const taskText = (c: Chef) => (mode === "order" ? `Order ${c.task!.number}: ` : "") + c.task!.items.map((i: Dict) => lineText(i, true)).join(", ") + (mode === "order" ? "" : ` for order ${((c.task!.numbers as number[] | undefined) || [c.task!.number]).join(" and ")}`);

  const upcomingList = () => upcoming.length ? <>
    <h3 className="label">Booked for later</h3>
    {upcoming.map((o) => <div key={o.id} className="card" style={{ flex: "none" }}><div className="row"><span className="grow title">{o.source === "phone" ? "📞 " : ""}#{o.number}</span><Status tone="info">Due {o.pickupAt ? clockTime(o.pickupAt) : "later"}</Status></div><p>{items(o.lines)}</p>{o.startAt && <p className="small muted">Starts at {clockTime(o.startAt)}; you'll be reminded.</p>}</div>)}
  </> : null;

  // `manage` adds the manager actions: tick single items, who is cooking what, and hand over finished orders
  const orderCard = (o: Order, manage = false) => {
    const since = o.startedAt || o.paidAt, phone = o.source === "phone";
    let action: ReactNode = null;
    if (o.status === "cooking") action = <button className="btn success sm" onClick={() => ready({ number: o.number })}>Ready</button>;
    else if (manage) action = (payAfter || o.payLater) && !o.paidAt ? <><span className="muted">₹{o.total}</span><button className="btn secondary sm" onClick={() => cash(o)}>Cash received</button></> : <button className="btn secondary sm" onClick={() => deliver(o.number)}>Picked up</button>;
    return (
      <div key={o.id} className={`card ${o.status === "cooking" && o.late ? "late-card" : ""}`} style={{ flex: "none" }}>
        <div className="row wrap"><span className="grow title">#{o.number}</span>
          {o.table && <Status>Table {o.table}</Status>}
          {o.slot && o.pickupAt && <Status tone="info">Pickup {clockTime(o.pickupAt)}</Status>}
          {phone && <Status tone={o.status === "cooking" && (o.pickupAt || 0) < Date.now() ? "error" : "info"}>📞 Due {o.pickupAt ? clockTime(o.pickupAt) : "soon"}</Status>}
          {manage && !phone && since && <Status tone={o.status === "cooking" && mins(since) >= 10 ? "error" : ""}>{mins(since)} min</Status>}
          {o.status === "cooking" && o.late && <Status tone="error">Late</Status>}{o.status === "cooking" && o.eta && !o.late && <Status tone="info">Ready {etaText(o.eta)}</Status>}
          {o.status === "ready" && <Status tone="success" icon="checkCircle">Ready</Status>}</div>
        {o.lines.map((l) => { const done = (l.done || 0) >= l.qty, w = l.chefId && chefName(l.chefId); return (
          <div key={l.id} className={`orderline ${manage && done ? "done" : ""} ${l.unavailable ? "muted" : ""}`}>
            <span>{manage && !done && l.done ? fmtQty(l.done, l.unit) + " of " : ""}{fmtQty(l.qty, l.unit)} {l.name}{l.note ? ` (${l.note})` : ""}{l.unavailable ? " (unavailable)" : ""} {manage && w && <Status>{w}</Status>}</span>
            {o.status === "cooking" && !done && <button className="iconbtn" aria-label={`Mark ${l.name} done`} onClick={() => ready({ number: o.number, lineId: l.id })}><Icon name="check" /></button>}
          </div>); })}
        <div className="row wrap" style={{ justifyContent: "flex-end", marginTop: 8 }}>{action}</div>
      </div>
    );
  };

  let main: ReactNode;
  if (!loaded) main = failed ? <Empty title={`Couldn't load ${(W.station || "kitchen").toLowerCase()}`} body="Check the server and try again." icon="swap"><button className="btn" onClick={load}>Try again</button></Empty> : <Skeleton />;
  else if (me) {
    const cooking = orders.filter((o) => o.status === "cooking"); let task: ReactNode;
    if (!me.online) task = <Empty title="You're off shift" body="Turn on the switch to start getting tasks." icon="people" />;
    else if (!me.task) { const waiting = cooking.reduce((n, o) => n + o.lines.filter((l) => (l.done || 0) < l.qty && !l.chefId).length, 0); task = <Empty title="No tasks" body={waiting ? `${waiting} item(s) queued for others.` : "You're all caught up."} icon="checkCircle" />; }
    else {
      const t = me.task as Dict, kind = pack ? "Slip" : mode === "order" ? "Whole order" : "Your task";
      task = <div className="card navy task" style={{ flex: "none" }}>
        <div className="row"><div className="grow"><div className="small muted">{kind}</div><div className="display">{taskOrders(t)}</div></div><Status tone="info">{mins(t.since)} min</Status></div>
        {t.table && <div className="muted">Table {t.table}</div>}
        <div className="items">{t.items.map((i: Dict) => { const total = i.total ?? i.qty, done = pack && i.done >= total; return (
          <div key={`${i.number}-${i.id}`} className={`item ${done ? "done" : ""}`}><div className="grow title">{fmtQty(pack ? total : i.qty, i.unit)}  {i.name}{(t.numbers as number[] | undefined)?.length! > 1 && <span className="small muted">  for #{i.number}</span>}{i.note && <div className="note">{i.note}</div>}{i.unavailable && <div className="note">Not available</div>}</div>
            {pack && !done && <><button className="btn success sm" onClick={() => act("/api/ready", { number: t.number, lineId: i.id })}>Got it</button><button className="btn secondary sm" onClick={() => act("/api/line/unavailable", { number: t.number, lineId: i.id })}>None</button></>}</div>); })}</div>
      </div>;
    }
    main = <>
      <div className="row"><div className="grow"><h2 className="title">{me.name}</h2><span className="small muted">{me.online ? "On shift" : "Off shift"}</span></div>
        <input type="checkbox" className="switch" aria-label="On shift" checked={me.online} onChange={(e) => { if (e.target.checked) beep(); act(`/api/chefs/${me.id}/online`, { online: e.target.checked }); }} /></div>
      {task}
      {(me.queued || []).length > 0 && <div><h3 className="label">Next for you</h3>{me.queued!.map((q) => <p key={q.number}>#{q.number}{q.from ? " from " + q.from : ""}: {items(q.items)}</p>)}</div>}
      <div className="row wrap"><button className="btn tertiary sm" onClick={() => { setWho(null); clear(); setHeard(""); }}>Not me</button>
        {me.task && <><button className="btn tertiary sm" onClick={() => setPass(me)}>Pass on</button><button className="btn tertiary sm" onClick={() => speakText(taskText(me), me.lang)}><Icon name="speaker" />Repeat</button></>}</div>
      {upcomingList()}
      <h3 className="label">All orders in progress</h3>
      {cooking.map((o) => orderCard(o))}{!cooking.length && <p className="muted">Nothing is being {(W.working || "cooked").toLowerCase()} right now.</p>}
    </>;
  } else if (board) {
    main = <>
      <div className="row"><h2 className="grow title">{W.station || "Kitchen"}: all orders</h2><button className="btn tertiary sm" onClick={() => { setWho(null); clear(); setHeard(""); }}>Choose your name</button></div>
      {chefs.length > 0 && <div className="grid">{chefs.map((c) => <div key={c.id} className="card compact"><div className="row"><span className="grow label">{c.name}</span>{c.online ? <Status tone="success">On shift</Status> : <Status>Off</Status>}</div>
        <p className="small muted">{c.task ? items((c.task as Dict).items) + " → " + taskOrders(c.task as Dict) : "Idle"}{(c.queued || []).length ? " · next " + c.queued!.map((q) => "#" + q.number).join(", ") : ""}</p>
        {c.task && <button className="btn tertiary sm" onClick={() => act(`/api/chefs/${c.id}/free`)}>Free up</button>}</div>)}</div>}
      <div><div className="small muted">Tap an item to mark it sold out</div><div className="row wrap">{menu.map((i) => <button key={i.id} className={`chip ${i.soldOut ? "off" : ""}`} onClick={() => act("/api/soldout", { id: i.id, soldOut: !i.soldOut })}>{i.name}{i.soldOut ? " · out" : ""}</button>)}</div></div>
      {upcomingList()}
      {orders.length ? <div className="grid">{orders.map((o) => orderCard(o, true))}</div> : <Empty title="No active orders" body="New orders appear here." icon="checkCircle" />}
    </>;
  } else {
    main = <>
      <div><h2 className="title">Who are you?</h2><p className="muted">Pick your name to get your tasks on this device.</p></div>
      {chefs.map((c) => <button key={c.id} className="card row" style={{ flex: "none" }} onClick={() => { setWho(c.id); clear(); }}><span className="grow"><span className="label">{c.name}</span><br /><span className="small muted">{pack ? "Packs orders" : c.skills.length ? "Makes " + c.skills.map((s) => menu.find((m) => m.id === s)?.name || s).join(", ") : staff}</span></span>{c.task ? <Status tone="warning">Busy</Status> : c.online ? <Status tone="success">Online</Status> : <Status>Offline</Status>}</button>)}
      {!chefs.length && <Empty title={`No ${staff.toLowerCase()}s yet`} body="Add them in Owner → Team. You can still see all orders." icon="people" />}
      <button className="btn tertiary" onClick={() => { setWho("board"); clear(); }}>Just show all orders</button>
    </>;
  }

  return (
    <>
      <main className="scroll stack" id="main">{loaded && queue && queue.ahead > 0 && <div><QueueChip q={queue} /></div>}{main}</main>
      {heard && <p className="small muted center" id="heard" style={{ padding: "0 16px" }}>{heard}</p>}
      <div className={`dockrow ${me ? "" : "hide"}`} id="chefDock"><MicButton className="md" onAudio={talk} onError={show} />
        <button className="btn success grow" disabled={!me?.task} onClick={complete}><Icon name="checkCircle" />{pack ? "All packed" : "Done"}</button></div>
      <div className={`dockrow ${board ? "" : "hide"}`} id="boardDock"><MicButton className="md" onAudio={talk} onError={show} /><span className="grow muted">Tap and ask: “order 104 ready”, “what’s next?”, “dosa is sold out”</span></div>
      {pass && <PassSheet me={pass} chefs={chefs} staff={staff} onClose={() => setPass(null)} onPick={async (to) => { setPass(null); const r = await act(`/api/chefs/${pass.id}/transfer`, { to }); if (!r.error) show(`Passed to ${r.to}.`, "success"); }} />}
    </>
  );
}

function PassSheet({ me, chefs, staff, onClose, onPick }: { me: Chef; chefs: Chef[]; staff: string; onClose: () => void; onPick: (to: string) => void }) {
  const others = chefs.filter((c) => c.online && c.id !== me.id);
  return (
    <Sheet onDismiss={onClose}>
      <h2 className="title">Give this to…</h2>
      {others.map((c) => <button key={c.id} className="btn secondary block" onClick={() => onPick(c.id)}>{c.name} {c.task ? "(busy, next in line)" : "(free)"}</button>)}
      {others.length ? <button className="btn block" onClick={() => onPick("any")}>Anyone free</button> : <p className="muted">No other {staff.toLowerCase()} is on shift.</p>}
    </Sheet>
  );
}
