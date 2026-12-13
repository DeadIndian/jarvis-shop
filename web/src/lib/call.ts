import { MicVAD } from "@ricky0123/vad-web";
import { audioContext, isSpeaking, stopSpeaking, toWav, watchSpeaking } from "./audio";

// A live call: the microphone stays open from the first tap to the last, and Silero (a small speech model that runs on
// the device) cuts it into utterances. It hears the customer while the app is thinking and while it is talking.
export const CALL = {
  speech: 0.5, silence: 0.35,     // how sure the model must be that a 32 ms frame is / is no longer speech
  confirmMs: 200,                 // shorter than this is a clink, not speech
  pauseMs: 1000,                  // this much quiet ends the sentence
  preRollMs: 500,                 // kept from before speech was noticed, so the first word is whole
  // to interrupt a reply: speech loud enough to be near the mic, or louder sound that may be speech (the first syllable scores low)
  talkOver: 0.7, talkOverLevel: 0.04, talkOverMaybe: 0.3, talkOverLoud: 0.12, talkOverMs: 400,   // a cough or a neighbour must not stop it
  echoMs: 300,
};

// `over`: it may be the app's own voice leaking into the mic, so only a clear "yes", "no" or "wait" in it counts.
// `lost`: a reply was cut short by something that turned out not to be speech.
export type CallEvents = { hearing: (on: boolean) => void; utterance: (wav: string, over: boolean) => void; lost: () => void; level: (v: number) => void };

/** Opens the microphone. The returned function hangs up (anything already said is still delivered). */
export async function openCall(on: CallEvents): Promise<() => Promise<void>> {
  const ctx = audioContext(); await ctx.resume();
  let duringReply = false, over = 0, quietSince = 0, cut = false;
  let inSpeech = false, loud = false; // this sound was, at some moment, surely someone talking near the mic
  const unwatch = watchSpeaking((s) => { if (!s) quietSince = performance.now(); });
  // The detector remembers what it heard before, and over a long call that makes it score clear speech too low to notice.
  // So it starts afresh after every second of quiet.
  let calm = 0, forget = () => {};
  const vad = await MicVAD.new({
    audioContext: ctx, model: "v5", baseAssetPath: "/vad/", onnxWASMBasePath: "/vad/", startOnLoad: false,
    positiveSpeechThreshold: CALL.speech, negativeSpeechThreshold: CALL.silence,
    redemptionMs: CALL.pauseMs, preSpeechPadMs: CALL.preRollMs, minSpeechMs: CALL.confirmMs, submitUserSpeechOnPause: true,
    getStream: () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }),
    onFrameProcessed: (p, frame) => {
      let sum = 0; for (const x of frame) sum += x * x;
      const level = Math.sqrt(sum / frame.length), ms = frame.length / 16;
      on.level(level);
      calm = p.isSpeech < 0.1 && level < CALL.talkOverLevel ? calm + ms : 0; if (calm >= 1000) { calm = 0; forget(); }
      const near = (p.isSpeech > CALL.talkOver && level > CALL.talkOverLevel) || (p.isSpeech > CALL.talkOverMaybe && level > CALL.talkOverLoud);
      if (near) loud = true;
      // only while the model is inside an utterance, so that every cut is followed by one (or a misfire) to account for it
      if (!isSpeaking() || !inSpeech) { over = 0; return; }
      over = near ? over + ms : Math.max(0, over - ms);
      if (over >= CALL.talkOverMs) { over = 0; cut = true; stopSpeaking(); console.log(`interrupted: reply stopped after ${CALL.talkOverMs} ms of speech`); }
    },
    onSpeechStart: () => { inSpeech = true; loud = false; duringReply = isSpeaking(); on.hearing(true); },
    onVADMisfire: () => { inSpeech = false; on.hearing(false); if (cut) on.lost(); cut = false; },
    onSpeechEnd: (audio) => {
      inSpeech = false;
      on.hearing(false);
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
