import { MicVAD } from "@ricky0123/vad-web";
import { audioContext, isSpeaking, stopSpeaking, toWav, watchSpeaking } from "./audio";

// A live call: the microphone stays open from the first tap to the last, and Silero (a small speech model that runs on
// the device) cuts it into utterances. It hears the customer while the app is thinking and while it is talking.
export const CALL = {
  speech: 0.5, silence: 0.35,     // how sure the model must be that a 32 ms frame is / is no longer speech
  confirmMs: 200,                 // shorter than this is a clink, not speech
  pauseMs: 700,                   // this much quiet ends the sentence
  preRollMs: 500,                 // kept from before speech was noticed, so the first word is whole
  talkOver: 0.8, talkOverLevel: 0.03, talkOverMs: 200,   // to interrupt a reply: surely speech, loud enough, long enough
  echoMs: 300,
};

export type CallEvents = { hearing: (on: boolean) => void; utterance: (wav: string) => void; level: (v: number) => void };

/** Opens the microphone. The returned function hangs up (anything already said is still delivered). */
export async function openCall(on: CallEvents): Promise<() => Promise<void>> {
  const ctx = audioContext(); await ctx.resume();
  let duringReply = false, over = 0, quietSince = 0;
  const unwatch = watchSpeaking((s) => { if (!s) quietSince = performance.now(); });
  const vad = await MicVAD.new({
    audioContext: ctx, model: "v5", baseAssetPath: "/vad/", onnxWASMBasePath: "/vad/", startOnLoad: false,
    positiveSpeechThreshold: CALL.speech, negativeSpeechThreshold: CALL.silence,
    redemptionMs: CALL.pauseMs, preSpeechPadMs: CALL.preRollMs, minSpeechMs: CALL.confirmMs, submitUserSpeechOnPause: true,
    getStream: () => navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } }),
    onFrameProcessed: (p, frame) => {
      let sum = 0; for (const x of frame) sum += x * x;
      const level = Math.sqrt(sum / frame.length), ms = frame.length / 16;
      on.level(level);
      if (!isSpeaking()) { over = 0; return; }
      over = p.isSpeech > CALL.talkOver && level > CALL.talkOverLevel ? over + ms : Math.max(0, over - ms);
      if (over >= CALL.talkOverMs) { over = 0; stopSpeaking(); console.log(`interrupted: reply stopped after ${CALL.talkOverMs} ms of speech`); }
    },
    onSpeechStart: () => { duringReply = isSpeaking(); on.hearing(true); },
    onVADMisfire: () => on.hearing(false),
    onSpeechEnd: (audio) => {
      on.hearing(false);
      // Sound that began while the app was talking and died with it is the app's own voice leaking into the mic.
      if (duringReply && (isSpeaking() || performance.now() - quietSince < CALL.pauseMs + CALL.echoMs)) return;
      on.utterance(toWav(audio, 16000));
    },
  });
  await vad.start();
  return async () => { try { await vad.pause(); await vad.destroy(); } finally { unwatch(); } };
}

/** Fetch the detector's files before the first tap, so that the call starts at once. */
export const preloadCall = () => ["silero_vad_v5.onnx", "ort-wasm-simd-threaded.wasm"].forEach((f) => fetch("/vad/" + f).catch(() => {}));
