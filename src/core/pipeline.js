import { prepare, recolor } from './recolor.js';
import { DEFAULTS, makeDot, makeLine, makePrint, makeSilhouette, makeSticker } from './materials.js';

/** 元の絵の座標の四角を、ドットの升の座標に直す。 */
export function faceCells(face, box, cols) {
  if (!face) return null;
  const c = (box[2] - box[0]) / cols;
  return face.map((v, i) => Math.round((v - box[i % 2]) / c));
}

/** 1枚の絵から、頼まれた種類の素材を作る。jobの形はREADMEの「中のつくり」。 */
export function produce(image, job, cache = new Map()) {
  const s = { ...DEFAULTS, ...job.settings }, box = job.box ?? [0, 0, image.w, image.h], out = {};
  const get = (scale) => {
    const key = JSON.stringify([job.id, box, scale, job.who, job.palette]);
    if (!cache.has(key)) { if (cache.size > 3) cache.delete(cache.keys().next().value); cache.set(key, recolor(prepare(image, box, scale), job.who, job.palette)); }
    return cache.get(key);
  };
  const want = new Set(job.kinds);
  if (want.has('dot')) out.dot = makeDot(get(1), Math.min(s.cols, Math.floor(box[2] - box[0])), faceCells(job.face, box, s.cols), job.who.eyeColor);
  if (['print', 'line', 'silhouette', 'sticker'].some((k) => want.has(k))) {
    const r = get(s.scale), print = want.has('print') || want.has('sticker') ? makePrint(r, s) : null;
    if (want.has('print')) out.print = print;
    if (want.has('line')) out.line = makeLine(r, s);
    if (want.has('silhouette')) out.silhouette = makeSilhouette(r, s);
    if (want.has('sticker')) out.sticker = makeSticker(print, r, s);
  }
  return out;
}
