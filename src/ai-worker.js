// アニメの人物を切り出すAI(anime-seg)で、背景を消す。押されたときだけ取りに行き、2回目からは端末に残した物を使う。
import * as ort from 'onnxruntime-web/wasm';
// 計算を分担する補助は、束ねずに別のファイルのまま渡す。束ねると、補助がこのファイル自身を呼び直して止まる。
import helperUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

const MODEL = 'https://huggingface.co/skytnt/anime-seg/resolve/main/isnetis.onnx', SIZE = 1024;
let session;

async function model(tell) {
  const cache = await caches.open('tachie-kobo-model').catch(() => null), kept = await cache?.match(MODEL).catch(() => null);
  if (kept) return kept.arrayBuffer();
  const res = await fetch(MODEL);
  if (!res.ok) throw new Error(`AIのデータを取れませんでした（${res.status}）`);
  const all = Number(res.headers.get('content-length')) || 176069933, parts = [], reader = res.body.getReader(); let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; tell(`取り込み中 ${Math.min(99, Math.round(got / all * 100))}%`); }
  const blob = new Blob(parts);
  await cache?.put(MODEL, new Response(blob)).catch(() => {}); // 残せなくても、今回は使える
  return blob.arrayBuffer();
}

self.onmessage = async ({ data: { image } }) => {
  const tell = (note) => self.postMessage({ note });
  try {
    if (!session) {
      ort.env.wasm.wasmPaths = { mjs: new URL(helperUrl, self.location.href).href, wasm: new URL(wasmUrl, self.location.href).href };
      ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
      const bytes = await model(tell);
      tell('準備しています'); session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] });
    }
    tell('背景を消しています');
    const { data, w, h } = image, k = SIZE / Math.max(w, h), nw = Math.round(w * k), nh = Math.round(h * k), ox = (SIZE - nw) >> 1, oy = (SIZE - nh) >> 1;
    const from = new OffscreenCanvas(w, h); from.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
    const c = new OffscreenCanvas(SIZE, SIZE), g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#000'; g.fillRect(0, 0, SIZE, SIZE); g.imageSmoothingQuality = 'high'; g.drawImage(from, ox, oy, nw, nh);
    const px = g.getImageData(0, 0, SIZE, SIZE).data, n = SIZE * SIZE, input = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) for (let q = 0; q < 3; q++) input[q * n + i] = px[i * 4 + q] / 255;
    const out = await session.run({ [session.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) }), mask = out[session.outputNames[0]].data;
    const result = new Uint8ClampedArray(data);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { // 4点のあいだをならして、元の大きさに戻す
      const u = Math.min(SIZE - 1.001, Math.max(0, (x + .5) * k + ox - .5)), v = Math.min(SIZE - 1.001, Math.max(0, (y + .5) * k + oy - .5)), a = u | 0, b = v | 0, fx = u - a, fy = v - b, p = b * SIZE + a;
      const m = (mask[p] * (1 - fx) + mask[p + 1] * fx) * (1 - fy) + (mask[p + SIZE] * (1 - fx) + mask[p + SIZE + 1] * fx) * fy, i = (y * w + x) * 4 + 3;
      result[i] = Math.min(result[i], Math.max(0, Math.min(1, m)) * 255);
    }
    self.postMessage({ value: result }, [result.buffer]);
  } catch (e) { self.postMessage({ error: String(e?.message ?? e) }); }
};
