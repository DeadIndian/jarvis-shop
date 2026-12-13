import { MicVAD } from "@ricky0123/vad-web";
import { audioContext, isSpeaking, toWav, watchSpeaking } from "./audio";
import { loudness, roomGate } from "./vad";

// A live call: the microphone stays open from the first tap to the last, and Silero (a small speech model that runs on
// the device) cuts it into utterances. It takes turns: while the app is thinking or talking, the microphone is muted, so
// that a busy room cannot interrupt it or pile up requests. A tap on the mic skips a reply.
export const CALL = {
  speech: 0.5, silence: 0.35,     // how sure the model must be that a 32 ms frame is / is no longer speech
  confirmMs: 200,                 // shorter than this is a clink, not speech
  pauseMs: 1000,                  // this much quiet ends the sentence
  preRollMs: 500,                 // kept from before speech was noticed, so the first word is whole
  echoMs: 300,                    // stay muted this long after a reply, while the room still rings with it
};

export type CallEvents = { faint: () => void; hearing: (on: boolean) => void; utterance: (wav: string) => void; level: (v: number) => void };

/** Opens the microphone. `busy` says that a request is on its way. The returned function hangs up (anything already said is still delivered). */
export async function openCall(on: CallEvents, busy: () => boolean): Promise<() => Promise<void>> {
  const ctx = audioContext(); await ctx.resume();
  const gate = roomGate();
  let mic: MediaStream | undefined, deaf = false, until = 0;
  let inSpeech = false, told = false, spoiled = false;   // told: the screen knows the customer is talking. spoiled: we muted in the middle of it
  // muted, the detector hears silence, so whatever it was in the middle of simply ends
  const listen = () => {
    const now = performance.now(); if (isSpeaking() || busy()) until = now + (isSpeaking() ? CALL.echoMs : 0);
    const mute = isSpeaking() || busy() || now < until;
    if (mute === deaf) return;
    deaf = mute; if (mute && inSpeech) spoiled = true;
    mic?.getAudioTracks().forEach((t) => { t.enabled = !mute; });
  };
  const unwatch = watchSpeaking(() => { if (!isSpeaking()) until = performance.now() + CALL.echoMs; listen(); });
  const timer = window.setInterval(listen, 50);
  // The detector remembers what it heard before, and over a long call that makes it score clear speech too low to notice.
  // So it starts afresh after every second of quiet.
  let calm = 0, forget = () => {};
  const vad = await MicVAD.new({
    audioContext: ctx, model: "v5", baseAssetPath: "/vad/", onnxWASMBasePath: "/vad/", startOnLoad: false,
    positiveSpeechThreshold: CALL.speech, negativeSpeechThreshold: CALL.silence,
    redemptionMs: CALL.pauseMs, preSpeechPadMs: CALL.preRollMs, minSpeechMs: CALL.confirmMs, submitUserSpeechOnPause: true,
    getStream: async () => (mic = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: false } })),   // gain control would turn the neighbours up
    onFrameProcessed: (p, frame) => {
      let sum = 0; for (const x of frame) sum += x * x;
      const level = Math.sqrt(sum / frame.length), ms = frame.length / 16;
      on.level(level);
      if (deaf) return;
      gate.hear(level, ms);
      const close = level > gate.needed();
      if (inSpeech && !told && close && p.isSpeech > CALL.speech) { told = true; on.hearing(true); }
      calm = p.isSpeech < 0.1 && !close ? calm + ms : 0; if (calm >= 1000) { calm = 0; forget(); }
    },
    onSpeechStart: () => { inSpeech = true; told = false; spoiled = deaf; },
    onVADMisfire: () => { inSpeech = false; if (told) on.hearing(false); },
    onSpeechEnd: (audio) => {
      inSpeech = false; if (told) on.hearing(false);
      if (spoiled) return;
      // Too quiet to be meant for this device: a neighbour, or the room. It is never sent.
      const level = loudness(audio), needed = gate.needed();
      if (level < needed) { console.log(`ignored faint speech: ${level.toFixed(3)} < ${needed.toFixed(3)}`); on.faint(); return; }
      on.utterance(toWav(audio, 16000));
    },
  });
  forget = () => (vad as unknown as { frameProcessor?: { modelResetFunc?: () => void } }).frameProcessor?.modelResetFunc?.();
  await vad.start();
  listen();
  return async () => { clearInterval(timer); try { await vad.pause(); await vad.destroy(); } finally { unwatch(); } };
}

/** Fetch the detector's files before the first tap, so that the call starts at once. */
export const preloadCall = () => ["silero_vad_v5.onnx", "ort-wasm-simd-threaded.wasm"].forEach((f) => fetch("/vad/" + f).catch(() => {}));
