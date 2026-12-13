// Decides, from the loudness of each slice of microphone audio, when someone has started and finished speaking.
export const VAD = { minLevel: 0.012, overNoise: 2.5, calibrateMs: 200, maxNoise: 0.02, startMs: 120, endMs: 1300, giveUpMs: 8000, maxMs: 28000 };
export type Heard = "waiting" | "speaking" | "done" | "nothing";

export function endpointer(o = VAD) {
  let noise = o.maxNoise, loud = 0, quiet = 0, total = 0, started = false;
  return (level: number, ms: number): Heard => {
    total += ms;
    // the first moments set the shop's background level
    if (total <= o.calibrateMs) { noise = Math.min(noise, level); return "waiting"; }
    const voice = level > Math.max(o.minLevel, noise * o.overNoise);
    // then it follows: down at once, up over a second, and hardly at all while someone is talking
    noise = level < noise ? level : noise + (level - noise) * Math.min(1, ms / (voice ? 30000 : 1000));
    if (voice) { loud += ms; quiet = 0; if (loud >= o.startMs) started = true; }
    else { quiet += ms; if (!started) loud = 0; }
    if (started && (quiet >= o.endMs || total >= o.maxMs)) return "done";
    if (!started && total >= o.giveUpMs) return "nothing";
    return started ? "speaking" : "waiting";
  };
}
