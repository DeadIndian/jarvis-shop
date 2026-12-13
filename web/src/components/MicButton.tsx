import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { isSpeaking, recordWav, stopSpeaking, watchSpeaking } from "../lib/audio";

export type State = "idle" | "listening" | "hearing" | "processing";
const QUIET_MS = 20000;   // a call with nothing said for this long ends by itself

/** Tap to speak; it stops by itself when you go quiet.
 *  With `live`, one tap starts a call that keeps listening (also while thinking and talking: see lib/call.ts) until a tap,
 *  a long silence, or `onAudio` resolving to false. */
export function MicButton({ onAudio, onError, className = "", id, live = false, onStart, onPhase, onLost, onFaint }: { onFaint?: () => void; onAudio: (wav: string, over?: boolean) => Promise<unknown> | void; onLost?: () => void; onError: (m: string) => void; className?: string; id?: string; live?: boolean; onStart?: () => void; onPhase?: (p: State) => void }) {
  const [state, setShown] = useState<State>("idle"), button = useRef<HTMLButtonElement>(null);
  const setState = (s: State) => { setShown(s); onPhase?.(s); };
  const level = (v: number) => button.current?.style.setProperty("--level", String(Math.min(1, v * 8)));   // the ring follows the voice
  const release = useRef<(() => void) | null>(null), on = useRef(false);
  const lost = useRef(onLost); lost.current = onLost;
  const faint = useRef(onFaint); faint.current = onFaint;
  const handler = useRef(onAudio); handler.current = onAudio;          // always the latest one, even in a long call
  useEffect(() => () => { on.current = false; release.current?.(); }, []);

  // the live call: resolves when it is over. Returns false if this device cannot run it, so the simple loop is used.
  async function call(): Promise<boolean> {
    let open: typeof import("../lib/call");
    let hangUp: () => Promise<void>, busy = 0, hearing = false, last = Date.now();
    const phase = () => { last = Date.now(); if (on.current) setState(hearing ? "hearing" : busy ? "processing" : "listening"); };
    let end: () => void = () => {};
    const ended = new Promise<void>((r) => (end = r));
    setState("processing");
    try {
      open = await import("../lib/call");
      hangUp = await open.openCall({
        level, hearing: (h) => { hearing = h; phase(); },
        lost: () => lost.current?.(),
        faint: () => faint.current?.(),
        utterance: (wav, over) => {
          busy++; phase();
          Promise.resolve(handler.current(wav, over)).then((more) => { if (more === false) end(); }, end).finally(() => { busy--; phase(); });
        },
      });
    } catch (e) {
      if ((e as Error).name === "NotAllowedError") throw e;
      console.warn("live call unavailable:", e); return false;
    }
    release.current = end;
    if (!on.current) end();                                             // tapped again while it was starting
    else phase();
    const unwatch = watchSpeaking(() => (last = Date.now()));
    const idle = setInterval(() => { if (!hearing && !busy && !isSpeaking() && Date.now() - last > QUIET_MS) end(); }, 1000);
    await ended;
    clearInterval(idle); unwatch(); await hangUp();
    return true;
  }

  // one utterance at a time (kitchen and owner; and the counter on a device that cannot run the live call)
  async function record() {
    let silent = 0;
    do {
      setState("listening");
      const wav = await recordWav(new Promise<void>((r) => (release.current = r)), level);
      release.current = null;
      if (!wav) { if (++silent >= 2 || !live) break; continue; }
      silent = 0; setState("processing");
      if ((await handler.current(wav)) === false) break;
    } while (live && on.current);
  }

  async function click() {
    if (on.current) {
      if (isSpeaking()) return stopSpeaking();                                 // cut the reply short and listen
      on.current = false; return release.current?.();                          // hang up; anything already said is still sent
    }
    if (state !== "idle") return;
    on.current = true;
    onStart?.();
    try { if (!live || !(await call())) await record(); }
    catch (e) { onError("Microphone: " + (e as Error).message); }
    finally { on.current = false; release.current = null; setState("idle"); }
  }
  const label = state === "idle" ? (live ? "Tap to start talking" : "Tap to speak") : state === "processing" ? "Working on it" : "Listening, tap to stop";
  return <button ref={button} id={id} className={`mic ${className}`} data-state={state === "hearing" ? "listening" : state} aria-label={label} onClick={click}>{state === "processing" ? <span className="spinner" /> : <Icon name={state === "idle" ? "mic" : "stop"} />}</button>;
}
