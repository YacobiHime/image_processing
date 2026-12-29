import { blur, extreme, grain, grow } from './filters.js';
import { toRgb } from './color.js';

export const KINDS = [
  { id: 'print', name: '版画', note: 'かげを網点で刷る' },
  { id: 'dot', name: 'ドット', note: '升目に直す' },
  { id: 'line', name: '線画', note: '線と輪郭だけ' },
  { id: 'silhouette', name: '影絵', note: '形を1色で' },
  { id: 'sticker', name: 'シール', note: '太い縁を付ける' },
];

export const DEFAULTS = {
  scale: 1.5, pitch: 10, shift: 2, wear: 50, shadeAmount: 58,
  cols: 64, zoom: 8,
  lineColor: '白', lineWidth: 1,
  silhouetteColor: '灰青',
  stickerColor: '白', stickerWidth: 12,
  background: '',
};

const paint = (r, pick, mask = r.alpha) => {
  const out = new Uint8ClampedArray(r.w * r.h * 4);
  for (let i = 0; i < mask.length; i++) if (mask[i]) { const c = r.rgb[pick(i)]; out[i * 4] = c[0]; out[i * 4 + 1] = c[1]; out[i * 4 + 2] = c[2]; out[i * 4 + 3] = 255; }
  return { data: out, w: r.w, h: r.h };
};

const TILE = 512; let tile; // ざらつきは1枚だけ作って、並べて使う

/** 版画: 平らな色。かげは45度の網点、色の版を少しずらし、かすれを入れて線を重ねる。 */
export function makePrint(r, s) {
  const { w, h, base, shade, line } = r, ink = r.at('紺'), slate = r.at('灰青'), orange = r.at('橙'), peach = r.at('薄桃');
  const p = s.pitch * Math.SQRT2, limit = 1 - s.shadeAmount / 100, flat = new Uint8Array(w * h), g = s.wear > 0 ? (tile ??= grain(TILE, TILE)) : null, wear = s.wear / 50;
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    flat[i] = base[i];
    if (base[i] !== shade[i]) { const t = (Math.cos(2 * Math.PI * (x + y) / p) + Math.cos(2 * Math.PI * (y - x) / p)) / 4 + .5; if (t > limit) flat[i] = shade[i]; }
  }
  const worn = 2.25 - (wear - 1) * .55, wornOrange = 2.4 - (wear - 1) * .55;
  return paint(r, (i) => {
    if (line[i]) return ink;
    const x = Math.max(0, i % w - s.shift), y = Math.max(0, ((i / w) | 0) - s.shift), c = flat[y * w + x];
    if (!g || (c !== slate && c !== orange)) return c;
    const v = g[(((i / w) | 0) % TILE) * TILE + (i % w) % TILE];
    if (c === slate && v > worn) return ink;
    if (c === orange && v > wornOrange) return peach;
    return c;
  });
}

/** ドット: 1升ごとに一番多い色を選ぶ。faceの升では、瞳の色と線を優先する。升の色の番号(0は透明)を返す。 */
export function makeDot(r, cols, face = null, eyeColor = null) {
  const { w, h, base, shade, alpha, line, names } = r, c = w / cols, rows = Math.max(1, Math.floor(h / c)), out = new Uint8Array(rows * cols);
  const ink = r.at('紺'), eyes = ['橙', '茶', '藤', '灰青'].map(r.at), orange = r.at('橙'), peach = r.at('薄桃'), eye = eyeColor && names.includes(eyeColor) ? r.at(eyeColor) : -1;
  const inside = (x, y) => face && x >= face[0] && x < face[2] && y >= face[1] && y < face[3];
  const n = new Float64Array(names.length);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const x0 = Math.floor(x * c), x1 = Math.max(x0 + 1, Math.floor((x + 1) * c)), y0 = Math.floor(y * c), y1 = Math.max(y0 + 1, Math.floor((y + 1) * c)), f = inside(x, y);
    let all = 0, solid = 0, lines = 0; n.fill(0);
    for (let yy = y0; yy < Math.min(y1, h); yy++) for (let xx = x0; xx < Math.min(x1, w); xx++) {
      const i = yy * w + xx; all++;
      if (!alpha[i]) continue;
      solid++;
      if (line[i]) lines++;
      else n[f && eye >= 0 && base[i] === orange && shade[i] === peach ? eye : shade[i]]++;
    }
    if (!all || solid / all < .5) continue;
    if (f) for (const e of eyes) n[e] *= 2.2;
    let best = 0;
    for (let k = 1; k < n.length; k++) if (n[k] > n[best]) best = k;
    out[y * cols + x] = (lines / solid > (f ? .24 : .36) ? ink : best) + 1;
  }
  for (let y = 1; y < rows - 1; y++) for (let x = 1; x < cols - 1; x++) { // 1つだけ浮いた点を消す
    const i = y * cols + x;
    if (inside(x, y) || !out[i]) continue;
    const v = [out[i - cols], out[i + cols], out[i - 1], out[i + 1]];
    if (v.includes(out[i])) continue;
    const top = v.find((q) => v.filter((z) => z === q).length >= 3);
    if (top !== undefined) out[i] = top;
  }
  return { cells: out, cols, rows, names: [...names] };
}

