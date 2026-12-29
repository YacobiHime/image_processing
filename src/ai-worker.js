// AIを使う2つの処理。押されたときだけ動く。
// 背景を消す: anime-seg。初めてのときに配布元から取りに行き、2回目からは端末に残した物を使う。
// きれいに拡大する: realesr-animevideov3。この道具に入っている。
import { bleed, resize } from './core/filters.js';
import largeUrl from './models/realesr-animevideov3-x4.onnx?url';
import * as ort from 'onnxruntime-web/wasm';
// 計算を分担する補助は、束ねずに別のファイルのまま渡す。束ねると、補助がこのファイル自身を呼び直して止まる。
import helperUrl from 'onnxruntime-web/ort-wasm-simd-threaded.mjs?url';
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';

const MODEL = 'https://huggingface.co/skytnt/anime-seg/resolve/main/isnetis.onnx', SIZE = 1024;
const kept = {};

async function open(name, bytes, tell) {
  if (kept[name]) return kept[name];
  ort.env.wasm.wasmPaths = { mjs: new URL(helperUrl, self.location.href).href, wasm: new URL(wasmUrl, self.location.href).href };
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;
  const data = await bytes(); tell('準備しています');
  return (kept[name] = await ort.InferenceSession.create(data, { executionProviders: ['wasm'] }));
}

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

async function cutOut(image, tell) {
  const session = await open('cut', () => model(tell), tell);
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
  return { data: result, w, h };
}

/** 小さな四角に分けて拡大し、つなぐ。四角の端は乱れるので、まわりを広めに読んで捨てる。 */
async function enlarge(image, times, tell) {
  const session = await open('large', async () => { const r = await fetch(new URL(largeUrl, self.location.href)); if (!r.ok) throw new Error(`拡大のデータを読めませんでした（${r.status}）`); return r.arrayBuffer(); }, tell);
  const { w, h } = image, TILE = 160, EDGE = 10, src = bleed(image.data, w, h, 12), W = w * times, H = h * times, out = resize(src, w, h, W, H), jobs = [], shrink = 4 / times;
  for (let i = 0; i < w * h; i++) if (!image.data[i * 4 + 3] && !(src[i * 4] + src[i * 4 + 1] + src[i * 4 + 2])) src[i * 4] = src[i * 4 + 1] = src[i * 4 + 2] = 255;
  for (let y = 0; y < h; y += TILE) for (let x = 0; x < w; x += TILE) { let seen = false; for (let j = y; j < Math.min(h, y + TILE) && !seen; j++) for (let i = x; i < Math.min(w, x + TILE); i++) if (image.data[(j * w + i) * 4 + 3]) { seen = true; break; } if (seen) jobs.push([x, y]); }
  for (const [no, [x, y]] of jobs.entries()) {
    tell(`拡大しています ${Math.round(no / jobs.length * 100)}%`);
    const x0 = Math.max(0, x - EDGE), y0 = Math.max(0, y - EDGE), x1 = Math.min(w, x + TILE + EDGE), y1 = Math.min(h, y + TILE + EDGE), tw = x1 - x0, th = y1 - y0, n = tw * th, input = new Float32Array(n * 3);
    for (let j = 0; j < th; j++) for (let i = 0; i < tw; i++) for (let k = 0; k < 3; k++) input[k * n + j * tw + i] = src[((y0 + j) * w + x0 + i) * 4 + k] / 255;
    const r = (await session.run({ image: new ort.Tensor('float32', input, [1, 3, th, tw]) })).large, big = r.data, bw = tw * 4, bn = bw * th * 4;
    for (let Y = y * times; Y < Math.min(H, (y + TILE) * times); Y++) for (let X = x * times; X < Math.min(W, (x + TILE) * times); X++) {
      const u = (X - x0 * times) * shrink, v = (Y - y0 * times) * shrink, p = (Y * W + X) * 4;
      for (let k = 0; k < 3; k++) { let s = 0; for (let j = 0; j < shrink; j++) for (let i = 0; i < shrink; i++) s += big[k * bn + (v + j) * bw + u + i]; out[p + k] = Math.max(0, Math.min(1, s / shrink / shrink)) * 255; }
    }
  }
  return { data: out, w: W, h: H };
}

self.onmessage = async ({ data: { task, image, times } }) => {
  const tell = (note) => self.postMessage({ note });
  try { const value = task === 'large' ? await enlarge(image, times, tell) : await cutOut(image, tell); self.postMessage({ value }, [value.data.buffer]); } catch (e) { self.postMessage({ error: String(e?.message ?? e) }); }
};
