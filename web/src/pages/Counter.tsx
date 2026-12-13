import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Shell, useEvents, useShell } from "../components/Shell";
import { Sheet, useDialogs } from "../components/Sheet";
import { Art, QueueChip, Status, etaText } from "../components/ui";
import { Icon } from "../components/Icon";
import { MicButton } from "../components/MicButton";
import { useTour } from "../lib/useTour";
import { base, get, post } from "../lib/api";
import { say, speakText, watchSpeaking } from "../lib/audio";
import { LANGS, canStream, keepTaps } from "../lib/cart";
import { fmtQty, unitPrice } from "../lib/units";
import type { CartItem, Config, Dict, Eta, Line, MenuItem, Order, Queue } from "../lib/types";

type Modal =
  | { k: "sent"; order: Order; pin?: string }
  | { k: "pay"; order: Order; qr: string; billing: boolean; payUrl?: string; estimate?: Eta | null }
  | { k: "handover"; order: Order };

const ORDER_STATE: Record<string, [string, string, string?]> = { ready: ["Ready: collect at the counter", "success", "checkCircle"], delivered: ["Collected", "success", "checkCircle"], scheduled: ["Booked for later", "info"] };
const pickupCode = (pin?: string) => pin ? <div><div className="small muted">Pickup code</div><div className="display">{pin}</div></div> : null;

export function Counter() { return <Shell role="counter" className="counter">{() => <CounterBody />}</Shell>; }

