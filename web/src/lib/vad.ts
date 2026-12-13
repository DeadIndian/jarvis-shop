// Decides, from the loudness of each slice of microphone audio, when someone has started and finished speaking.
export const VAD = { minLevel: 0.012, overNoise: 2.5, calibrateMs: 200, maxNoise: 0.02, startMs: 120, endMs: 1000, giveUpMs: 8000, maxMs: 28000 };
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

// Talking over a reply. The phone removes most of its own voice from the mic (echo cancellation), so only something
// clearly louder than what is left, and lasting, counts as the customer cutting in.
export const BARGE = { level: 0.045, ms: 250 };
export function bargeDetector(o = BARGE) {
  let loud = 0;
  return (level: number, ms: number): boolean => { loud = level > o.level ? loud + ms : Math.max(0, loud - ms); return loud >= o.ms; };
}

// Who is talking to the device: someone beside it is much louder than the room behind them. The room's level is followed
// from everything that does not pass, so neighbours talking raise the bar a little and are never taken for the customer.
export const GATE = { floor: 0.015, overRoom: 3, maxRoom: 0.02, window: 512 };
export function roomGate(o = GATE) {
  let room = 0.004;
  const needed = () => Math.max(o.floor, room * o.overRoom);
  return {
    needed,
    hear(level: number, ms: number) { if (level < needed()) room = Math.min(o.maxRoom, level < room ? level : room + (level - room) * Math.min(1, ms / 4000)); },
  };
}
/** How loud the louder parts of an utterance are: the mean of its top fifth, so that pauses do not count against it. */
export function loudness(pcm: ArrayLike<number>, window = GATE.window): number {
  const levels: number[] = [];
  for (let i = 0; i + window <= pcm.length; i += window) { let sum = 0; for (let j = i; j < i + window; j++) sum += pcm[j] * pcm[j]; levels.push(Math.sqrt(sum / window)); }
  const top = levels.sort((a, b) => b - a).slice(0, Math.max(1, Math.ceil(levels.length / 5)));
  return top.length ? top.reduce((s, x) => s + x, 0) / top.length : 0;
}
