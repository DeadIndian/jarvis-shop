import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Shell, useEvents, useShell } from "../components/Shell";
import { Sheet, useDialogs } from "../components/Sheet";
import { QueueChip, Status, etaText } from "../components/ui";
import { Icon } from "../components/Icon";
import { MicButton } from "../components/MicButton";
import { Rest } from "../components/Rest";
import { MenuGrid, Slip, voiceStatus } from "../components/Order";
import { useTour } from "../lib/useTour";
import { base, get, post } from "../lib/api";
import { say, speakText } from "../lib/audio";
import { LANGS } from "../lib/cart";
import { useTalk } from "../lib/talk";
import { fmtQty } from "../lib/units";
import type { CartItem, Config, Dict, Eta, Line, MenuItem, Order, Queue } from "../lib/types";

type Modal =
  | { k: "sent"; order: Order; pin?: string }
  | { k: "pay"; order: Order; qr: string; billing: boolean; payUrl?: string; estimate?: Eta | null }
  | { k: "handover"; order: Order };

const ORDER_STATE: Record<string, [string, string, string?]> = { ready: ["Ready: collect at the counter", "success", "checkCircle"], delivered: ["Collected", "success", "checkCircle"], scheduled: ["Booked for later", "info"] };
const newDraft = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");   // randomUUID needs https
const pickupCode = (pin?: string) => pin ? <div><div className="small muted">Pickup code</div><div className="display">{pin}</div></div> : null;

export function Counter() { return <Shell role="counter" className="counter">{() => <CounterBody />}</Shell>; }

