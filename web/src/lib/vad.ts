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

// The same in a live call, where the speech model also says how sure it is. Stopping a reply loses what the customer was
// being told, so a clink, a cough or a clatter must not do it: only clear speech, or a very loud voice, that keeps going.
export const TALK_OVER = { speech: 0.7, level: 0.04, maybe: 0.3, loud: 0.1, ms: 400 };
export function talkOverDetector(o = TALK_OVER) {
  let over = 0;
  return (speech: number, level: number, ms: number): boolean => {
    const clear = (speech > o.speech && level > o.level) || (speech > o.maybe && level > o.loud);
    over = clear ? over + ms : Math.max(0, over - ms);
    if (over < o.ms) return false;
    over = 0; return true;
  };
}
