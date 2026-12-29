// 絵がなくても作れる、模様と枠。模様は、縦横に並べても継ぎ目が見えない1枚を作る。
import { blank, clamp, hash, over, shapeDistance } from './kit.js';
import { resolve } from './recipe.js';

const range = (key, label, min, max, value, more = {}) => ({ key, label, type: 'range', min, max, step: 1, value, ...more });
const color = (key, label, value, none = null) => ({ key, label, type: 'color', value, none });
const choice = (key, label, options) => ({ key, label, type: 'choice', options, value: options[0][0] });
const COMMON = (a, b, size = 96) => [range('size', '1つの大きさ(px)', 16, 256, size), range('across', '横に並べる数', 1, 12, 4), range('down', '縦に並べる数', 1, 12, 4), color('a', '地の色', a, '透明'), color('b', '柄の色', b)];
const mod = (v, n) => ((v % n) + n) % n;
/** 線分までの距離 */
const seg = (x, y, [x0, y0, x1, y1]) => { const dx = x1 - x0, dy = y1 - y0, t = clamp(((x - x0) * dx + (y - y0) * dy) / (dx * dx + dy * dy)); return Math.hypot(x - x0 - dx * t, y - y0 - dy * t); };

const R3 = Math.sqrt(3);
const ASANOHA = (() => { // 幅1・高さ√3の中に、三角の升目と、三角のまん中から角への線を引く
  const list = [], edge = (a, b) => list.push([...a, ...b]);
  for (let j = -1; j <= 2; j++) for (let i = -1; i <= 1; i++) {
    const x = i + (j & 1) * .5, y = j * R3 / 2, A = [x, y], B = [x + 1, y], C = [x + .5, y + R3 / 2], D = [x + 1.5, y + R3 / 2];
    edge(A, B); edge(A, C); edge(B, C);
    for (const t of [[A, B, C], [B, D, C]]) { const c = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3]; for (const v of t) edge(c, v); }
  }
  return list.filter(([a, b, c, d]) => Math.max(a, c) > -.2 && Math.min(a, c) < 1.2 && Math.max(b, d) > -.2 && Math.min(b, d) < R3 + .2);
})();

/** at(x, y, 設定)が、その点に柄があるか(0〜1)を返す。x, yは「1つの大きさ」を1とした位置。 */
const PATTERNS = [
  { id: 'ichimatsu', name: '市松', params: COMMON('紺', '灰青'), box: [1, 1], at: (x, y) => (Math.floor(x * 2) + Math.floor(y * 2)) & 1 },
  { id: 'asanoha', name: '麻の葉', params: [...COMMON('紺', '橙', 120), range('line', '線の太さ(px)', 1, 12, 3)], box: [1, R3], at: (x, y, p) => { let d = 9; for (const s of ASANOHA) d = Math.min(d, seg(x, y, s)); return clamp(p.line / 2 - d * p.size + .5); } },
  { id: 'seigaiha', name: '青海波', params: [...COMMON('灰青', '白', 96), range('rings', '輪の数', 2, 6, 3), range('line', '線の太さ(px)', 1, 16, 4)], box: [1, .5],
    at: (x, y, p) => { for (let k = 3; k >= -1; k--) { const cy = k * .25 + .25, cx = (Math.round(x - (k & 1) * .5) + (k & 1) * .5), d = Math.hypot(x - cx, y - cy); if (d > .5) continue; const step = .5 / p.rings, m = .5 - Math.round((.5 - d) / step) * step; return clamp(p.line / 2 - Math.abs(d - m + (m === .5 ? p.line / 2 / p.size : 0)) * p.size + .5); } return 0; } },
  { id: 'shippo', name: '七宝', params: [...COMMON('紺', '橙', 96), range('line', '線の太さ(px)', 1, 16, 4)], box: [1, 1], at: (x, y, p) => { let d = 9; for (let j = -1; j <= 3; j++) for (let i = -1; i <= 3; i++) if (!((i + j) & 1)) d = Math.min(d, Math.abs(Math.hypot(x - i / 2, y - j / 2) - .5)); return clamp(p.line / 2 - d * p.size + .5); } },
  { id: 'uroko', name: '鱗', params: COMMON('紺', '橙', 64), box: [1, 1], at: (x, y) => (y > Math.abs(2 * mod(x, 1) - 1) ? 1 : 0) },
  { id: 'yagasuri', name: '矢絣', params: COMMON('紺', '橙', 96), box: [1, 1], at: (x, y) => { const c = Math.floor(x * 2), u = Math.abs(mod(x * 2, 1) - .5) * 2; return mod(y * 2 - u * .5 + (c & 1), 2) < 1 ? 1 : 0; } },
  { id: 'dots', name: '水玉', params: [...COMMON('紺', '白', 64), range('fat', '点の太さ(%)', 5, 95, 40)], box: [1, 1], at: (x, y, p) => { let d = 9; for (const [i, j] of [[.25, .25], [.75, .75]]) d = Math.min(d, Math.hypot(Math.abs(x - i) > .5 ? 1 - Math.abs(x - i) : x - i, Math.abs(y - j) > .5 ? 1 - Math.abs(y - j) : y - j)); return clamp((p.fat / 100 * .35 - d) * p.size + .5); } },
  { id: 'stripe', name: '縞', params: [...COMMON('紺', '灰青', 48), range('fat', '縞の太さ(%)', 5, 95, 50), choice('way', '向き', [['v', '縦'], ['h', '横'], ['d', 'ななめ']])], box: [1, 1], at: (x, y, p) => (mod(p.way === 'v' ? x : p.way === 'h' ? y : x + y, 1) < p.fat / 100 ? 1 : 0) },
  { id: 'grid', name: '格子', params: [...COMMON('紺', '橙', 64), range('line', '線の太さ(px)', 1, 32, 4)], box: [1, 1], at: (x, y, p) => clamp(p.line / 2 - Math.min(Math.abs(x - .5), Math.abs(y - .5)) * p.size + .5) },
];

