import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Shell, useEvents, useShell } from "../components/Shell";
import { Sheet, useDialogs } from "../components/Sheet";
import { Art, Empty, Skeleton, Status, copyText, shareCode } from "../components/ui";
import { Icon } from "../components/Icon";
import { MicButton } from "../components/MicButton";
import { useTour } from "../lib/useTour";
import { base, get, ls, post } from "../lib/api";
import { HistoryTab } from "./History";
import { AccountCard, SecurityCard, StaffAccounts } from "./Staff";
import { say } from "../lib/audio";
import { fmtQty } from "../lib/units";
import { APP_VERSION } from "../lib/types";
import type { Chef, Dict, MenuItem } from "../lib/types";

type Tab = "today" | "history" | "menu" | "team" | "shop";
const TABS: [Tab, string, string][] = [["today", "Today", "home"], ["history", "History", "owner"], ["menu", "Menu", "box"], ["team", "Team", "people"], ["shop", "Shop", "store"]];
const LANGS: [string, string][] = [["en-IN", "English"], ["hi-IN", "हिन्दी"], ["te-IN", "తెలుగు"]], UNITS = ["plate", "piece", "cup", "glass", "packet", "kg", "litre"];
const Q: Record<string, string[]> = { "en-IN": ["How much did I sell today?", "What should I prepare tomorrow?", "Which item sells most?", "When is it busiest?"], "hi-IN": ["आज कितनी कमाई हुई?", "कल क्या तैयार करूं?", "सबसे ज़्यादा क्या बिकता है?"], "te-IN": ["ఈరోజు ఎంత సంపాదించాను?", "రేపు ఏమి సిద్ధం చేయాలి?", "ఏది ఎక్కువ అమ్ముడవుతుంది?"] };
const initialTab = (): Tab => (TABS.some(([id]) => id === location.hash.slice(1)) ? (location.hash.slice(1) as Tab) : "today");

export function Owner() { return <Shell role="owner" className="owner">{() => <OwnerBody />}</Shell>; }

function OwnerBody() {
  const { show, setShop } = useShell();
  const [tab, setTab] = useState<Tab>(initialTab()), [P, setP] = useState<Dict>({ words: {}, shops: [] }), [items, setItems] = useState<MenuItem[]>([]), [loaded, setLoaded] = useState(false);
  const [bump, setBump] = useState(0);   // server events nudge the visible tab to reload
  const [perms, setPerms] = useState<string[] | null>(null);   // null = a single-shop server, where everything is open
  useEffect(() => { if (ls.get("multi") === "1") get("/api/me").then((m) => m.permissions && setPerms(m.permissions)).catch(() => {}); }, []);
  const may = (p: string) => !perms || perms.includes(p), accounts = ls.get("multi") === "1";
  const loadShop = useCallback(async () => {
    try { const c = await get("/api/config"); setP(c.profile); setItems(c.menu.items); setShop(c.menu.shop); setLoaded(true); } catch { show("Can't reach the shop."); }
  }, [setShop, show]);
  useEffect(() => { loadShop(); }, [loadShop]);
  useTour("owner", [
    { sel: "#stats", title: "Your day at a glance", body: "Sales and orders update live as the counter works." },
    { sel: "#askRow", title: "Just ask", body: "Type or speak a question like “what sold most today?” and get a plain answer." },
    { sel: "#tabs", title: "Run the shop", body: "Menu for dishes and stock, Team for staff, Shop for your shop code and settings." },
  ], loaded, 1200);
  useEvents((e) => { if (e.type === "menu") loadShop(); if (e.type === "update" || e.type === "order") setBump((n) => n + 1); });
  const pick = (t: Tab) => { setTab(t); history.replaceState(null, "", "#" + t); document.getElementById("scroll")?.scrollTo({ top: 0 }); };
  const pack = P.fulfil === "pack";
  return (
    <>
      <main className="scroll" id="scroll">
        {tab === "today" && <Today pack={pack} bump={bump} />}
        {tab === "history" && <HistoryTab bump={bump} activity={may("audit:view")} />}
        {tab === "menu" && <MenuTab items={items} pack={pack} reload={loadShop} setItems={setItems} />}
        {tab === "team" && <div className="stack loose">{accounts && may("staff:manage") && <section className="stack"><StaffAccounts /></section>}<Team P={P} items={items} pack={pack} bump={bump} reload={loadShop} /></div>}
        {tab === "shop" && <ShopTab P={P} pack={pack} reload={loadShop} settings={may("shop:settings")} security={accounts && may("staff:manage")} />}
      </main>
      <nav className="tabs" id="tabs">{TABS.map(([id, label, ic]) => <button key={id} className={tab === id ? "on" : ""} onClick={() => pick(id)}><span><Icon name={ic} /></span>{label}</button>)}</nav>
    </>
  );
}

