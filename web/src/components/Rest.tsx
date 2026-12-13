// The resting screen: the page dims behind one button when it is first opened and when it has been left alone.
// The button starts the conversation; touching anywhere else just wakes the screen, to order by hand.
import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

const IDLE_MS = 45000, WALKED_AWAY_MS = 15000;

/** `busy`: a call, a dialog or typing is going on, so never rest. `resume`: there is an order waiting. */
export function Rest({ busy, resume }: { busy: boolean; resume: boolean }) {
  const [resting, setResting] = useState(true), touched = useRef(0), was = useRef(false);
  useEffect(() => {
    const ended = was.current && !busy; was.current = busy;
    if (busy) return setResting(false);
    if (resting) return;
    // a call that ran out of things to hear, with nobody touching the screen, rests at once
    let timer = window.setTimeout(() => setResting(true), ended && Date.now() - touched.current > WALKED_AWAY_MS ? 0 : IDLE_MS);
    const awake = () => { touched.current = Date.now(); clearTimeout(timer); timer = window.setTimeout(() => setResting(true), IDLE_MS); };
    const events = ["pointerdown", "keydown", "wheel", "touchmove"] as const;
    events.forEach((e) => window.addEventListener(e, awake, { passive: true }));
    return () => { clearTimeout(timer); events.forEach((e) => window.removeEventListener(e, awake)); };
  }, [busy, resting]);
  if (!resting || busy) return null;
  const wake = () => { touched.current = Date.now(); setResting(false); };
  return (
    <div className="rest" onClick={wake} onKeyDown={(e) => { if (e.key === "Escape") wake(); }}>
      {/* the page's own mic is pressed while this tap still counts, which phones require before they allow sound */}
      <button className="rest-talk" autoFocus onClick={(e) => { e.stopPropagation(); wake(); document.getElementById("mic")?.click(); }}>
        <Icon name="mic" /><span>{resume ? "Tap to resume" : "Tap to talk"}</span>
      </button>
      <span className="rest-hint">Or touch anywhere to order by hand</span>
    </div>
  );
}
