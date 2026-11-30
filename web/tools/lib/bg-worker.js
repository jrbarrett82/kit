// Background remover worker: runs BRIA RMBG-1.4 with transformers.js, off the main thread.
// Messages in:  {type: 'load', device: 'webgpu'|'wasm'}
//               {type: 'run', id, rgba: Uint8ClampedArray (SIZE x SIZE x 4)}
// Messages out: {type: 'progress', file, loaded, total} · {type: 'ready', device}
//               {type: 'mask', id, mask: Uint8ClampedArray (SIZE x SIZE), ms} · {type: 'error', id?, message}
// The model and ORT binaries are served by Kit itself (web/models, web/vendor); nothing remote.
import { env, AutoModel, Tensor } from '/vendor/transformers.min.js';

const SIZE = 1024;
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = '/models/';
env.backends.onnx.wasm.wasmPaths = '/vendor/ort/';

let model = null, device = null;

async function load(want) {
  const tries = want === 'webgpu' ? ['webgpu', 'wasm'] : ['wasm'];
  let last;
  for (const d of tries) {
    try {
      model = await AutoModel.from_pretrained('briaai/RMBG-1.4', {
        config: { model_type: 'custom' },
        device: d,
        dtype: d === 'webgpu' ? 'fp16' : 'q8',
        progress_callback: p => { if (p.status === 'progress') postMessage({ type: 'progress', file: p.file, loaded: p.loaded, total: p.total }); },
      });
      device = d;
      return d;
    } catch (e) { last = e; model = null; }
  }
  throw last;
}

async function run(rgba) {
  const n = SIZE * SIZE, data = new Float32Array(3 * n);
  // preprocessor_config: rescale 1/255, mean 0.5, std 1.
  for (let i = 0; i < n; i++) {
    data[i] = rgba[i * 4] / 255 - 0.5;
    data[n + i] = rgba[i * 4 + 1] / 255 - 0.5;
    data[2 * n + i] = rgba[i * 4 + 2] / 255 - 0.5;
  }
  const out = await model({ input: new Tensor('float32', data, [1, 3, SIZE, SIZE]) });
  const o = out.output.data;
  // BRIA's own postprocess: min-max normalise to 0..1.
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) { const v = o[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  const k = hi > lo ? 255 / (hi - lo) : 0;
  const mask = new Uint8ClampedArray(n);
  for (let i = 0; i < n; i++) mask[i] = (o[i] - lo) * k;
  return mask;
}

self.onmessage = async ({ data: m }) => {
  try {
    if (m.type === 'load') {
      postMessage({ type: 'ready', device: model ? device : await load(m.device) });
    } else if (m.type === 'run') {
      const t = performance.now();
      const mask = await run(m.rgba);
      postMessage({ type: 'mask', id: m.id, mask, ms: Math.round(performance.now() - t) }, [mask.buffer]);
    }
  } catch (e) {
    postMessage({ type: 'error', id: m.id, message: e?.message || String(e) });
  }
};