/** 手で直した升を重ねて、色の名前の並びにする。editsは { 升の番号: 色の名前か''(消す) }。 */
export const dotNames = (dot, edits = {}) => Array.from(dot.cells, (v, i) => edits[i] ?? (v ? dot.names[v - 1] : ''));

export function dotImage(cells, cols, palette, zoom = 1) {
  const rows = cells.length / cols, w = cols * zoom, h = rows * zoom, data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const name = cells[Math.floor(y / zoom) * cols + Math.floor(x / zoom)];
    if (name && palette[name]) data.set([...toRgb(palette[name]), 255], (y * w + x) * 4);
  }
  return { data, w, h };
}

/** ドットをSVGに。横に続く同じ色は1つの四角にまとめる。 */
export function dotSvg(cells, cols, palette) {
  const rows = cells.length / cols, by = new Map();
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols;) {
    const name = cells[y * cols + x]; let e = x + 1;
    while (e < cols && cells[y * cols + e] === name) e++;
    if (name) by.set(name, (by.get(name) ?? '') + `M${x} ${y}h${e - x}v1h${x - e}z`);
    x = e;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${cols} ${rows}" shape-rendering="crispEdges">${[...by].map(([n, d]) => `<path fill="${palette[n]}" d="${d}"/>`).join('')}</svg>`;
}

/** 線画: 線と、色の境目と、輪郭だけを残す。 */
export function makeLine(r, s) {
  const { w, h, base, alpha, line } = r, inner = extreme(alpha, w, h, 2, -1); let mask = new Uint8Array(w * h);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    if (!alpha[i]) continue;
    const edge = (x && alpha[i - 1] && base[i] !== base[i - 1]) || (y && alpha[i - w] && base[i] !== base[i - w]);
    if (line[i] || edge || !inner[i]) mask[i] = 1;
  }
  if (s.lineWidth > 1) mask = grow(mask, w, h, s.lineWidth - 1);
  const c = r.at(s.lineColor);
  return paint(r, () => c, mask);
}

export function makeSilhouette(r, s) { const c = r.at(s.silhouetteColor); return paint(r, () => c); }

/** シール: 版画の形を太らせて縁にする。 */
export function makeSticker(print, r, s) {
  const n = s.stickerWidth, m = n * 2, w = print.w + m * 2, h = print.h + m * 2, c = r.rgb[r.at(s.stickerColor)];
  let a = new Uint8Array(w * h);
  for (let y = 0; y < print.h; y++) for (let x = 0; x < print.w; x++) if (r.alpha[y * print.w + x]) a[(y + m) * w + x + m] = 1;
  a = grow(a, w, h, n);
  const soft = blur(Float32Array.from(a), w, h, Math.min(3, n / 3 + .5)), data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < soft.length; i++) if (soft[i] > .5) { data[i * 4] = c[0]; data[i * 4 + 1] = c[1]; data[i * 4 + 2] = c[2]; data[i * 4 + 3] = 255; }
  for (let y = 0; y < print.h; y++) for (let x = 0; x < print.w; x++) { const i = (y * print.w + x) * 4; if (print.data[i + 3]) data.set(print.data.subarray(i, i + 4), ((y + m) * w + x + m) * 4); }
  return { data, w, h };
}
