// いろいろ加工の一覧。1つの加工は、名前・設定・動きだけでできていて、画面はここから自動で組み立てる。
// 設定のunitが'px'の値は、縮めて見るときに同じ割合で縮む。色の設定は、run()に来るときには[r, g, b]か、選ばないときのnull。
import { bleed, crop, extreme, grow, median3, resize as lanczos } from '../filters.js';
import { mainColors } from '../recolor.js';
import { toLab, toRgb } from '../color.js';
import { SHAPES, alphaOf, blank, blurred, clamp, copy, distance, hash, lumOf, noise, over, pad, sample, shapeDistance, stamp, under } from './kit.js';

export const GROUPS = ['整える', '色', '絵柄', '質感', '縁と影', '並べる'];
const range = (key, label, min, max, value, more = {}) => ({ key, label, type: 'range', min, max, step: 1, value, ...more });
const px = (key, label, min, max, value, more = {}) => range(key, label, min, max, value, { unit: 'px', ...more });
const color = (key, label, value, none = null) => ({ key, label, type: 'color', value, none });
const choice = (key, label, options, value = options[0][0]) => ({ key, label, type: 'choice', options, value });
const toggle = (key, label, value = false) => ({ key, label, type: 'toggle', value });
const number = (key, label, min, max, value) => ({ key, label, type: 'number', min, max, value, unit: 'px' });
const seed = { key: 'seed', label: '乱れ方', type: 'range', min: 1, max: 30, step: 1, value: 1 };

const each = (im, f) => { const o = copy(im); for (let p = 0; p < o.data.length; p += 4) if (o.data[p + 3]) f(o.data, p, p >> 2); return o; };

/** 32×32×32の色の升ごとに、いちばん近い色の番号を決めておく。 */
function nearestTable(colors) {
  const labs = colors.map(toLab), t = new Uint8Array(32768);
  for (let i = 0; i < 32768; i++) {
    const l = toLab([(i >> 10) * 8 + 4, ((i >> 5) & 31) * 8 + 4, (i & 31) * 8 + 4]); let best = Infinity;
    for (let k = 0; k < labs.length; k++) { const q = labs[k], d = (l[0] - q[0]) ** 2 + ((l[1] - q[1]) * 1.6) ** 2 + ((l[2] - q[2]) * 1.6) ** 2; if (d < best) { best = d; t[i] = k; } }
  }
  return t;
}
const cell = (r, g, b) => (clamp(r, 0, 255) >> 3) * 1024 + (clamp(g, 0, 255) >> 3) * 32 + (clamp(b, 0, 255) >> 3);

/** 絵の色を、n色にまとめる。 */
function ownColors(im, n) {
  let c = mainColors(im, n).map((q) => toRgb(q.hex)); if (!c.length) return [[0, 0, 0]];
  const step = Math.max(1, Math.floor(im.w * im.h / 20000)), px4 = [];
  for (let i = 0; i < im.w * im.h; i += step) if (im.data[i * 4 + 3] > 127) px4.push(i * 4);
  while (c.length < n && px4.length) { // まだ足りないときは、いちばん遠い色を足す
    let far = -1, at = 0;
    for (const p of px4) { let m = Infinity; for (const q of c) m = Math.min(m, (im.data[p] - q[0]) ** 2 + (im.data[p + 1] - q[1]) ** 2 + (im.data[p + 2] - q[2]) ** 2); if (m > far) { far = m; at = p; } }
    if (far < 200) break; c.push([im.data[at], im.data[at + 1], im.data[at + 2]]);
  }
  for (let turn = 0; turn < 6; turn++) {
    const sum = c.map(() => [0, 0, 0, 0]);
    for (const p of px4) { let best = 0, m = Infinity; for (let k = 0; k < c.length; k++) { const d = (im.data[p] - c[k][0]) ** 2 + (im.data[p + 1] - c[k][1]) ** 2 + (im.data[p + 2] - c[k][2]) ** 2; if (d < m) { m = d; best = k; } } const s = sum[best]; s[0] += im.data[p]; s[1] += im.data[p + 1]; s[2] += im.data[p + 2]; s[3]++; }
    c = c.map((q, k) => (sum[k][3] ? [0, 1, 2].map((i) => sum[k][i] / sum[k][3]) : q));
  }
  return c.map((q) => q.map(Math.round));
}
const BAYER = (() => { let m = [0]; for (let n = 1; n < 8; n *= 2) { const o = new Array(n * n * 4); for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const v = m[y * n + x] * 4; o[y * 2 * n + x] = v; o[y * 2 * n + x + n] = v + 2; o[(y + n) * 2 * n + x] = v + 3; o[(y + n) * 2 * n + x + n] = v + 1; } m = o; } return m.map((v) => (v + .5) / 64 - .5); })();
function reduce(im, colors, dither, size = 1) {
  const t = nearestTable(colors), o = copy(im), d = o.data, { w, h } = im;
  if (dither === 'spread') {
    const e = new Float32Array((w + 2) * 2 * 3); let now = 0;
    for (let y = 0; y < h; y++) {
      const a = now * (w + 2) * 3, b = (1 - now) * (w + 2) * 3; e.fill(0, b, b + (w + 2) * 3);
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4; if (d[p + 3] < 128) continue;
        const v = [0, 1, 2].map((k) => d[p + k] + e[a + (x + 1) * 3 + k] * .85), c = colors[t[cell(...v)]];
        for (let k = 0; k < 3; k++) { const q = v[k] - c[k]; d[p + k] = c[k]; e[a + (x + 2) * 3 + k] += q * 7 / 16; e[b + x * 3 + k] += q * 3 / 16; e[b + (x + 1) * 3 + k] += q * 5 / 16; e[b + (x + 2) * 3 + k] += q / 16; }
      }
      now = 1 - now;
    }
    return o;
  }
  const s = Math.max(1, size);
  for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p += 4) {
    if (!d[p + 3]) continue;
    const q = dither === 'mesh' ? BAYER[(Math.floor(y / s) & 7) * 8 + (Math.floor(x / s) & 7)] * 62 : 0, c = colors[t[cell(d[p] + q, d[p + 1] + q, d[p + 2] + q)]];
    d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2];
  }
  return o;
}
const paletteColors = (ctx) => Object.values(ctx.palette).map(toRgb);

