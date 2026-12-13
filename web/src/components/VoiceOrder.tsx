import { useEffect, useRef, useState } from "react";
import { MicButton, type State } from "./MicButton";
import { say, stopSpeaking, watchSpeaking } from "../lib/audio";
import { canStream, keepTaps } from "../lib/cart";
import type { CartItem, Dict } from "../lib/types";

const same = (a: CartItem[], b: CartItem[]) => a.length === b.length && a.every((x) => b.some((y) => y.id === x.id && y.qty === x.qty));

// Ordering by voice on the customer's own phone: the same live call as the counter. It fills the cart and confirms every
// change; placing the order (and paying) stays a tap.
export function VoiceOrder({ code, session, cart, setCart, lang: pageLang, picked, onError }: { code: string; session: string; cart: CartItem[]; setCart: (c: CartItem[]) => void; lang: string; picked: string; onError: (m: string) => void }) {
  const [talk, setTalk] = useState<{ me?: boolean; text: string }[]>([]), [phase, setPhase] = useState<State>("idle"), [speaking, setSpeaking] = useState(false);
  const now = useRef(cart); now.current = cart;
  const spoken = useRef(pageLang);                                // the language of this conversation
  useEffect(() => { spoken.current = pageLang; }, [pageLang]);
  const told = useRef(cart);                                      // the cart as the customer last heard it
  const pending = useRef<Promise<unknown>>(Promise.resolve()), waiting = useRef(0), hearing = useRef(false), lastId = useRef("");
  const greeting = useRef<{ text: string; audio: string | null } | null>(null);
  const addTalk = (...lines: { me?: boolean; text: string }[]) => setTalk((t) => [...t, ...lines.filter((l) => l.text)].slice(-2));
  const api = async (path: string, body: Dict): Promise<Dict> => {
    const r = await fetch(`/api/self/${encodeURIComponent(code)}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session, lang: spoken.current, picked, ...body }) });
    return { ...(await r.json()), ok: r.ok };
  };
  useEffect(() => watchSpeaking(setSpeaking), []);
  useEffect(() => () => stopSpeaking(), []);
  useEffect(() => { import("../lib/call").then((c) => c.preloadCall(), () => {}); }, []);
  useEffect(() => { greeting.current = null; api("/speak", { key: "welcome", lang: pageLang }).then((r) => { if (r.text) greeting.current = { text: r.text, audio: r.audio }; }, () => {}); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [code, pageLang]);

  // say everything that changed since the customer last heard it
  const confirm = async (next: CartItem[]) => {
    const before = told.current; told.current = next;
    try { const r = await api("/confirm", { before, cart: next }); if (r.text) { addTalk({ text: r.text }); say(r.audio, r.text, spoken.current); } } catch { /* the screen already shows it */ }
  };
  // taps during a call, and replies held back while the customer was speaking, are said at the next quiet moment
  useEffect(() => {
    if (phase !== "listening" || speaking || same(told.current, cart)) return;
    const id = setTimeout(() => confirm(now.current), 1200);
    return () => clearTimeout(id);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [cart, phase, speaking]);

  const start = () => {
    told.current = now.current;
    const g = greeting.current; if (g && !now.current.length && !talk.length) { addTalk(g); say(g.audio, g.text, pageLang); }
  };
  // one request at a time, each with the cart the one before it produced; false ends the call
  async function turn(audio: string) {
    waiting.current++;
    const run = pending.current.then(() => runTurn(audio)).catch(() => { onError("Can't reach the shop."); return false; });
    pending.current = run;
    return run.finally(() => waiting.current--);
  }
  async function runTurn(audio: string): Promise<boolean> {
    const sent = now.current, r = await api("/turn", { audio, cart: sent, stream: canStream, last: lastId.current });
    if (!r.ok || r.error) { onError(r.error || "Voice didn't work. Please tap the items."); return false; }
    if (!r.heard && !r.limited) return true;                                // only noise
    const unheard = !same(told.current, sent), next = keepTaps(sent, now.current, r.action === "clear" ? [] : r.cart || sent);
    const changed = next.filter((c) => sent.find((s) => s.id === c.id)?.qty !== c.qty);
    if (changed.length) lastId.current = changed[changed.length - 1].id;
    now.current = next; setCart(next);
    addTalk({ me: true, text: r.heard }, { text: r.reply });
    spoken.current = r.lang || spoken.current;
    if (!hearing.current && waiting.current === 1) {
      if (unheard && !same(told.current, next)) await confirm(next);
      else { told.current = next; say(r.audio, r.reply, spoken.current, r.audioUrl); }
    }
    return r.action !== "ready" && !r.limited;
  }

  const status = speaking ? "Speaking… talk to interrupt" : phase === "hearing" ? "I hear you…" : phase === "listening" ? "Listening…" : phase === "processing" ? "One moment…" : "Tap the mic and say your order";
  return (
    <div className="stack tight" id="voiceOrder">
      {talk.map((t, i) => <div key={i} className={`bubble ${t.me ? "me" : ""}`}>{t.text}</div>)}
      <div className="row" style={{ justifyContent: "center" }}>
        <MicButton live className="md" onAudio={turn} onStart={start} onPhase={(p) => { hearing.current = p === "hearing"; setPhase(p); }} onError={onError} />
        <span className="small muted" aria-live="polite">{status}</span>
      </div>
    </div>
  );
}
