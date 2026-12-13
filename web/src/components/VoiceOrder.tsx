import { useEffect, useRef } from "react";
import { MicButton } from "./MicButton";
import type { useTalk } from "../lib/talk";

// Ordering by voice on the customer's own phone: the same live conversation as the counter (lib/talk.ts).
export function VoiceOrder({ code, lang, live, onError }: { code: string; lang: string; live: ReturnType<typeof useTalk>; onError: (m: string) => void }) {
  const greeting = useRef<{ text: string; audio: string | null; lang: string } | null>(null);
  useEffect(() => { import("../lib/call").then((c) => c.preloadCall(), () => {}); }, []);
  useEffect(() => {
    greeting.current = null;
    fetch(`/api/self/${encodeURIComponent(code)}/speak`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: "welcome", lang }) })
      .then((r) => r.json()).then((r) => { if (r.text) greeting.current = { text: r.text, audio: r.audio, lang }; }).catch(() => {});
  }, [code, lang]);
  const { phase, speaking, talk } = live;
  const status = speaking ? "Speaking… talk to interrupt" : phase === "hearing" ? "I hear you…" : phase === "listening" ? "Listening…" : phase === "processing" ? "One moment…" : "Tap the mic and say your order";
  return (
    <div className="stack tight" id="voiceOrder">
      {talk.map((t, i) => <div key={i} className={`bubble ${t.me ? "me" : ""}`}>{t.text}</div>)}
      <div className="row" style={{ justifyContent: "center" }}>
        <MicButton live className="md" {...live.mic} onStart={() => live.greet(greeting.current)} onError={onError} />
        <span className="small muted" aria-live="polite">{status}</span>
      </div>
    </div>
  );
}
