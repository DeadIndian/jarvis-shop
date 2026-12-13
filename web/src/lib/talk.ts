import { useEffect, useRef, useState } from "react";
import { isSpeaking, say, speechLeft, stopSpeaking, watchSpeaking } from "./audio";
import { canStream } from "./cart";
import type { CartItem, Dict } from "./types";
import type { State } from "../components/MicButton";

const QUIET_MS = 1200;      // this long a pause before saying something nobody asked for
const TAIL_S = 1.5;         // the closing question: a "yes" over it has heard everything that matters

/** One live conversation. The order itself is on the server: every answer brings the cart as it now is, and the screen shows that. */
export function useTalk(o: {
  send: (path: "/turn" | "/cart" | "/confirm", body: Dict) => Promise<Dict>;
  closed?: boolean;                                  // time is up, or the order is being paid for: say nothing, take nothing
  lang: string; picked: string; audioBase?: string;
  onPlaced: (placed: Dict, reply: Dict) => void; onError: (m: string) => void; onReply?: (r: Dict, before: CartItem[]) => void;
}) {
  const opt = useRef(o); opt.current = o;
  const [cart, setCart] = useState<CartItem[]>([]), shown = useRef<CartItem[]>([]), rev = useRef(0);
  const base = useRef<CartItem[]>([]), pending = useRef(new Map<string, { qty: number; note?: string; n: number }>()), greeted = useRef(false);   // base: the shop's cart; pending: taps on their way there
  const [faint, setFaint] = useState(false), faintTimer = useRef(0), [phase, setPhase] = useState<State>("idle"), [speaking, setSpeaking] = useState(false), [tick, setTick] = useState(0);
  const spoken = useRef(o.lang); useEffect(() => { spoken.current = o.lang; }, [o.lang]);       // the language of this conversation
  const over = useRef(false), sent = useRef(false), epoch = useRef(0);                          // over: the page is gone; sent: the order is, so trailing speech is ignored
  const turns = useRef<Promise<unknown>>(Promise.resolve()), waiting = useRef(0), taps = useRef<Promise<unknown>>(Promise.resolve());
  const hearing = useRef(false), heard = useRef(0), atStart = useRef(0), asking = useRef(0);    // heard: the read-back heard to the end
  const missed = useRef(false), replays = useRef(0), cutShort = useRef(false), playing = useRef(0);

  useEffect(() => watchSpeaking(setSpeaking), []);
  useEffect(() => { over.current = false; return () => { over.current = true; stopSpeaking(); }; }, []);
  const show = (c: CartItem[]) => { shown.current = c; setCart(c); };
  // what the screen shows: the shop's cart, with the taps that have not arrived yet on top of it
  const merged = () => {
    let cart = base.current.slice();
    for (const [id, p] of pending.current) {
      const i = cart.findIndex((c) => c.id === id), line = { ...(cart[i] || { id }), qty: p.qty, ...(p.note !== undefined ? { note: p.note || undefined } : {}) };
      cart = !p.qty ? cart.filter((c) => c.id !== id) : i < 0 ? [...cart, line] : cart.map((c, j) => (j === i ? line : c));
    }
    return cart;
  };
  const adopt = (r: Dict) => { if (r.cart && r.rev >= rev.current) { rev.current = r.rev; base.current = r.cart; } show(merged()); };
  const context = () => ({ lang: spoken.current, picked: opt.current.picked, stream: canStream });

  async function play(r: Dict) {
    const mine = ++playing.current; missed.current = false; cutShort.current = false; asking.current = r.ask || 0;
    const whole = await say(r.audio, r.reply, spoken.current, r.audioUrl ? (opt.current.audioBase || "") + r.audioUrl : undefined);
    if (mine === playing.current) cutShort.current = !whole;
    if (whole && r.ask) heard.current = r.ask;
  }
  const heardNow = () => (isSpeaking() && asking.current && speechLeft() < TAIL_S ? asking.current : heard.current);

  // one request at a time, in the order spoken; false ends the call
  function turn(body: Dict): Promise<boolean> {
    if (over.current || opt.current.closed || (sent.current && body.audio)) return Promise.resolve(false);
    const mine = epoch.current, at = body.audio ? atStart.current : heardNow(); waiting.current++;
    const run = turns.current.then(() => runTurn(body, at, mine)).catch(() => { opt.current.onError("Can't reach the shop."); return false; });
    turns.current = run; return run.finally(() => waiting.current--);
  }
  async function runTurn(body: Dict, at: number, mine: number): Promise<boolean> {
    if (over.current || opt.current.closed || mine !== epoch.current || (sent.current && body.audio)) return false;
    await taps.current;
    const before = shown.current, r = await opt.current.send("/turn", { ...body, ...context(), heard: at, missed: missed.current });
    if (over.current || mine !== epoch.current) return false;
    if (r.error) { opt.current.onError(r.error); return false; }
    adopt(r);
    if (r.placed) { sent.current = true; opt.current.onPlaced(r.placed, r); return false; }
    if (opt.current.closed) return false;
    if (r.lost) { lost(); return true; }
    if (!r.heard && !r.limited) { lost(); return true; }                        // only noise; say again what it cut off
    spoken.current = r.lang || spoken.current; opt.current.onReply?.(r, before);
    replays.current = 0;
    if (hearing.current || waiting.current > 1) missed.current = true;          // never talk over the customer: this answer is dropped
    else play(r);
    return !r.limited;
  }
  // Something cut the reply short and turned out not to be the customer: say it again (twice at most, in a noisy shop).
  function lost() { if (cutShort.current && replays.current < 2 && !over.current) { replays.current++; cutShort.current = false; missed.current = true; setTick((n) => n + 1); } }

  // at the next quiet moment, say the answer the customer talked over
  const quiet = !speaking && phase === "listening";
  useEffect(() => {
    if (!quiet || over.current || opt.current.closed || !missed.current) return;
    const id = setTimeout(async () => {
      const mine = epoch.current;
      try {
        await taps.current; if (waiting.current) return;
        const r = await opt.current.send("/confirm", { ...context(), missed: true }); if (over.current || opt.current.closed || mine !== epoch.current || r.error) return;
        adopt(r);
        if (!r.reply) { missed.current = false; return; }
        if (hearing.current || waiting.current) missed.current = true; else play(r);
      } catch { /* the screen already shows it */ }
    }, QUIET_MS);
    return () => clearTimeout(id);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [quiet, tick]);

  /** A tap: shown at once, then sent. Taps go one after another, so the last one wins. Tapping is never read out. */
  function tap(id: string, qty: number, note?: string) {
    const q = Math.max(0, Math.round(qty * 100) / 100), was = pending.current.get(id), mine = epoch.current;
    pending.current.set(id, { qty: q, note: note !== undefined ? note : was?.note, n: (was?.n || 0) + 1 }); show(merged());
    const arrived = () => { const p = pending.current.get(id); if (p && --p.n <= 0) pending.current.delete(id); };
    taps.current = taps.current.then(() => opt.current.send("/cart", { id, qty: q, ...(note !== undefined ? { note } : {}) }))
      .then((r) => { if (mine !== epoch.current) return; arrived(); if (r.error) throw new Error(r.error); adopt(r); })
      .catch(() => { if (mine !== epoch.current) return; arrived(); show(merged()); opt.current.onError("Can't reach the shop."); });
  }
  return {
    cart, phase, speaking, faint, tap, turn,
    qty: (id: string) => shown.current.find((c) => c.id === id)?.qty || 0,      // right now, also between two quick taps
    ready: () => taps.current,                                                  // every tap has reached the shop
    greet: (g: { text: string; audio: string | null; lang: string } | null) => { sent.current = false; if (g && !shown.current.length && !greeted.current) { greeted.current = true; say(g.audio, g.text, g.lang); } },
    /** The next customer. */
    reset: () => { epoch.current++; rev.current = 0; heard.current = asking.current = atStart.current = 0; missed.current = greeted.current = false; base.current = []; pending.current.clear(); show([]); },
    mic: {
      onAudio: (audio: string, talkedOver?: boolean) => turn({ audio, over: !!talkedOver }), onLost: lost,
      onFaint: () => { setFaint(true); clearTimeout(faintTimer.current); faintTimer.current = window.setTimeout(() => setFaint(false), 3000); },
      // what they had heard is taken when they START to speak: a "yes" said before the read-back never confirms it
      onPhase: (p: State) => { const h = p === "hearing"; if (h && !hearing.current) atStart.current = heardNow(); hearing.current = h; setPhase(p); },
    },
  };
}