function CounterBody() {
  const { show, clear, setShop } = useShell(), { askText } = useDialogs();
  const [cfg, setCfg] = useState<Config>({ menu: { shop: "Chitragupta", items: [] }, mock: true, profile: { payWhen: "before", words: {} } });
  const [picked, setPicked] = useState(() => localStorage.getItem("counterlang") || "");   // "" = follow what is spoken
  const [lang, setLang] = useState(picked || "en-IN");
  const greeting = useRef<{ text: string; audio: string | null; lang: string } | null>(null);
  // the order being taken is kept by the server under this name; talking and tapping both change it there
  const draft = useRef<string>(newDraft());
  const [fresh, setFresh] = useState<string[]>([]), freshTimer = useRef(0);
  const [ready, setReady] = useState<Order[]>([]), [modal, setModal] = useState<Modal | null>(null), [checkingOut, setCheckingOut] = useState(false);
  const [table, setTable] = useState(""), [textOpen, setTextOpen] = useState(false), [text, setText] = useState("");
  const tableRef = useRef(table); tableRef.current = table;
  const live = useTalk({ lang, picked, closed: checkingOut || modal?.k === "pay", audioBase: base(), onError: show,
    send: (path, body) => post("/api" + path, { draft: draft.current, table: tableRef.current, ...body }),
    onReply: (r, before) => { clear(); setLang(r.lang || lang); mark(before, r.cart || []); if (r.limited) show(r.reply); console.log("reply", r.timings); },
    onPlaced: (p, r) => { if (p.qr) setModal({ k: "pay", order: p.order, qr: p.qr, payUrl: p.payUrl, estimate: p.estimate, billing: false }); else { reset(); setModal({ k: "sent", order: p.order, pin: p.pin }); } loadReady(); say(r.audio, r.reply, r.lang, r.audioUrl ? base() + r.audioUrl : undefined); } });
  const { cart, phase, speaking } = live;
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
    { sel: ".dish", title: "Or just tap", body: "Tap a picture to add it. Use − and + on the same tile to change how many." },
    { sel: "#total", title: "Check the bill", body: "The order and its total stay here while you pick." },
    { sel: "#checkout", title: "Checkout", body: "Collect payment. The order then goes straight to the kitchen." },
  ], loaded);
  useEvents((e) => { if (e.type === "menu") return loadCfg(); if (e.type === "ready") speakText(e.text, e.lang); loadReady(); });   // this speaker calls out finished orders

  const step = (m: MenuItem, dir: 1 | -1) => live.tap(m.id, live.qty(m.id) + dir * (m.step || 1));
  const clearLive = useRef(live.reset); clearLive.current = live.reset;
  const reset = useCallback(() => { draft.current = newDraft(); clearLive.current(); setTable(""); }, []);   // the next customer gets a new draft
  // the welcome is fetched ahead, so that it plays the moment the call starts
  const shopName = cfg.menu.items.length ? cfg.menu.shop : "";
  useEffect(() => {
    if (!shopName) return;
    import("../lib/call").then((c) => c.preloadCall(), () => {});
    const l = picked || "en-IN";
    post("/api/confirm", { welcome: true, lang: l }).then((r) => { if (r.text) greeting.current = { text: r.text, audio: r.audio, lang: l }; }, () => {});
  }, [shopName, picked]);
  async function editNote(id: string) {
    const c = cart.find((x) => x.id === id)!, n = await askText("Note for " + item(id)!.name, "Quality, brand, size…", c.note || "", { maxLength: "60" });
    if (n !== null) live.tap(id, c.qty, n.trim());
  }

  // light up the lines that just changed
  const mark = (before: CartItem[], after: CartItem[]) => {
    const ids = after.filter((c) => { const was = before.find((b) => b.id === c.id); return !was || was.qty !== c.qty || was.note !== c.note; }).map((c) => c.id);
    if (!ids.length) return;
    setFresh(ids); clearTimeout(freshTimer.current); freshTimer.current = window.setTimeout(() => setFresh([]), 4000);
  };

  // checkout and payment. The page never decides that an order is paid: it polls the server, which asks the provider.
  async function checkout() {
    if (!cart.length || checkingOut || modal) return;
    setCheckingOut(true);
    try {
      await live.ready(); const r = await post("/api/checkout", { draft: draft.current, cart, lang, table }); if (r.error) return show(r.error);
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

  return (
    <>
      <section className="menuCol">
        <main className="scroll stack" id="cart">
          {queue && queue.ahead > 0 && <div><QueueChip q={queue} /></div>}
          <MenuGrid items={cfg.menu.items} cart={cart} onStep={step} />
        </main>
      </section>
      <aside className="orderPanel">
        <div className={`readyRow ${ready.length ? "" : "hide"}`} id="ready">
          <span className="small muted">Ready to collect</span>
          <div className="hscroll">{ready.map((o) => { const owes = (after || o.payLater) && !o.paidAt; return (
            <button key={o.id} className={`chip ${owes ? "warning-tone" : "success-tone"}`} onClick={() => setModal({ k: "handover", order: o })}><Icon name="checkCircle" />#{o.number}{o.source === "phone" ? " (phone)" : ""}{owes ? ` · collect ₹${o.total}` : ""}</button>); })}</div>
        </div>
        <div className="orderHead"><h2 className="title grow">Order</h2>
          <input className={`tableNo ${cfg.profile.table ? "" : "hide"}`} placeholder="Table no." inputMode="numeric" aria-label="Table number" value={table} onChange={(e) => setTable(e.target.value)} />
          <span className={`status info-tone ${after ? "" : "hide"}`}>Pay after</span>
          <button className={`btn tertiary sm ${lines.length ? "" : "hide"}`} onClick={reset}>Clear</button>
        </div>
        <div className="orderLines">
          {lines.length ? <Slip items={cfg.menu.items} cart={cart} fresh={fresh} onStep={step} onRemove={(id) => live.tap(id, 0)} onNote={editNote} />
            : <Hint first={cfg.menu.items[0]} />}
        </div>
        <form className={`inputbar ${textOpen ? "" : "hide"}`} onSubmit={(e) => { e.preventDefault(); const t = text.trim(); if (t) { setText(""); live.turn({ text: t }); } }}>
          <input placeholder="Type the order" autoComplete="off" value={text} autoFocus={textOpen} onChange={(e) => setText(e.target.value)} /><button className="iconbtn" aria-label="Send"><Icon name="send" /></button>
        </form>
        <div className="totalRow" id="total"><span className="muted grow">{lines.length ? `${lines.length} item${lines.length > 1 ? "s" : ""}` : "Total"}</span><span className="display">₹{total}</span></div>
        <div className="voiceRow">
          <span className="voicestate grow" aria-live="polite">{voiceStatus(speaking, phase, live.faint, "Tap the mic to start")}</span>
          <select className="compact voicelang" aria-label="Reply language" value={picked} onChange={(e) => { setPicked(e.target.value); setLang(e.target.value || "en-IN"); localStorage.setItem("counterlang", e.target.value); }}>
            <option value="">Auto language</option>{LANGS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
        </div>
        <div className="dock">
          <button className="iconbtn" aria-label="Type instead of speaking" onClick={() => setTextOpen((o) => !o)}><Icon name="keyboard" /></button>
          <MicButton id="mic" live {...live.mic} onStart={() => live.greet(greeting.current)} onError={show} />
          <button className="btn" id="checkout" disabled={!lines.length || checkingOut} onClick={() => checkout()}>{after ? "Send" : "Checkout"}</button>
        </div>
      </aside>
      <Rest busy={phase !== "idle" || speaking || !!modal || checkingOut || textOpen} resume={lines.length > 0} />
      {modal?.k === "sent" && <SentSheet order={modal.order} pin={modal.pin} onClose={closeModal} />}
      {modal?.k === "pay" && <PaymentSheet key={modal.order.id + modal.billing} {...modal} mock={cfg.mock} payMode={cfg.payMode} lang={lang} onClose={closeModal} onPaid={() => { if (!modal.billing) reset(); loadReady(); }} onCancel={(emptyCart) => { setModal(null); cancelOrder(modal.order, modal.qr, emptyCart); }} onDismiss={() => { setModal(null); if (!modal.billing) cancelOrder(modal.order, modal.qr, false); else loadReady(); }} />}
      {modal?.k === "handover" && <Handover order={modal.order} after={after} onClose={closeModal} onBill={(order, qr, payUrl) => setModal({ k: "pay", order, qr, payUrl, billing: true })} onDone={(m) => { closeModal(); show(m, "success"); }} />}
    </>
  );
}

function Hint({ first }: { first?: MenuItem }) {
  if (!first) return null;
  const example = ["kg", "litre"].includes(first.unit) ? `one ${first.unit === "kg" ? "kilo" : "litre"} ${first.name}` : `two ${first.name}`;
  return <div className="slipEmpty"><div className="label">Say “{example}”</div><div className="small muted">Or tap a picture on the menu. English, Hindi, Telugu or a mix.</div></div>;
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
