import { bleed, blur, crop, extreme, median3, mode5, resize } from './filters.js';
import { labDist, toHex, toLab, toRgb } from './color.js';

/** 仕上げの処理が名前で使う色。消せない。 */
export const CORE_COLORS = ['紺', '灰青', '白', '橙', '藤', '薄桃', '肌', '茶'];

/** 切り抜きと拡大。色の表を当てる前の下ごしらえ。 */
export function prepare(image, box, scale = 1) {
  let { data, w, h } = image;
  if (box) ({ data, w, h } = crop(data, w, h, box));
  data = bleed(data, w, h);
  const nw = Math.max(1, Math.round(w * scale)), nh = Math.max(1, Math.round(h * scale));
  return { data: resize(data, w, h, nw, nh), w: nw, h: nh };
}

/**
 * 1画素ずつ、色の表のどの部分かを調べ、塗る色とかげの色を決める。
 * who.parts は [元の色, 塗る色の名前, かげの色の名前(なくてもよい)] の並び。
 */
export function recolor({ data, w, h }, who, palette) {
  const names = Object.keys(palette), rgb = names.map((n) => toRgb(palette[n])), at = (n) => Math.max(0, names.indexOf(n));
  const parts = who.parts, src = parts.map((p) => toRgb(p[0])), n = w * h;
  const table = new Uint8Array(32768);
  for (let r = 0, i = 0; r < 32; r++) for (let g = 0; g < 32; g++) for (let b = 0; b < 32; b++, i++) {
    let best = Infinity;
    for (let k = 0; k < src.length; k++) {
      const d = 1.1 * (r * 8 + 4 - src[k][0]) ** 2 + (g * 8 + 4 - src[k][1]) ** 2 + 1.2 * (b * 8 + 4 - src[k][2]) ** 2;
      if (d < best) { best = d; table[i] = k; }
    }
  }
  const px = median3(data, w, h); let part = new Uint8Array(n);
  for (let i = 0; i < n; i++) part[i] = table[(px[i * 4] >> 3) * 1024 + (px[i * 4 + 1] >> 3) * 32 + (px[i * 4 + 2] >> 3)];
  if (who.whiteHair) { // 白い髪と白い肌は色が近いので、赤みで分ける
    const id = (c) => parts.findIndex((p) => p[0].toLowerCase() === String(c).toLowerCase());
    const hair = id(who.whiteHair.hair), skin = id(who.whiteHair.skin), gold = id(who.whiteHair.gold);
    const ch = [0, 1, 2].map((c) => { const f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = data[i * 4 + c]; return blur(f, w, h, 3); });
    for (let i = 0; i < n; i++) {
      if ((px[i * 4] + px[i * 4 + 1] + px[i * 4 + 2]) / 3 <= 222) continue;
      const warm = ch[0][i] - ch[2][i] >= 34;
      const k = warm && gold >= 0 ? gold : ch[0][i] - ch[1][i] >= 3 ? skin : hair;
      if (k >= 0) part[i] = k;
    }
  }
  const pBase = parts.map((p) => at(p[1])), pShade = parts.map((p) => at(p[2] ?? p[1]));
  const base = new Uint8Array(n), shade = new Uint8Array(n), alpha = new Uint8Array(n), line = new Uint8Array(n), lum = new Uint8Array(n);
  for (let i = 0; i < n; i++) alpha[i] = data[i * 4 + 3] > 128 ? 1 : 0;
  part = mode5(part, w, h, alpha);
  for (let i = 0; i < n; i++) {
    base[i] = pBase[part[i]]; shade[i] = pShade[part[i]];
    lum[i] = data[i * 4] * .3 + data[i * 4 + 1] * .59 + data[i * 4 + 2] * .11;
  }
  const near = extreme(lum, w, h, 4), dark = who.lineDark ?? 52;
  for (let i = 0; i < n; i++) line[i] = lum[i] < dark || (near[i] > 165 && lum[i] < near[i] * .62 && lum[i] < 125) ? 1 : 0;
  return { w, h, part, base, shade, alpha, line, names, rgb, at };
}

/** 絵でよく使われている色を拾う。近い色は多いほうにまとめる。[{hex, share}] を多い順に返す。 */
export function mainColors({ data, w, h }, max = 22) {
  const bins = new Map(), step = Math.max(1, Math.floor(Math.sqrt(w * h / 250000)));
  let total = 0;
  for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
    const i = (y * w + x) * 4;
    if (data[i + 3] < 200) continue;
    const key = (data[i] >> 3) * 1024 + (data[i + 1] >> 3) * 32 + (data[i + 2] >> 3), b = bins.get(key) ?? [0, 0, 0, 0];
    b[0]++; b[1] += data[i]; b[2] += data[i + 1]; b[3] += data[i + 2]; bins.set(key, b); total++;
  }
  const list = [...bins.values()].sort((a, b) => b[0] - a[0]).slice(0, 1500).map(([n, r, g, b]) => ({ n, rgb: [r / n, g / n, b / n], lab: toLab([r / n, g / n, b / n]) }));
  let picked = [];
  for (const near of [.035, .05, .07, .1]) {
    picked = [];
    for (const c of list) { const p = picked.find((q) => labDist(q.lab, c.lab) < near); if (p) p.n += c.n; else picked.push({ ...c }); }
    picked = picked.filter((p) => p.n / total > .0008).sort((a, b) => b.n - a.n);
    if (picked.length <= max) break;
  }
  return picked.slice(0, max).map((p) => ({ hex: toHex(...p.rgb), share: p.n / total }));
}

/** 塗る色ごとの、かげに使う色 */
const SHADE_OF = { 橙: '茶', 肌: '薄桃', 薄桃: '橙', 白: '藤', 藤: '灰青', 灰青: '紺' };

/**
 * はじめての人物の、色の表の下書き。よく使う色へ、見た目のいちばん近い色を当てる。
 * もっと広い所と色みが近く、少しだけ暗い所は、その広い所のかげとみなす。
 */
export function draftProfile(image, palette) {
  const pal = Object.entries(palette).map(([name, hex]) => ({ name, lab: toLab(toRgb(hex)) }));
  const seen = [], parts = [];
  for (const { hex } of mainColors(image)) {
    const lab = toLab(toRgb(hex));
    // 明るさの違いは軽く見て、色みを優先する
    const name = pal.map((p) => ({ name: p.name, d: Math.hypot((p.lab[0] - lab[0]) * .8, (p.lab[1] - lab[1]) * 2, (p.lab[2] - lab[2]) * 2) })).sort((p, q) => p.d - q.d)[0].name;
    const root = seen.find((q) => q.lab[0] - lab[0] > .045 && labDist(q.lab, lab) < .16 && Math.max(q.lab[0], lab[0]) > .45);
    const base = root?.name ?? name, shade = root && (name !== base ? name : SHADE_OF[base]);
    if (!root) seen.push({ lab, name });
    parts.push(shade && shade in palette ? [hex, base, shade] : [hex, base]);
  }
  return { files: [], parts: parts.length ? parts : [['#808080', '灰青']] };
}
