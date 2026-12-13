import { MicVAD } from "@ricky0123/vad-web";
import { audioContext, isSpeaking, stopSpeaking, toWav, watchSpeaking } from "./audio";
import { loudness, roomGate } from "./vad";

// A live call: the microphone stays open from the first tap to the last, and Silero (a small speech model that runs on
// the device) cuts it into utterances. It hears the customer while the app is thinking and while it is talking.
export const CALL = {
  speech: 0.5, silence: 0.35,     // how sure the model must be that a 32 ms frame is / is no longer speech
  confirmMs: 200,                 // shorter than this is a clink, not speech
  pauseMs: 1000,                  // this much quiet ends the sentence
  preRollMs: 500,                 // kept from before speech was noticed, so the first word is whole
  talkOver: 0.7, talkOverMs: 400,   // to interrupt a reply: clear speech near the device, long enough that a cough does not stop it
  echoMs: 300,
};

// `over`: it may be the app's own voice leaking into the mic, so only a clear "yes", "no" or "wait" in it counts.
// `lost`: a reply was cut short by something that turned out not to be speech.
export type CallEvents = { faint: () => void; hearing: (on: boolean) => void; utterance: (wav: string, over: boolean) => void; lost: () => void; level: (v: number) => void };

/** Opens the microphone. The returned function hangs up (anything already said is still delivered). */
export async function openCall(on: CallEvents): Promise<() => Promise<void>> {
  const ctx = audioContext(); await ctx.resume();
  let duringReply = false, over = 0, quietSince = 0, cut = false;
  let inSpeech = false, loud = false; // this sound was, at some moment, surely someone talking near the mic
  let told = false;                  // told: the screen has been told that the customer is talking
  const gate = roomGate();
  const unwatch = watchSpeaking((s) => { if (!s) quietSince = performance.now(); });
  // The detector remembers what it heard before, and over a long call that makes it score clear speech too low to notice.
  // So it starts afresh after every second of quiet.
  let calm = 0, forget = () => {};
  const vad = await MicVAD.new({
    audioContext: ctx, model: "v5", baseAssetPath: "/vad/", onnxWASMBasePath: "/vad/", startOnLoad: false,
    positiveSpeechThreshold: CALL.speech, negativeSpeechThreshold: CALL.silence,
    redemptionMs: CALL.pauseMs, preSpeechPadMs: CALL.preRollMs, minSpeechMs: CALL.confirmMs, submitUserSpeechOnPause: true,
    getStream: () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false } }),   // gain control would turn the neighbours up
    onFrameProcessed: (p, frame) => {
      let sum = 0; for (const x of frame) sum += x * x;
      const level = Math.sqrt(sum / frame.length), ms = frame.length / 16;
      on.level(level);
      if (!isSpeaking()) gate.hear(level, ms);
      const close = level > gate.needed();
      if (inSpeech && !told && close && p.isSpeech > CALL.speech) { told = true; on.hearing(true); }
      calm = p.isSpeech < 0.1 && !close ? calm + ms : 0; if (calm >= 1000) { calm = 0; forget(); }
      const near = p.isSpeech > CALL.talkOver && close;
      if (near) loud = true;
      // only while the model is inside an utterance, so that every cut is followed by one (or a misfire) to account for it
      if (!isSpeaking() || !inSpeech) { over = 0; return; }
      over = near ? over + ms : Math.max(0, over - ms);
      if (over >= CALL.talkOverMs) { over = 0; cut = true; stopSpeaking(); console.log(`interrupted: reply stopped after ${CALL.talkOverMs} ms of speech`); }
    },
    onSpeechStart: () => { inSpeech = true; loud = false; told = false; duringReply = isSpeaking(); },
    onVADMisfire: () => { inSpeech = false; if (told) on.hearing(false); if (cut) on.lost(); cut = false; },
    onSpeechEnd: (audio) => {
      inSpeech = false; if (told) on.hearing(false);
      // Too quiet to be meant for this device: a neighbour, or the room. It is never sent.
      const level = loudness(audio), needed = gate.needed();
      if (level < needed) { console.log(`ignored faint speech: ${level.toFixed(3)} < ${needed.toFixed(3)}`); if (cut) on.lost(); cut = false; on.faint(); return; }
      // Sound that began while the app was talking and died with it is usually the app's own voice leaking into the mic.
      // Below the level of talking over it, it certainly is.
      const echo = duringReply && (isSpeaking() || performance.now() - quietSince < CALL.pauseMs + CALL.echoMs);
      // They talked long and clearly enough to stop the reply: that is them, and whatever they said counts.
      const took = cut; cut = false;
      if (echo && !loud && !took) return;
      on.utterance(toWav(audio, 16000), echo && !took);
    },
  });
  forget = () => (vad as unknown as { frameProcessor?: { modelResetFunc?: () => void } }).frameProcessor?.modelResetFunc?.();
  await vad.start();
  return async () => { try { await vad.pause(); await vad.destroy(); } finally { unwatch(); } };
}

/** Fetch the detector's files before the first tap, so that the call starts at once. */
export const preloadCall = () => ["silero_vad_v5.onnx", "ort-wasm-simd-threaded.wasm"].forEach((f) => fetch("/vad/" + f).catch(() => {}));