async function save(show: (m: string) => void, url: string, body: unknown) {
  try { const r = await post(url, body); if (r.error) { show(r.error); return null; } return r; } catch (e) { show("Failed: " + (e as Error).message); return null; }
}

// ---- Today
const Tile = ({ label, value, extra }: { label: string; value: ReactNode; extra?: ReactNode }) => <div className="card"><div className="display">{value}</div><div className="small muted">{label}</div>{extra && <div style={{ marginTop: 8 }}>{extra}</div>}</div>;
const List = ({ title, rows }: { title: string; rows: [string, ReactNode, boolean?][] }) => <div className="card"><h3 className="label">{title}</h3>{rows.map(([a, b, late], i) => <div key={i} className={`orderline ${late ? "late" : ""}`}><span>{a}</span><span className="label">{b}</span></div>)}{!rows.length && <p className="muted">No data yet</p>}</div>;
function SelfOrderCard({ info, onSaved }: { info: Dict; onSaved: () => void }) {
  const { show } = useShell(), [orderMin, setO] = useState(String(info.limits?.orderMin ?? 5)), [payMin, setP] = useState(String(info.limits?.payMin ?? 10)), [extMin, setE] = useState(String(info.limits?.extMin ?? 2)), [maxWait, setM] = useState(String(info.limits?.maxWaitMin ?? 0)), [workers, setW] = useState(String(info.limits?.workers ?? 1));
  const link = info.selfPath ? location.origin + info.selfPath : "", o = Number(orderMin), p = Number(payMin), x = Number(extMin), mw = Number(maxWait), wk = Number(workers);
  const ok = Number.isInteger(o) && o >= 1 && o <= 30 && Number.isInteger(p) && p >= 1 && p <= 60 && Number.isInteger(x) && x >= 1 && x <= 5 && Number.isInteger(mw) && mw >= 0 && mw <= 180 && Number.isInteger(wk) && wk >= 1 && wk <= 20, same = o === info.limits?.orderMin && p === info.limits?.payMin && x === info.limits?.extMin && mw === (info.limits?.maxWaitMin ?? 0) && wk === (info.limits?.workers ?? 1);
  return <div className="card stack tight"><h3 className="label">Customer ordering</h3>
    {link ? <><p className="muted">Customers open this link (or scan its QR), pick items and pay on their own phone.</p><div className="small" style={{ wordBreak: "break-all" }}>{link}</div>
      <button className="btn secondary block" onClick={async () => show((await copyText(link)) ? "Link copied." : "Copy isn't available here. Link: " + link, "info")}><Icon name="copy" />Copy link</button></> : null}
    <div className="two"><label className="field"><span className="small muted">Time to order (min)</span><input type="number" inputMode="numeric" min={1} max={30} value={orderMin} onChange={(e) => setO(e.target.value)} /></label>
      <label className="field"><span className="small muted">Time to pay (min)</span><input type="number" inputMode="numeric" min={1} max={60} value={payMin} onChange={(e) => setP(e.target.value)} /></label>
      <label className="field"><span className="small muted">Extra time if asked (min)</span><input type="number" inputMode="numeric" min={1} max={5} value={extMin} onChange={(e) => setE(e.target.value)} /></label></div>
    <h3 className="label" style={{ marginTop: 8 }}>When the kitchen is busy</h3>
    <div className="two"><label className="field"><span className="small muted">Pause orders above (min wait, 0 = never)</span><input type="number" inputMode="numeric" min={0} max={180} value={maxWait} onChange={(e) => setM(e.target.value)} /></label>
      <label className="field"><span className="small muted">Workers if nobody is signed in</span><input type="number" inputMode="numeric" min={1} max={20} value={workers} onChange={(e) => setW(e.target.value)} /></label></div>
    <p className="small muted">Ready-time estimates use the time you set for each dish, how many people are working, and what is already waiting. They learn from how long orders really take. When the expected wait goes above the pause limit, customers see "kitchen is very busy" and can try again in a few minutes.</p>
    <p className="small muted">Time to order: how long a customer can keep choosing before placing the order. When it runs out, the page speaks to them in their language, asks them to contact the staff, and offers the extra time once; after that it stops and asks them to step aside. There is no limit on how many items or changes they make inside the time. Time to pay: how long they have to pay, then an unpaid order is cancelled and its stock freed.</p>
    <button className="btn block" disabled={!ok || same} onClick={async () => { if (await save(show, "/api/shop/limits", { orderMin: o, payMin: p, extMin: x, maxWaitMin: mw, workers: wk })) { show("Limits saved.", "success"); onSaved(); } }}>Save limits</button></div>;
}
// how the kitchen serves its queue, and timed pickup for places like a college canteen
function QueueCard({ info, pack, onSaved }: { info: Dict; pack: boolean; onSaved: () => void }) {
  const L = info.limits || {}, { show } = useShell();
  const [queue, setQ] = useState<string>(L.queue || "smart"), [capMin, setC] = useState(String(L.capMin || "")), [slotMin, setS] = useState(String(L.slotMin ?? 0)), [slotCap, setN] = useState(String(L.slotCap ?? 5));
  const cap = Number(capMin || 0), sm = Number(slotMin), sc = Number(slotCap), ok = Number.isInteger(cap) && cap >= 0 && cap <= 90 && Number.isInteger(sc) && sc >= 1 && sc <= 200;
  const same = queue === L.queue && cap === L.capMin && sm === L.slotMin && sc === L.slotCap;
  return <div className="card stack tight"><h3 className="label">{pack ? "Which slip is picked first" : "What the kitchen makes first"}</h3>
    <div className="row wrap">{([["smart", "Quick orders can go ahead"], ["fifo", "First come, first served"]] as const).map(([k, t]) => <button key={k} className={`chip ${queue === k ? "on" : ""}`} aria-pressed={queue === k} onClick={() => setQ(k)}>{queue === k && <Icon name="check" />}{t}</button>)}</div>
    {queue === "smart" && <><label className="field"><span className="small muted">No order waits behind quicker ones for more than (min)</span><input type="number" inputMode="numeric" min={0} max={90} placeholder="Usual for your shop" value={capMin} onChange={(e) => setC(e.target.value)} /></label></>}
    <p className="small muted">{queue === "smart" ? (pack ? "A short slip can be packed before a long one that came just ahead of it." : "A quick order can be made before a big one that came just ahead of it. Within one order the longest dish starts first, and dishes you mark as made together are batched.") : "Orders are served strictly in the order they came in."} Late orders are shown first and in red.</p>
    <h3 className="label" style={{ marginTop: 8 }}>Timed pickup</h3>
    <div className="two"><label className="field"><span className="small muted">Pickup slots on the order page</span><select value={slotMin} onChange={(e) => setS(e.target.value)}>{[0, 10, 15, 20, 30, 60].map((m) => <option key={m} value={m}>{m ? `Every ${m} minutes` : "Off"}</option>)}</select></label>
      {sm > 0 && <label className="field"><span className="small muted">Orders per slot</span><input type="number" inputMode="numeric" min={1} max={200} value={slotCap} onChange={(e) => setN(e.target.value)} /></label>}</div>
    <p className="small muted">With slots on, customers can order now and choose when to collect. The {pack ? "picker" : "kitchen"} gets it just in time.</p>
    <button className="btn block" disabled={!ok || same} onClick={async () => { if (await save(show, "/api/shop/limits", { orderMin: L.orderMin, payMin: L.payMin, queue, capMin: cap, slotMin: sm, slotCap: sc })) { show("Saved.", "success"); onSaved(); } }}>Save</button></div>;
}
function EstimateCard({ e }: { e?: Dict }) {
  if (!e || (!e.n && !e.lateNow)) return null;
  return <div className="card"><h3 className="label">Ready-time estimates today</h3>
    {e.n > 0 && <><div className="orderline"><span>Predicted / actual (average)</span><span>{e.avgPred} / {e.avgActual} min</span></div>
    <div className="orderline"><span>Within a quarter of the estimate</span><span>{e.within}% of {e.n} orders</span></div></>}
    <div className={`orderline ${e.late ? "late" : ""}`}><span>Ran late</span><span>{e.late}</span></div>
    {e.lateNow > 0 && <div className="orderline late"><span>Late right now</span><span>{e.lateNow}</span></div>}
    {e.lateDishes?.length > 0 && <div className="orderline"><span>Behind the late orders</span><span style={{ textAlign: "right" }}>{e.lateDishes.map((d: Dict) => `${d.name} (${d.n})`).join(", ")}</span></div>}
    {e.wide && <p className="small muted" style={{ marginTop: 8 }}>Estimates have been off lately, so customers are shown a wider range.</p>}</div>;
}
function FeedbackCard({ f }: { f?: Dict }) {
  if (!f || !f.n) return <div className="card"><h3 className="label">Customer feedback · last 7 days</h3><p className="muted">No reviews yet. Reviews are optional: customers get a "Rate your order" link and can leave one after they collect their order.</p></div>;
  const q = f.qty || {}, word = (k: string) => (k === "less" ? "too little" : k === "more" ? "too much" : "just right");
  return <div className="card"><h3 className="label">Customer feedback · last 7 days</h3>
    <div className="orderline"><span>Quality</span><span>{f.avgQuality != null ? `${f.avgQuality} / 5 · ` : ""}{f.n} {f.n === 1 ? "review" : "reviews"}</span></div>
    <div className="orderline"><span>Quantity</span><span>{q.less || 0} too little · {q.ok || 0} just right · {q.more || 0} too much</span></div>
    {(f.recent || []).map((r: Dict) => <div key={r.number} className={`orderline ${(r.quality && r.quality <= 2) || r.quantity === "less" ? "late" : ""}`}><span>#{r.number}{r.quality ? ` · ${r.quality}★` : ""}{r.quantity ? ` · ${word(r.quantity)}` : ""}</span><span style={{ textAlign: "right" }}>{r.comment || ""}</span></div>)}</div>;
}
const hourSpan = (h: number) => { const n = (x: number) => x % 12 || 12, half = (x: number) => (x % 24 < 12 ? "AM" : "PM"); return `${n(h)}${half(h) === half(h + 1) ? "" : " " + half(h)}–${n(h + 1)} ${half(h + 1)}`; };
function ForecastCard({ f, pack }: { f?: Dict | null; pack: boolean }) {
  if (!f || !f.hours.length) return null;
  const who = (n: number) => `${n} ${pack ? "picker" : "cook"}${n === 1 ? "" : "s"}`, worst = [...f.short].sort((a: Dict, b: Dict) => b.need - a.need)[0];
  return <div className="card"><h3 className="label">Expected today</h3>
    {worst && <p className="late" role="alert">Around {hourSpan(worst.hour)} expect about {worst.orders} orders. That needs {who(worst.need)}; you have {f.workers}. Plan for help before the wait grows.</p>}
    {f.hours.map((h: Dict) => <div key={h.hour} className={`orderline ${h.need > f.workers ? "late" : ""}`}><span>{hourSpan(h.hour)}</span><span>about {h.orders} orders{h.need ? ` · ${who(h.need)}` : ""}</span></div>)}
    <p className="small muted" style={{ marginTop: 8 }}>Based on {f.days} past {f.days === 1 ? "day" : "days"} ({f.basis}).</p></div>;
}
const dur = (sec: number | null | undefined) => sec == null ? "–" : sec < 90 ? `${sec}s` : `${Math.round(sec / 6) / 10} min`;
function TimingCard({ t }: { t?: Dict }) {
  if (!t) return null;
  return <div className="card"><h3 className="label">How long things take today</h3>
    <div className="orderline"><span>Customer ordering</span><span>{dur(t.orderSec)}{t.orderN ? ` · slowest ${dur(t.orderSlowestSec)} · ${t.orderN} orders` : ""}</span></div>
    <div className="orderline"><span>Payment</span><span>{dur(t.paySec)}{t.payN ? ` · slowest ${dur(t.paySlowestSec)} · ${t.payN} orders` : ""}</span></div>
    <div className="orderline"><span>Kitchen</span><span>{dur(t.cookSec)}</span></div>
    <div className="orderline"><span>Ready to handed over</span><span>{dur(t.handoverSec)}</span></div></div>;
}
const compare = (now: number, before?: number) => { if (!before) return null; const p = Math.round((now - before) / before * 100); return p > 0 ? <Status tone="success">+{p}% vs yesterday</Status> : p < 0 ? <Status tone="warning">{p}% vs yesterday</Status> : <Status>Same as yesterday</Status>; };

function Today({ pack, bump }: { pack: boolean; bump: number }) {
  const { show } = useShell();
  const [lang, setLang] = useState(() => localStorage.getItem("olang") || "en-IN"), [facts, setFacts] = useState<Dict | null>(null), [brief, setBrief] = useState<Dict | null>(null), [ahead, setAhead] = useState<Dict | null>(null);
  const [hist, setHist] = useState<{ id: number; q: string; a: string | null }[]>([]), [qin, setQin] = useState("");
  useEffect(() => { (async () => { try { const r = await get("/api/insights"); setFacts(r.facts); setAhead(r.forecast || null); } catch { show("Can't reach the shop at " + (base() || location.origin)); } })(); }, [bump, show]);
  useEffect(() => { (async () => { try { const b = await get("/api/briefing?lang=" + lang); if (b.error) throw new Error(b.error); setBrief(b); } catch { setBrief(null); } })(); }, [lang]);
  async function play() { try { const b = await get("/api/briefing?audio=1&lang=" + lang); say(b.audio, b.text, lang); } catch { show("Can't reach the shop."); } }
  async function ask(p: Dict) {
    const id = Date.now() + Math.random(); setHist((h) => [{ id, q: p.text ? `“${p.text}”` : "Listening…", a: null }, ...h]);
    const set = (q: string, a: string) => setHist((h) => h.map((x) => (x.id === id ? { ...x, q, a } : x)));
    try { const r = await post("/api/copilot", { ...p, lang }); const said = r.heard || p.text || ""; if (!r.error && !r.answer) return setHist((h) => h.filter((x) => x.id !== id));      // not said to us
      set(said ? `“${said}”` : "", r.error || r.answer); if (!r.error) say(r.audio, r.answer, r.lang); }
    catch (e) { set("", "Failed: " + (e as Error).message); }
  }
  const f = facts, max = f ? Math.max(1, ...f.week.perDay.map((d: Dict) => d.revenue)) : 1;
  return (
    <section className="stack loose" id="today">
      <div className="row"><h2 className="grow title">Today</h2>
        <select className="compact" aria-label="Language" value={lang} onChange={(e) => { setLang(e.target.value); localStorage.setItem("olang", e.target.value); }}>{LANGS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></div>
      <div className="stack" id="stats">{!f ? <Skeleton /> : <>
        <div className="two"><Tile label="Sales" value={"₹" + f.today.revenue} extra={compare(f.today.revenue, f.yesterday.revenueByNow)} /><Tile label="Orders" value={f.today.orders} extra={compare(f.today.orders, f.yesterday.ordersByNow)} />
          <Tile label="Average wait" value={f.today.avgWaitMin != null ? f.today.avgWaitMin + " min" : "–"} /><Tile label="Busiest hour" value={f.week.peakHour != null ? f.week.peakHour + ":00" : "–"} /></div>
        <ForecastCard f={ahead} pack={pack} />
        <TimingCard t={f.today.timing} />
        <EstimateCard e={f.today.eta} />
        <FeedbackCard f={f.feedback} />
        {f.today.top?.length > 0 && <List title="Top items today" rows={f.today.top.map((i: Dict) => [i.name, i.qty])} />}
      </>}</div>
      <div className="stack">{brief && <>
        <div className="card navy"><div className="row"><span className="grow small muted">Chitragupta says</span><button className="iconbtn" aria-label="Read it to me" style={{ color: "#fff" }} onClick={play}><Icon name="speaker" /></button></div><p>{brief.text}</p></div>
        {(brief.tips || []).length > 0 && <><h3 className="label">Suggestions</h3>{brief.tips.map((t: string) => <div key={t} className="card compact">{t}</div>)}</>}</>}</div>
      <h3 className="label">Ask Chitragupta, or tell it what to change</h3>
      <div className="row wrap">{(Q[lang] || Q["en-IN"]).map((q) => <button key={q} className="chip" onClick={() => ask({ text: q })}>{pack && q === "What should I prepare tomorrow?" ? "What is running low?" : q}</button>)}</div>
      <div className="stack">{hist.map((h) => <div key={h.id} className="stack tight"><div className="small muted">{h.q}</div><div className="card accent">{h.a ?? "Thinking…"}</div></div>)}</div>
      <form className="inputbar" id="askRow" onSubmit={(e) => { e.preventDefault(); const t = qin.trim(); if (t) { setQin(""); ask({ text: t }); } }}>
        <input placeholder="Ask about your shop" autoComplete="off" value={qin} onChange={(e) => setQin(e.target.value)} /><button className="iconbtn" aria-label="Ask"><Icon name="send" /></button>
        <MicButton className="sm" onAudio={(audio) => ask({ audio })} onError={show} /></form>
      {f && <div className="stack">
        <div className="card"><h3 className="label">Last 7 days · sales ₹</h3><div className="bars">{f.week.perDay.map((d: Dict) => <div key={d.label} title={"₹" + d.revenue}><i style={{ height: Math.round(d.revenue / max * 80) }} />{d.label}</div>)}</div></div>
        {f.stock?.length > 0 && <List title="Stock · days left" rows={f.stock.slice(0, 6).map((x: Dict) => [x.name, fmtQty(x.stock, x.unit) + (x.daysLeft != null ? ` · ${x.daysLeft}d` : ""), x.stock <= 0 || (x.daysLeft != null && x.daysLeft <= 2)])} />}
        <List title="Best sellers this week" rows={f.week.top.map((t: Dict) => [t.name, t.qty])} />
      </div>}
    </section>
  );
}

// ---- Menu
function MenuTab({ items, pack, reload, setItems }: { items: MenuItem[]; pack: boolean; reload: () => void; setItems: (i: MenuItem[]) => void }) {
  const { show } = useShell(), [edit, setEdit] = useState<MenuItem | null | undefined>(undefined);   // undefined = closed, null = new item
  return (
    <section className="stack" id="menu">
      <div className="row"><h2 className="grow title">Menu</h2><button className="btn sm" onClick={() => setEdit(null)}><Icon name="plus" />Add item</button></div>
      {items.map((i) => (
        <div key={i.id} className="card compact row tap" role="button" tabIndex={0} style={{ flex: "none" }} onClick={() => setEdit(i)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) setEdit(i); }}>
          <span className="thumb"><Art item={i} /></span>
          <div className="grow"><div className="label">{i.name}</div><div className="small muted">₹{i.price} / {i.unit}{i.stock != null ? `  ·  ${fmtQty(i.stock, i.unit)} left` : ""}{i.prepMin ? `  ·  ${i.prepMin} min` : ""}{i.batch ? `  ·  ${i.batch} at once` : ""}</div></div>
          <label className="center small muted" onClick={(e) => e.stopPropagation()}>
            <input type="checkbox" className="switch" checked={!i.soldOut} aria-label={`${i.name} available`} onChange={async (e) => { await save(show, "/api/soldout", { id: i.id, soldOut: !e.target.checked }); reload(); }} /><br />{i.soldOut ? "Sold out" : "Available"}</label>
        </div>
      ))}
      {!items.length && <Empty title="No items yet" body="Add your first item to start taking orders." icon="box" />}
      {edit !== undefined && <ItemSheet item={edit} items={items} pack={pack} onClose={() => setEdit(undefined)} onSaved={(menu) => { setItems(menu); setEdit(undefined); show("Menu saved.", "success"); }} />}
    </section>
  );
}
function ItemSheet({ item, items, pack, onClose, onSaved }: { item: MenuItem | null; items: MenuItem[]; pack: boolean; onClose: () => void; onSaved: (m: MenuItem[]) => void }) {
  const { show } = useShell(), { confirm } = useDialogs(), unit0 = item?.unit || (pack ? "packet" : "plate"), units = UNITS.includes(unit0) ? UNITS : [unit0, ...UNITS];
  const [f, setF] = useState({ name: item?.name ?? "", price: String(item?.price ?? ""), unit: unit0, step: String(item?.step ?? 1), stock: item?.stock == null ? "" : String(item.stock), prepMin: item?.prepMin ? String(item.prepMin) : "", batch: item?.batch ? String(item.batch) : "", aliases: (item?.aliases || []).join(", ") });
  const set = (k: keyof typeof f, v: string) => setF((o) => ({ ...o, [k]: v }));
  async function put(next: MenuItem[]) { const r = await save(show, "/api/catalog", { items: next }); if (r) onSaved(r.menu.items); }
  const field = (k: keyof typeof f, label: string, attrs: Dict = {}) => <label className="field"><span>{label}</span><input value={f[k]} onChange={(e) => set(k, e.target.value)} {...attrs} /></label>;
  return (
    <Sheet onDismiss={onClose}>
      <h2 className="title">{item ? "Edit item" : "New item"}</h2>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); const name = f.name.trim(); if (!name) return;
        const next = { ...item, name, price: +f.price || 0, unit: f.unit, step: +f.step > 0 ? +f.step : 1, stock: f.stock === "" ? null : +f.stock, prepMin: +f.prepMin > 0 ? +f.prepMin : null, batch: +f.batch > 1 ? +f.batch : null, aliases: f.aliases.split(",").map((a) => a.trim()).filter(Boolean) } as MenuItem;
        put(item ? items.map((i) => (i.id === item.id ? next : i)) : [...items, next]); }}>
        {field("name", "Name", { required: true, maxLength: 40 })}
        <div className="row">{field("price", "Price ₹", { type: "number", min: 0, required: true })}
          <label className="field"><span>Unit</span><select value={f.unit} onChange={(e) => setF((o) => ({ ...o, unit: e.target.value, step: ["kg", "litre"].includes(e.target.value) ? "0.5" : "1" }))}>{units.map((u) => <option key={u}>{u}</option>)}</select></label></div>
        <div className="row">{field("step", "Step", { type: "number", min: 0.01, step: "any" })}{field("stock", "Stock (optional)", { type: "number", min: 0, step: "any" })}</div>
        {field("prepMin", pack ? "Time to pick and pack (minutes, optional)" : "Time to prepare (minutes, optional)", { type: "number", min: 0.1, step: "any", placeholder: "Leave empty to use the usual time for your shop" })}
        {!pack && field("batch", "Made together: how many fit at once (optional)", { type: "number", min: 2, max: 50, step: 1, placeholder: "For example 5 dosas on one griddle" })}
        {field("aliases", "Other names customers say (comma separated)", { placeholder: "chawal, चावल" })}
        <button className="btn block">Save</button>
        {item && <button type="button" className="btn tertiary block" onClick={async () => { if (await confirm(`Delete ${item.name}?`, "It disappears from the menu at once. Orders already taken keep it.", "Delete")) put(items.filter((i) => i.id !== item.id)); }}>Delete item</button>}
      </form>
    </Sheet>
  );
}

