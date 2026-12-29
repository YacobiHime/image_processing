import test from 'node:test';
import assert from 'node:assert/strict';
import { bleed, extreme, grow, mode5, resize } from '../src/core/filters.js';
import { draftProfile, prepare, recolor } from '../src/core/recolor.js';
import { DEFAULTS, KINDS, dotImage, dotNames, dotSvg, makeDot } from '../src/core/materials.js';
import { BUILTIN, checkProfiles, matchProfile } from '../src/core/profiles.js';
import { faceCells, produce } from '../src/core/pipeline.js';
import { cutByEdge, hasBackground } from '../src/core/cutout.js';
import { toRgb } from '../src/core/color.js';

/** 透明な地に、橙の髪・肌・紺の服の人の形を描いた絵 */
function person(w = 120, h = 200, bg = null) {
  const data = new Uint8ClampedArray(w * h * 4);
  const put = (x, y, c) => data.set([...c, 255], (y * w + x) * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (bg) put(x, y, bg);
    if (Math.hypot(x - 60, y - 50) < 40) put(x, y, [250, 170, 170]);
    if (Math.hypot(x - 60, y - 60) < 25) put(x, y, [250, 240, 230]);
    if (y > 90 && Math.abs(x - 60) < 20 + (y - 90) * .3) put(x, y, [50, 80, 110]);
  }
  return { data, w, h };
}
const momoka = BUILTIN.characters.momoka, palette = BUILTIN.palette;
const nameAt = (r, x, y) => r.names[r.base[y * r.w + x]];

test('色の表のとおりに、髪・肌・服を塗り分ける', () => {
  const r = recolor(prepare(person()), momoka, palette);
  assert.equal(nameAt(r, 60, 20), '橙'); assert.equal(nameAt(r, 60, 60), '肌'); assert.equal(nameAt(r, 60, 150), '灰青');
  assert.equal(r.alpha[0], 0);
});

test('5種類とも作れて、元の絵は変わらない', () => {
  const im = person(), before = Uint8ClampedArray.from(im.data);
  const out = produce(im, { id: 'a', who: momoka, palette, kinds: KINDS.map((k) => k.id), settings: { scale: 1, cols: 30 } });
  assert.deepEqual(Object.keys(out).sort(), KINDS.map((k) => k.id).sort());
  assert.deepEqual(im.data, before);
  assert.equal(out.print.w, 120); assert.equal(out.sticker.w, 120 + DEFAULTS.stickerWidth * 4); assert.equal(out.dot.cols, 30); assert.equal(out.dot.rows, 50);
});

test('出した絵の色は、色の表にある色だけ', () => {
  const ok = new Set(Object.values(palette).map((h) => toRgb(h).join())), out = produce(person(), { id: 'a', who: momoka, palette, kinds: ['print', 'line', 'silhouette', 'sticker'], settings: { scale: 1 } });
  for (const im of Object.values(out)) for (let i = 0; i < im.data.length; i += 4) if (im.data[i + 3]) assert.ok(ok.has([im.data[i], im.data[i + 1], im.data[i + 2]].join()));
});

test('ドットを手で直した所が、PNGにもSVGにも出る', () => {
  const dot = makeDot(recolor(prepare(person()), momoka, palette), 20), cells = dotNames(dot, { 0: '茶' });
  assert.equal(cells[0], '茶'); assert.equal(dotNames(dot)[0], '');
  const im = dotImage(cells, 20, palette, 3); assert.equal(im.w, 60); assert.deepEqual([...im.data.slice(0, 4)], [...toRgb(palette['茶']), 255]);
  assert.match(dotSvg(cells, 20, palette), /#c8742f" d="M0 0h1v1h-1z/);
  const erased = cells.findIndex(Boolean); assert.equal(dotNames(dot, { [erased + 1]: '' })[erased + 1], '');
});

test('目と口の四角を、切り抜いたあとの升に直す', () => {
  assert.deepEqual(faceCells([340, 280, 520, 440], [80, 0, 720, 1300], 64), [26, 28, 44, 44]);
  assert.equal(faceCells(null, [0, 0, 1, 1], 1), null);
});

test('下書きは、使われている色だけから作る', () => {
  const d = draftProfile(person(), palette);
  assert.ok(d.parts.length >= 3 && d.parts.length <= 22);
  assert.ok(d.parts.every(([hex, name]) => /^#[0-9a-f]{6}$/.test(hex) && name in palette));
  assert.deepEqual(draftProfile({ data: new Uint8ClampedArray(16), w: 2, h: 2 }, palette).parts, [['#808080', '灰青']]);
});

test('名前から色の表を選ぶ', () => {
  assert.equal(matchProfile('hanane-smile.webp', BUILTIN.characters), 'hanane'); assert.equal(matchProfile('x.png', BUILTIN.characters), null);
});

test('組み込みの色の表は、書き出して読み込んでも同じ', () => {
  const again = checkProfiles(JSON.parse(JSON.stringify(BUILTIN)));
  assert.deepEqual(again.palette, BUILTIN.palette); assert.deepEqual(again.characters.hanane, BUILTIN.characters.hanane);
});

test('おかしな色の表は、理由を添えて断る', () => {
  assert.throws(() => checkProfiles({}), /色の表のファイルではありません/);
  assert.throws(() => checkProfiles({ palette: { a: 'red' }, characters: {} }), /#rrggbb/);
  assert.throws(() => checkProfiles({ palette, characters: { x: { parts: [['#ffffff', 'ない色']] } } }), /ない色/);
  assert.throws(() => checkProfiles({ palette, characters: { x: { parts: [] } } }), /1つもありません/);
});

test('ふちの色で背景を消し、中の同じ色は残す', () => {
  const im = person(120, 200, [250, 240, 230]); // 肌と同じ色の背景
  assert.equal(hasBackground(im), true); assert.equal(hasBackground(person()), false);
  const cut = cutByEdge(im, 20), a = (x, y) => cut[(y * 120 + x) * 4 + 3];
  assert.equal(a(0, 0), 0); assert.equal(a(60, 60), 255); assert.equal(a(60, 20), 255);
});

test('下書きは、同じ色の少し暗い所をかげにする', () => {
  const im = person(); for (let y = 68; y < 80; y++) for (let x = 50; x < 70; x++) im.data.set([225, 205, 195, 255], (y * 120 + x) * 4);
  assert.ok(draftProfile(im, palette).parts.some((p) => p.length === 3));
});

test('フィルターの基本', () => {
  assert.deepEqual([...grow(Uint8Array.from([0, 0, 0, 1, 0, 0]), 6, 1, 2)], [0, 1, 1, 1, 1, 1]);
  assert.deepEqual([...extreme(Uint8Array.from([0, 0, 9, 0, 0]), 5, 1, 1)], [0, 9, 9, 9, 0]);
  const idx = new Uint8Array(49).fill(3); idx[24] = 7; assert.equal(mode5(idx, 7, 7)[24], 3);
  const flat = new Uint8ClampedArray(400).fill(200); assert.ok(resize(flat, 10, 10, 15, 7).every((v) => v === 200));
  const px = new Uint8ClampedArray(12); px.set([10, 20, 30, 255], 4); const b = bleed(px, 3, 1); assert.equal(b[0], 10); assert.equal(b[3], 0);
});