/** 明るさの上と下の端を、絵に合わせて0と1へ広げる。 */
function stretch(im) {
  const l = lumOf(im), bins = new Uint32Array(256); let n = 0;
  for (let i = 0; i < l.length; i++) if (im.data[i * 4 + 3] > 127) { bins[Math.min(255, l[i] * 255 | 0)]++; n++; }
  const at = (part) => { let s = 0; for (let i = 0; i < 256; i++) { s += bins[i]; if (s > n * part) return i / 255; } return 1; };
  const lo = at(.02), hi = Math.max(lo + .05, at(.98));
  for (let i = 0; i < l.length; i++) l[i] = clamp((l[i] - lo) / (hi - lo));
  return l;
}
/** 線を1、ほかを0に近づけた絵(XDoG)。 */
function inkLines(im, width, detail, fill = true) {
  const { w, h } = im, l = lumOf(im), s = Math.max(.35, width * .5), a = blurred(l, w, h, s), b = blurred(l, w, h, s * 1.6), o = new Float32Array(l.length), k = 6 + detail * .5;
  if (!fill) { const c = blurred(l, w, h, s * 2.6), n = 5 + detail * .12; for (let i = 0; i < o.length; i++) o[i] = clamp(((c[i] - a[i]) / (c[i] + .06) - .05) * n); return o; } // まわりより暗い所だけを線にする
  for (let i = 0; i < o.length; i++) { const v = (1 + k) * a[i] - k * b[i]; o[i] = v >= .62 ? 0 : clamp(-Math.tanh(7 * (v - .62))); }
  return o;
}
/** 線の濃さaと色の設定から絵を組む。inkがnullなら元の色、paperがnullなら透明。 */
function inked(im, a, ink, paper) {
  const o = blank(im.w, im.h), d = o.data, s = im.data;
  for (let i = 0, p = 0; i < a.length; i++, p += 4) {
    const cover = s[p + 3] / 255; if (!cover) continue;
    if (paper) { d[p] = paper[0]; d[p + 1] = paper[1]; d[p + 2] = paper[2]; d[p + 3] = cover * 255; }
    over(d, p, ink ?? [s[p], s[p + 1], s[p + 2]], a[i] * cover);
  }
  return o;
}

