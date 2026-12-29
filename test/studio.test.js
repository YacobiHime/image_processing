import test from 'node:test';
import assert from 'node:assert/strict';
import { inflateSync } from 'node:zlib';
import { GROUPS, OPS } from '../src/core/studio/ops.js';
import { PRESETS, canMove, cleanSteps, newStep, runSteps } from '../src/core/studio/recipe.js';
import { MAKERS, frameSlice, makeImage, makerOf, newMake } from '../src/core/studio/make.js';
import { apng, flatColors, sheet } from '../src/core/studio/pack.js';
import { distance } from '../src/core/studio/kit.js';
import { BUILTIN } from '../src/core/profiles.js';
import { toRgb } from '../src/core/color.js';

const palette = BUILTIN.palette;
/** 透明な地に、明るさの変わる丸と、暗い横棒 */
function art(w = 90, h = 70) { const data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x - w / 2, y - h / 2) < 28) data.set(y > 30 && y < 36 ? [20, 20, 30, 255] : [60 + x * 2, 120, 90 + y, 255], (y * w + x) * 4); return { data, w, h }; }
const run = (im, id, params, more = {}) => runSteps(im, [newStep(id, params)], { palette, ...more });
const at = (im, x, y) => [...im.data.slice((y * im.w + x) * 4, (y * im.w + x) * 4 + 4)];
const good = (im, name) => { assert.ok(Number.isInteger(im.w) && Number.isInteger(im.h) && im.w > 0 && im.h > 0, name); assert.equal(im.data.length, im.w * im.h * 4, name); };

test('加工の名前と設定の形がそろっている', () => {
  assert.equal(new Set(OPS.map((o) => o.id)).size, OPS.length);
  for (const o of OPS) { assert.ok(GROUPS.includes(o.group), o.id); assert.ok(o.name && o.note); for (const p of o.params) { assert.ok(p.label, `${o.id}.${p.key}`); if (p.type === 'color' && p.value && !p.free) assert.ok(p.value in palette); if (p.type === 'range') assert.ok(p.value >= p.min && p.value <= p.max); } assert.equal(!!o.moves, o.params.some((p) => p.key === 'seed'), o.id); }
});

test('どの加工も、ふつうの絵・透明な絵・1画素の絵で動き、元の絵を変えない', () => {
  for (const o of OPS) for (const im of [art(), { data: new Uint8ClampedArray(20 * 15 * 4), w: 20, h: 15 }, { data: Uint8ClampedArray.of(200, 100, 50, 255), w: 1, h: 1 }]) for (const k of [1, .3]) {
    const before = Uint8ClampedArray.from(im.data), out = run(im, o.id, o.id === 'fit' ? { width: 40, height: 30 } : {}, { k }); good(out, o.id); assert.deepEqual(im.data, before, o.id);
  }
});

test('選べる物を全部選んでも動く', () => {
  for (const o of OPS) for (const p of o.params) { const tries = p.type === 'choice' ? p.options.map(([v]) => v) : p.type === 'toggle' ? [true, false] : p.type === 'range' ? [p.min, p.max] : p.type === 'color' && p.none ? [''] : []; for (const v of tries) good(run(art(40, 30), o.id, { [p.key]: v, ...(o.id === 'fit' ? { width: 40, height: 30 } : {}) }), `${o.id}.${p.key}=${v}`); }
});

test('見本はどれも動く', () => { for (const p of PRESETS) good(runSteps(art(), p.steps, { palette, k: .5 }), p.name); });

test('縁は、決めた太さだけ外へ広がる', () => {
  const im = { data: new Uint8ClampedArray(21 * 21 * 4), w: 21, h: 21 }; im.data.set([255, 0, 0, 255], (10 * 21 + 10) * 4);
  const o = run(im, 'outline', { width: 5, ink: '橙' }), c = (o.w - 1) / 2; assert.deepEqual(at(o, c, c), [255, 0, 0, 255]); assert.deepEqual(at(o, c + 4, c), [...toRgb(palette['橙']), 255]); assert.equal(at(o, c + 7, c)[3], 0);
});
test('距離は、ななめでもまっすぐ測る', () => { const a = new Float32Array(100); a[0] = 1; const d = distance(a, 10, 10); assert.ok(Math.abs(d[4 * 10 + 3] - 5) < .01); assert.equal(distance(new Float32Array(9), 3, 3)[4], 1e5); });
test('余白を切ると、絵の大きさになる', () => { const o = run(art(), 'trim', { margin: 3 }); assert.ok(Math.abs(o.w - 61) <= 1 && Math.abs(o.h - 61) <= 1); });
test('色数を減らすと、その数より多い色は出ない', () => { for (const d of ['none', 'mesh', 'spread']) { const o = run(art(), 'limit', { count: 5, dither: d }), s = new Set(); for (let q = 0; q < o.data.length; q += 4) if (o.data[q + 3]) s.add(o.data.slice(q, q + 3).join()); assert.ok(s.size <= 5 && s.size > 1, `${d} ${s.size}`); } });
test('継ぎ目をなくすと、左右の端がつながる', () => {
  const w = 80, h = 60, data = new Uint8ClampedArray(w * h * 4); for (let i = 0; i < w * h; i++) data.set([i % w * 3, (i / w | 0) * 4, 90, 255], i * 4);
  const o = run({ data, w, h }, 'seamless', { overlap: 30 }); assert.ok(Math.abs(at(o, 0, 20)[0] - at(o, o.w - 1, 20)[0]) < 12); assert.ok(Math.abs(at(o, 20, 0)[1] - at(o, 20, o.h - 1)[1]) < 14);
});
test('紙に描いた線は、紙が透明になり線だけ残る', () => {
  const w = 200, h = 120, data = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = 230 - x * .5; data.set(y > 58 && y < 63 && x > 20 && x < 180 ? [v * .3, v * .3, v * .35, 255] : [v, v, v * .93, 255], (y * w + x) * 4); }
  const o = run({ data, w, h }, 'ink'); assert.ok(at(o, 30, 60)[3] > 220 && at(o, 170, 60)[3] > 220); assert.equal(at(o, 30, 20)[3], 0); assert.equal(at(o, 170, 100)[3], 0);
});
test('同じ乱れ方なら同じ絵、コマが違えば違う絵になる', () => { const a = run(art(), 'wobble'), b = run(art(), 'wobble'), c = run(art(), 'wobble', {}, { frame: 1 }); assert.deepEqual(a.data, b.data); assert.notDeepEqual(a.data, c.data); assert.equal(canMove([newStep('wobble')]), true); assert.equal(canMove([newStep('paint')]), false); });
test('切った加工は飛ばし、使い回しても結果は同じ', () => { const cache = new Map(), steps = [newStep('paint'), { ...newStep('back'), on: false }, newStep('outline')], a = runSteps(art(), steps, { palette, cache, key: 'x' }), b = runSteps(art(), steps, { palette, cache, key: 'x' }); assert.equal(a, b); assert.equal(at(a, 0, 0)[3], 0); assert.equal(cache.size, 2); });
test('こわれた加工の並びは、使える所だけ読む', () => { const s = cleanSteps([{ op: 'ない' }, null, { op: 'outline', params: { width: 9999, ink: 'ない色', rough: 'x' } }], palette); assert.equal(s.length, 1); assert.equal(s[0].params.width, 80); assert.equal(s[0].params.ink, '白'); assert.deepEqual(cleanSteps('x', palette), []); });

