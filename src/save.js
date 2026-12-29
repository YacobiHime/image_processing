import { zipSync } from 'fflate';
import { toRgb } from './core/color.js';
import { dotImage, dotSvg } from './core/materials.js';

export const SVG_KINDS = ['dot', 'line', 'silhouette'];

export function toCanvas(image, background = null) {
  const c = document.createElement('canvas'); c.width = image.w; c.height = image.h; const g = c.getContext('2d');
  g.putImageData(new ImageData(image.data, image.w, image.h), 0, 0);
  if (background) { g.globalCompositeOperation = 'destination-over'; g.fillStyle = background; g.fillRect(0, 0, c.width, c.height); }
  return c;
}
export async function toPng(image, background) {
  const blob = await new Promise((ok) => toCanvas(image, background).toBlob(ok, 'image/png'));
  if (!blob) throw new Error('画像が大きすぎて書き出せませんでした。倍率を下げてください。');
  return new Uint8Array(await blob.arrayBuffer());
}
/** 1色の絵の形をなぞって、拡大してもぼやけないSVGにする。 */
async function traced(image, background) {
  const { default: tracer } = await import('imagetracerjs');
  let first = 0; while (first < image.data.length && !image.data[first + 3]) first += 4;
  const [r, g, b] = image.data.subarray(first, first + 3);
  const svg = tracer.imagedataToSVG({ data: image.data, width: image.w, height: image.h }, { colorsampling: 0, colorquantcycles: 1, pal: [{ r: 0, g: 0, b: 0, a: 0 }, { r: r ?? 0, g: g ?? 0, b: b ?? 0, a: 255 }], pathomit: 4, ltres: .6, qtres: .6, strokewidth: 0, viewbox: true, desc: false });
  return background ? svg.replace(/(<svg[^>]*>)/, `$1<path fill="${background}" d="M0 0h${image.w}v${image.h}H0z"/>`) : svg;
}
/** 素材1つを、[{ name, bytes }] にする。 */
export async function toFiles(name, kind, made, { palette, zoom, background, formats }) {
  const files = [], bg = background ? palette[background] : null;
  if (formats.includes('png')) files.push({ name: `${name}-${kind}.png`, bytes: await toPng(kind === 'dot' ? dotImage(made.cells, made.cols, palette, zoom) : made, bg) });
  if (formats.includes('svg') && SVG_KINDS.includes(kind)) {
    let svg = kind === 'dot' ? dotSvg(made.cells, made.cols, palette) : await traced(made, bg);
    if (kind === 'dot' && bg) svg = svg.replace('crispEdges">', `crispEdges"><path fill="${bg}" d="M0 0h${made.cols}v${made.cells.length / made.cols}H0z"/>`);
    files.push({ name: `${name}-${kind}.svg`, bytes: new TextEncoder().encode(svg) });
  }
  return files;
}
export function download(name, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type })), a = document.createElement('a');
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function saveFiles(files) {
  if (files.length === 1) { const f = files[0]; download(f.name, f.bytes, f.name.endsWith('.svg') ? 'image/svg+xml' : 'image/png'); return f.name; }
  const tree = {};
  for (const f of files) { let n = f.name, i = 2; while (n in tree) n = f.name.replace(/(\.\w+)$/, `-${i++}$1`); tree[n] = [f.bytes, { level: n.endsWith('.png') ? 0 : 6 }]; }
  download('tachie-sozai.zip', zipSync(tree), 'application/zip'); return 'tachie-sozai.zip';
}
