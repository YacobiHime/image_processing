import { zipSync } from 'fflate';
import { toRgb } from './core/color.js';
import { dotImage, dotSvg } from './core/materials.js';
import { mainColors } from './core/recolor.js';
import { scaleTo } from './core/studio/ops.js';
import { apng, flatColors, sheet } from './core/studio/pack.js';

export const ANY_SVG = ['dot', 'line', 'silhouette', 'edit'];
export const moving = (frames) => apng(frames);

export function toCanvas(image, background = null) {
  const c = document.createElement('canvas'); c.width = image.w; c.height = image.h; const g = c.getContext('2d');
  g.putImageData(new ImageData(image.data, image.w, image.h), 0, 0);
  if (background) { g.globalCompositeOperation = 'destination-over'; g.fillStyle = background; g.fillRect(0, 0, c.width, c.height); }
  return c;
}
async function encode(image, background, type) {
  const blob = await new Promise((ok) => toCanvas(image, background).toBlob(ok, type, .92));
  if (!blob) throw new Error('画像が大きすぎて書き出せませんでした。倍率を下げてください。');
  if (blob.type !== type) throw new Error('このブラウザは、WebPの書き出しに対応していません。PNGを選んでください。');
  return new Uint8Array(await blob.arrayBuffer());
}
/** 絵の形をなぞって、拡大してもぼやけないSVGにする。色はmaxまでにまとめる。 */
async function traced(image, background, max = 1) {
  const { default: tracer } = await import('imagetracerjs');
  let first = 0; while (first < image.data.length && !image.data[first + 3]) first += 4;
  const one = [...image.data.subarray(first, first + 3)], colors = max > 1 ? flatColors(image, mainColors(image, max).map((c) => toRgb(c.hex))) : [one.length ? one : [0, 0, 0]];
  const k = max > 1 ? Math.max(1, Math.min(4, Math.floor(1600 / Math.max(image.w, image.h)))) : 1; if (k > 1) image = scaleTo(image, image.w * k, image.h * k); // 小さい絵は、広げてからなぞると線がなめらかになる
  if (max > 1) { image = { ...image, data: new Uint8ClampedArray(image.data) }; for (let p = 0; p < image.data.length; p += 4) if (image.data[p + 3] < 128) image.data.fill(0, p, p + 4); else image.data[p + 3] = 255; } // 透けた所に残った色を、形とまちがえないように消す
  const svg = tracer.imagedataToSVG({ data: image.data, width: image.w, height: image.h }, { colorsampling: 0, colorquantcycles: 1, pal: [{ r: 0, g: 0, b: 0, a: 0 }, ...colors.map(([r, g, b]) => ({ r, g, b, a: 255 }))], pathomit: 4, ltres: .6, qtres: .6, strokewidth: max > 1 ? 1 : 0, viewbox: true, desc: false });
  return background ? svg.replace(/(<svg[^>]*>)/, `$1<path fill="${background}" d="M0 0h${image.w}v${image.h}H0z"/>`) : svg;
}
/** 素材1つを、[{ name, bytes }] にする。並べる用の絵は、sheetsへ足す。 */
export async function toFiles(name, kind, made, { palette, zoom, background, formats }, sheets = []) {
  const files = [], bg = background ? palette[background] : null, image = kind === 'dot' ? dotImage(made.cells, made.cols, palette, zoom) : made;
  if (formats.includes('png')) files.push({ name: `${name}.png`, bytes: await encode(image, bg, 'image/png') });
  if (formats.includes('webp')) files.push({ name: `${name}.webp`, bytes: await encode(image, bg, 'image/webp') });
  if (formats.includes('svg') && ANY_SVG.includes(kind)) {
    let svg = kind === 'dot' ? dotSvg(made.cells, made.cols, palette) : await traced(made, bg, kind === 'edit' ? 12 : 1);
    if (kind === 'dot' && bg) svg = svg.replace('crispEdges">', `crispEdges"><path fill="${bg}" d="M0 0h${made.cols}v${made.cells.length / made.cols}H0z"/>`);
    files.push({ name: `${name}.svg`, bytes: new TextEncoder().encode(svg) });
  }
  if (formats.includes('sheet')) sheets.push(image);
  return files;
}
/** 何枚かを1枚に並べた絵と、それぞれの場所の表。 */
export async function sheetFiles(name, list) { const { image, places } = sheet(list); return [{ name: `${name}.png`, bytes: await encode(image, null, 'image/png') }, { name: `${name}.json`, bytes: new TextEncoder().encode(JSON.stringify(places, null, 1)) }]; }
const TYPES = { png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml', css: 'text/css', json: 'application/json' };
export function download(name, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type })), a = document.createElement('a');
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function saveFiles(files) {
  if (files.length === 1) { const f = files[0]; download(f.name, f.bytes, TYPES[f.name.split('.').pop()]); return f.name; }
  const tree = {};
  for (const f of files) { let n = f.name, i = 2; while (n in tree) n = f.name.replace(/(\.\w+)$/, `-${i++}$1`); tree[n] = [f.bytes, { level: /\.(png|webp)$/.test(n) ? 0 : 6 }]; }
  download('tachie-sozai.zip', zipSync(tree), 'application/zip'); return 'tachie-sozai.zip';
}
