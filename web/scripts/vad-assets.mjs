// Copies the speech detector's runtime files into public/vad, so the app serves them itself (no CDN at the counter).
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("..", import.meta.url)), out = root + "public/vad/";
mkdirSync(out, { recursive: true });
for (const f of ["@ricky0123/vad-web/dist/silero_vad_v5.onnx", "@ricky0123/vad-web/dist/vad.worklet.bundle.min.js",
  "onnxruntime-web/dist/ort-wasm-simd-threaded.mjs", "onnxruntime-web/dist/ort-wasm-simd-threaded.wasm"]) copyFileSync(root + "node_modules/" + f, out + f.split("/").pop());
