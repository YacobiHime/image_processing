import { produce } from './core/pipeline.js';
import { draftProfile, prepare, recolor } from './core/recolor.js';
import { cutByEdge } from './core/cutout.js';
import { crop } from './core/filters.js';
import { dotImage, dotNames } from './core/materials.js';
import { scaleTo } from './core/studio/ops.js';
import { runSteps } from './core/studio/recipe.js';
import { makeImage } from './core/studio/make.js';

const VIEW = 1200; // 見る用に縮める大きさ。画面(studio.js)と同じにして、途中の絵を使い回す
const images = new Map(), cache = new Map(), starts = new Map(), done = new Map();
const forget = (id) => { for (const k of cache.keys()) if (JSON.parse(k)[0] === id) cache.delete(k); for (const m of [starts, done]) for (const k of m.keys()) if (k.startsWith(id)) m.delete(k); };

/** 加工のもとにする絵。元の絵か、立ち絵から作った素材。maxがあれば、見る用に縮める。 */
function startImage(m) {
  const kind = m.start ?? 'src', key = `${m.id}|${JSON.stringify([m.box, kind, m.max ?? 0, m.make ? [m.make, m.palette, m.frame] : 0, kind === 'src' ? 0 : [m.who, m.face, m.settings, m.palette, m.edits]])}`;
  let kept = starts.get(key);
  if (!kept) {
    const src = images.get(m.id); let image;
    if (m.make && m.frame) image = makeImage(m.make, m); // 動く絵の2コマ目からは、模様も乱れ方を変えて作り直す
    else if (kind === 'src') image = m.box ? crop(src.data, src.w, src.h, m.box) : src;
    else { image = produce(src, { ...m, kinds: [kind] }, cache)[kind]; if (kind === 'dot') image = dotImage(dotNames(image, m.edits), image.cols, m.palette, m.settings.zoom); }
    const k = m.max ? Math.min(1, m.max / Math.max(image.w, image.h)) : 1;
    kept = { image: k < 1 ? scaleTo(image, image.w * k, image.h * k) : image, k };
    starts.set(key, kept); while (starts.size > 4) starts.delete(starts.keys().next().value);
  }
  return { ...kept, key };
}

const jobs = {
  set({ id, image }) { images.set(id, image); forget(id); },
  drop({ id }) { images.delete(id); forget(id); },
  produce: (m) => produce(images.get(m.id), m, cache),
  draft: ({ id, palette }) => draftProfile(images.get(id), palette),
  cut: ({ id, tolerance }) => cutByEdge(images.get(id), tolerance),
  make: (m) => makeImage(m.make, m),
  /** 加工を重ねた絵。見る用のとき(maxあり)は途中の結果を取っておく。 */
  process(m) { const s = startImage(m), info = {}, image = runSteps(s.image, m.steps, { palette: m.palette, k: s.k, frame: m.frame ?? 0, cache: m.max ? done : null, key: s.key, info }); return { image, k: info.k }; },
  /** 見本の小さな絵。縦に長い絵は上のほうだけを使い、柄が見える大きさにする。 */
  gallery(m) {
    const s = startImage({ ...m, max: VIEW }), { w, h, data } = s.image, top = h > w * 1.3 ? { ...s.image, data: crop(data, w, h, [0, 0, w, Math.round(w * 1.1)]).data, h: Math.round(w * 1.1) } : s.image, z = Math.min(1, 200 / Math.max(top.w, top.h)), im = z < 1 ? scaleTo(top, top.w * z, top.h * z) : top, k = Math.max(s.k * z, .3);
    return m.list.map((steps) => { try { return runSteps(im, steps, { palette: m.palette, k }); } catch { return null; } });
  },
  /** 押した所が、色の表の何番目か。その部分の広さと、場所の一覧も返す。 */
  pick({ id, who, palette, x, y }) {
    const key = JSON.stringify([id, 'pick', 1, who, palette]);
    if (!cache.has(key)) { if (cache.size > 3) cache.delete(cache.keys().next().value); cache.set(key, recolor(prepare(images.get(id), null, 1), who, palette)); }
    const r = cache.get(key), i = y * r.w + x;
    if (!r.alpha[i]) return null;
    const part = r.part[i], mask = new Uint8Array(r.part.length);
    for (let k = 0; k < mask.length; k++) mask[k] = r.alpha[k] && r.part[k] === part ? 1 : 0;
    return { part, mask };
  },
};
self.onmessage = ({ data: { no, type, ...m } }) => {
  try { self.postMessage({ no, value: jobs[type](m) }); } catch (e) { self.postMessage({ no, error: String(e?.message ?? e) }); }
};
