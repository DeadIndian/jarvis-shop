import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";
import { recordWav, spoken, stopSpeaking } from "../lib/audio";

type State = "idle" | "listening" | "processing";
/** Tap to speak; it stops by itself when you go quiet.
 *  With `live`, one tap starts a call: listen, answer, listen again, until a tap, a long silence, or `onAudio` returning false. */
export function MicButton({ onAudio, onError, className = "", id, live = false }: { onAudio: (wav: string) => Promise<unknown> | void; onError: (m: string) => void; className?: string; id?: string; live?: boolean }) {
  const [state, setState] = useState<State>("idle");
  const release = useRef<(() => void) | null>(null), on = useRef(false);
  const handler = useRef(onAudio); handler.current = onAudio;          // always the latest one, even in a long call
  useEffect(() => () => { on.current = false; release.current?.(); }, []);
  async function click() {
    if (on.current) {
      if (release.current) { on.current = false; return release.current(); }   // hang up; anything already said is still sent
      return stopSpeaking();                                                  // cut the reply short and listen
    }
    if (state !== "idle") return;
    on.current = true;
    try {
      let silent = 0;
      do {
        await spoken();                                                       // do not record our own voice
        if (!on.current) break;
        setState("listening");
        const wav = await recordWav(new Promise<void>((r) => (release.current = r)));
        release.current = null;
        if (!wav) { if (++silent >= 2 || !live) break; continue; }
        silent = 0; setState("processing");
        if ((await handler.current(wav)) === false) break;
      } while (live && on.current);
    } catch (e) { onError("Microphone: " + (e as Error).message); }
    finally { on.current = false; release.current = null; setState("idle"); }
  }
  const label = state === "idle" ? (live ? "Tap to start talking" : "Tap to speak") : state === "listening" ? "Listening, tap to stop" : "Working on it";
  return <button id={id} className={`mic ${className}`} data-state={state} aria-label={label} onClick={click}>{state === "processing" ? <span className="spinner" /> : <Icon name={state === "listening" ? "stop" : "mic"} />}</button>;
}
