import { useCallback, useEffect, useState } from "react";
import { useShell } from "../components/Shell";
import { Sheet } from "../components/Sheet";
import { Empty, Skeleton, Status } from "../components/ui";
import { base, get, token } from "../lib/api";
import { fmtQty } from "../lib/units";
import type { Dict } from "../lib/types";

type View = "orders" | "payments" | "activity";
const RANGES: [string, string, number | null][] = [["today", "Today", 0], ["yesterday", "Yesterday", 1], ["week", "7 days", 6], ["month", "30 days", 29], ["all", "All", null]];
const STATUS: Record<string, [string, string]> = { awaiting_payment: ["Awaiting payment", "warning"], scheduled: ["Scheduled", ""], cooking: ["Being made", "warning"], ready: ["Ready", "success"], delivered: ["Handed over", "success"], cancelled: ["Cancelled", "error"] };
const METHOD: Record<string, string> = { upi: "UPI", cash: "Cash" };
const PROVIDER: Record<string, string> = { mock: "demo, no money moved", razorpay: "Razorpay", email: "confirmed by bank email", cash: "at the counter", imported: "from earlier records" };
const SOURCE: Record<string, string> = { counter: "Counter", self: "Customer's phone", phone: "Phone call", whatsapp: "WhatsApp" };
const when = (ms?: number) => (ms ? new Date(ms).toLocaleString([], { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
const rupees = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

function span(key: string) {
  const days = RANGES.find(([k]) => k === key)?.[2]; if (days == null) return "";
  const day = new Date(); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - days);
  return `from=${day.getTime()}` + (key === "yesterday" ? `&to=${new Date().setHours(0, 0, 0, 0)}` : "");
}

export function HistoryTab({ bump, activity }: { bump: number; activity: boolean }) {
  const { show } = useShell();
  const [view, setView] = useState<View>("orders"), [range, setRange] = useState("today"), [status, setStatus] = useState(""), [q, setQ] = useState(""), [page, setPage] = useState(0);
  const [data, setData] = useState<Dict | null>(null), [open, setOpen] = useState<Dict | null>(null);
  const query = [span(range), view === "orders" && status ? "status=" + status : "", view === "orders" && q.trim() ? "q=" + encodeURIComponent(q.trim()) : "", "page=" + page].filter(Boolean).join("&");
  const url = view === "orders" ? "/api/history?" + query : view === "payments" ? "/api/transactions?" + query : "/api/audit?page=" + page;
  const load = useCallback(async (stale: () => boolean) => {
    try { const r = await get(url); if (stale()) return; if (r.error) throw new Error(r.error); setData({ ...r, view }); } catch (e) { if (!stale()) show("Failed: " + (e as Error).message); }
  }, [url, view, show]);
  useEffect(() => { let old = false; load(() => old); return () => { old = true; }; }, [load, bump]);
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0); };
  async function download() {
    try {
      const r = await fetch(base() + "/api/history.csv?" + query, { headers: { Authorization: "Bearer " + token() } }); if (!r.ok) throw new Error((await r.json()).error);
      const a = document.createElement("a"); a.href = URL.createObjectURL(await r.blob()); a.download = `orders-${range}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    } catch (e) { show("Download failed: " + (e as Error).message); }
  }
  const ready = data && data.view === view ? data : null;
  return (
    <section className="stack" id="history">
      <h2 className="title">History</h2>
      <div className="row wrap">{(["orders", "payments", ...(activity ? ["activity"] : [])] as View[]).map((v) => <button key={v} className={`chip ${view === v ? "on" : ""}`} aria-pressed={view === v} onClick={() => change(setView)(v)}>{v === "orders" ? "Orders" : v === "payments" ? "Payments" : "Staff activity"}</button>)}</div>
      {view !== "activity" && <div className="row wrap">{RANGES.map(([k, label]) => <button key={k} className={`chip ${range === k ? "on" : ""}`} aria-pressed={range === k} onClick={() => change(setRange)(k)}>{label}</button>)}</div>}
      {view === "orders" && <div className="two">
        <label className="field"><span>Order number or item</span><input type="search" value={q} onChange={(e) => change(setQ)(e.target.value)} /></label>
        <label className="field"><span>Status</span><select value={status} onChange={(e) => change(setStatus)(e.target.value)}><option value="">Any</option>{Object.entries(STATUS).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}</select></label></div>}
      {!ready ? <Skeleton /> : view === "orders" ? <>
        <div className="two"><Tile label="Collected" value={rupees(ready.summary.collected)} /><Tile label="Orders" value={ready.summary.orders} /><Tile label="Still to be paid" value={rupees(ready.summary.pending)} /><Tile label="Cancelled" value={ready.summary.cancelled} /></div>
        {ready.orders.map((o: Dict) => <button key={o.number} className="card compact" onClick={() => setOpen(o)}>
          <div className="orderline"><span className="label">#{o.number} · {rupees(o.total)}</span><Status tone={STATUS[o.status]?.[1]}>{STATUS[o.status]?.[0] || o.status}</Status></div>
          <div className="small muted">{o.lines.map((l: Dict) => `${fmtQty(l.qty, l.unit)} ${l.name}`).join(", ")}</div>
          <div className="orderline small muted"><span>{when(o.createdAt)} · {SOURCE[o.source] || o.source}</span><span>{o.payment ? `Paid · ${METHOD[o.payment.method] || o.payment.method}` : o.status === "cancelled" ? "" : "Not paid"}</span></div></button>)}
        {!ready.orders.length && <Empty title="No orders here" body="Try a longer period or clear the search." icon="box" />}
        {ready.summary.orders > 0 && <button className="btn secondary block" onClick={download}>Download as spreadsheet (CSV)</button>}
      </> : view === "payments" ? <>
        <div className="two"><Tile label="Money received" value={rupees(ready.total)} /><Tile label="Payments" value={ready.count} /></div>
        {ready.methods.length > 0 && <div className="card"><h3 className="label">By method</h3>{ready.methods.map((m: Dict) => <div key={m.method + m.provider} className="orderline"><span>{METHOD[m.method] || m.method} <span className="small muted">{PROVIDER[m.provider] || m.provider}</span></span><span className="label">{rupees(m.amount)} · {m.count}</span></div>)}</div>}
        {ready.payments.map((p: Dict) => <div key={p.id} className="card compact">
          <div className="orderline"><span className="label">#{p.number} · {rupees(p.amount)}</span><Status tone="success">{METHOD[p.method] || p.method}</Status></div>
          <div className="orderline small muted"><span>{when(p.at)} · {PROVIDER[p.provider] || p.provider}</span><span>{p.actor || ""}</span></div></div>)}
        {!ready.payments.length && <Empty title="No payments here" body="Payments appear as soon as an order is paid." icon="box" />}
      </> : <>
        {ready.entries.map((e: Dict) => <div key={e.id} className="card compact"><div className="orderline"><span className="label">{e.actor}</span><span className="small muted">{when(e.at)}</span></div><div className="small muted">{e.action.replace(/[._]/g, " ")}{e.detail ? `: ${e.detail}` : ""}</div></div>)}
        {!ready.entries.length && <Empty title="Nothing yet" body="Sign-ins and changes made by your staff are listed here." icon="people" />}
      </>}
      {ready && ready.pages > 1 && <div className="row"><button className="btn secondary grow" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</button><span className="small muted">{page + 1} of {ready.pages}</span><button className="btn secondary grow" disabled={page + 1 >= ready.pages} onClick={() => setPage(page + 1)}>Older</button></div>}
      {open && <OrderSheet o={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

const Tile = ({ label, value }: { label: string; value: string | number }) => <div className="card"><div className="display">{value}</div><div className="small muted">{label}</div></div>;

function OrderSheet({ o, onClose }: { o: Dict; onClose: () => void }) {
  const steps = ([["Placed", o.createdAt, o.createdBy], ["Started", o.startedAt], ["Paid", o.paidAt, o.paidBy], ["Ready", o.readyAt], ["Handed over", o.deliveredAt, o.deliveredBy], [o.expired ? "Expired unpaid" : "Cancelled", o.cancelledAt, o.cancelledBy]] as [string, number?, string?][])
    .filter(([, at]) => at).sort((a, b) => a[1]! - b[1]!);
  return (
    <Sheet onDismiss={onClose}>
      <div className="row"><h2 className="grow title">Order #{o.number}</h2><Status tone={STATUS[o.status]?.[1]}>{STATUS[o.status]?.[0] || o.status}</Status></div>
      <div className="card">{o.lines.map((l: Dict, i: number) => <div key={i} className="orderline"><span>{fmtQty(l.qty, l.unit)} {l.name}{l.note ? ` (${l.note})` : ""}{l.unavailable ? " (not available)" : ""}</span><span>{rupees(l.amount)}</span></div>)}
        <div className="orderline"><span className="label">Total</span><span className="label">{rupees(o.total)}</span></div></div>
      <div className="card"><h3 className="label">What happened</h3>{steps.map(([label, at, who]) => <div key={label} className="orderline"><span>{label}{who ? <span className="small muted"> · {who}</span> : null}</span><span className="small muted">{when(at)}</span></div>)}</div>
      <p className="small muted">{SOURCE[o.source] || o.source}{o.table ? ` · table ${o.table}` : ""} · {o.payment ? `${METHOD[o.payment.method] || o.payment.method} ${PROVIDER[o.payment.provider] || o.payment.provider}` : "not paid"}{o.review?.comment ? ` · review: ${o.review.comment}` : ""}</p>
      <button className="btn block" onClick={onClose}>Close</button>
    </Sheet>
  );
}
