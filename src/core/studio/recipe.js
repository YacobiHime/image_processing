import { isHex, toRgb } from '../color.js';
import { opOf } from './ops.js';

export const newStep = (id, params = {}) => ({ op: id, on: true, params: { ...Object.fromEntries(opOf(id).params.map((p) => [p.key, p.value])), ...params } });

/** 設定の値が、決めた形と範囲に入っているようにする。 */
export function cleanParams(defs, raw = {}, palette = null) {
  const out = {};
  for (const p of defs) {
    const v = raw?.[p.key]; let ok = p.value;
    if (p.type === 'range' || p.type === 'number') { if (Number.isFinite(v)) ok = Math.max(p.min, Math.min(p.max, v)); }
    else if (p.type === 'choice') { if (p.options.some(([id]) => id === v)) ok = v; }
    else if (p.type === 'toggle') { if (typeof v === 'boolean') ok = v; }
    else if (p.type === 'color') { if (isHex(v) || (typeof v === 'string' && v && (!palette || v in palette)) || (v === '' && p.none)) ok = v; }
    out[p.key] = ok;
  }
  return out;
}
export const cleanSteps = (raw, palette) => (Array.isArray(raw) ? raw : []).filter((s) => s && opOf(s.op)).slice(0, 30).map((s) => ({ op: s.op, on: s.on !== false, params: cleanParams(opOf(s.op).params, s.params, palette) }));

/** 色の名前を[r, g, b]に、pxの値を見る大きさに合わせる。 */
export function resolve(defs, params, { palette, k = 1, frame = 0 }) {
  const out = {};
  for (const p of defs) {
    let v = params[p.key] ?? p.value;
    if (p.type === 'color') v = v === '' ? null : toRgb(isHex(v) ? v : palette[v] ?? (isHex(p.value) ? p.value : palette[p.value]) ?? '#808080');
    else if (p.unit === 'px') v *= k;
    else if (p.key === 'seed') v += frame * 101;
    out[p.key] = v;
  }
  return out;
}

/** 加工を上から順に当てる。cacheを渡すと、変わっていない所までの結果を使い回す。 */
export function runSteps(image, steps, { palette, k = 1, frame = 0, cache = null, key = '', info = {} }) {
  const list = steps.filter((s) => s.on !== false); let now = image, scale = k, id = `${key}|${k}`;
  for (const s of list) {
    const op = opOf(s.op); id += `|${s.op}${JSON.stringify(s.params)}${'seed' in s.params ? frame : ''}`;
    const kept = cache?.get(id);
    if (kept) { now = kept.image; scale = kept.k; cache.delete(id); cache.set(id, kept); continue; }
    const ctx = { palette, k: scale, frame }; now = op.run(now, resolve(op.params, s.params, ctx), ctx); scale = ctx.k;
    if (cache) { cache.set(id, { image: now, k: scale }); while (cache.size > 14) cache.delete(cache.keys().next().value); }
  }
  info.k = scale; // いちばん後の絵が、実際の大きさの何倍で描かれているか
  return now;
}
export const canMove = (steps) => steps.some((s) => s.on !== false && opOf(s.op).moves);

/** そのまま使える見本。押すと加工の並びになり、あとから1つずつ直せる。 */
export const PRESETS = [
  { id: 'sticker', name: 'シール', steps: [newStep('trim'), newStep('outline', { width: 14 }), newStep('shadow', { x: 5, y: 7 })] },
  { id: 'plate', name: '厚みのある札', steps: [newStep('outline', { width: 8, ink: '橙' }), newStep('shadow', { x: 0, y: 14, solid: true, ink: '茶' })] },
  { id: 'torn', name: 'ちぎり絵', steps: [newStep('limit', { count: 8 }), newStep('outline', { width: 8, rough: 12 }), newStep('shadow', { x: 4, y: 6, strength: 60 }), newStep('paper')] },
  { id: 'news', name: '新聞の写真', steps: [newStep('halftone', { pitch: 9 })] },
  { id: 'engrave', name: '彫りの線', steps: [newStep('halftone', { shape: 'wave', pitch: 9, angle: 20 })] },
  { id: 'pen', name: 'ペン画', steps: [newStep('hatch')] },
  { id: 'drawn', name: '手描きの線', steps: [newStep('sketch', { width: 3, fill: false }), newStep('wobble', { amount: 3, size: 30 })] },
  { id: 'seal', name: '判子', steps: [newStep('sketch', { width: 5, detail: 60, ink: '茶', paper: '' }), newStep('wear', { amount: 34, size: 6 })] },
  { id: 'wood', name: '木版', steps: [newStep('brush', { size: 3 }), newStep('limit', { from: 'palette' }), newStep('shift'), newStep('chip', { amount: 3, size: 8 }), newStep('wear', { amount: 22, size: 5 })] },
  { id: 'gouache', name: '絵の具', steps: [newStep('brush', { size: 8 }), newStep('limit', { count: 14 }), newStep('paper')] },
  { id: 'stipple', name: '点描', steps: [newStep('stipple')] },
  { id: 'retro', name: '昔のゲーム', steps: [newStep('pixel', { cols: 72, from: 'palette', dither: 'mesh' })] },
  { id: 'duo', name: '紺と橙', steps: [newStep('map')] },
  { id: 'scan', name: '紙に描いた線', steps: [newStep('ink'), newStep('trim')] },
];
