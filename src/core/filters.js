// 画素の並びを直接あつかう、小さなフィルター集。どれも幅w・高さhの1枚を受け取り、新しい配列を返す。
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** 透明な所へ、となりの色を広げる。ふちで透明部分の黒がにじむのを防ぐ。 */
export function bleed(rgba, w, h, steps = 8) {
  const out = new Uint8ClampedArray(rgba);
  let known = new Uint8Array(w * h);
  for (let i = 0; i < known.length; i++) known[i] = rgba[i * 4 + 3] > 127 ? 1 : 0;
  // 半透明のふちも、不透明なとなりの色で置き換える
  const waiting = new Uint8Array(known.length); // 0: まだ 1: 次に見る
  const around = (list, i) => {
    const x = i % w;
    for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < known.length && !known[j] && !waiting[j]) { waiting[j] = 1; list.push(j); }
  };
  let edge = [];
  for (let i = 0; i < known.length; i++) if (known[i]) { const x = i % w; if ((x && !known[i - 1]) || (x < w - 1 && !known[i + 1]) || (i >= w && !known[i - w]) || (i < known.length - w && !known[i + w])) around(edge, i); }
  for (let s = 0; s < steps && edge.length; s++) {
    const found = [];
    for (const i of edge) {
      const x = i % w, y = (i / w) | 0;
      let r = 0, g = 0, b = 0, n = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const j = yy * w + xx;
        if (known[j]) { r += out[j * 4]; g += out[j * 4 + 1]; b += out[j * 4 + 2]; n++; }
      }
      if (n) { out[i * 4] = r / n; out[i * 4 + 1] = g / n; out[i * 4 + 2] = b / n; found.push(i); }
    }
    for (const i of found) known[i] = 1;
    edge = [];
    for (const i of found) around(edge, i);
  }
  return out;
}

/** 四角く切り抜く。boxは[左, 上, 右, 下]。 */
export function crop(rgba, w, h, box) {
  const x0 = clamp(Math.round(box[0]), 0, w - 1), y0 = clamp(Math.round(box[1]), 0, h - 1);
  const x1 = clamp(Math.round(box[2]), x0 + 1, w), y1 = clamp(Math.round(box[3]), y0 + 1, h);
  const nw = x1 - x0, nh = y1 - y0, data = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < nh; y++) data.set(rgba.subarray(((y + y0) * w + x0) * 4, ((y + y0) * w + x1) * 4), y * nw * 4);
  return { data, w: nw, h: nh };
}

function lanczosTable(from, to) {
  const ratio = from / to, size = Math.max(1, ratio), sup = 3 * size, table = [];
  const sinc = (x) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));
  for (let i = 0; i < to; i++) {
    const mid = (i + .5) * ratio, a = Math.max(0, Math.ceil(mid - sup - .5)), b = Math.min(from - 1, Math.floor(mid + sup - .5));
    const ws = []; let sum = 0;
    for (let j = a; j <= b; j++) { const t = (j + .5 - mid) / size, v = Math.abs(t) < 3 ? sinc(t) * sinc(t / 3) : 0; ws.push(v); sum += v; }
    table.push([a, Float32Array.from(ws, (v) => v / sum)]);
  }
  return table;
}

/** Lanczosで大きさを変える。色は先にbleedしておく。 */
export function resize(rgba, w, h, nw, nh) {
  if (nw === w && nh === h) return new Uint8ClampedArray(rgba);
  const tx = lanczosTable(w, nw), ty = lanczosTable(h, nh), mid = new Float32Array(nw * h * 4), out = new Uint8ClampedArray(nw * nh * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < nw; x++) {
    const [a, ws] = tx[x], o = (y * nw + x) * 4;
    let r = 0, g = 0, b = 0, al = 0;
    for (let k = 0, p = (y * w + a) * 4; k < ws.length; k++, p += 4) { const v = ws[k]; r += rgba[p] * v; g += rgba[p + 1] * v; b += rgba[p + 2] * v; al += rgba[p + 3] * v; }
    mid[o] = r; mid[o + 1] = g; mid[o + 2] = b; mid[o + 3] = al;
  }
  for (let y = 0; y < nh; y++) {
    const [a, ws] = ty[y];
    for (let x = 0; x < nw; x++) {
      const o = (y * nw + x) * 4; let r = 0, g = 0, b = 0, al = 0;
      for (let k = 0, p = (a * nw + x) * 4; k < ws.length; k++, p += nw * 4) { const v = ws[k]; r += mid[p] * v; g += mid[p + 1] * v; b += mid[p + 2] * v; al += mid[p + 3] * v; }
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = al;
    }
  }
  return out;
}

