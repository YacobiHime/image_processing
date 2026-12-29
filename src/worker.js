import { produce } from './core/pipeline.js';
import { draftProfile, prepare, recolor } from './core/recolor.js';
import { cutByEdge } from './core/cutout.js';

const images = new Map(), cache = new Map();
const forget = (id) => { for (const k of cache.keys()) if (JSON.parse(k)[0] === id) cache.delete(k); };
const jobs = {
  set({ id, image }) { images.set(id, image); forget(id); },
  drop({ id }) { images.delete(id); forget(id); },
  produce: (m) => produce(images.get(m.id), m, cache),
  draft: ({ id, palette }) => draftProfile(images.get(id), palette),
  cut: ({ id, tolerance }) => cutByEdge(images.get(id), tolerance),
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