export const OPS = [
  // ---- 整える ----
  { id: 'ink', group: '整える', name: '手描きの線を取り出す', note: '紙に描いてスマホで撮った線から、紙の色と影を消す',
    params: [range('dark', '線の濃さ', 0, 100, 55), range('clean', '汚れを消す強さ', 0, 100, 40), color('ink', '線の色', '紺', '元の色')],
    run(im, p) { // 紙の明るさを広めに見積もり、それより暗い所だけを線とみなす
      const { w, h } = im, k = Math.max(1, Math.max(w, h) / 160), sw = Math.max(1, Math.round(w / k)), sh = Math.max(1, Math.round(h / k)), l = lumOf(im), small = new Float32Array(sw * sh);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = Math.min(sh - 1, y / k | 0) * sw + Math.min(sw - 1, x / k | 0); small[i] = Math.max(small[i], l[y * w + x]); }
      const paper = blurred(extreme(small, sw, sh, 5), sw, sh, 4), a = new Float32Array(l.length), lo = .06 + p.clean / 100 * .28, wide = .5 - p.dark / 100 * .42;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const u = clamp((x + .5) / k - .5, 0, sw - 1), v = clamp((y + .5) / k - .5, 0, sh - 1), x0 = u | 0, y0 = v | 0, x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1), fx = u - x0, fy = v - y0;
        const base = (paper[y0 * sw + x0] * (1 - fx) + paper[y0 * sw + x1] * fx) * (1 - fy) + (paper[y1 * sw + x0] * (1 - fx) + paper[y1 * sw + x1] * fx) * fy, i = y * w + x;
        a[i] = clamp((1 - l[i] / Math.max(.05, base) - lo) / wide);
      }
      return inked(im, a, p.ink, null);
    } },
  { id: 'trim', group: '整える', name: '余白を切る', note: '透明な余白を取り、決めた幅だけ残す', params: [px('margin', '残す余白', 0, 200, 0)],
    run(im, p) {
      let x0 = im.w, y0 = im.h, x1 = -1, y1 = -1; const m = Math.round(p.margin);
      for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) if (im.data[(y * im.w + x) * 4 + 3] > 8) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      return x1 < 0 ? copy(im) : pad(crop(im.data, im.w, im.h, [x0, y0, x1 + 1, y1 + 1]), m);
    } },
  { id: 'resize', group: '整える', name: '大きさを変える', note: '割合で拡大・縮小する', params: [range('percent', '大きさ(%)', 5, 400, 50), choice('how', '変え方', [['smooth', 'なめらか'], ['crisp', 'くっきり（ドット絵向き）']])],
    run(im, p) { return scaleTo(im, im.w * p.percent / 100, im.h * p.percent / 100, p.how); } },
  { id: 'fit', group: '整える', name: '台の大きさをそろえる', note: '決めた幅と高さの台に載せる。アイコンや立ち絵の大きさをそろえるときに', params: [number('width', '幅', 8, 4000, 512), number('height', '高さ', 8, 4000, 512), choice('how', '入れ方', [['inside', '全部入れる'], ['fill', 'すきまなく埋める']]), choice('stand', '置く場所', [['middle', 'まん中'], ['bottom', '下'], ['top', '上']])],
    run(im, p) {
      const W = Math.max(1, Math.round(p.width)), H = Math.max(1, Math.round(p.height)), k = (p.how === 'fill' ? Math.max : Math.min)(W / im.w, H / im.h), s = scaleTo(im, im.w * k, im.h * k), o = blank(W, H);
      stamp(o, s, Math.round((W - s.w) / 2), p.stand === 'top' ? 0 : p.stand === 'bottom' ? H - s.h : Math.round((H - s.h) / 2)); return o;
    } },
  { id: 'turn', group: '整える', name: '回す・裏返す', note: '90度ずつ回す、左右を返す', params: [choice('angle', '回す', [['0', 'そのまま'], ['90', '右へ90度'], ['180', '180度'], ['270', '左へ90度']]), toggle('flip', '左右を返す', true)],
    run(im, p) {
      const a = +p.angle, side = a === 90 || a === 270, o = blank(side ? im.h : im.w, side ? im.w : im.h), s = new Uint32Array(im.data.buffer, im.data.byteOffset, im.w * im.h), d = new Uint32Array(o.data.buffer);
      for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) { const X = p.flip ? im.w - 1 - x : x; const [u, v] = a === 90 ? [im.h - 1 - y, X] : a === 180 ? [im.w - 1 - X, im.h - 1 - y] : a === 270 ? [y, im.w - 1 - X] : [X, y]; d[v * o.w + u] = s[y * im.w + x]; }
      return o;
    } },
  { id: 'clean', group: '整える', name: 'ざらつきを消す', note: '細かな点や圧縮の乱れをならす', params: [range('times', '強さ', 1, 6, 2)],
    run(im, p) { let d = im.data; for (let i = 0; i < p.times; i++) d = median3(d, im.w, im.h); return { data: d, w: im.w, h: im.h }; } },
  { id: 'shape', group: '整える', name: '形に切り抜く', note: '丸や隅切りの形に抜く', params: [choice('kind', '形', SHAPES, 'circle'), range('corner', '角の大きさ(%)', 0, 50, 20), range('size', '残す広さ(%)', 20, 100, 100)],
    run(im, p) { const hw = im.w / 2 * p.size / 100, hh = im.h / 2 * p.size / 100, r = Math.min(hw, hh) * p.corner / 50; return each(im, (d, q, i) => { d[q + 3] *= clamp(.5 - shapeDistance(p.kind, i % im.w + .5 - im.w / 2, (i / im.w | 0) + .5 - im.h / 2, hw, hh, r)); }); } },

  // ---- 色 ----
  { id: 'tone', group: '色', name: '明るさと鮮やかさ', note: '明るさ・くっきり具合・鮮やかさ・色合いを変える', params: [range('light', '明るさ', -100, 100, 0), range('contrast', 'くっきり', -100, 100, 15), range('vivid', '鮮やかさ', -100, 100, 0), range('hue', '色合い', -180, 180, 0)],
    run(im, p) {
      const c = p.contrast >= 0 ? 1 + p.contrast / 50 : 1 + p.contrast / 100, add = p.light * 1.3 + 127.5 * (1 - c), s = 1 + p.vivid / 100, a = p.hue * Math.PI / 180, C = Math.cos(a), S = Math.sin(a), R = .299, G = .587, B = .114;
      const hue = [R + C * (1 - R) - S * .299, G - C * G - S * .587, B - C * B + S * .886, R - C * R + S * .143, G + C * (1 - G) + S * .14, B - C * B - S * .283, R - C * R - S * .701, G - C * G + S * .587, B + C * (1 - B) + S * .114];
      return each(im, (d, q) => { const x = d[q], y = d[q + 1], z = d[q + 2], v = [0, 3, 6].map((k) => hue[k] * x + hue[k + 1] * y + hue[k + 2] * z), l = v[0] * R + v[1] * G + v[2] * B; for (let k = 0; k < 3; k++) d[q + k] = (l + (v[k] - l) * s) * c + add; });
    } },
  { id: 'limit', group: '色', name: '色数を減らす', note: '少ない色にまとめる。網目で混ぜることもできる', params: [choice('from', '使う色', [['own', 'この絵の色'], ['palette', '塗りに使う色']]), range('count', '色の数（この絵の色のとき）', 2, 32, 8), choice('dither', '混ぜ方', [['none', '混ぜない'], ['mesh', '網目'], ['spread', 'ちらす']]), px('grain', '網目の大きさ', 1, 12, 2)],
    run(im, p, ctx) { return reduce(im, p.from === 'palette' ? paletteColors(ctx) : ownColors(im, p.count), p.dither, Math.round(p.grain)); } },
  { id: 'map', group: '色', name: '明暗を色に置き換える', note: '暗い所と明るい所に、決めた色を当てる', params: [color('dark', '暗い所', '紺'), color('mid', 'あいだ', '橙', 'なし'), color('light', '明るい所', '白', '透明'), range('steps', '段の数（1はなめらか）', 1, 8, 4), range('level', '暗い所の広さ', -50, 50, 0)],
    run(im, p) {
      const l = stretch(im), g = 2 ** (p.level / 30), n = p.steps;
      return each(im, (d, q, i) => {
        let t = l[i] ** g; if (n > 1) t = Math.min(n - 1, Math.floor(t * n)) / (n - 1);
        if (!p.light && n > 1 && t === 1) { d[q + 3] = 0; return; }
        const hi = p.light ?? p.mid ?? p.dark, [a, b, u] = p.mid ? (t < .5 ? [p.dark, p.mid, t * 2] : [p.mid, hi, t * 2 - 1]) : [p.dark, hi, t];
        for (let k = 0; k < 3; k++) d[q + k] = a[k] + (b[k] - a[k]) * u;
        if (!p.light && n === 1) d[q + 3] *= 1 - t;
      });
    } },
  { id: 'swap', group: '色', name: '1つの色を変える', note: '選んだ色と似た所だけ、別の色にする', params: [{ ...color('from', '変えたい色', '#faaaaa'), free: true }, color('to', '変えたあとの色', '橙', '透明'), range('wide', '似た色の広さ', 2, 60, 18), toggle('shade', '濃淡を残す', true)],
    run(im, p) {
      const a = toLab(p.from), w = p.wide / 100, table = new Float32Array(32768), base = p.from[0] * .299 + p.from[1] * .587 + p.from[2] * .114;
      for (let i = 0; i < 32768; i++) { const c = toLab([(i >> 10) * 8 + 4, ((i >> 5) & 31) * 8 + 4, (i & 31) * 8 + 4]); table[i] = clamp((w - Math.hypot((c[0] - a[0]) * .7, (c[1] - a[1]) * 2, (c[2] - a[2]) * 2)) / (w * .25)); }
      return each(im, (d, q) => { const m = table[cell(d[q], d[q + 1], d[q + 2])]; if (!m) return; if (!p.to) { d[q + 3] *= 1 - m; return; } const s = p.shade ? d[q] * .299 + d[q + 1] * .587 + d[q + 2] * .114 - base : 0; for (let k = 0; k < 3; k++) d[q + k] += (p.to[k] + s - d[q + k]) * m; });
    } },
  { id: 'paint', group: '色', name: '1色で塗る', note: '形はそのままに、全部を1色にする', params: [color('ink', '色', '橙'), range('mix', '塗る濃さ(%)', 0, 100, 100)],
    run(im, p) { const m = p.mix / 100; return each(im, (d, q) => { for (let k = 0; k < 3; k++) d[q + k] += (p.ink[k] - d[q + k]) * m; }); } },
  { id: 'fade', group: '色', name: '薄くする', note: '全体を透けさせる。押せないボタンや、背景に敷く絵に', params: [range('left', '残す濃さ(%)', 5, 100, 45)], run(im, p) { return each(im, (d, q) => { d[q + 3] *= p.left / 100; }); } },

  // ---- 絵柄 ----
  { id: 'halftone', group: '絵柄', name: '網点・彫りの線', note: '濃さを、点や線の太さで表す', params: [choice('shape', '形', [['dot', '点'], ['line', '線'], ['wave', 'うねる線'], ['cross', '十字'], ['square', '四角']]), px('pitch', '間隔', 3, 60, 12), range('angle', '角度', 0, 90, 45), range('dark', '濃さ', -50, 50, 0), color('ink', '点の色', '紺', '元の色'), color('paper', '地の色', '白', '透明')],
    run(im, p) {
      const { w } = im, l = stretch(im), a = p.angle * Math.PI / 180, C = Math.cos(a), S = Math.sin(a), n = Math.max(1.5, p.pitch), soft = 1.6 / n / 2, g = 2 ** (p.dark / 25), o = new Float32Array(l.length);
      const tri = (v) => 1 - 2 * Math.abs(v - Math.floor(v) - .5);
      const wave = { dot: (u, v) => (Math.cos(6.28318 * u) + Math.cos(6.28318 * v)) / 4 + .5, line: (u, v) => tri(v), wave: (u, v) => tri(v + .35 * Math.sin(u * 1.1)), cross: (u, v) => Math.max(tri(u), tri(v)) ** 2, square: (u, v) => 1 - (1 - Math.min(tri(u), tri(v))) ** 2 }[p.shape];
      for (let i = 0; i < o.length; i++) { const x = i % w, y = i / w | 0, t = wave((x * C + y * S) / n, (y * C - x * S) / n); o[i] = clamp((t - (l[i] ** g * (1 + 2 * soft) - soft)) / soft / 2 + .5); }
      return inked(im, o, p.ink, p.paper);
    } },
  { id: 'hatch', group: '絵柄', name: 'ペンの斜線', note: '暗い所ほど斜線を重ねる', params: [px('pitch', '線の間隔', 3, 30, 8), range('dark', '濃さ', -50, 50, 0), range('outline', '輪郭の線', 0, 100, 60), color('ink', '線の色', '紺', '元の色'), color('paper', '地の色', '白', '透明'), seed], moves: true,
    run(im, p) {
      const { w, h } = im, l = stretch(im), edge = p.outline ? inkLines(im, Math.max(.6, p.pitch * .16), 30) : null, n = Math.max(1.5, p.pitch), g = 2 ** (p.dark / 25), o = new Float32Array(l.length), rows = [[.8, .7071, .7071], [.55, .7071, -.7071], [.32, 0, 1], [.15, 1, 0]];
      for (let i = 0; i < o.length; i++) {
        const x = i % w, y = i / w | 0, v = l[i] ** g; let m = 0;
        for (let k = 0; k < 4 && v < rows[k][0]; k++) { const j = (noise(x / n / 5, y / n / 5, p.seed + k) - .5) * .7, q = (x * rows[k][1] + y * rows[k][2]) / n + j, t = Math.abs(q - Math.floor(q) - .5) * n, wide = n * .09 + n * .16 * clamp((rows[k][0] - v) * 3); m = Math.max(m, clamp(wide - t + .5)); }
        o[i] = Math.max(m, edge ? edge[i] * p.outline / 60 : 0);
        if (o[i] > 1) o[i] = 1;
      }
      return inked({ ...im, h }, o, p.ink, p.paper);
    } },
  { id: 'stipple', group: '絵柄', name: '点描', note: 'ばらばらの点の集まりで描く', params: [px('size', '点の間隔', 3, 30, 7), range('dark', '濃さ', -50, 50, 0), color('ink', '点の色', '紺', '元の色'), color('paper', '地の色', '白', '透明'), seed], moves: true,
    run(im, p) {
      const { w, h } = im, l = stretch(im), n = Math.max(1.5, p.size), g = 2 ** (p.dark / 25), o = new Float32Array(l.length);
      for (let gy = -1; gy * n < h + n; gy++) for (let gx = -1; gx * n < w + n; gx++) {
        const cx = (gx + .5 + (gy & 1) * .5 + (hash(gx, gy, p.seed) - .5) * .8) * n, cy = (gy + .5 + (hash(gx, gy, p.seed + 77) - .5) * .8) * n, i = Math.min(h - 1, Math.max(0, cy | 0)) * w + Math.min(w - 1, Math.max(0, cx | 0)), r = Math.sqrt(1 - l[i] ** g) * n * .56; if (r < n * .1) continue;
        for (let y = Math.max(0, Math.floor(cy - r - 1)); y <= Math.min(h - 1, cy + r + 1); y++) for (let x = Math.max(0, Math.floor(cx - r - 1)); x <= Math.min(w - 1, cx + r + 1); x++) { const m = clamp(r - Math.hypot(x + .5 - cx, y + .5 - cy) + .5), q = y * w + x; if (m > o[q]) o[q] = m; }
      }
      return inked(im, o, p.ink, p.paper);
    } },
  { id: 'sketch', group: '絵柄', name: '線を描き起こす', note: '写真や塗り絵から、ペンの線を起こす', params: [px('width', '線の太さ', 1, 12, 3, { step: .5 }), range('detail', '細かさ', 0, 100, 40), toggle('fill', '暗い所を塗りつぶす', true), color('ink', '線の色', '紺', '元の色'), color('paper', '地の色', '白', '透明')], run(im, p) { return inked(im, inkLines(im, p.width, p.detail, p.fill), p.ink, p.paper); } },
  { id: 'brush', group: '絵柄', name: '絵の具のむら', note: '筆で塗ったように、色のかたまりにまとめる', params: [px('size', '筆の太さ', 2, 24, 7)],
    run(im, p) { // まわりの4つの四角のうち、いちばん色のそろった所の平均で塗る(桑原フィルター)
      const { w, h } = im, s = im.data, W = w + 1, r = Math.max(1, Math.round(p.size)), sum = Array.from({ length: 5 }, () => new Float64Array(W * (h + 1)));
      for (let y = 0; y < h; y++) { const row = [0, 0, 0, 0, 0]; for (let x = 0; x < w; x++) { const q = (y * w + x) * 4, j = (y + 1) * W + x + 1; if (s[q + 3] > 127) { const l = s[q] * .299 + s[q + 1] * .587 + s[q + 2] * .114; row[0] += s[q]; row[1] += s[q + 1]; row[2] += s[q + 2]; row[3] += l * l; row[4]++; } for (let k = 0; k < 5; k++) sum[k][j] = sum[k][j - W] + row[k]; } }
      return each(im, (d, q, i) => {
        const x = i % w, y = i / w | 0; let best = Infinity, c = null;
        for (let k = 0; k < 4; k++) {
          const x0 = Math.max(0, k & 1 ? x : x - r), x1 = Math.min(w, (k & 1 ? x + r : x) + 1), y0 = Math.max(0, k & 2 ? y : y - r) * W, y1 = Math.min(h, (k & 2 ? y + r : y) + 1) * W, get = (f) => f[y1 + x1] - f[y0 + x1] - f[y1 + x0] + f[y0 + x0], n = get(sum[4]); if (!n) continue;
          const R = get(sum[0]) / n, G = get(sum[1]) / n, B = get(sum[2]) / n, v = get(sum[3]) / n - (R * .299 + G * .587 + B * .114) ** 2 + 60 / n; if (v < best) { best = v; c = [R, G, B]; }
        }
        if (c) { d[q] = c[0]; d[q + 1] = c[1]; d[q + 2] = c[2]; }
      });
    } },
  { id: 'pixel', group: '絵柄', name: 'ドットにする', note: 'どんな絵でも、升目の絵にする', params: [range('cols', '横のドットの数', 8, 256, 64), choice('from', '使う色', [['own', 'この絵の色'], ['palette', '塗りに使う色'], ['free', '減らさない']]), range('count', '色の数（この絵の色のとき）', 2, 32, 12), choice('dither', '混ぜ方', [['none', '混ぜない'], ['mesh', '網目'], ['spread', 'ちらす']]), toggle('small', '1ドットを1pxで出す')],
    run(im, p, ctx) {
      const cols = Math.min(im.w, p.cols), rows = Math.max(1, Math.round(im.h * cols / im.w)); let s = { data: lanczos(bleed(im.data, im.w, im.h), im.w, im.h, cols, rows), w: cols, h: rows };
      for (let q = 3; q < s.data.length; q += 4) s.data[q] = s.data[q] > 127 ? 255 : 0;
      if (p.from !== 'free') s = reduce(s, p.from === 'palette' ? paletteColors(ctx) : ownColors(s, p.count), p.dither);
      if (p.small) { ctx.k = 1; return s; }
      const z = Math.max(1, Math.round(im.w / cols)); return scaleTo(s, cols * z, rows * z, 'crisp');
    } },

  // ---- 質感 ----
  { id: 'wear', group: '質感', name: 'インクのかすれ', note: '刷りむらのように、所々を抜く', params: [range('amount', '量', 1, 100, 35), px('size', '粒の大きさ', 1, 60, 8), color('to', '抜けた所の色', '', '透明'), seed], moves: true,
    run(im, p) { const n = Math.max(.7, p.size), t = .98 - p.amount / 100 * .56; return each(im, (d, q, i) => { const x = i % im.w, y = i / im.w | 0, v = noise(x / n, y / n, p.seed) * .55 + noise(x / n * 3.7, y / n * 3.7, p.seed + 9) * .45, m = clamp((v - t) * 9); if (!m) return; if (p.to) for (let k = 0; k < 3; k++) d[q + k] += (p.to[k] - d[q + k]) * m; else d[q + 3] *= 1 - m; }); } },
  { id: 'paper', group: '質感', name: '紙の目', note: '和紙や画用紙のような、細かな濃淡を付ける', params: [range('strength', '強さ', 1, 60, 12), px('size', '目の大きさ', 1, 40, 3), toggle('fiber', 'すじを入れる（和紙）'), seed], moves: true,
    run(im, p) { const n = Math.max(.7, p.size), s = p.strength / 100; return each(im, (d, q, i) => { const x = i % im.w, y = i / im.w | 0; let v = noise(x / n, y / n, p.seed) * .6 + hash(x, y, p.seed) * .4; if (p.fiber) { const f = noise(x / n / 7 + y / n / 2, y / n * 1.3, p.seed + 5), g = noise(x / n * 1.2, y / n / 6 - x / n / 3, p.seed + 6); v = v * .5 + Math.max(f, g) ** 6 * 1.4; } const m = 1 + (.5 - v) * s * 1.6; d[q] *= m; d[q + 1] *= m; d[q + 2] *= m; }); } },
  { id: 'wobble', group: '質感', name: '線を揺らす', note: '定規で引いた線を、手で引いたように揺らす', params: [px('amount', '揺れの幅', 1, 30, 4, { step: .5 }), px('size', '揺れの細かさ', 6, 200, 40), seed], moves: true,
    run(im, p) { const m = Math.ceil(p.amount), o = blank(im.w + m * 2, im.h + m * 2), c = [0, 0, 0, 0], n = Math.max(2, p.size); for (let y = 0, q = 0; y < o.h; y++) for (let x = 0; x < o.w; x++, q += 4) { sample(im, x - m + (noise(x / n, y / n, p.seed) - .5) * 2 * p.amount, y - m + (noise(x / n, y / n, p.seed + 50) - .5) * 2 * p.amount, c); o.data[q] = c[0]; o.data[q + 1] = c[1]; o.data[q + 2] = c[2]; o.data[q + 3] = c[3]; } return o; } },
  { id: 'shift', group: '質感', name: '版をずらす', note: '線はそのままに、色だけを少しずらす', params: [px('x', '右へ', -30, 30, 4), px('y', '下へ', -30, 30, 3), range('line', '線とみなす暗さ', 10, 60, 30)],
    run(im, p) {
      const l = lumOf(im), t = p.line / 100, a = new Uint8ClampedArray(im.data), X = Math.round(p.x), Y = Math.round(p.y), m = Math.max(Math.abs(X), Math.abs(Y)), dark = (i) => l[i] < t && im.data[i * 4 + 3] > 127;
      const lines = grow(Uint8Array.from(l, (_, i) => (dark(i) ? 1 : 0)), im.w, im.h, 2); // 線のまわりのにじみも、色の版からは外す
      for (let i = 0; i < l.length; i++) if (lines[i]) a[i * 4 + 3] = 0;
      const fill = bleed(a, im.w, im.h, 14); for (let i = 0; i < l.length; i++) fill[i * 4 + 3] = im.data[i * 4 + 3];
      const o = blank(im.w + m * 2, im.h + m * 2); stamp(o, { data: fill, w: im.w, h: im.h }, m + X, m + Y);
      for (let i = 0; i < l.length; i++) if (im.data[i * 4 + 3]) over(o.data, (((i / im.w | 0) + m) * o.w + i % im.w + m) * 4, [im.data[i * 4], im.data[i * 4 + 1], im.data[i * 4 + 2]], clamp((t - l[i]) * 12 + .5) * im.data[i * 4 + 3] / 255);
      return o;
    } },

  // ---- 縁と影 ----
  { id: 'outline', group: '縁と影', name: '縁を付ける', note: '形のまわりを太く囲む。がたつかせると、ちぎった紙になる', params: [px('width', '太さ', 1, 80, 12), px('rough', 'がたつき', 0, 40, 0), color('ink', '縁の色', '白'), seed], moves: true,
    run(im, p) { const o = pad(im, Math.ceil(p.width + p.rough + 1)), d = distance(alphaOf(o), o.w, o.h), n = 6 + p.rough * 1.5; for (let i = 0; i < d.length; i++) { if (d[i] > p.width + p.rough + 1) continue; let w = p.width; if (p.rough > 0) { const x = i % o.w, y = i / o.w | 0; w += (noise(x / n, y / n, p.seed) * .6 + noise(x / n * 3, y / n * 3, p.seed + 3) * .4) * p.rough; } under(o.data, i * 4, p.ink, clamp(w - d[i] + .5)); } return o; } },
  { id: 'chip', group: '縁と影', name: '縁をけずる', note: '輪郭を欠けさせる。判子や木版に', params: [px('amount', '欠けの深さ', 1, 30, 5), px('size', '欠けの大きさ', 2, 60, 12), seed], moves: true,
    run(im, p) { const o = pad(im, 1), a = alphaOf(o); for (let i = 0; i < a.length; i++) a[i] = 1 - a[i]; const d = distance(a, o.w, o.h), n = Math.max(1.5, p.size); return each(o, (q, z, i) => { if (d[i] > p.amount + 1) return; const x = i % o.w, y = i / o.w | 0, v = clamp((noise(x / n, y / n, p.seed) * .65 + noise(x / n * 3, y / n * 3, p.seed + 4) * .35 - .3) * 1.7) * p.amount; q[z + 3] *= clamp(d[i] - v + .5); }); } },
  { id: 'shadow', group: '縁と影', name: '影を付ける', note: '後ろにずらした影。つなげると、厚みのある札になる', params: [px('x', '右へ', -60, 60, 6), px('y', '下へ', -60, 60, 8), px('soft', 'ぼかし', 0, 40, 0), range('strength', '濃さ(%)', 5, 100, 100), toggle('solid', '形と影をつなげる（厚み）'), color('ink', '影の色', '紺')],
    run(im, p) {
      const X = Math.round(p.x), Y = Math.round(p.y), s = Math.ceil(p.soft * 2.6), o = pad(im, Math.max(0, -X) + s, Math.max(0, -Y) + s, Math.max(0, X) + s, Math.max(0, Y) + s), a = alphaOf(o), n = p.solid ? Math.max(1, Math.abs(X), Math.abs(Y)) : 1, b = new Float32Array(a.length);
      for (let k = 1; k <= n; k++) { const dx = Math.round(X * k / n), dy = Math.round(Y * k / n); for (let y = Math.max(0, dy); y < Math.min(o.h, o.h + dy); y++) for (let x = Math.max(0, dx); x < Math.min(o.w, o.w + dx); x++) { const v = a[(y - dy) * o.w + x - dx], i = y * o.w + x; if (v > b[i]) b[i] = v; } }
      const f = blurred(b, o.w, o.h, p.soft); for (let i = 0; i < f.length; i++) under(o.data, i * 4, p.ink, f[i] * p.strength / 100); return o;
    } },
  { id: 'back', group: '縁と影', name: '地の色を敷く', note: '透明な所を1色で埋める', params: [color('ink', '色', '白')], run(im, p) { const o = copy(im); for (let q = 0; q < o.data.length; q += 4) under(o.data, q, p.ink, 1); return o; } },

  // ---- 並べる ----
  { id: 'seamless', group: '並べる', name: '継ぎ目をなくす', note: '紙や布の写真を、並べても境目の見えない1枚にする', params: [range('overlap', 'なじませる幅(%)', 5, 45, 25)],
    run(im, p) {
      const mix = (s, vertical) => { // 端の帯を、反対側の端へ少しずつ重ねる
        const len = vertical ? s.h : s.w, n = Math.max(1, Math.min(len - 1, Math.round(len * p.overlap / 100))), o = blank(vertical ? s.w : len - n, vertical ? len - n : s.h);
        if (len < 2) return copy(s);
        for (let y = 0; y < o.h; y++) for (let x = 0; x < o.w; x++) { const t = vertical ? y : x, q = (y * o.w + x) * 4, a = (y * s.w + x) * 4; if (t >= n) { for (let k = 0; k < 4; k++) o.data[q + k] = s.data[a + k]; continue; } const u = (t + .5) / n, m = u * u * (3 - 2 * u), b = (vertical ? (y + len - n) * s.w + x : y * s.w + x + len - n) * 4, A = s.data[a + 3] * m, B = s.data[b + 3] * (1 - m), T = A + B; if (T) for (let k = 0; k < 3; k++) o.data[q + k] = (s.data[a + k] * A + s.data[b + k] * B) / T; o.data[q + 3] = T; }
        return o;
      };
      return mix(mix(im, false), true);
    } },
  { id: 'repeat', group: '並べる', name: '並べて模様にする', note: '同じ絵を縦横に並べる', params: [range('cols', '横の数', 1, 12, 3), range('rows', '縦の数', 1, 12, 3), px('gap', 'すきま', -100, 200, 0), toggle('stagger', '1列おきにずらす'), toggle('mirror', '1つおきに裏返す')],
    run(im, p, ctx) {
      const g = Math.round(p.gap), W = Math.max(1, im.w + g), H = Math.max(1, im.h + g), o = blank(W * p.cols, H * p.rows), back = p.mirror ? OPS.find((q) => q.id === 'turn').run(im, { angle: '0', flip: true }, ctx) : im;
      for (let x = 0; x < p.cols; x++) for (let y = -1; y <= p.rows; y++) stamp(o, (x + y) & 1 ? back : im, x * W + (g >> 1), Math.round(y * H + (p.stagger && x & 1 ? H / 2 : 0)) + (g >> 1)); return o;
    } },
];

function scaleTo(im, W, H, how = 'smooth') {
  const o = blank(W, H);
  if (how === 'crisp') { const s = new Uint32Array(im.data.buffer, im.data.byteOffset, im.w * im.h), d = new Uint32Array(o.data.buffer); for (let y = 0; y < o.h; y++) { const v = Math.min(im.h - 1, Math.floor((y + .5) * im.h / o.h)) * im.w; for (let x = 0; x < o.w; x++) d[y * o.w + x] = s[v + Math.min(im.w - 1, Math.floor((x + .5) * im.w / o.w))]; } return o; }
  o.data = lanczos(bleed(im.data, im.w, im.h), im.w, im.h, o.w, o.h); return o;
}
export { scaleTo };
export const opOf = (id) => OPS.find((o) => o.id === id);