/** 3×3の中央の値。細かなノイズを消し、境目はぼかさない。透明な所は飛ばす。 */
export function median3(rgba, w, h) {
  const out = new Uint8ClampedArray(rgba), v = new Uint8Array(9);
  for (let y = 0; y < h; y++) {
    const rows = [Math.max(0, y - 1) * w, y * w, Math.min(h - 1, y + 1) * w];
    for (let x = 0; x < w; x++) {
      if (rgba[(y * w + x) * 4 + 3] <= 128) continue;
      const cols = [Math.max(0, x - 1), x, Math.min(w - 1, x + 1)];
      for (let c = 0; c < 3; c++) {
        let n = 0;
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
          const q = rgba[(rows[i] + cols[j]) * 4 + c]; let k = n++;
          while (k > 0 && v[k - 1] > q) { v[k] = v[k - 1]; k--; }
          v[k] = q;
        }
        out[(y * w + x) * 4 + c] = v[4];
      }
    }
  }
  return out;
}

/** 5×5でいちばん多い番号にそろえる。maskが0の所は飛ばす。 */
export function mode5(idx, w, h, mask = null) {
  const out = new Uint8Array(idx), count = new Uint8Array(256);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (mask && !mask[y * w + x]) continue;
    const y0 = Math.max(0, y - 2), y1 = Math.min(h - 1, y + 2), x0 = Math.max(0, x - 2), x1 = Math.min(w - 1, x + 2);
    let best = idx[y * w + x], most = 2;
    for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) { const k = idx[yy * w + xx]; if (++count[k] > most) { most = count[k]; best = k; } }
    for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) count[idx[yy * w + xx]] = 0;
    out[y * w + x] = best;
  }
  return out;
}

/** まわりの最大(sign=1)か最小(sign=-1)。rは半径。 */
export function extreme(src, w, h, r, sign = 1) {
  const pass = (a, len, lines, step, jump) => {
    const o = new a.constructor(a.length);
    for (let l = 0; l < lines; l++) for (let i = 0; i < len; i++) {
      let m = a[l * jump + i * step];
      for (let k = Math.max(0, i - r); k <= Math.min(len - 1, i + r); k++) { const q = a[l * jump + k * step]; if (sign > 0 ? q > m : q < m) m = q; }
      o[l * jump + i * step] = m;
    }
    return o;
  };
  return pass(pass(src, w, h, 1, w), h, w, w, 1);
}

/** 0と1の形を、四方へrだけ太らせる。太さによらず同じ速さ。 */
export function grow(mask, w, h, r) {
  const pass = (a, len, lines, step, jump) => {
    const o = new Uint8Array(a.length);
    for (let l = 0; l < lines; l++) {
      for (let i = 0, last = -Infinity; i < len; i++) { const p = l * jump + i * step; if (a[p]) last = i; if (i - last <= r) o[p] = 1; }
      for (let i = len - 1, last = Infinity; i >= 0; i--) { const p = l * jump + i * step; if (a[p]) last = i; if (last - i <= r) o[p] = 1; }
    }
    return o;
  };
  return pass(pass(mask, w, h, 1, w), h, w, w, 1);
}

/** ガウスぼかし。1枚の値だけを扱う。 */
export function blur(src, w, h, sigma) {
  const r = Math.ceil(sigma * 2.6), k = []; let sum = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-i * i / (2 * sigma * sigma)); k.push(v); sum += v; }
  const pass = (a, len, lines, step, jump) => {
    const o = new Float32Array(a.length);
    for (let l = 0; l < lines; l++) for (let i = 0; i < len; i++) {
      let t = 0;
      for (let j = -r; j <= r; j++) t += a[l * jump + clamp(i + j, 0, len - 1) * step] * k[j + r];
      o[l * jump + i * step] = t / sum;
    }
    return o;
  };
  return pass(pass(src, w, h, 1, w), h, w, w, 1);
}

/** 毎回同じになる、紙の目のようなざらつき(平均0・散らばり1)。 */
export function grain(w, h, seed = 2) {
  let s = seed >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const n = new Float32Array(w * h);
  for (let i = 0; i < n.length; i++) n[i] = Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
  const f = blur(n, w, h, 1); let m = 0, v = 0;
  for (const q of f) m += q;
  m /= f.length;
  for (const q of f) v += (q - m) ** 2;
  const sd = Math.sqrt(v / f.length) || 1;
  for (let i = 0; i < f.length; i++) f[i] = (f[i] - m) / sd;
  return f;
}
