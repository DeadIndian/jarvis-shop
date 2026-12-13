// The two things every ordering screen is made of: the menu (tap to add, adjust on the tile) and the order slip.
import { useState } from "react";
import { Art } from "./ui";
import { Icon } from "./Icon";
import { fmtQty, unitPrice } from "../lib/units";
import type { CartItem, MenuItem } from "../lib/types";

const SEARCH_FROM = 10;   // a short menu needs no search box

export function MenuGrid({ items, cart, onStep }: { items: MenuItem[]; cart: CartItem[]; onStep: (m: MenuItem, dir: 1 | -1) => void }) {
  const [find, setFind] = useState(""), q = find.trim().toLowerCase();
  const shown = q ? items.filter((i) => [i.name, ...((i as { aliases?: string[] }).aliases || [])].some((n) => n.toLowerCase().includes(q))) : items;
  return (
    <>
      {items.length >= SEARCH_FROM && <input className="findbox" type="search" placeholder="Find an item" aria-label="Find an item" value={find} onChange={(e) => setFind(e.target.value)} />}
      <div className="tiles">
        {shown.map((i) => {
          const qty = cart.find((c) => c.id === i.id)?.qty || 0, low = i.stock != null && i.stock <= 3 * (i.step || 1);
          const tag = i.soldOut ? "Sold out" : low ? `Only ${fmtQty(i.stock!, i.unit)} left` : "";
          return (
            <div key={i.id} className={`dish ${qty ? "picked" : ""} ${i.soldOut ? "out" : ""}`}>
              <button className="tile-add" data-add={i.id} disabled={i.soldOut} aria-label={`Add ${i.name}`} onClick={() => onStep(i, 1)}>
                <Art item={i} />{tag && <span className="tag">{tag}</span>}
                <span className="name">{i.name}</span><span className="price">{unitPrice(i)}</span>
              </button>
              <div className="tile-foot">
                {qty ? <div className="stepper"><button className="iconbtn" aria-label={`Less ${i.name}`} onClick={() => onStep(i, -1)}><Icon name="minus" /></button><b>{fmtQty(qty, i.unit)}</b><button className="iconbtn" aria-label={`More ${i.name}`} disabled={i.soldOut} onClick={() => onStep(i, 1)}><Icon name="plus" /></button></div>
                  : <button className="tile-plus" tabIndex={-1} aria-hidden="true" disabled={i.soldOut} onClick={() => onStep(i, 1)}><Icon name="plus" />Add</button>}
              </div>
            </div>
          );
        })}
      </div>
      {!shown.length && items.length > 0 && <p className="muted center">Nothing on the menu matches “{find}”.</p>}
    </>
  );
}

/** The order as a slip: how many, of what, for how much. */
export function Slip({ items, cart, fresh = [], onStep, onRemove, onNote }: { items: MenuItem[]; cart: CartItem[]; fresh?: string[]; onStep: (m: MenuItem, dir: 1 | -1) => void; onRemove: (id: string) => void; onNote?: (id: string) => void }) {
  return (
    <ul className="slip">
      {cart.map((c) => {
        const m = items.find((i) => i.id === c.id); if (!m) return null;
        return (
          <li key={c.id} className={fresh.includes(c.id) ? "fresh" : ""}>
            <div className="stepper"><button className="iconbtn" aria-label={`Less ${m.name}`} onClick={() => onStep(m, -1)}><Icon name="minus" /></button><b>{fmtQty(c.qty, m.unit)}</b><button className="iconbtn" aria-label={`More ${m.name}`} onClick={() => onStep(m, 1)}><Icon name="plus" /></button></div>
            <div className="grow"><div className="label">{m.name}</div>
              {onNote ? <button className="linebtn" onClick={() => onNote(c.id)}>{c.note || "Add note"}</button> : c.note ? <div className="small muted">{c.note}</div> : null}</div>
            <div className="amount">₹{Math.round(c.qty * m.price)}</div>
            <button className="iconbtn drop" aria-label={`Remove ${m.name}`} onClick={() => onRemove(c.id)}><Icon name="close" /></button>
          </li>
        );
      })}
    </ul>
  );
}

export const voiceStatus = (speaking: boolean, phase: string, faint: boolean, idle: string) =>
  speaking ? "Speaking. Tap the mic to skip." : phase === "hearing" ? "I hear you" : phase === "processing" ? "One moment" : faint ? "Too faint. Come closer to the mic." : phase === "listening" ? "Listening" : idle;
