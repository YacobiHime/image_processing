// いろいろ加工で使い回す、小さな道具。絵は { data(RGBA), w, h }。
import { blur } from '../filters.js';

export const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
export const LIMIT = 40_000_000;

export function blank(w, h) {
  w = Math.max(1, Math.round(w)); h = Math.max(1, Math.round(h));
  if (w * h > LIMIT) throw new Error(`大きくなりすぎます（${w}×${h}）。大きさか並べる数を減らしてください。`);
  return { data: new Uint8ClampedArray(w * h * 4), w, h };
}
export const copy = (im) => ({ data: new Uint8ClampedArray(im.data), w: im.w, h: im.h });

/** 明るさ(0〜1)。透明な所はbackの明るさとして重ねる。 */
export function lumOf({ data, w, h }, back = 1) {
  const l = new Float32Array(w * h);
  for (let i = 0, p = 0; i < l.length; i++, p += 4) { const a = data[p + 3] / 255; l[i] = (data[p] * .299 + data[p + 1] * .587 + data[p + 2] * .114) / 255 * a + back * (1 - a); }
  return l;
}
export function alphaOf({ data, w, h }) { const a = new Float32Array(w * h); for (let i = 0; i < a.length; i++) a[i] = data[i * 4 + 3] / 255; return a; }
export const blurred = (f, w, h, sigma) => (sigma < .3 ? f : blur(f, w, h, sigma));

/** 絵を、まわりに余白を足した台へ移す。 */
export function pad(im, l, t = l, r = l, b = t) {
  if (!l && !t && !r && !b) return copy(im);
  const out = blank(im.w + l + r, im.h + t + b);
  for (let y = 0; y < im.h; y++) out.data.set(im.data.subarray(y * im.w * 4, (y + 1) * im.w * 4), ((y + t) * out.w + l) * 4);
  return out;
}
/** 1画素へ、濃さaの色を上から重ねる。 */
export function over(d, p, c, a) {
  if (a <= 0) return;
  const b = d[p + 3] / 255, o = a + b * (1 - a);
  for (let k = 0; k < 3; k++) d[p + k] = (c[k] * a + d[p + k] * b * (1 - a)) / o;
  d[p + 3] = o * 255;
}
/** 1画素の後ろへ、濃さaの色を敷く。 */
export function under(d, p, c, a) {
  if (a <= 0) return;
  const b = d[p + 3] / 255, o = b + a * (1 - b);
  for (let k = 0; k < 3; k++) d[p + k] = (d[p + k] * b + c[k] * a * (1 - b)) / o;
  d[p + 3] = o * 255;
}
export function stamp(dst, src, x0, y0) { // srcをdstの(x0, y0)へ重ねる
  for (let y = Math.max(0, -y0); y < Math.min(src.h, dst.h - y0); y++) for (let x = Math.max(0, -x0); x < Math.min(src.w, dst.w - x0); x++) {
    const p = (y * src.w + x) * 4; if (src.data[p + 3]) over(dst.data, ((y + y0) * dst.w + x + x0) * 4, [src.data[p], src.data[p + 1], src.data[p + 2]], src.data[p + 3] / 255);
  }
}

/** 点(x, y)の色を、まわりの4点から求める。outに[r, g, b, a]で入れる。 */
export function sample(im, x, y, out) {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0; let r = 0, g = 0, b = 0, a = 0;
  for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
    const xx = x0 + i, yy = y0 + j; if (xx < 0 || yy < 0 || xx >= im.w || yy >= im.h) continue;
    const p = (yy * im.w + xx) * 4, w = (i ? fx : 1 - fx) * (j ? fy : 1 - fy) * im.data[p + 3];
    r += im.data[p] * w; g += im.data[p + 1] * w; b += im.data[p + 2] * w; a += w;
  }
  if (a > 0) { out[0] = r / a; out[1] = g / a; out[2] = b / a; } else out[0] = out[1] = out[2] = 0;
  out[3] = a; return out;
}

/** 形(0〜1の濃さ)の外側で、形までの距離を求める。中は0。 */
export function distance(cover, w, h) {
  const INF = 1e12, f = new Float64Array(w * h), n = Math.max(w, h), v = new Int32Array(n), z = new Float64Array(n + 1), line = new Float64Array(n), d = new Float64Array(n);
  // 縁の半端な濃さは、となりが形の中のときだけ手がかりにする(中がわずかに透けた絵で、内側を縁と間違えないため)
  const beside = (i) => { const x = i % w; return (x && cover[i - 1] >= .5) || (x < w - 1 && cover[i + 1] >= .5) || (i >= w && cover[i - w] >= .5) || (i < f.length - w && cover[i + w] >= .5); };
  for (let i = 0; i < f.length; i++) f[i] = cover[i] >= .5 ? 0 : cover[i] > .02 && beside(i) ? (.5 - cover[i]) ** 2 : INF;
  const pass = (len, at) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 0; q < len; q++) line[q] = f[at(q)];
    for (let q = 1; q < len; q++) {
      let s;
      do { const r = v[k]; s = (line[q] - line[r] + q * q - r * r) / (q - r) / 2; } while (s <= z[k] && --k > -1);
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const r = v[k]; d[q] = line[r] + (q - r) ** 2; }
    for (let q = 0; q < len; q++) f[at(q)] = d[q];
  };
  for (let x = 0; x < w; x++) pass(h, (q) => q * w + x);
  for (let y = 0; y < h; y++) pass(w, (q) => y * w + q);
  const out = new Float32Array(f.length); for (let i = 0; i < f.length; i++) out[i] = Math.min(1e5, Math.sqrt(f[i]));
  return out;
}

const hash = (x, y, s) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 982451653) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
export { hash };
/** なめらかに変わる、でたらめな値(0〜1)。同じ所と同じseedなら、いつも同じ。 */
export function noise(x, y, seed) {
  const x0 = Math.floor(x), y0 = Math.floor(y), a = x - x0, b = y - y0, u = a * a * (3 - 2 * a), v = b * b * (3 - 2 * b);
  const p = hash(x0, y0, seed), q = hash(x0 + 1, y0, seed), r = hash(x0, y0 + 1, seed), s = hash(x0 + 1, y0 + 1, seed);
  return p + (q - p) * u + (r - p + (p - q - r + s) * u) * v;
}

/** 四角・角丸・隅切り・入隅・円・六角の、縁までの距離。中が負。x, yは中心から。 */
export function shapeDistance(kind, x, y, hw, hh, r) {
  const ax = Math.abs(x), ay = Math.abs(y), dx = ax - hw, dy = ay - hh, box = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0);
  r = Math.min(r, hw, hh);
  if (kind === 'round') return Math.hypot(Math.max(dx + r, 0), Math.max(dy + r, 0)) + Math.min(Math.max(dx + r, dy + r), 0) - r;
  if (kind === 'cut') return Math.max(box, (ax + ay - (hw + hh - r)) * Math.SQRT1_2);
  if (kind === 'notch') return Math.max(box, r - Math.hypot(ax - hw, ay - hh));
  if (kind === 'circle') { const m = Math.min(hw, hh); return (Math.hypot(x / hw, y / hh) - 1) * m; }
  if (kind === 'hex') { const s = hh * .577; return Math.max(ay - hh, ax - hw, (ax - (hw - s)) * .866 + ay * .5 - hh * .5); }
  return box;
}
export const SHAPES = [['round', '角丸'], ['rect', '四角'], ['cut', '隅切り'], ['notch', '入隅'], ['circle', '円'], ['hex', '六角']];