function tile(def, p) {
  const w = Math.max(1, Math.round(def.box[0] * p.size)), h = Math.max(1, Math.round(def.box[1] * p.size)), t = new Float32Array(w * h), n = 'line' in p ? 1 : 3; // 線の柄は式の中で縁をならしているので、1点だけ見る
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) s += def.at((x + (i + .5) / n) / w * def.box[0], (y + (j + .5) / n) / h * def.box[1], p); t[y * w + x] = s / n / n; }
  const o = blank(w * p.across, h * p.down);
  for (let y = 0, q = 0; y < o.h; y++) for (let x = 0; x < o.w; x++, q += 4) { if (p.a) { o.data[q] = p.a[0]; o.data[q + 1] = p.a[1]; o.data[q + 2] = p.a[2]; o.data[q + 3] = 255; } over(o.data, q, p.b, t[(y % h) * w + x % w]); }
  return o;
}

const size = (w, h) => [{ key: 'width', label: '幅', type: 'number', min: 16, max: 3000, value: w }, { key: 'height', label: '高さ', type: 'number', min: 16, max: 3000, value: h }];
const OTHERS = [
  { id: 'frame', name: '枠・ボタン', group: '枠', params: [...size(240, 120), choice('kind', '角の形', [['round', '角丸'], ['rect', '四角'], ['cut', '隅切り'], ['notch', '入隅']]), range('corner', '角の大きさ(px)', 0, 120, 22), range('line', '線の太さ(px)', 0, 40, 6), range('gap', '内側の線までのすきま(px)', 0, 40, 6), range('inner', '内側の線の太さ(px)', 0, 20, 2), color('a', '中の色', '灰青', '透明'), color('b', '線の色', '橙'), color('c', '内側の線の色', '橙'), choice('tail', '吹き出しの先', [['none', 'なし'], ['bottom', '下'], ['left', '左'], ['right', '右']])],
    run(p) {
      const t = p.tail === 'none' ? 0 : Math.min(40, Math.max(12, Math.min(p.width, p.height) * .16)), left = p.tail === 'left' ? t : 0, right = p.tail === 'right' ? t : 0, down = p.tail === 'bottom' ? t : 0, o = blank(p.width + left + right, p.height + down), hw = p.width / 2, hh = p.height / 2;
      for (let y = 0, q = 0; y < o.h; y++) for (let x = 0; x < o.w; x++, q += 4) {
        const X = x + .5 - left - hw, Y = y + .5 - hh; let d = shapeDistance(p.kind, X, Y, hw, hh, p.corner);
        const inside = d;
        if (t) { const [u, v] = p.tail === 'bottom' ? [X + hw * .45, Y - hh] : [Y, (p.tail === 'left' ? -X : X) - hw], tip = Math.max((Math.abs(u) - (t - v) * .55) * .876, -v - Math.max(2, p.line + 1)); d = Math.min(d, tip); }
        if (p.a) over(o.data, q, p.a, clamp(.5 - d));
        if (p.line) over(o.data, q, p.b, clamp(.5 - d) * clamp(d + p.line + .5));
        if (p.inner) { const e = p.line + p.gap; over(o.data, q, p.c, clamp(.5 - inside - e) * clamp(inside + e + p.inner + .5)); }
      }
      return o;
    } },
  { id: 'plain', name: '無地', group: '枠', params: [...size(512, 512), color('a', '色', '白')], run(p) { const o = blank(p.width, p.height); for (let q = 0; q < o.data.length; q += 4) o.data.set([...p.a, 255], q); return o; } },
  { id: 'speed', name: '集中線', group: '枠', params: [...size(1280, 720), range('count', '線の数', 20, 240, 90), range('open', 'まん中の空き(%)', 5, 90, 45), range('fat', '線の太さ(%)', 5, 95, 45), color('a', '地の色', '', '透明'), color('b', '線の色', '白'), range('seed', '乱れ方', 1, 30, 1)], moves: true,
    run(p) { const o = blank(p.width, p.height), cx = o.w / 2, cy = o.h / 2, far = Math.hypot(cx, cy); for (let y = 0, q = 0; y < o.h; y++) for (let x = 0; x < o.w; x++, q += 4) { if (p.a) { o.data.set([...p.a, 255], q); } const X = x + .5 - cx, Y = y + .5 - cy, r = Math.hypot(X / cx, Y / cy) / Math.SQRT2, a = (Math.atan2(Y, X) / 6.283185 + .5) * p.count, k = Math.floor(a) % p.count, from = p.open / 100 * (.75 + hash(k, 1, p.seed) * .6), grow = clamp((r - from) / (1.05 - from)); if (grow <= 0) continue; const m = .3 + hash(k, 2, p.seed) * .4, wide = p.fat / 200 * grow * (.4 + hash(k, 3, p.seed) * 1.1), arc = Math.hypot(X, Y) * 6.283185 / p.count; over(o.data, q, p.b, clamp((wide - Math.abs(a - Math.floor(a) - m)) * arc + .5) * (far ? 1 : 0)); } return o; } },
  { id: 'stars', name: '星空', group: '枠', params: [...size(1280, 720), range('count', '星の数', 10, 800, 160), range('big', '大きい星(px)', 1, 24, 6), color('a', '空の色', '紺', '透明'), color('b', '星の色', '白'), color('c', 'まじる星の色', '橙'), range('seed', '乱れ方', 1, 30, 1)], moves: false,
    run(p) { // 四角い星と、十字の星。端をまたぐ星は反対側にも描き、並べてもつながる
      const o = blank(p.width, p.height); if (p.a) for (let q = 0; q < o.data.length; q += 4) o.data.set([...p.a, 255], q);
      for (let i = 0; i < p.count; i++) { const x = Math.floor(hash(i, 1, p.seed) * o.w), y = Math.floor(hash(i, 2, p.seed) * o.h), v = hash(i, 3, p.seed), s = Math.max(1, Math.round(p.big * (v > .94 ? 1 : v > .7 ? .5 : .3))), c = hash(i, 4, p.seed) > .85 ? p.c : p.b, dot = (X, Y) => over(o.data, (mod(Y, o.h) * o.w + mod(X, o.w)) * 4, c, 1); for (let b = 0; b < s; b++) for (let a = 0; a < s; a++) { dot(x + a, y + b); if (v > .94) { dot(x + a - s, y + b); dot(x + a + s, y + b); dot(x + a, y + b - s); dot(x + a, y + b + s); } } }
      return o;
    } },
];
export const MAKERS = [...PATTERNS.map((d) => ({ ...d, group: '模様', run: (p) => tile(d, p) })), ...OTHERS];
export const makerOf = (id) => MAKERS.find((m) => m.id === id);
export const newMake = (id) => ({ id, params: Object.fromEntries(makerOf(id).params.map((p) => [p.key, p.value])) });
export const makeImage = (make, ctx) => { const m = makerOf(make.id); return m.run(resolve(m.params, make.params, ctx)); };

/** 枠を伸ばして使うときに、伸ばさずに残す角の幅。 */
export function frameSlice({ kind, corner, line, gap, inner, width, height }) {
  const depth = line + (inner ? gap + inner : 0), n = Math.ceil({ round: Math.max(corner, depth), cut: corner + depth * .42, notch: corner + depth }[kind] ?? depth) + 1; // 内側の線は、角の形によって角より奥まで届く
  return Math.max(1, Math.min(n, Math.floor(Math.min(width, height) / 2) - 1));
}
export const frameCss = (name, slice, file) => `/* 角の${slice}pxは伸ばさず、辺と中だけを伸ばして使う */\n.${name} {\n  border: ${slice}px solid transparent;\n  border-image: url("${file}") ${slice} fill / ${slice}px stretch;\n}\n`;