test('模様と枠はどれも作れる', () => { for (const m of MAKERS) { const g = newMake(m.id); if ('width' in g.params) { g.params.width = 160; g.params.height = 90; } good(makeImage(g, { palette }), m.id); for (const p of m.params) if (p.type === 'choice') for (const [v] of p.options) good(makeImage({ id: m.id, params: { ...g.params, [p.key]: v } }, { palette }), m.id); } });
test('模様は、端と端がつながる', () => { // 1つ分の左端のとなりは右端。柄の式が、1つ分ずれても同じ値になるかで見る
  for (const m of MAKERS.filter((q) => q.at)) { const p = { ...newMake(m.id).params }, [w, h] = m.box; for (let i = 0; i < 60; i++) { const t = (i + .37) / 61, e = 1e-4; assert.ok(Math.abs(m.at(e, t * h, p) - m.at(w - e, t * h, p)) < .12 || m.id === 'ichimatsu' || m.id === 'stripe' || m.id === 'yagasuri', `${m.id} 横`); assert.ok(Math.abs(m.at(t * w, e, p) - m.at(t * w, h - e, p)) < .12 || ['ichimatsu', 'stripe', 'uroko', 'yagasuri', 'seigaiha'].includes(m.id), `${m.id} 縦`); } }
});
test('枠の角の外は、どこで切っても同じ（伸ばしても形がくずれない）', () => {
  for (const [kind] of makerOf('frame').params.find((p) => p.key === 'kind').options) for (const inner of [0, 3]) {
    const p = { ...newMake('frame').params, kind, inner, corner: 26 }, n = frameSlice(p), im = makeImage({ id: 'frame', params: p }, { palette });
    for (let y = 0; y < im.h; y++) assert.deepEqual(at(im, n, y), at(im, im.w >> 1, y), `${kind} 横 ${y}`);
    for (let x = 0; x < im.w; x++) assert.deepEqual(at(im, x, n), at(im, x, im.h >> 1), `${kind} 縦 ${x}`);
  }
});

test('動くPNGの中身が正しい', () => {
  const f = [art(20, 16), art(20, 16)], b = Buffer.from(apng(f)), seen = []; let p = 8; assert.equal(b.readUInt32BE(0), 0x89504e47);
  while (p < b.length) { const n = b.readUInt32BE(p), type = b.toString('latin1', p + 4, p + 8); seen.push(type); if (type === 'IDAT') { const raw = inflateSync(b.subarray(p + 8, p + 8 + n)); assert.equal(raw.length, 16 * 81); assert.deepEqual([...raw.subarray(1 + 8 * 81 + 40, 5 + 8 * 81 + 40)], at(f[0], 10, 8)); } p += n + 12; }
  assert.deepEqual(seen, ['IHDR', 'acTL', 'fcTL', 'IDAT', 'fcTL', 'fdAT', 'IEND']);
});
test('1枚に並べた絵の場所は、表のとおり', () => { const s = sheet([{ name: 'a', image: art(20, 16) }, { name: 'a', image: art(90, 70) }, { name: 'b', image: art() }]); assert.deepEqual(Object.keys(s.places), ['a', 'a-2', 'b']); const q = s.places['a-2']; assert.deepEqual(at(s.image, q.x + 45, q.y + 40), at(art(), 45, 40)); });
test('SVGの色は、縁の中間の色を使わない', () => {
  const w = 40, h = 20, data = new Uint8ClampedArray(w * h * 4), a = [29, 48, 63], b = [241, 165, 76], mid = [135, 106, 70]; for (let i = 0; i < w * h; i++) data.set([...(i % w < 20 ? a : i % w === 20 ? mid : b), 255], i * 4);
  assert.deepEqual(flatColors({ data, w, h }, [a, mid, b]), [a, b]);
});
