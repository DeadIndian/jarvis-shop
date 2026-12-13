import { post } from "./api";
import { bargeDetector, endpointer, type Heard } from "./vad";

// one audio context for the page: phones only allow it to start from a tap, and a call records many times after that tap
let shared: AudioContext | undefined;

// Mic -> 16 kHz mono WAV (works with Sarvam STT), returned as base64. Stops by itself once the speaker goes quiet;
// `stopSignal` stops it sooner. Returns null when nobody spoke.
// It may be opened while a reply is playing: talking over the reply cuts it off.
export async function recordWav(stopSignal: Promise<void>, onLevel?: (level: number) => void): Promise<string | null> {
  shared ||= new AudioContext();
  const ctx = shared; await ctx.resume();
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false } });
  let src: MediaStreamAudioSourceNode | undefined, proc: ScriptProcessorNode | undefined;
  let chunks: Float32Array[] = [], listen = endpointer(), over = bargeDetector(), during = isSpeaking();
  const rate = ctx.sampleRate;
  let heard: Heard = "waiting";
  try {
    src = ctx.createMediaStreamSource(stream);
    proc = ctx.createScriptProcessor(2048, 1, 1);
    let quietNow: () => void = () => {};
    const finished = new Promise<void>((r) => (quietNow = r));
    proc.onaudioprocess = (e) => {
      const data = new Float32Array(e.inputBuffer.getChannelData(0)); chunks.push(data);
      let sum = 0; for (const x of data) sum += x * x;
      const level = Math.sqrt(sum / data.length), ms = (data.length / rate) * 1000;
      onLevel?.(level);
      if (during) {
        // while the reply plays keep only the last moment, so that the first word of an interruption is not lost
        chunks = chunks.slice(-Math.ceil(600 / ms));
        if (isSpeaking() && !over(level, ms)) return;
        // Either way, listen afresh. After an interruption they must still be talking once the reply has stopped,
        // so that the app's own voice, leaking into the mic, is never sent as an order.
        if (isSpeaking()) stopSpeaking(); else chunks = chunks.slice(-Math.ceil(300 / ms));
        during = false; listen = endpointer(); return;
      }
      heard = listen(level, ms);
      if (heard === "done" || heard === "nothing") quietNow();
    };
    src.connect(proc); proc.connect(ctx.destination);
    await Promise.race([stopSignal, finished]);
  } finally {
    if (proc) proc.onaudioprocess = null;
    proc?.disconnect(); src?.disconnect(); stream.getTracks().forEach((t) => t.stop());
  }
  if ((heard as Heard) === "waiting" || (heard as Heard) === "nothing") return null;
  const len = chunks.reduce((s, c) => s + c.length, 0), pcm = new Float32Array(len); let o = 0;
  for (const c of chunks) { pcm.set(c, o); o += c.length; }
  return len * 16000 / rate < 3200 ? null : toWav(pcm, rate);
}

export const audioContext = () => (shared ||= new AudioContext());

/** 16 kHz mono WAV as base64, at most the last 28 seconds (the speech service takes 30). */
export function toWav(pcm: Float32Array, rate: number): string {
  const ratio = rate / 16000, n = Math.floor(pcm.length / ratio), skip = Math.max(0, n - 28 * 16000), out = new Int16Array(n - skip);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(-1, Math.min(1, pcm[Math.floor((i + skip) * ratio)])) * 0x7fff;
  const buf = new ArrayBuffer(44 + out.length * 2), v = new DataView(buf);
  const w = (p: number, s: string) => [...s].forEach((c, i) => v.setUint8(p + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + out.length * 2, true); w(8, "WAVEfmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, out.length * 2, true); new Int16Array(buf, 44).set(out);
  let bin = ""; const bytes = new Uint8Array(buf); for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

// What is being spoken right now, so that talking or tapping can cut it short.
let hush: (() => void) | null = null;
const watchers = new Set<(on: boolean) => void>();
const setHush = (h: (() => void) | null) => { hush = h; watchers.forEach((w) => w(h !== null)); };
export const watchSpeaking = (w: (on: boolean) => void) => { watchers.add(w); return () => { watchers.delete(w); }; };
export const stopSpeaking = () => hush?.();
export const isSpeaking = () => hush !== null;

let left: () => number = () => 0;
/** Seconds of the reply still to come (unknown = Infinity). */
export const speechLeft = () => (hush ? left() : 0);

// `url` is a reply still being generated: it starts playing as soon as its first part arrives.
// Resolves true when it was said to the end, false when it was cut short.
export function say(b64: string | null | undefined, text: string, lang?: string, url?: string): Promise<boolean> {
  hush?.();
  return new Promise<boolean>((resolve) => {
    let stop = () => {}, over = false;
    const finish = (whole: boolean) => { if (over) return; over = true; clearTimeout(limit); if (hush === cut) setHush(null); resolve(whole); };
    const done = () => finish(true);
    const cut = () => { finish(false); stop(); };      // over first: nothing that still arrives may start another voice
    const limit = setTimeout(() => { finish(true); stop(); }, 60000);   // never wait for ever on a browser that reports no end
    left = () => Infinity;
    const byDevice = () => {
      if (over) return;
      if (!("speechSynthesis" in window) || !text) return done();
      const u = new SpeechSynthesisUtterance(text); u.lang = lang || "en-IN"; u.onend = u.onerror = done; stop = () => speechSynthesis.cancel(); speechSynthesis.speak(u);
    };
    setHush(cut);
    if (!url && !b64) return byDevice();
    const a = new Audio(url || "data:audio/wav;base64," + b64);
    stop = () => { a.pause(); a.removeAttribute("src"); a.load(); }; a.onended = done;   // without a source the download ends too, so late chunks go nowhere
    left = () => (Number.isFinite(a.duration) ? a.duration - a.currentTime : Infinity);
    let failed = false; const fail = () => { if (!failed) { failed = true; url ? byDevice() : done(); } };
    a.onerror = fail; a.play().catch(fail);
  });
}
export async function speakText(text: string, lang?: string) {
  try { const r = await post("/api/tts", { text, lang }); say(r.audio, text, lang); } catch { say(null, text, lang); }
}
export function beep() {
  try { const a = new AudioContext(), o = a.createOscillator(), g = a.createGain(); o.connect(g); g.connect(a.destination); o.frequency.value = 880; g.gain.value = 0.2; o.start(); o.stop(a.currentTime + 0.25); } catch { /* audio blocked */ }
}
