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
  lang: string; picked: string; speakTaps?: boolean; lines?: number; audioBase?: string;
  onPlaced: (placed: Dict, reply: Dict) => void; onError: (m: string) => void; onReply?: (r: Dict, before: CartItem[]) => void;
}) {
  const opt = useRef(o); opt.current = o;
  const [cart, setCart] = useState<CartItem[]>([]), shown = useRef<CartItem[]>([]), rev = useRef(0);
  const [talk, setTalk] = useState<{ me?: boolean; text: string }[]>([]), [phase, setPhase] = useState<State>("idle"), [speaking, setSpeaking] = useState(false), [tick, setTick] = useState(0);
  const spoken = useRef(o.lang); useEffect(() => { spoken.current = o.lang; }, [o.lang]);       // the language of this conversation
  const over = useRef(false), sent = useRef(false), epoch = useRef(0);                          // over: the page is gone; sent: the order is, so trailing speech is ignored
  const turns = useRef<Promise<unknown>>(Promise.resolve()), waiting = useRef(0), taps = useRef<Promise<unknown>>(Promise.resolve()), tapping = useRef(0);
  const hearing = useRef(false), heard = useRef(0), atStart = useRef(0), asking = useRef(0);    // heard: the read-back heard to the end
  const missed = useRef(false), tapped = useRef(false), replays = useRef(0), cutShort = useRef(false), playing = useRef(0);

  useEffect(() => watchSpeaking(setSpeaking), []);
  useEffect(() => { over.current = false; return () => { over.current = true; stopSpeaking(); }; }, []);
  const addTalk = (...l: { me?: boolean; text: string }[]) => setTalk((t) => [...t, ...l.filter((x) => x.text)].slice(-(opt.current.lines || 2)));
  const show = (c: CartItem[]) => { shown.current = c; setCart(c); };
  const adopt = (r: Dict) => { if (!r.cart || r.rev < rev.current || tapping.current) return; rev.current = r.rev; show(r.cart); };
  const context = () => ({ lang: spoken.current, picked: opt.current.picked, stream: canStream });

  async function play(r: Dict) {
    const mine = ++playing.current; missed.current = false; tapped.current = false; cutShort.current = false; asking.current = r.ask || 0;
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
    if (r.placed) { sent.current = true; addTalk({ me: true, text: r.heard }, { text: r.reply }); opt.current.onPlaced(r.placed, r); return false; }
    if (opt.current.closed) return false;
    if (r.lost) { lost(); return true; }
    if (!r.heard && !r.limited) { lost(); return true; }                        // only noise; say again what it cut off
    addTalk({ me: true, text: r.heard }, { text: r.reply }); spoken.current = r.lang || spoken.current; opt.current.onReply?.(r, before);
    replays.current = 0;
    if (hearing.current || waiting.current > 1) missed.current = true;          // never talk over the customer: this answer is dropped
    else play(r);
    return !r.limited;
  }
  // Something cut the reply short and turned out not to be the customer: say it again (twice at most, in a noisy shop).
  function lost() { if (cutShort.current && replays.current < 2 && !over.current) { replays.current++; cutShort.current = false; missed.current = true; setTick((n) => n + 1); } }

  // at the next quiet moment, say what was never heard: taps, and answers the customer talked over
  const quiet = !speaking && (phase === "listening" || (!!o.speakTaps && phase === "idle"));
  useEffect(() => {
    if (!quiet || over.current || opt.current.closed || !(tapped.current || (missed.current && phase === "listening"))) return;
    const id = setTimeout(async () => {
      const mine = epoch.current;
      try {
        await taps.current; if (waiting.current) return;
        const r = await opt.current.send("/confirm", { ...context(), missed: missed.current }); if (over.current || opt.current.closed || mine !== epoch.current || r.error) return;
        adopt(r); tapped.current = false;
        if (!r.reply) { missed.current = false; return; }
        if (!missed.current) addTalk({ text: r.reply });
        if (hearing.current || waiting.current) missed.current = true; else play(r);
      } catch { /* the screen already shows it */ }
    }, QUIET_MS);
    return () => clearTimeout(id);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [quiet, phase, cart, tick]);

  /** A tap: shown at once, then sent. Taps go one after another, so the last one wins. */
  function tap(id: string, qty: number, note?: string) {
    const have = shown.current.find((c) => c.id === id), q = Math.max(0, Math.round(qty * 100) / 100);
    show(!q ? shown.current.filter((c) => c.id !== id) : have ? shown.current.map((c) => (c.id === id ? { ...c, qty: q, ...(note !== undefined ? { note: note || undefined } : {}) } : c)) : [...shown.current, { id, qty: q }]);
    tapped.current = true; tapping.current++; const mine = epoch.current;
    taps.current = taps.current.then(() => opt.current.send("/cart", { id, qty: q, ...(note !== undefined ? { note } : {}) })).then((r) => { tapping.current--; if (r.error) throw new Error(r.error); if (mine === epoch.current) adopt(r); })
      .catch(() => { tapping.current = Math.max(0, tapping.current); opt.current.onError("Can't reach the shop."); });
  }
  return {
    cart, talk, phase, speaking, tap, turn,
    qty: (id: string) => shown.current.find((c) => c.id === id)?.qty || 0,      // right now, also between two quick taps
    ready: () => taps.current,                                                  // every tap has reached the shop
    greet: (g: { text: string; audio: string | null; lang: string } | null) => { sent.current = false; if (g && !shown.current.length && !talk.length) { addTalk({ text: g.text }); say(g.audio, g.text, g.lang); } },
    /** The next customer. */
    reset: () => { epoch.current++; rev.current = 0; heard.current = asking.current = atStart.current = 0; missed.current = tapped.current = false; show([]); setTalk([]); },
    mic: {
      onAudio: (audio: string, talkedOver?: boolean) => turn({ audio, over: !!talkedOver }), onLost: lost,
      // what they had heard is taken when they START to speak: a "yes" said before the read-back never confirms it
      onPhase: (p: State) => { const h = p === "hearing"; if (h && !hearing.current) atStart.current = heardNow(); hearing.current = h; setPhase(p); },
    },
  };
}