// ---- Team
function Team({ P, items, pack, bump, reload }: { P: Dict; items: MenuItem[]; pack: boolean; bump: number; reload: () => void }) {
  const { show } = useShell(), [K, setK] = useState<Dict | null>(null), [edit, setEdit] = useState<Chef | null | undefined>(undefined);
  const load = useCallback(async () => { try { await reload(); const k = await get("/api/kitchen/config"); if (k.error) throw new Error(k.error); setK(k); } catch (e) { show("Failed: " + (e as Error).message); } }, [reload, show]);
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [bump]);
  if (!K) return <section className="stack"><Skeleton /></section>;
  const w = P.words || {}, staff = (w.staff || "Chef").toLowerCase();
  const saveTeam = async (body: Dict) => { const r = await save(show, "/api/kitchen/config", body); if (r) setK(r); return r; };
  const chips: [string, string][] = [["station", "By dish"], ["order", "Whole orders"]];
  return (
    <section className="stack" id="team">
      <div className="row"><h2 className="grow title">{w.setup || "Kitchen setup"}</h2><button className="btn sm" disabled={K.chefs.length >= 12} onClick={() => setEdit(null)}><Icon name="plus" />Add {staff}</button></div>
      {!pack && <div><h3 className="label">How tasks are split</h3><div className="row wrap">{chips.map(([m, label]) => <button key={m} className={`chip ${K.mode === m ? "on" : ""}`} onClick={() => saveTeam({ mode: m })}>{label}</button>)}</div></div>}
      {K.chefs.map((c: Chef) => (
        <div key={c.id} className="card compact row tap" role="button" tabIndex={0} style={{ flex: "none" }} onClick={() => setEdit(c)} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) setEdit(c); }}>
          <div className="grow"><div className="label">{c.name}</div><div className="small muted">{LANGS.find(([v]) => v === c.lang)?.[1] || "English"}{c.task ? "  ·  on #" + (c.task as Dict).number : ""}</div></div>
          <input type="checkbox" className="switch" checked={c.online} aria-label={`${c.name} on shift`} onClick={(e) => e.stopPropagation()} onChange={async (e) => { await save(show, `/api/chefs/${c.id}/online`, { online: e.target.checked }); load(); }} />
        </div>
      ))}
      {!K.chefs.length && <Empty title={`No ${(w.staffPl || "chefs").toLowerCase()} yet`} body={`Add the people who work in the ${(w.station || "kitchen").toLowerCase()}. They pick their name on their phone.`} icon="people" />}
      {edit !== undefined && <ChefSheet chef={edit} K={K} items={items} pack={pack} staff={staff} onClose={() => setEdit(undefined)} onPut={async (chefs) => { if (await saveTeam({ mode: K.mode, chefs })) setEdit(undefined); }} />}
    </section>
  );
}
function ChefSheet({ chef, K, items, pack, staff, onClose, onPut }: { chef: Chef | null; K: Dict; items: MenuItem[]; pack: boolean; staff: string; onClose: () => void; onPut: (chefs: Dict[]) => void }) {
  const skills = K.mode === "station" && !pack;
  const [c, setC] = useState<Chef>({ lang: "en-IN", helpAny: true, name: "", online: false, id: "", ...chef, skills: [...(chef?.skills || [])], also: [...(chef?.also || [])] });
  const strip = ({ id, name, lang, skills, also, helpAny }: Chef) => ({ id, name, lang, skills, also, helpAny });
  const toggle = (arr: string[], v: string) => (arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
  const chip = (on: boolean, label: string, click: () => void) => <button type="button" key={label} className={`chip ${on ? "on" : ""}`} onClick={click}>{label}</button>;
  const clean = { ...c, name: c.name.trim() };
  return (
    <Sheet onDismiss={onClose}>
      <h2 className="title">{chef ? "Edit " + chef.name : "Add " + staff}</h2>
      <label className="field"><span>Name</span><input value={c.name} maxLength={30} onChange={(e) => setC({ ...c, name: e.target.value })} /></label>
      <div><div className="small muted">Speaks</div><div className="row wrap">{LANGS.map(([v, n]) => chip(c.lang === v, n, () => setC({ ...c, lang: v })))}</div></div>
      {skills && <>
        <div><div className="small muted">Owns (cooks these first)</div><div className="row wrap">{items.map((i) => chip(c.skills.includes(i.id), i.name, () => setC({ ...c, skills: toggle(c.skills, i.id), also: (c.also || []).filter((x) => x !== i.id) })))}</div></div>
        <div><div className="small muted">Also cooks when idle</div><div className="row wrap">{items.filter((i) => !c.skills.includes(i.id)).map((i) => chip((c.also || []).includes(i.id), i.name, () => setC({ ...c, also: toggle(c.also || [], i.id) })))}{items.every((i) => c.skills.includes(i.id)) && <span className="muted">Owns everything</span>}</div></div>
        <label className="row"><span className="grow">Take any other dish if nothing else is waiting</span><input type="checkbox" className="switch" checked={c.helpAny !== false} onChange={(e) => setC({ ...c, helpAny: e.target.checked })} /></label>
      </>}
      <button className="btn block" disabled={!c.name.trim()} onClick={() => onPut((chef ? K.chefs.map((x: Chef) => (x.id === chef.id ? clean : x)) : [...K.chefs, clean]).map(strip))}>Save</button>
      {chef && <button className="btn tertiary block" onClick={() => onPut(K.chefs.filter((x: Chef) => x.id !== chef.id).map(strip))}>Remove</button>}
    </Sheet>
  );
}

// ---- Shop
function ShopTab({ P, pack, reload, settings, security }: { P: Dict; pack: boolean; reload: () => void; settings: boolean; security: boolean }) {
  const { show } = useShell(), { confirm } = useDialogs(), [info, setInfo] = useState<Dict | null>(null);
  const load = useCallback(async () => { try { await reload(); const i = await get("/api/shop-info?origin=" + encodeURIComponent(location.origin)); if (i.error) throw new Error(i.error); setInfo(i); } catch (e) { show("Failed: " + (e as Error).message); } }, [reload, show]);
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);
  if (!info) return <section className="stack"><Skeleton /></section>;
  const u = info.usage, t = u?.today || {}, L = u?.limits, p = info.phone;
  const dial = (label: string, c: string) => <a className="btn secondary block" href={`tel:${encodeURIComponent(c)}`}>{label}  {c}</a>;
  return (
    <section className="stack loose" id="shop">
      <h2 className="title">{info.name}</h2>
      {info.code ? <>
        <div className="card navy codecard"><div className="small muted">SHOP CODE</div><div className="display">{info.code}</div><p className="small muted">Enter this on the counter and kitchen phones.</p></div>
        <div className="row"><button className="btn secondary grow" onClick={async () => show((await copyText(info.code)) ? "Shop code copied." : "Copy isn't available here. Shop code: " + info.code, "info")}><Icon name="copy" />Copy</button>
          <button className="btn secondary grow" onClick={async () => { const n = await shareCode(info.name, info.code); if (n) show(n, "info"); }}><Icon name="share" />Share</button></div></>
        : <div className="banner info-tone" style={{ margin: 0 }}><Icon name="info" /><span>This server runs a single shop, so there's no shop code.</span></div>}
      {info.selfQr && <div className="card center-col" id="orderQr"><h3 className="label">Customer order QR</h3>
        <div className="qr"><img src={info.selfQr} alt="QR code for the customer order page" /></div>
        <p className="muted">Customers scan this to order and pay on their own phone.</p>
        <a className="btn secondary block" href={info.selfQr} download={`order-qr-${info.code || "shop"}.png`}>Download to print</a></div>}
      {p && <div className="card stack tight"><h3 className="label">📞 Phone orders</h3><p className="muted">Callers who reach this number are answered by an AI assistant that takes their order for pickup. Orders show on the counter and kitchen marked 📞, pay at pickup.</p>
        <div><div className="small muted">Assistant number</div><div className="title">{p.number}</div></div><p>Send your unanswered calls to it by dialing a code from the shop SIM:</p>
        {dial("Turn on (no answer)", p.on)}{dial("Also when busy", p.busy)}{dial("Turn off forwarding", p.off)}<p className="small muted">Forwarding charges follow your SIM plan.</p></div>}
      {settings && <><SelfOrderCard info={info} onSaved={load} />
      {P.fulfil !== "instant" && <QueueCard info={info} pack={pack} onSaved={load} />}
      <div><h3 className="label">Shop type</h3><div className="stack tight">{(P.shops || []).map((x: Dict) => <button key={x.id} className={`chip ${x.id === P.id ? "on" : ""}`} onClick={async () => {
        if (x.id === P.id) return;
        if (await confirm("Switch shop type?", "This changes the menu and how orders and payments work. It can't be done while orders are in progress.", "Switch") && await save(show, "/api/shop", { profile: x.id })) load(); }}>{x.id === P.id && <Icon name="check" />}{x.label}</button>)}</div>
        <p className="small muted" style={{ marginTop: 8 }}>{pack ? "Slips go to a picker" : "Orders go to the kitchen"}</p></div>
      {P.fulfil !== "instant" && <div><h3 className="label">When customers pay</h3><div className="stack tight">
        {([["before", "Pay first", "The order is placed and the kitchen starts only after the payment is confirmed."], ["after", "Pay after", "The order goes to the kitchen at once. The customer pays when it is ready."]] as const).map(([k, t, d]) =>
          <button key={k} className={`chip ${P.payWhen === k ? "on" : ""}`} aria-pressed={P.payWhen === k} onClick={async () => { if (P.payWhen !== k && await save(show, "/api/shop/pay-when", { payWhen: k })) load(); }}>{P.payWhen === k && <Icon name="check" />}{t}</button>)}</div>
        <p className="small muted" style={{ marginTop: 8 }}>{P.payWhen === "after" ? "The order goes to the kitchen at once. The customer pays when it is ready." : "The order is placed and the kitchen starts only after the payment is confirmed."} Change it when no orders are open.</p></div>}</>}
      {security && <SecurityCard />}
      {L && <p className="small muted">Today: voice {t.stt || 0}/{L.stt} · speech {t.tts || 0}/{L.tts} characters · model {t.llm || 0}/{L.llm}</p>}
      <p className="small muted">Server: {base() || location.origin} · app version {APP_VERSION}</p>
      <AccountCard />
    </section>
  );
}
