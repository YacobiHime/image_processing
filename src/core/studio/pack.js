import { zlibSync } from 'fflate';
import { blank, stamp } from './kit.js';

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
const crc = (b) => { let c = ~0; for (const v of b) c = CRC[(c ^ v) & 255] ^ (c >>> 8); return ~c >>> 0; };
function chunk(type, body) { const o = new Uint8Array(body.length + 12), v = new DataView(o.buffer); v.setUint32(0, body.length); for (let i = 0; i < 4; i++) o[4 + i] = type.charCodeAt(i); o.set(body, 8); v.setUint32(body.length + 8, crc(o.subarray(4, body.length + 8))); return o; }
const packed = ({ data, w, h }) => { const raw = new Uint8Array((w * 4 + 1) * h); for (let y = 0; y < h; y++) raw.set(data.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1); return zlibSync(raw, { level: 6 }); };
const nums = (...list) => { const o = new Uint8Array(list.length * 4), v = new DataView(o.buffer); list.forEach((n, i) => v.setUint32(i * 4, n)); return o; };

/** 何コマかの絵を、動くPNG(APNG)にする。大きさは1枚目に合わせる。 */
export function apng(frames, ms = 140) {
  const { w, h } = frames[0]; let order = 0;
  const parts = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', Uint8Array.of(...nums(w, h), 8, 6, 0, 0, 0)), chunk('acTL', nums(frames.length, 0))];
  frames.forEach((f, i) => {
    let im = f; if (f.w !== w || f.h !== h) { im = blank(w, h); stamp(im, f, Math.round((w - f.w) / 2), Math.round((h - f.h) / 2)); }
    parts.push(chunk('fcTL', Uint8Array.of(...nums(order++, w, h, 0, 0), ms >> 8, ms & 255, 3, 232, 1, 0)));
    const z = packed(im); if (!i) parts.push(chunk('IDAT', z)); else { const o = new Uint8Array(z.length + 4); o.set(nums(order++)); o.set(z, 4); parts.push(chunk('fdAT', o)); }
  });
  parts.push(chunk('IEND', new Uint8Array())); const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out;
}

/** 何枚かの絵を1枚に並べ、それぞれの場所の表を作る。listは[{ name, image }]。 */
export function sheet(list, gap = 2) {
  const cols = Math.ceil(Math.sqrt(list.length)), W = Math.max(...list.map((q) => q.image.w)), H = Math.max(...list.map((q) => q.image.h)), rows = Math.ceil(list.length / cols), image = blank(cols * (W + gap) - gap, rows * (H + gap) - gap), places = {};
  list.forEach(({ name, image: im }, i) => { const x = i % cols * (W + gap), y = Math.floor(i / cols) * (H + gap); let n = name, k = 2; while (n in places) n = `${name}-${k++}`; stamp(image, im, x, y); places[n] = { x, y, w: im.w, h: im.h }; });
  return { image, places };
}

/** まとまった広さで使われている色だけを残す。縁をなめらかにするための中間の色は、広さがないので落ちる。colorsは[[r, g, b]]。 */
export function flatColors({ data, w, h }, colors) {
  const near = (p) => { let at = 0, best = Infinity; for (let k = 0; k < colors.length; k++) { const c = colors[k], d = (data[p] - c[0]) ** 2 + (data[p + 1] - c[1]) ** 2 + (data[p + 2] - c[2]) ** 2; if (d < best) { best = d; at = k; } } return at; };
  const map = new Int16Array(w * h).fill(-1), all = new Array(colors.length).fill(0), inner = [...all];
  for (let i = 0; i < map.length; i++) if (data[i * 4 + 3] > 127) { map[i] = near(i * 4); all[map[i]]++; }
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x, k = map[i]; if (k >= 0 && map[i - 1] === k && map[i + 1] === k && map[i - w] === k && map[i + w] === k) inner[k]++; }
  const out = colors.filter((_, k) => all[k] && inner[k] / all[k] > .12); return out.length ? out : colors;
}