function CounterBody() {
  const { show, clear, setShop } = useShell(), { askText } = useDialogs();
  const [cfg, setCfg] = useState<Config>({ menu: { shop: "Chitragupta", items: [] }, mock: true, profile: { payWhen: "before", words: {} } });
  // cartRef is the cart as it is right now, so a request never sends (or overwrites) an older one
  const cartRef = useRef<CartItem[]>([]), pending = useRef<Promise<unknown>>(Promise.resolve()), [cart, setCartState] = useState<CartItem[]>([]);
  const setCart = useCallback((u: CartItem[] | ((cur: CartItem[]) => CartItem[])) => { cartRef.current = typeof u === "function" ? u(cartRef.current) : u; setCartState(cartRef.current); }, []);
  const [picked, setPicked] = useState(() => localStorage.getItem("counterlang") || "");   // "" = follow what is spoken
  const [lang, setLang] = useState(picked || "en-IN"), [talk, setTalk] = useState<{ me?: boolean; text: string }[]>([]);
  const [phase, setPhase] = useState("idle"), [speaking, setSpeaking] = useState(false), greeting = useRef<{ text: string; audio: string | null; lang: string } | null>(null);
  const hearing = useRef(false), waiting = useRef(0), placed = useRef(false);
  // confirmations held back because the customer was speaking; they are said as soon as there is quiet
  const unsaid = useRef<string[]>([]), lastId = useRef(""), tapped = useRef<{ before: CartItem[]; timer: number } | null>(null);
  const [fresh, setFresh] = useState<string[]>([]), freshTimer = useRef(0);
  useEffect(() => watchSpeaking(setSpeaking), []);
  const [ready, setReady] = useState<Order[]>([]), [modal, setModal] = useState<Modal | null>(null), [checkingOut, setCheckingOut] = useState(false);
  const [table, setTable] = useState(""), [textOpen, setTextOpen] = useState(false), [text, setText] = useState("");
  const scrollRef = useRef<HTMLElement>(null), anchor = useRef<{ id: string; top: number } | null>(null);
  const after = cfg.profile?.payWhen === "after", [queue, setQueue] = useState<Queue | null>(null);
  const item = useCallback((id: string) => cfg.menu.items.find((x) => x.id === id), [cfg]);

  // cart: prices always come from the menu the server sent
  const lines: Line[] = useMemo(() => cart.filter((c) => item(c.id)).map((c) => { const m = item(c.id)!; return { id: c.id, name: m.name, qty: c.qty, price: m.price, unit: m.unit, note: c.note, amount: Math.round(c.qty * m.price) }; }), [cart, item]);
  const total = lines.reduce((s, l) => s + (l.amount || 0), 0);

  const loadCfg = useCallback(async () => {
    try { const c = await get("/api/config"); if (c.error) throw new Error(c.error); setCfg(c); setShop(c.menu.shop); setLoaded(true); }
    catch { show(`Can't reach the shop at ${base() || location.origin}. Use the switcher (top right) to change the server.`); }
  }, [setShop, show]);
  const [loaded, setLoaded] = useState(false);
  const loadReady = useCallback(async () => { try { const k = await get("/api/kitchen"); setQueue(k.queue || null); setReady(k.orders.filter((o: Order) => o.status === "ready")); } catch { /* keep the last list */ } }, []);
  useEffect(() => { loadCfg(); loadReady(); }, [loadCfg, loadReady]);
  useTour("counter", [
    { title: "Take an order", body: "Tap the mic once and talk, like “two dosas and a coffee”. It answers and keeps listening, and you can talk over it. Tap to stop.", sel: "#mic" },
    { sel: ".dish", title: "Or just tap", body: "Tap a picture on the menu to add that item." },
    { sel: "#total", title: "Check the bill", body: "Items and the running total show up as you add them." },
    { sel: "#checkout", title: "Checkout", body: "Collect payment. The order then goes straight to the kitchen." },
  ], loaded);
  useEvents((e) => { if (e.type === "menu") return loadCfg(); if (e.type === "ready") speakText(e.text, e.lang); loadReady(); });   // this speaker calls out finished orders

  // keep a tapped menu card where it is while the cart grows above it
  useLayoutEffect(() => {
    const a = anchor.current; anchor.current = null; if (!a || !scrollRef.current) return;
    const card = scrollRef.current.querySelector(`[data-add="${CSS.escape(a.id)}"]`); if (card) scrollRef.current.scrollTop += card.getBoundingClientRect().top - a.top;
  }, [cart]);

  // taps are confirmed too, once the finger has stopped
  const confirmTaps = () => {
    const t = (tapped.current ||= { before: cartRef.current, timer: 0 });
    clearTimeout(t.timer);
    t.timer = window.setTimeout(async () => {
      tapped.current = null; mark(t.before, cartRef.current);
      try {
        const r = await post("/api/confirm", { before: t.before, cart: cartRef.current, lang });
        if (!r.text) return;
        addTalk({ text: r.text });
        if (hearing.current || waiting.current) unsaid.current.push(r.text); else say(r.audio, r.text, lang);
      } catch { /* the screen already shows it */ }
    }, 800);
  };
  const change = (id: string, delta: number) => {
    confirmTaps();
    setCart((cur) => {
      const old = cur.find((c) => c.id === id), qty = Math.round(((old?.qty || 0) + delta) * 100) / 100;
      if (qty <= 0) return cur.filter((c) => c.id !== id);
      return old ? cur.map((c) => (c.id === id ? { ...c, qty } : c)) : [...cur, { id, qty }];
    });
  };
  const reset = useCallback(() => { setCart([]); setTalk([]); setTable(""); }, [setCart]);
  const addTalk = (...lines: { me?: boolean; text: string }[]) => setTalk((t) => [...t, ...lines.filter((l) => l.text)].slice(-4));
  // the welcome is fetched ahead, so that it plays the moment the call starts
  const shopName = cfg.menu.items.length ? cfg.menu.shop : "";
  useEffect(() => {
    if (!shopName) return;
    const text = `Welcome to ${shopName}. What would you like?`;
    import("../lib/call").then((c) => c.preloadCall(), () => {});
    post("/api/tts", { text, lang: "en-IN" }).then((r) => (greeting.current = { text, audio: r.audio, lang: "en-IN" }), () => {});
  }, [shopName]);
  // a picked language also changes the welcome
  useEffect(() => {
    if (!shopName || !picked) return;
    post("/api/confirm", { welcome: true, lang: picked }).then((r) => { if (r.text) greeting.current = { text: r.text, audio: r.audio, lang: picked }; }, () => {});
  }, [shopName, picked]);
  const greet = () => { placed.current = false; const g = greeting.current; if (g && !cartRef.current.length && !talk.length) { addTalk(g); say(g.audio, g.text, g.lang); } };
  const addDish = (m: MenuItem) => {
    const card = scrollRef.current?.querySelector(`[data-add="${CSS.escape(m.id)}"]`); if (card) anchor.current = { id: m.id, top: card.getBoundingClientRect().top };
    change(m.id, m.step || 1);
  };
  async function editNote(id: string) {
    const c = cart.find((x) => x.id === id)!, n = await askText("Note for " + item(id)!.name, "Quality, brand, size…", c.note || "", { maxLength: "60" });
    if (n !== null) setCart((cur) => cur.map((x) => (x.id === id ? { ...x, note: n.trim() || undefined } : x)));
  }

  // voice / text turns
  // one request at a time, in the order spoken: each sends the cart the one before it produced
  // Resolves when the reply arrives (it is then being spoken); false ends a live call (order placed, or something went wrong).
  async function turn(payload: Dict) {
    waiting.current++;
    const run = pending.current.then(() => runTurn(payload)).catch(() => { show("Something went wrong. Please say it again."); return null; });
    pending.current = run;
    const done = await run.finally(() => waiting.current--);
    return done ? done.again : false;
  }
  // light up the lines that just changed, and remember the latest one for "remove that"
  const mark = (before: CartItem[], after: CartItem[]) => {
    const ids = after.filter((c) => { const was = before.find((b) => b.id === c.id); return !was || was.qty !== c.qty || was.note !== c.note; }).map((c) => c.id);
    if (!ids.length) return;
    lastId.current = ids[ids.length - 1]; setFresh(ids); clearTimeout(freshTimer.current); freshTimer.current = window.setTimeout(() => setFresh([]), 4000);
  };
  const sayUnsaid = () => { if (!unsaid.current.length) return; const text = unsaid.current.join(" "); unsaid.current = []; speakText(text, lang); };
  async function runTurn(payload: Dict) {
    if (payload.audio && placed.current) return null;                        // the order has gone: ignore trailing speech
    clear();
    const sent = cartRef.current, asked = performance.now();
    let r; try { r = await post("/api/turn", { ...payload, cart: sent, lang, picked, stream: canStream, last: lastId.current }); } catch { show("Can't reach the shop."); return null; }
    if (r.error) { show(r.error); return null; }
    if (payload.audio && !r.heard && !r.limited) return { again: true };     // only noise: keep listening
    addTalk({ me: true, text: r.heard || "" }, { text: r.reply || "" }); const l = r.lang || lang; setLang(l); const next = keepTaps(sent, cartRef.current, r.action === "clear" ? [] : r.cart || sent); setCart(next); mark(sent, next);
    if (r.limited) show(r.reply);
    scrollRef.current?.scrollTo({ top: 0 }); console.log(`reply in ${Math.round(performance.now() - asked)} ms`, r.timings);
    // never talk over the customer: if they have already said more, show this answer and speak the next one
    if (hearing.current || waiting.current > 1) { if (r.brief) unsaid.current.push(r.brief); }
    else if (unsaid.current.length) { const text = [...unsaid.current, r.reply].join(" "); unsaid.current = []; speakText(text, l); }
    else say(r.audio, r.reply, l, r.audioUrl ? base() + r.audioUrl : undefined);
    const ordering = r.action === "checkout" && next.some((c: CartItem) => item(c.id));
    if (ordering) { placed.current = true; await checkout(next, l); }
    return { again: !ordering && !r.limited };
  }

  // checkout and payment. The page never decides that an order is paid: it polls the server, which asks the provider.
  async function checkout(c: CartItem[] = cart, l = lang) {
    if (!c.length || checkingOut || modal) return;
    setCheckingOut(true);
    try {
      const r = await post("/api/checkout", { cart: c, lang: l, table }); if (r.error) return show(r.error);
      if (!r.payLater) return setModal({ k: "pay", order: r.order, qr: r.qr, payUrl: r.payUrl, estimate: r.estimate, billing: false });
      reset(); setModal({ k: "sent", order: r.order, pin: r.pin });   // pay-after shop: the slip is already with the team
    } catch { show("Can't reach the shop."); }
    finally { setCheckingOut(false); }
  }
  const closeModal = useCallback(() => { setModal(null); loadReady(); }, [loadReady]);
  // The customer changed their mind. If the money already arrived, show the paid order instead.
  async function cancelOrder(order: Order, qr: string, emptyCart: boolean) {
    const r = await post(`/api/order/${order.id}/cancel`, {});
    if (r.error) { show("Payment was already received for order #" + order.number, "info"); return setModal({ k: "pay", order, qr, billing: false }); }
    if (emptyCart) reset();
  }

  const cartLines = (<>
          {lines.map((l) => (
            <div key={l.id} className={`card compact row cartline ${fresh.includes(l.id) ? "fresh" : ""}`} style={{ flex: "none" }}>
              <div className="grow"><div className="label">{l.name}</div><button className="linebtn" onClick={() => editNote(l.id)}>{unitPrice(item(l.id)!)} · {l.note || "Add note"}</button></div>
              <div className="stepper"><button className="iconbtn" aria-label="Less" onClick={() => change(l.id, -(item(l.id)?.step || 1))}><Icon name="minus" /></button><b>{fmtQty(l.qty, l.unit)}</b><button className="iconbtn" aria-label="More" onClick={() => change(l.id, item(l.id)?.step || 1)}><Icon name="plus" /></button></div>
              <div className="amount">₹{l.amount}</div>
              <button className="iconbtn" aria-label={`Remove ${l.name}`} onClick={() => setCart((c) => c.filter((x) => x.id !== l.id))}><Icon name="close" /></button>
            </div>
          ))}
  </>);
  return (
    <>
      <section className="mainCol">
        <div className={`hscroll ${ready.length ? "" : "hide"}`} id="ready">
          {ready.map((o) => { const owes = (after || o.payLater) && !o.paidAt; return (
            <button key={o.id} className={`chip ${owes ? "warning-tone" : "success-tone"}`} onClick={() => setModal({ k: "handover", order: o })}><Icon name="checkCircle" />#{o.number}{o.source === "phone" ? " 📞" : ""} ready{owes ? ` · collect ₹${o.total}` : ""}</button>); })}
        </div>
        <main className="scroll stack" id="cart" ref={scrollRef}>
          {talk.map((t, i) => <div key={i} className={`bubble ${t.me ? "me" : ""}`}>{t.text}</div>)}
          <div className="stack cartInline">{cartLines}</div>
          {!lines.length && !talk.length && <Hint first={cfg.menu.items[0]} />}
          {queue && queue.ahead > 0 && <div style={{ marginBottom: 8 }}><QueueChip q={queue} /></div>}
          <Menu items={cfg.menu.items} cart={cart} onAdd={addDish} />
        </main>
      </section>
      <aside className="side">
        <div className="sideLines stack">
          <div className="title">Order</div>
          {lines.length ? cartLines : <div className="sideEmpty"><span className="badge"><Icon name="mic" /></span><div className="label">No items yet</div><div className="small muted">Tap the mic and say what they want, or tap a picture.</div></div>}
        </div>
        <form className={`inputbar ${textOpen ? "" : "hide"}`} style={{ padding: "4px 16px 12px" }} onSubmit={(e) => { e.preventDefault(); const t = text.trim(); if (t) { setText(""); turn({ text: t }); } }}>
          <input placeholder="Type the order" autoComplete="off" value={text} autoFocus={textOpen} onChange={(e) => setText(e.target.value)} /><button className="iconbtn" aria-label="Send"><Icon name="send" /></button>
        </form>
        <div className="total" id="total">
          <div className="grow"><div className="small">{lines.length ? `${lines.length} item${lines.length > 1 ? "s" : ""}` : "No items yet"}</div><div className="display">₹{total}</div></div>
          <input className={cfg.profile.table ? "" : "hide"} placeholder="Table no." inputMode="numeric" aria-label="Table number" value={table} onChange={(e) => setTable(e.target.value)} />
          <button className={`btn tertiary sm ${lines.length ? "" : "hide"}`} onClick={reset}>Clear</button>
          <span className={`status info-tone ${after ? "" : "hide"}`}>Pay after</span>
        </div>
        <select className="compact voicelang" aria-label="Reply language" value={picked} onChange={(e) => { setPicked(e.target.value); setLang(e.target.value || "en-IN"); localStorage.setItem("counterlang", e.target.value); }}>
          <option value="">Auto language</option>{LANGS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
        <div className="voicestate" aria-live="polite">{speaking ? "Speaking… talk to interrupt" : phase === "hearing" ? "I hear you…" : phase === "listening" ? "Listening…" : phase === "processing" ? "Thinking…" : ""}</div>
        <div className="dock">
          <button className="iconbtn" aria-label="Type instead of speaking" onClick={() => setTextOpen((o) => !o)}><Icon name="keyboard" /></button>
          <MicButton id="mic" live onStart={greet} onPhase={(p) => { hearing.current = p === "hearing"; setPhase(p); if (p === "listening") sayUnsaid(); }} onAudio={(audio) => turn({ audio })} onError={show} />
          <button className="btn" id="checkout" disabled={!lines.length || checkingOut} onClick={() => checkout()}>{after ? "Send" : "Checkout"}</button>
        </div>
      </aside>
      {modal?.k === "sent" && <SentSheet order={modal.order} pin={modal.pin} onClose={closeModal} />}
      {modal?.k === "pay" && <PaymentSheet key={modal.order.id + modal.billing} {...modal} mock={cfg.mock} payMode={cfg.payMode} lang={lang} onClose={closeModal} onPaid={() => { if (!modal.billing) reset(); loadReady(); }} onCancel={(emptyCart) => { setModal(null); cancelOrder(modal.order, modal.qr, emptyCart); }} onDismiss={() => { setModal(null); if (!modal.billing) cancelOrder(modal.order, modal.qr, false); else loadReady(); }} />}
      {modal?.k === "handover" && <Handover order={modal.order} after={after} onClose={closeModal} onBill={(order, qr, payUrl) => setModal({ k: "pay", order, qr, payUrl, billing: true })} onDone={(m) => { closeModal(); show(m, "success"); }} />}
    </>
  );
}

function Hint({ first }: { first?: MenuItem }) {
  if (!first) return null;
  const example = ["kg", "litre"].includes(first.unit) ? `one ${first.unit === "kg" ? "kilo" : "litre"} ${first.name}` : `two ${first.name}`;
  return <div className="hint"><div className="label">Tap the mic and say “{example}”</div><div className="small">English, Hindi, Telugu or a mix. Or tap a picture below.</div></div>;
}

// the menu: picture cards that add on tap, with the quantity already in the cart
function Menu({ items, cart, onAdd }: { items: MenuItem[]; cart: CartItem[]; onAdd: (m: MenuItem) => void }) {
  if (!items.length) return null;
  return (
    <>
      <h2 className="menuhead title">Menu</h2>
      <div className="dishes">
        {items.map((i) => {
          const qty = cart.find((c) => c.id === i.id)?.qty, low = i.stock != null && i.stock <= 3 * (i.step || 1);
          const tag = i.soldOut ? "Sold out" : low ? `Only ${fmtQty(i.stock!, i.unit)} left` : "";
          return (
            <button key={i.id} className={`dish ${qty ? "picked" : ""}`} data-add={i.id} disabled={i.soldOut} onClick={() => onAdd(i)}>
              <Art item={i} />{tag && <span className="tag">{tag}</span>}<span className="name">{i.name}</span>
              <span className="price">{unitPrice(i)}<span className="add">{qty ? fmtQty(qty, i.unit) : <Icon name="plus" />}</span></span>
            </button>
          );
        })}
      </div>
    </>
  );
}

function SentSheet({ order, pin, onClose }: { order: Order; pin?: string; onClose: () => void }) {
  useEffect(() => { const t = setTimeout(onClose, 12000); return () => clearTimeout(t); }, [onClose]);
  return (
    <Sheet onDismiss={onClose}>
      <div className="center-col"><div className="success-mark"><Icon name="check" /></div><div className="display">Order #{order.number}</div>{pickupCode(pin)}
        <p className="muted">Sent to the team. Keep your number and pickup code to collect.</p><button className="btn block" onClick={onClose}>Done</button></div>
    </Sheet>
  );
}

// QR sheet for a new order (billing = false) or for the final bill of a ready order (billing = true)
function PaymentSheet({ order, qr, payUrl, estimate, billing, mock, payMode, lang, onClose, onPaid, onCancel, onDismiss }: { order: Order; qr: string; payUrl?: string; estimate?: Eta | null; billing: boolean; mock: boolean; payMode?: string; lang: string; onClose: () => void; onPaid: () => void; onCancel: (emptyCart: boolean) => void; onDismiss: () => void }) {
  const [paid, setPaid] = useState<{ order: Order; pin?: string } | null>(null);
  const paidOnce = useRef(false), cb = useRef({ onClose, onPaid }); cb.current = { onClose, onPaid };
  useEffect(() => {
    let stop = false, closer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let r; try { r = await get(`/api/order/${order.id}`); } catch { return; }
      if (stop || !r.order) return;
      if (r.order.status === "cancelled") { stop = true; return cb.current.onClose(); }
      if (!r.order.paidAt) return;
      if (!paidOnce.current) { paidOnce.current = true; cb.current.onPaid(); if (r.announce) say(r.announce.audio, r.announce.text, lang); closer = setTimeout(() => cb.current.onClose(), 25000); }
      setPaid({ order: r.order, pin: r.pin });
      if (["ready", "delivered"].includes(r.order.status)) stop = true;
    };
    const t = setInterval(() => { if (!stop) tick(); }, 2000);
    return () => { stop = true; clearInterval(t); clearTimeout(closer); };
  }, [order.id, lang]);
  if (paid) {
    const [text, tone, ic] = ORDER_STATE[paid.order.status] || ["Being prepared", "info"];
    return (
      <Sheet onDismiss={onClose}>
        <div className="center-col"><div className="success-mark"><Icon name="check" /></div><div className="display">₹{paid.order.total} received</div><Status tone="success" icon="checkCircle">Verified by server</Status>
          <h2 className="title">Order #{paid.order.number}</h2>{pickupCode(paid.pin)}<Status tone={tone} icon={ic}>{text}</Status>
          {paid.order.status !== "delivered" && <p className="muted">The kitchen has your order. This updates when it's ready.</p>}<button className="btn block" onClick={onClose}>Done</button></div>
      </Sheet>
    );
  }
  return (
    <Sheet onDismiss={onDismiss}>
      <div className="center-col"><h2 className="title">{billing ? `Final bill · order #${order.number}` : `Order #${order.number}`}</h2><div className="display">₹{order.total}</div>
        <div className="qr"><img src={qr} alt="UPI QR code" /></div><Status tone="warning">Waiting for payment</Status>{estimate && estimate.hi > 0 && !billing && <p className="small muted">Ready {etaText(estimate)} after payment</p>}<p className="small muted">{payUrl ? "Scan with the phone camera to open the payment page" : "Scan with any UPI app"}</p>
        {payUrl && <a className="btn secondary block" href={payUrl} target="_blank" rel="noreferrer">Open the payment page here</a>}
        {mock && <button className="btn secondary block" onClick={() => post(`/api/order/${order.id}/mock-pay`, {})}>Simulate payment (demo)</button>}
        {billing ? <button className="btn tertiary block" onClick={onClose}>Back</button> : <div className="row"><button className="btn secondary grow" onClick={() => onCancel(false)}>Edit order</button><button className="btn tertiary grow" onClick={() => onCancel(true)}>Cancel order</button></div>}</div>
    </Sheet>
  );
}

// ready orders: bill (pay-after) and hand over
function Handover({ order: o, after, onClose, onBill, onDone }: { order: Order; after: boolean; onClose: () => void; onBill: (o: Order, qr: string, payUrl?: string) => void; onDone: (m: string) => void }) {
  const owes = (after || o.payLater) && !o.paidAt;
  const [code, setCode] = useState(""), [lost, setLost] = useState(false), [ownerPin, setOwnerPin] = useState(""), [err, setErr] = useState("");
  const ok = lost ? ownerPin.length >= 4 : code.length >= 3, pay = lost ? { override: true, ownerPin } : { pin: code };
  async function run(fn: () => Promise<void>) { try { await fn(); } catch { setErr("Can't reach the shop."); } }
  const field = lost
    ? <label className="field"><span>Owner PIN (customer lost the code)</span><input type="password" inputMode="numeric" maxLength={6} autoComplete="off" value={ownerPin} onChange={(e) => setOwnerPin(e.target.value.replace(/\D/g, ""))} /></label>
    : <label className="field"><span>Pickup code (customer shows it on their phone)</span><input inputMode="numeric" maxLength={6} autoComplete="off" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></label>;
  async function give() {
    const r = await post("/api/deliver", { number: o.number, ...pay });
    if (!r.delivered) return setErr(r.error === "wrong pickup code" ? "That code does not match this order." : r.error || "Not delivered");
    onDone(`Order #${o.number} handed over.`);
  }
  return (
    <Sheet onDismiss={onClose}>
      <div className="center-col"><h2 className="title">Order #{o.number} is ready</h2>
        <div>{o.lines.map((l, i) => <div key={i}>{fmtQty(l.qty, l.unit)} {l.name}</div>)}</div>
        {err && <div className="banner error-tone" style={{ alignSelf: "stretch" }}><Icon name="error" /><span>{err}</span></div>}
        {owes ? (<>
          <div className="display">₹{o.total} to collect</div>{field}
          <button className="btn block" disabled={!ok} onClick={() => run(async () => { const r = await post(`/api/order/${o.id}/bill`, pay); r.error ? setErr(r.error) : onBill(r.order, r.qr, r.payUrl); })}>Show payment QR</button>
          <button className="btn secondary block" disabled={!ok} onClick={() => run(async () => { const r = await post(`/api/order/${o.id}/cash`, pay); r.error ? setErr(r.error) : onDone(`Cash received. Order #${o.number} handed over.`); })}>Cash received</button>
        </>) : (<>
          <Status tone="success" icon="checkCircle">Paid</Status>{field}
          <button className="btn success block" disabled={!ok} onClick={() => run(give)}>Hand over</button>
        </>)}
        <button className="btn tertiary block" onClick={() => { setLost((l) => !l); setErr(""); }}>{lost ? "Use the customer's code instead" : "Customer lost the code?"}</button>
      </div>
    </Sheet>
  );
}
