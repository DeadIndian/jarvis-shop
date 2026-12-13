import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { Art, Empty, QueueChip, Skeleton, clockTime, etaText } from "../components/ui";
import { Icon } from "../components/Icon";
import { VoiceOrder } from "../components/VoiceOrder";
import { say, stopSpeaking } from "../lib/audio";
import { LANGS } from "../lib/cart";
import { useTalk } from "../lib/talk";
import { fmtQty, unitPrice } from "../lib/units";
import type { CartItem, Dict, Eta, MenuItem, Queue, Slot } from "../lib/types";

// Customer self-order page, opened from the shop's QR or link: pick, pay, done. No login. The clock is the owner's "time to order" limit.
type Cfg = { shop: string; items: MenuItem[]; payOnline: boolean; orderMin: number; payMin: number; extMin: number; queue?: Queue; slots?: Slot[]; session: string; now: number };
const YES = /\b(yes|yeah|yep|yup|ok|okay|sure)\b|हाँ|हां|जी|ठीक|అవును|సరే|ఔను/i, NO = /\b(no|nope|nah)\b|नहीं|नही|कैंसल|కాదు|వద్దు|లేదు/i;
const pickLang = () => { try { const v = localStorage.getItem("selflang"); if (v) return v; } catch { /* ignore */ } const n = (navigator.language || "en").slice(0, 2); return n === "hi" ? "hi-IN" : n === "te" ? "te-IN" : "en-IN"; };
type Done = { number: number; pin: string; total: number; payLater?: boolean; reviewUrl?: string; trackUrl?: string; estimate?: Eta | null; pickupAt?: number };
const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export function SelfOrder() {
  const code = (useParams().code || "").toUpperCase();
  const [cfg, setCfg] = useState<Cfg | null>(null), [err, setErr] = useState("");
  const [left, setLeft] = useState(0), [busy, setBusy] = useState(false), [msg, setMsg] = useState(""), [done, setDone] = useState<Done | null>(null);
  const [est, setEst] = useState<{ estimate: Eta; queue: Queue; slots?: Slot[] } | null>(null), [lang, setLang] = useState(pickLang), [picked, setPicked] = useState(() => { try { return localStorage.getItem("selflang") || ""; } catch { return ""; } }), [ext, setExt] = useState(false), [prompt, setPrompt] = useState<string>(""), [stopped, setStopped] = useState(false), [asked, setAsked] = useState(false);

  // the order itself is kept by the shop's server, for this session; talking and tapping both change it there
  const bye = useRef<Dict | null>(null);
  const live = useTalk({ lang, picked, closed: busy || !!done || !left, onError: setMsg,
    send: async (path, body) => { const r = await fetch(`/api/self/${encodeURIComponent(code)}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: cfg?.session, ...body }) }); return r.json(); },
    onPlaced: (p, r) => { if (p.payUrl) { const go = () => { location.href = p.payUrl; }; setTimeout(go, 8000); say(r.audio, r.reply, r.lang, r.audioUrl).then(go); return; } bye.current = r; setDone(p as Done); } });
  const cart: CartItem[] = live.cart, clearOrder = useRef(live.reset); clearOrder.current = live.reset;
  useEffect(() => { const r = bye.current; if (done && r) say(r.audio, r.reply, r.lang, r.audioUrl); }, [done]);   // said once the order screen is up

  const start = useCallback(async () => {
    setErr(""); setMsg(""); clearOrder.current(); setCfg(null); setExt(false); setPrompt(""); setStopped(false); setAsked(false);
    try { const r = await fetch(`/api/self/${encodeURIComponent(code)}`); const j = await r.json(); if (!r.ok) throw new Error(j.error || "This shop is not available."); setCfg(j); setLeft(j.orderMin * 60); }
    catch (e) { setErr((e as Error).message); }
  }, [code]);
  useEffect(() => { start(); }, [start]);
  const [endAt, setEndAt] = useState(0);
  useEffect(() => { if (cfg) setEndAt(Date.now() + cfg.orderMin * 60e3); }, [cfg]);
  useEffect(() => { if (!cfg || done || !endAt) return; const tick = () => setLeft(Math.max(0, Math.round((endAt - Date.now()) / 1000))); tick(); const id = setInterval(tick, 500); return () => clearInterval(id); }, [cfg, done, endAt]);

  // Say a fixed phrase in the customer's language (the server's cached speech, or the phone's own voice as a fallback).
  // Only one voice at a time: asking for a phrase silences what is playing, and a phrase overtaken by a later one is dropped.
  const latest = useRef(0), [answering, setAnswering] = useState(false);   // answering: the question has been said, so listen
  const speak = useCallback(async (key: "timeup" | "final") => {
    const mine = ++latest.current; stopSpeaking(); setAnswering(false);
    let text = "", audio: string | null = null;
    try { const r = await fetch(`/api/self/${encodeURIComponent(code)}/speak`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key, lang }) }); const j = await r.json(); text = j.text || ""; audio = j.audio; } catch { /* offline: just show nothing spoken */ }
    if (mine === latest.current) say(audio, text, lang).then(() => { if (mine === latest.current && key === "timeup") setAnswering(true); });
    return text;
  }, [code, lang]);
  const hush = useCallback(() => { latest.current++; stopSpeaking(); setAnswering(false); }, []);

  const finish = useCallback(async () => { setStopped(true); setPrompt(await speak("final") || "Time is over. Please contact the staff and step aside so the next person can order."); }, [speak]);
  const extend = useCallback(async () => {
    if (!cfg) return; hush();
    try { const r = await fetch(`/api/self/${encodeURIComponent(code)}/extend`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: cfg.session }) }); const j = await r.json();
      if (!r.ok) return finish();
      setCfg({ ...cfg, session: j.session }); setExt(true); setAsked(false); setPrompt(""); setEndAt(Date.now() + j.extMin * 60e3); setMsg(`${j.extMin} more minutes. Please finish your order.`);
    } catch { setMsg("Network problem. Try again."); }
  }, [cfg, code, finish, hush]);

  // time is up: first time, ask once (spoken) whether they will finish in the extra minutes; the second time, say goodbye and stop
  useEffect(() => {
    if (!cfg || done || left > 0 || stopped || asked) return;
    if (ext) { finish(); return; }
    setAsked(true); speak("timeup").then((t) => setPrompt(t || `Your ordering time is over. Can you finish within ${cfg.extMin} minutes?`));
  }, [cfg, done, left, stopped, asked, ext, speak, finish]);

  // listen for a spoken "yes" or "no" while the question is open (the phone's own speech recognition; the buttons always work)
  useEffect(() => {
    if (!prompt || !answering || stopped || ext) return;
    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition; if (!SR) return;
    const rec = new SR(); rec.lang = lang; rec.continuous = true; rec.interimResults = false;
    rec.onresult = (e: any) => { const said = Array.from(e.results).map((r: any) => r[0].transcript).join(" "); if (YES.test(said)) { rec.stop(); extend(); } else if (NO.test(said)) { rec.stop(); finish(); } };
    rec.onerror = () => {}; try { setTimeout(() => { try { rec.start(); } catch { /* already started */ } }, 300); } catch { /* ignore */ }
    return () => { try { rec.abort(); } catch { /* ignore */ } };
  }, [prompt, answering, stopped, ext, lang, extend, finish]);

  // what the customer sees while choosing: how busy it is, and when THIS order would be ready
  useEffect(() => {
    if (!cfg || !cart.length) { setEst(null); return; }
    const id = setTimeout(async () => { try { const r = await fetch(`/api/self/${encodeURIComponent(code)}/estimate`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cart }) }); if (r.ok) setEst(await r.json()); } catch { /* keep the last one */ } }, 350);
    return () => clearTimeout(id);
  }, [cart, cfg, code]);
  const qtyOf = (id: string) => cart.find((c) => c.id === id)?.qty || 0;
  const change = (i: MenuItem, d: number) => live.tap(i.id, live.qty(i.id) + d * (i.step && i.step < 1 ? i.step : 1));
  const total = useMemo(() => cart.reduce((s, c) => s + Math.round(c.qty * (cfg?.items.find((i) => i.id === c.id)?.price || 0)), 0), [cart, cfg]);
  const count = cart.length, up = !!cfg && left === 0 && (!!prompt || stopped);
  const [slot, setSlot] = useState(0), slots = est?.slots || cfg?.slots || [], chosen = slots.some((x) => x.at === slot) ? slot : 0;   // 0 = as soon as possible
  const paused = !chosen && !!(est?.queue || cfg?.queue)?.paused;

  async function order() {
    if (!cfg || !count || busy) return; setBusy(true); setMsg(""); hush();
    try {
      await live.ready();
      const r = await fetch(`/api/self/${encodeURIComponent(code)}/checkout`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ cart, session: cfg.session, lang: "en-IN", ...(chosen ? { slot: chosen } : {}) }) });
      const j: Dict = await r.json();
      if (!r.ok) { setMsg(j.error || "Could not place the order."); if (j.slots) { setSlot(0); setEst((e) => (e ? { ...e, slots: j.slots } : e)); } if (j.restart) { setStopped(true); setPrompt(j.error); } return; }
      if (j.payUrl) { location.href = j.payUrl; return; }                     // pay page: Razorpay, then "Payment received" with the pickup code
      setDone(j as Done);
    } catch { setMsg("Network problem. Try again."); } finally { setBusy(false); }
  }

  if (err) return <div className="app"><Empty icon="error" title="Can't open this shop" body={err} /></div>;
  if (done) return <div className="app"><main className="page"><div className="scroll center-col" style={{ paddingTop: 56 }}>
    <div className="ok" style={{ fontSize: 48 }}>✔</div><h1 className="title">Order #{done.number} placed</h1>
    <p className="muted">Pickup code</p><div className="display" style={{ letterSpacing: 6 }}>{done.pin}</div>
    <p className="muted">Pay ₹{done.total} when it's ready. Show this code at the counter.</p>
    {done.pickupAt ? <p className="muted">Collect it at {clockTime(done.pickupAt)}.</p> : done.estimate && done.estimate.hi > 0 && <p className="muted">Ready {etaText(done.estimate)}.</p>}
    {done.trackUrl && <a className="btn" href={done.trackUrl}>Track your order</a>}
    {done.reviewUrl && <a className="btn secondary" href={done.reviewUrl}>Rate your order later (optional)</a>}</div></main></div>;
  if (!cfg) return <div className="app"><main className="page"><div className="scroll" style={{ paddingTop: 24 }}><Skeleton /></div></main></div>;

  return (
    <div className="app">
      <main className="page">
        <header><h1 className="grow title" style={{ paddingLeft: 16 }}>{cfg.shop}</h1>
          <select className="compact" aria-label="Language" value={lang} onChange={(e) => { setLang(e.target.value); setPicked(e.target.value); try { localStorage.setItem("selflang", e.target.value); } catch { /* ignore */ } }} style={{ marginRight: 8 }}>{LANGS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select>
          <span className={`chip ${left <= 30 ? "on" : ""}`} role="timer" aria-label="Time left to order" style={{ marginRight: 16 }}>{mmss(left)}</span></header>
        <div className="scroll" style={{ flex: 1, overflowY: "auto" }}>
          {(est?.queue || cfg.queue) && <div style={{ marginBottom: 12 }}><QueueChip q={est?.queue || cfg.queue} />{(est?.queue || cfg.queue)?.paused && <p className="muted" role="alert" style={{ marginTop: 8 }}>The kitchen is very busy. {slots.length ? "You can still book a later pickup time." : "Please check again in a few minutes."}</p>}</div>}
          <div className="dishes">{cfg.items.map((i) => { const q = qtyOf(i.id); return (
            <div key={i.id} className={`dish ${q ? "picked" : ""}`} style={{ cursor: "default" }}>
              <Art item={i} />{i.soldOut && <span className="tag">Sold out</span>}<span className="name">{i.name}{cart.find((c) => c.id === i.id)?.note && <span className="small muted"> ({cart.find((c) => c.id === i.id)!.note})</span>}</span>
              <span className="price"><span>{unitPrice(i)}</span>
                {q ? <span className="stepper"><button className="iconbtn" aria-label={`Less ${i.name}`} onClick={() => change(i, -1)}>−</button><b>{fmtQty(q, i.unit)}</b><button className="iconbtn" aria-label={`More ${i.name}`} onClick={() => change(i, 1)}><Icon name="plus" /></button></span>
                  : <button className="add" aria-label={`Add ${i.name}`} disabled={i.soldOut} onClick={() => change(i, 1)} style={{ border: 0 }}><Icon name="plus" /></button>}</span>
            </div>); })}</div>
        </div>
        <footer>
          {up ? <><p className="muted" role="alert" style={{ textAlign: "center" }}>{prompt}</p>
              {stopped ? <button className="btn block" onClick={start}>Start again</button>
                : <div className="row"><button className="btn grow" onClick={extend}>Yes, {cfg.extMin} more min</button><button className="btn secondary grow" onClick={finish}>No, step aside</button></div>}</>
            : <>{msg && <p role="alert" className="muted" style={{ textAlign: "center" }}>{msg}</p>}
              {left > 0 && <VoiceOrder code={code} lang={lang} live={live} onError={setMsg} />}
              {slots.length > 0 && count > 0 && <label className="field"><span className="small muted">When do you want it?</span>
                <select value={chosen} onChange={(e) => setSlot(Number(e.target.value))}><option value={0}>As soon as possible</option>{slots.map((s) => <option key={s.at} value={s.at}>{clockTime(s.at)} to {clockTime(s.until)} · {s.left} left</option>)}</select></label>}
              {!chosen && est && est.estimate.hi > 0 && count > 0 && <p className="muted" style={{ textAlign: "center" }}>Ready {etaText(est.estimate)} after you order</p>}
              <button className="btn block" disabled={!count || busy || paused} onClick={order}>{busy ? "Placing…" : count ? `${cfg.payOnline ? "Pay" : "Order"} ₹${total}` : "Pick something"}</button></>}
        </footer>
      </main>
    </div>
  );
}
