import { DEFAULTS, KINDS, dotImage, dotNames } from './core/materials.js';
import { BUILTIN, checkProfiles, clone, matchProfile } from './core/profiles.js';
import { CORE_COLORS } from './core/recolor.js';
import { hasBackground } from './core/cutout.js';
import { isHex, toHex } from './core/color.js';
import { crop } from './core/filters.js';
import { canMove, cleanSteps } from './core/studio/recipe.js';
import { createStudio } from './studio.js';
import { button, el, isDark, swatches } from './ui.js';
import { ANY_SVG, download, moving, saveFiles, sheetFiles, toCanvas, toFiles } from './save.js';
import { frameCss, frameSlice, makerOf } from './core/studio/make.js';

const $ = (id) => document.getElementById(id), STORE = 'tachie-kobo:v1', MAX_SIDE = 3000;

// ---- 覚えておくこと ----
const state = { palette: clone(BUILTIN.palette), characters: clone(BUILTIN.characters), settings: { ...DEFAULTS }, items: [], current: null, kind: 'print', tool: 'color', mode: 'portrait', recipes: [], part: -1, brush: '紺', desk: 'auto' };
/** 覚えた組み合わせを読む。使えない物は飛ばす。 */
function readRecipes(raw) { return (Array.isArray(raw) ? raw : []).filter((r) => r && typeof r.name === 'string' && r.name.trim()).slice(0, 60).map((r) => ({ name: r.name.trim().slice(0, 40), steps: cleanSteps(r.steps, state.palette) })).filter((r) => r.steps.length); }
try {
  const kept = JSON.parse(localStorage.getItem(STORE));
  if (kept) {
    const t = checkProfiles(kept); state.palette = t.palette; state.characters = { ...clone(BUILTIN.characters), ...t.characters };
    state.recipes = readRecipes(kept.recipes); if (kept.mode === 'studio') state.mode = 'studio';
    for (const [k, v] of Object.entries(DEFAULTS)) if (typeof kept.settings?.[k] === typeof v) state.settings[k] = kept.settings[k];
    for (const k of ['lineColor', 'silhouetteColor', 'stickerColor']) if (!(state.settings[k] in state.palette)) state.settings[k] = DEFAULTS[k];
    if (state.settings.background && !(state.settings.background in state.palette)) state.settings.background = '';
  }
} catch { /* こわれた記録は使わず、はじめの設定で始める */ }
const keep = () => { try { localStorage.setItem(STORE, JSON.stringify({ palette: state.palette, characters: state.characters, settings: state.settings, recipes: state.recipes, mode: state.mode })); } catch { /* 残せなくても使える */ } };
const item = () => state.items.find((i) => i.id === state.current);
const who = (it = item()) => state.characters[it.profile];
// 拡大した絵では、色の表に書いた範囲も同じだけ広げて使う
// 切り抜いて拡大した絵では、切り抜いた分もずらす。unitが0の絵は、色の表の範囲と場所が合わないので使わない
const wide = (b, it) => (b && it.unit ? b.map((v, i) => v * it.unit - it.origin[i & 1]) : undefined), narrow = (b, it) => b.map((v, i) => Math.round((v + it.origin[i & 1]) / it.unit));
const fullBox = (it) => [0, 0, it.w, it.h];
const editKey = (it) => `${(it.box ?? fullBox(it)).join()}|${state.settings.cols}`;

let toastTimer;
const toast = (text, ms = 4000) => { $('toast').textContent = text; clearTimeout(toastTimer); if (ms) toastTimer = setTimeout(() => { $('toast').textContent = ''; }, ms); };

// ---- 裏で働く処理 ----
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }), waiting = new Map(); let callNo = 0;
worker.onmessage = ({ data: { no, value, error } }) => { const w = waiting.get(no); waiting.delete(no); if (error) w.ng(new Error(error)); else w.ok(value); };
worker.onerror = () => { for (const w of waiting.values()) w.ng(new Error('処理が止まりました。ページを開き直してください。')); waiting.clear(); };
const ask = (type, m = {}) => new Promise((ok, ng) => { waiting.set(++callNo, { ok, ng }); worker.postMessage({ no: callNo, type, ...m }); });
const jobFor = (it, kinds) => ({ id: it.id, box: it.box ?? fullBox(it), face: it.face, who: who(it), palette: state.palette, settings: state.settings, kinds });

// ---- 絵を開く ----
async function openFiles(files) {
  const list = [...files].filter((f) => f.type.startsWith('image/'));
  if (!list.length) { toast('画像のファイルを選んでください（PNG・WebP・JPEG）。'); return; }
  for (const f of list) {
    try {
      const bmp = await createImageBitmap(f), k = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height)), w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
      const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(bmp, 0, 0, w, h); bmp.close();
      await addItem({ name: f.name.replace(/\.[^.]+$/, '') || '絵', image: { data: g.getImageData(0, 0, w, h).data, w, h } });
      if (k < 1) toast(`大きい絵なので、長い辺を${MAX_SIDE}pxに縮めて開きました。`);
    } catch { toast(`「${f.name}」を開けませんでした。画像がこわれているか、対応していない形です。`); }
  }
  renderAll();
}
/** 絵を1枚足して、それを選ぶ。 */
async function addItem({ name, image, make = null, from = null }) {
  const it = { id: crypto.randomUUID(), name, w: image.w, h: image.h, image, original: image, canvas: toCanvas(image), box: null, face: null, edits: {}, profile: null, unit: from?.unit ?? 1, origin: from?.origin ?? [0, 0], background: hasBackground(image), tolerance: 28, make, steps: [], past: [], start: 'src', version: 0 };
  await ask('set', { id: it.id, image }); if (!make) { it.profile = matchProfile(name, state.characters) || null; if (it.profile) fitProfile(it); }
  state.items.push(it); state.current = it.id; state.part = -1; studio.reset(); return it;
}
/** 立ち絵の素材を作るのに要る、色の表を決める。合う表がなければ下書きする。 */
async function needProfile(it) {
  if (it.profile) return;
  let profile = matchProfile(it.name, state.characters);
  if (!profile) { const draft = await ask('draft', { id: it.id, palette: state.palette }); if (it.profile) return; profile = freeName(it.name); state.characters[profile] = { ...draft, files: [it.name], crops: {} }; it.fresh = true; }
  it.profile = profile; fitProfile(it); keep();
}
/** 絵の中身だけを入れ替える(大きさが変わってもよい)。 */
async function replaceImage(it, image) { it.image = it.original = image; it.w = image.w; it.h = image.h; it.canvas = toCanvas(image); it.version++; it.box = null; await ask('set', { id: it.id, image }); if (it === item()) renderSource(); }
const freeName = (n) => { let s = n, i = 2; while (s in state.characters) s = `${n} ${i++}`; return s; };
const inside = (b, it) => b && b[0] >= 0 && b[1] >= 0 && b[2] <= it.w && b[3] <= it.h && b[2] > b[0] && b[3] > b[1];
function fitProfile(it) { const f = wide(who(it).face, it); it.face = inside(f, it) ? f : null; }
async function setImage(it, data) {
  it.image = { data, w: it.w, h: it.h }; it.version++; it.canvas = toCanvas(it.image); it.background = hasBackground(it.image); await ask('set', { id: it.id, image: it.image });
  if (it.fresh) state.characters[it.profile] = { ...who(it), ...await ask('draft', { id: it.id, palette: state.palette }), files: who(it).files }; // 背景の色を下書きから外す
  keep(); renderAll();
}

// ---- 作る ----
let made = {}, turn = 0, timer;
function refresh(wait = 120) { if (state.mode === 'studio') { studio.refresh(wait); return; } clearTimeout(timer); const t = ++turn; $('busy').hidden = false; timer = setTimeout(() => build(t), wait); }
async function build(t) {
  const it = item(); if (!it) return;
  try {
    await needProfile(it); if (t !== turn) return;
    const first = await ask('produce', jobFor(it, [state.kind])); if (t !== turn) return;
    if (made.id !== it.id) made = { id: it.id }; Object.assign(made, first); drawOut();
    const rest = await ask('produce', jobFor(it, KINDS.map((k) => k.id).filter((k) => k !== state.kind))); if (t !== turn) return;
    Object.assign(made, rest); drawThumbs(); $('busy').hidden = true;
  } catch (e) { if (t === turn) { $('busy').hidden = true; toast(`作れませんでした。${e.message}`); } }
}
const cellsOf = (it, dot) => dotNames(dot, it.edits[editKey(it)]);
const imageOf = (kind, zoom = 1) => (kind === 'dot' ? dotImage(cellsOf(item(), made.dot), made.dot.cols, state.palette, zoom) : made[kind]);
function drawOut() {
  const out = $('out'), m = made[state.kind]; if (!m || state.mode !== 'portrait') return; out.style.imageRendering = '';
  const zoom = state.kind === 'dot' ? Math.max(4, Math.min(16, Math.floor(1100 / Math.max(m.cols, m.rows)))) : 1, bg = state.settings.background ? state.palette[state.settings.background] : null;
  const c = toCanvas(imageOf(state.kind, zoom), bg); out.width = c.width; out.height = c.height; const g = out.getContext('2d'); g.drawImage(c, 0, 0);
  if (state.kind === 'dot') { g.fillStyle = 'rgb(128 128 128 / .22)'; for (let x = 0; x <= m.cols; x++) g.fillRect(x * zoom, 0, 1, out.height); for (let y = 0; y <= m.rows; y++) g.fillRect(0, y * zoom, out.width, 1); }
  showDesk();
}
function drawThumbs() {
  for (const b of $('kinds').children) {
    const m = made[b.dataset.kind]; if (!m) continue;
    const c = toCanvas(imageOf(b.dataset.kind)), t = b.querySelector('canvas'), k = Math.min(1, 240 / Math.max(c.width, c.height)); t.width = Math.max(1, c.width * k); t.height = Math.max(1, c.height * k);
    const g = t.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, t.width, t.height);
  }
}

// ---- 元の絵 ----
const NOTES = { color: '直したい色の所を押すと、塗る色を選べます。', crop: '残したい所を、斜めになぞって囲みます。', face: '目と口が入るように囲むと、ドットの顔がくずれにくくなります。', drop: '絵を押すと、その色が「変えたい色」になります。' };
const toolNow = () => (state.mode === 'portrait' ? state.tool === 'drop' ? 'color' : state.tool : studio.usesFree() ? 'drop' : 'crop');
let drag = null, glow = null;
/** 余白を除いた、絵そのものの場所 */
function placed(canvas) { const r = canvas.getBoundingClientRect(), k = Math.min(r.width / canvas.width, r.height / canvas.height), w = canvas.width * k, h = canvas.height * k; return { x: r.left + (r.width - w) / 2, y: r.top + (r.height - h) / 2, k }; }
const pointOn = (canvas, e) => { const p = placed(canvas); return [(e.clientX - p.x) / p.k, (e.clientY - p.y) / p.k]; };
function drawSrc() {
  const it = item(), c = $('src'); if (!it) return;
  c.width = it.w; c.height = it.h; c.style.touchAction = ['color', 'drop'].includes(toolNow()) ? 'auto' : 'none'; const g = c.getContext('2d'); g.drawImage(it.canvas, 0, 0);
  if (glow) g.drawImage(glow, 0, 0);
  const lw = Math.max(2, 2.5 / placed(c).k), rect = (b, color, dash) => { g.strokeStyle = color; g.lineWidth = lw; g.setLineDash(dash ? [lw * 3, lw * 2] : []); g.strokeRect(b[0] + lw / 2, b[1] + lw / 2, b[2] - b[0] - lw, b[3] - b[1] - lw); };
  const box = drag && toolNow() === 'crop' ? drag.box : it.box, face = drag && toolNow() === 'face' ? drag.box : it.face;
  if (box) { g.fillStyle = 'rgb(20 35 47 / .72)'; g.beginPath(); g.rect(0, 0, it.w, it.h); g.rect(box[0], box[1], box[2] - box[0], box[3] - box[1]); g.fill('evenodd'); rect(box, '#fffdf5'); }
  if (face && toolNow() === 'face') rect(face, '#f1a54c', true);
}
$('src').addEventListener('pointerdown', (e) => {
  const it = item(), [x, y] = pointOn($('src'), e); if (!it || e.button) return;
  const on = x >= 0 && y >= 0 && x < it.w && y < it.h;
  if (toolNow() === 'drop') { const i = (Math.floor(y) * it.w + Math.floor(x)) * 4, d = it.image.data; if (on && d[i + 3]) studio.pickColor(toHex(d[i], d[i + 1], d[i + 2])); return; }
  if (toolNow() === 'color') { if (x >= 0 && y >= 0 && x < it.w && y < it.h) pickAt(it, Math.floor(x), Math.floor(y)); return; }
  $('src').setPointerCapture(e.pointerId); drag = { from: [x, y], box: null };
});
$('src').addEventListener('pointermove', (e) => {
  if (!drag) return; const it = item(), [x, y] = pointOn($('src'), e), lim = (v, m) => Math.round(Math.max(0, Math.min(m, v))), [a, b] = drag.from;
  drag.box = [lim(Math.min(a, x), it.w), lim(Math.min(b, y), it.h), lim(Math.max(a, x), it.w), lim(Math.max(b, y), it.h)]; drawSrc();
});
const endDrag = (ok) => { if (!drag) return; const b = drag.box, it = item(); drag = null; if (ok && b && b[2] - b[0] >= 8 && b[3] - b[1] >= 8) { it[toolNow() === 'crop' ? 'box' : 'face'] = b; renderSource(); refresh(); } else drawSrc(); };
$('src').addEventListener('pointerup', () => endDrag(true)); $('src').addEventListener('pointercancel', () => endDrag(false));
async function pickAt(it, x, y) {
  const hit = await ask('pick', { id: it.id, who: who(it), palette: state.palette, x, y }).catch(() => null);
  if (!hit) { state.part = -1; glow = null; renderColors(); drawSrc(); return; }
  const i = (y * it.w + x) * 4, d = it.image.data; state.part = hit.part; state.seen = toHex(d[i], d[i + 1], d[i + 2]); renderColors(); $('colors').querySelector('.picked')?.scrollIntoView({ block: 'nearest' });
  const im = new Uint8ClampedArray(hit.mask.length * 4); for (let k = 0; k < hit.mask.length; k++) if (hit.mask[k] && ((k % it.w) + ((k / it.w) | 0)) % 8 < 4) im.set([255, 253, 245, 200], k * 4);
  glow = toCanvas({ data: im, w: it.w, h: it.h }); const mine = glow; drawSrc(); setTimeout(() => { if (glow === mine) { glow = null; drawSrc(); } }, 1400);
}
const CROP_NAMES = { bust: '上半身', head: '顔', eyes: '目元' };
function renderSource() {
  const it = item(), tool = toolNow(), portrait = state.mode === 'portrait', p = who(it), set = (box) => () => { it.box = box; renderSource(); refresh(0); };
  $('maker-box').hidden = !it.make || portrait; $('source-stage').hidden = !$('maker-box').hidden; $('tools').hidden = !portrait; $('tool-note').hidden = !$('maker-box').hidden;
  if (it.make && !portrait) $('maker-box').replaceChildren(...studio.makerPanel(it));
  for (const b of document.querySelectorAll('[data-tool]')) b.setAttribute('aria-pressed', b.dataset.tool === tool);
  $('tool-note').textContent = NOTES[tool];
  const same = (b) => String(it.box ?? '') === String(b ?? '');
  $('crops').replaceChildren(...(tool === 'crop' && !$('source-stage').hidden && (portrait || it.box || p) ? [
    button('全体', set(null), { 'aria-pressed': String(same(null)) }),
    ...Object.entries(p?.crops ?? {}).map(([k, b]) => [k, wide(b, it)]).filter(([, b]) => inside(b, it)).map(([k, b]) => button(CROP_NAMES[k] ?? k, set(b), { 'aria-pressed': String(same(b)) })),
    p && it.box && it.unit > 0 && button('この範囲を覚える', () => { const n = prompt('範囲の名前', '顔')?.trim(); if (!n) return; const key = Object.keys(CROP_NAMES).find((k) => CROP_NAMES[k] === n) ?? n; (p.crops ??= {})[key] = narrow(it.box, it); keep(); renderSource(); }, { class: 'plain' }),
  ] : tool === 'face' && it.face ? [
    button('囲みを外す', () => { it.face = null; renderSource(); refresh(0); }, { class: 'plain' }),
    it.unit > 0 && button('この位置を覚える', () => { p.face = narrow(it.face, it); keep(); toast('同じ色の表を使う絵では、次からここを使います。'); }, { class: 'plain' }),
  ] : []).filter(Boolean));
  renderCut(it); drawSrc();
  $('items').replaceChildren(...(state.items.length > 1 ? state.items.map((q) => {
    const t = el('canvas'), k = 130 / Math.max(q.w, q.h); t.width = Math.max(1, q.w * k); t.height = Math.max(1, q.h * k); t.getContext('2d').drawImage(q.canvas, 0, 0, t.width, t.height);
    return el('div', {}, el('button', { type: 'button', class: 'pick', title: q.name, 'aria-label': q.name, 'aria-pressed': String(q.id === it.id), onclick: () => { state.current = q.id; state.part = -1; glow = null; studio.reset(); renderAll(); } }, t), el('button', { type: 'button', class: 'del', text: '×', 'aria-label': `${q.name}を閉じる`, onclick: () => closeItem(q) }));
  }) : []));
}
function closeItem(q) { state.items = state.items.filter((i) => i !== q); ask('drop', { id: q.id }); if (state.current === q.id) state.current = state.items[0]?.id ?? null; renderAll(); }
let ai, aiBusy = false;
function renderCut(it) {
  const cut = it.image !== it.original, bg = (it.background || cut) && !it.make;
  const range = el('input', { type: 'range', min: '4', max: '90', value: String(it.tolerance), 'aria-label': '消える色の広さ', onchange: (e) => { it.tolerance = +e.target.value; edge(); } });
  const edge = async () => { await ask('set', { id: it.id, image: it.original }); it.cutBy = 'edge'; await setImage(it, await ask('cut', { id: it.id, tolerance: it.tolerance })); };
  const b = it.box ?? [0, 0, it.w, it.h], large = Math.max(b[2] - b[0], b[3] - b[1]) * 2 <= 4096;
  $('cut').replaceChildren(...[
    bg && el('p', { text: cut ? '背景を消しました。' : state.mode === 'portrait' ? '背景が付いています。先に消すと、きれいに作れます。' : '背景が付いています。人物や物だけを使うときは消します。' }),
    bg && el('div', { class: 'row' }, button('1色の背景を消す', edge, { disabled: aiBusy }), button('AIで消す', () => byAi(it, 'cut'), { disabled: aiBusy }), cut && button('戻す', () => { it.cutBy = null; setImage(it, it.original.data).then(() => { it.image = it.original; renderSource(); }); }, { disabled: aiBusy })),
    bg && it.cutBy === 'edge' && el('label', { class: 'note' }, '消える色の広さ', range),
    bg && el('p', { class: 'note', text: '「AIで消す」は、初めて使うときに約176MBを取り込みます。絵は送りません。' }),
    !it.make && el('div', { class: 'row' }, button(it.box ? '切り抜いた所を2倍に拡大' : '2倍にきれいに拡大', () => byAi(it, 'large'), { id: 'enlarge', disabled: aiBusy || !large, title: 'アニメの絵に向いたAIで、線をぼかさずに広げます' })),
    !it.make && !large && el('p', { class: 'note', text: '拡大できるのは、長い辺が2048pxまでの絵です。使う所を囲むと、そこだけを拡大できます。' }),
    el('p', { class: 'note', id: 'ai-note', role: 'status' }),
  ].filter(Boolean));
  $('cut').hidden = it.make && state.mode === 'studio';
}
function byAi(it, task) {
  const part = it.box ? [...it.box] : [0, 0, it.w, it.h];
  aiBusy = true; renderCut(it); ai ??= new Worker(new URL('./ai-worker.js', import.meta.url), { type: 'module' });
  const note = (t) => { const n = $('ai-note'); if (n) n.textContent = t; }, end = () => { aiBusy = false; if (item()) renderCut(item()); }, name = task === 'cut' ? '背景を消す' : '拡大する';
  ai.onerror = () => { ai.terminate(); ai = null; end(); toast(`AIを動かせなかったので、${name}ことができませんでした。`, 7000); };
  ai.onmessage = async ({ data: { note: t, value, error } }) => {
    if (t) { note(t); return; }
    if (error) { end(); toast(`AIで${name}ことができませんでした。${task === 'cut' ? '通信を確かめて、' : ''}もう一度押してください。（${error}）`, 8000); return; }
    aiBusy = false; if (!state.items.includes(it)) { end(); return; }
    if (task === 'cut') { it.cutBy = 'ai'; await setImage(it, value.data); return; }
    const big = await addItem({ name: `${it.name}-2倍`, image: value, from: { unit: it.unit * 2, origin: it.origin.map((v, i) => (v + part[i]) * 2) } }); big.profile = it.profile; if (big.profile) fitProfile(big);
    big.steps = JSON.parse(JSON.stringify(it.steps)); big.start = it.start; renderAll(); toast('拡大した絵を、新しい絵として開きました。');
  };
  note('用意しています'); ai.postMessage({ task, image: task === 'cut' ? it.original : crop(it.image.data, it.w, it.h, part), times: 2 });
}

// ---- 色 ----
const names = () => Object.keys(state.palette);
const swatchRow = (now, pick, none) => swatches(state.palette, now, pick, { none });
function changed() {
  if (state.mode === 'studio') { keep(); studio.renderPanel(); if (item().make) { renderSource(); studio.remake(item()); } else refresh(); return; }
  item().fresh = false; keep(); renderColors(); renderFinish(); renderBrush(); refresh(); }
function renderColors() {
  const it = item(), p = who(it); if (!p) return; $('panel-title').textContent = '色'; $('finish-title').hidden = false;
  const part = p.parts[state.part], builtin = BUILTIN.characters[it.profile];
  const use = el('select', { id: 'profile', onchange: (e) => { it.profile = e.target.value; it.fresh = false; state.part = -1; fitProfile(it); renderSource(); renderColors(); refresh(0); } }, ...Object.entries(state.characters).map(([id, c]) => el('option', { value: id, text: c.label ?? id, selected: id === it.profile })));
  const redraft = async () => { const d = await ask('draft', { id: it.id, palette: state.palette }), id = freeName(it.name); state.characters[id] = { ...d, files: [it.name], crops: {} }; it.profile = id; it.fresh = true; it.face = null; state.part = -1; keep(); renderAll(); };
  const add = () => { p.parts.push([state.seen, part[1], ...(part[2] ? [part[2]] : [])]); state.part = p.parts.length - 1; changed(); };
  $('colors').replaceChildren(...[
    el('div', { class: 'field' }, el('label', { for: 'profile', text: '色の表' }), use),
    part ? el('div', { class: 'picked' },
      el('p', {}, el('span', { class: 'chip', vars: { '--c': part[0] } }), 'を、この色で塗る'), swatchRow(part[1], (n) => { part[1] = n; changed(); }),
      el('p', { text: 'かげの色（網点になる）' }), swatchRow(part[2] ?? '', (n) => { if (n) part[2] = n; else part.length = 2; changed(); }, 'かげなし'),
      el('div', { class: 'row' }, state.seen && state.seen !== part[0] && el('button', { type: 'button', class: 'plain', text: '押した所だけ別の色に分ける', onclick: add }), p.parts.length > 1 && el('button', { type: 'button', class: 'plain', text: 'この色を表から消す', onclick: () => { p.parts.splice(state.part, 1); state.part = -1; changed(); } })),
    ) : el('p', { class: 'note', text: '元の絵か、下の色を押すと、塗る色を変えられます。左上が元の色、右下が塗る色です。' }),
    el('div', { class: 'parts' }, ...p.parts.map((q, i) => el('button', { type: 'button', 'aria-label': `${q[0]}を${q[1]}で塗る`, title: `${q[0]} → ${q[1]}${q[2] ? `・かげ ${q[2]}` : ''}`, 'aria-pressed': String(i === state.part), vars: { '--from': q[0], '--to': state.palette[q[1]] }, onclick: () => { state.part = state.part === i ? -1 : i; state.seen = null; renderColors(); } }))),
    p.whiteHair && el('p', { class: 'note', text: 'この表は、白い髪と白い肌を赤みで分けています。' }),
    paletteDetails(),
    details('色の表の保存と読み込み', 'tables', el('div', { class: 'row' },
      el('button', { type: 'button', text: 'この絵の色で新しく作る', onclick: redraft }),
      el('button', { type: 'button', text: '名前を付けて写す', onclick: () => { const n = prompt('色の表の名前', `${p.label ?? it.profile} 2`)?.trim(); if (!n) return; const id = freeName(n), c = clone(p); delete c.label; c.files = [it.name]; state.characters[id] = c; it.profile = id; keep(); renderColors(); } }),
      el('button', { type: 'button', text: builtin ? 'はじめの色に戻す' : 'この表を消す', onclick: () => {
        if (builtin) { state.characters[it.profile] = clone(builtin); for (const q of builtin.parts) for (const n of q.slice(1)) state.palette[n] ??= BUILTIN.palette[n]; state.part = -1; changed(); return; }
        if (!confirm(`色の表「${p.label ?? it.profile}」を消しますか？`)) return;
        const id = it.profile; delete state.characters[id]; for (const q of state.items) if (q.profile === id) { q.profile = matchProfile(q.name, state.characters) ?? 'momoka'; q.fresh = false; fitProfile(q); } state.part = -1; keep(); renderAll();
      } }),
      ...fileButtons())),
  ].filter(Boolean));
}
const fileButtons = () => [
  button('ファイルに書き出す', () => download('colors.json', JSON.stringify({ palette: state.palette, characters: state.characters, recipes: state.recipes }, null, 1), 'application/json')),
  button('ファイルから読み込む', () => $('table-file').click()),
];
const paletteDetails = () => details('塗りに使う色', 'palette', paletteBox());
const tableDetails = () => details('色と組み合わせの保存と読み込み', 'tables', el('div', { class: 'row' }, ...fileButtons()));
const opened = new Set();
const details = (title, id, body) => el('details', { open: opened.has(id), ontoggle: (e) => { if (e.target.open) opened.add(id); else opened.delete(id); } }, el('summary', { text: title }), body);
function paletteBox() {
  const used = (n) => Object.values(state.characters).some((c) => c.parts.some((p) => p.slice(1).includes(n)) || c.eyeColor === n) || JSON.stringify([state.recipes, state.items.map((q) => [q.steps, q.make])]).includes(`:"${n}"`);
  return el('div', {}, el('div', { class: 'palette' }, ...names().map((n) => el('div', {}, el('input', { type: 'color', value: state.palette[n], 'aria-label': `${n}の色`, onchange: (e) => { if (isHex(e.target.value)) { state.palette[n] = e.target.value; changed(); } } }), el('span', { text: n }), !CORE_COLORS.includes(n) && el('button', { type: 'button', text: '消す', 'aria-label': `${n}を消す`, onclick: () => {
    if (used(n)) { toast(`「${n}」は使っている所があるので消せません。`); return; }
    delete state.palette[n]; for (const k of ['lineColor', 'silhouetteColor', 'stickerColor']) if (state.settings[k] === n) state.settings[k] = DEFAULTS[k]; if (state.settings.background === n) state.settings.background = ''; if (state.brush === n) state.brush = '紺'; for (const q of state.items) for (const e of Object.values(q.edits)) for (const i in e) if (e[i] === n) delete e[i]; changed();
  } })))), el('div', { class: 'row', style: 'margin-top:12px' },
  el('button', { type: 'button', text: '色を足す', onclick: () => { const n = prompt('色の名前（例: 桃色）')?.trim(); if (!n) return; if (n in state.palette) { toast('同じ名前の色があります。'); return; } state.palette[n] = state.seen ?? who()?.parts[state.part]?.[0] ?? '#faaaaa'; changed(); } }),
  el('button', { type: 'button', class: 'plain', text: '紺と橙の基準に戻す', onclick: () => { Object.assign(state.palette, BUILTIN.palette); changed(); } })));
}

// ---- 仕上げ ----
const SLIDERS = {
  print: [['pitch', '網点の大きさ', 4, 24, 1], ['shadeAmount', 'かげの濃さ', 0, 100, 1], ['shift', '色のずれ', 0, 8, 1], ['wear', 'インクのかすれ', 0, 100, 1], ['scale', '大きさ', .5, 3, .1]],
  dot: [['cols', '横のドットの数', 16, 160, 1], ['zoom', '書き出すときの1ドット(px)', 1, 24, 1]],
  line: [['lineWidth', '線の太さ', 1, 6, 1], ['scale', '大きさ', .5, 3, .1]],
  silhouette: [['scale', '大きさ', .5, 3, .1]],
  sticker: [['stickerWidth', '縁の太さ', 2, 40, 2], ['pitch', '網点の大きさ', 4, 24, 1], ['shadeAmount', 'かげの濃さ', 0, 100, 1], ['wear', 'インクのかすれ', 0, 100, 1], ['scale', '大きさ', .5, 3, .1]],
};
const COLOR_OF = { line: ['lineColor', '線の色'], silhouette: ['silhouetteColor', '形の色'], sticker: ['stickerColor', '縁の色'] };
const show = (k, v) => (k === 'scale' ? `${v.toFixed(1)}倍` : String(v));
/** 絵を載せる台の色。自動のときは、暗い絵だけを白い台に載せる。 */
const showDesk = () => { $('desk').className = `stage ${state.desk === 'auto' ? (isDark($('out')) ? 'white' : 'navy') : state.desk}`; };
const deskRow = () => el('div', { class: 'field' }, el('span', { text: '見るときの台（書き出しには付かない）' }), el('div', { class: 'row', id: 'desk-row' }, ...[['auto', '自動'], ['navy', '暗い'], ['white', '白'], ['check', '市松']].map(([id, n]) => button(n, () => { state.desk = id; showDesk(); $('desk-row').closest('.field').replaceWith(deskRow()); }, { 'aria-pressed': String(state.desk === id) }))));
function renderFinish() {
  const s = state.settings, own = COLOR_OF[state.kind], after = (wait) => { keep(); refresh(wait); };
  $('finish-title').textContent = `${KINDS.find((k) => k.id === state.kind).name}の仕上げ`;
  $('finish').replaceChildren(...[
    ...SLIDERS[state.kind].map(([k, label, min, max, step]) => { const v = el('span', { text: show(k, s[k]) }); return el('div', { class: 'field' }, el('label', { for: `set-${k}` }, label, v), el('input', { id: `set-${k}`, type: 'range', min: String(min), max: String(max), step: String(step), value: String(s[k]), oninput: (e) => { s[k] = +e.target.value; v.textContent = show(k, s[k]); if (k !== 'zoom') after(180); else keep(); } })); }),
    own && el('div', { class: 'field' }, el('span', { text: own[1] }), swatchRow(s[own[0]], (n) => { s[own[0]] = n; renderFinish(); after(0); })),
    el('div', { class: 'field' }, el('span', { text: '背景の色' }), swatchRow(s.background, (n) => { s.background = n; keep(); renderFinish(); drawOut(); }, '透明')),
    deskRow(),
    el('button', { type: 'button', class: 'plain', text: '仕上げをはじめに戻す', onclick: () => { state.settings = { ...DEFAULTS }; keep(); renderFinish(); refresh(0); } }),
  ].filter(Boolean));
}

// ---- 素材の種類と、ドットの手直し ----
function renderKinds() {
  if (!$('kinds').children.length) $('kinds').append(...KINDS.map((k) => el('button', { type: 'button', 'data-kind': k.id, title: k.note, onclick: () => { state.kind = k.id; renderKinds(); renderBrush(); renderFinish(); drawOut(); if (!made[k.id]) refresh(0); } }, el('canvas'), el('span', { text: k.name }))));
  for (const b of $('kinds').children) b.setAttribute('aria-pressed', b.dataset.kind === state.kind);
}
let strokes = [];
function renderBrush() {
  const b = $('brush'), it = item(); b.hidden = state.kind !== 'dot' || state.mode !== 'portrait'; $('out').style.cursor = b.hidden ? '' : 'crosshair'; $('out').style.touchAction = b.hidden ? 'auto' : 'none'; if (b.hidden) return;
  const edited = Object.keys(it.edits[editKey(it)] ?? {}).length;
  b.replaceChildren(el('span', { text: '手直し' }), ...names().map((n) => el('button', { type: 'button', class: 'swatch', title: n, 'aria-label': `${n}で塗る`, vars: { '--c': state.palette[n] }, 'aria-pressed': String(state.brush === n), onclick: () => { state.brush = n; renderBrush(); } })),
    el('button', { type: 'button', text: '消す', 'aria-pressed': String(state.brush === ''), onclick: () => { state.brush = ''; renderBrush(); } }),
    el('button', { type: 'button', text: '1つ戻す', disabled: !strokes.length, onclick: undo }),
    el('button', { type: 'button', class: 'plain', text: '手直しを全部やめる', disabled: !edited, onclick: () => { strokes.push([it, editKey(it), { ...it.edits[editKey(it)] }]); it.edits[editKey(it)] = {}; drawOut(); drawThumbs(); renderBrush(); } }));
}
function undo() { const s = strokes.pop(); if (!s) return; s[0].edits[s[1]] = s[2]; drawOut(); drawThumbs(); renderBrush(); }
let painting = null;
function dab(e) {
  const it = item(), d = made.dot; if (!d) return; const [x, y] = pointOn($('out'), e), z = $('out').width / d.cols, cx = Math.floor(x / z), cy = Math.floor(y / z), draw = (a, b) => { if (a >= 0 && b >= 0 && a < d.cols && b < d.rows) (it.edits[editKey(it)] ??= {})[b * d.cols + a] = state.brush; };
  const [px, py] = painting ?? [cx, cy], n = Math.max(1, Math.abs(cx - px), Math.abs(cy - py)); for (let i = 0; i <= n; i++) draw(Math.round(px + (cx - px) * i / n), Math.round(py + (cy - py) * i / n)); painting = [cx, cy]; drawOut();
}
$('out').addEventListener('pointerdown', (e) => { if (state.mode !== 'portrait' || state.kind !== 'dot' || !made.dot || e.button) return; const it = item(); strokes.push([it, editKey(it), { ...it.edits[editKey(it)] }]); if (strokes.length > 60) strokes.shift(); $('out').setPointerCapture(e.pointerId); dab(e); });
$('out').addEventListener('pointermove', (e) => { if (painting) dab(e); });
for (const n of ['pointerup', 'pointercancel']) $('out').addEventListener(n, () => { if (painting) { painting = null; drawThumbs(); renderBrush(); } });

// ---- 書き出す ----
const FORMATS = [['png', 'PNG'], ['webp', 'WebP（軽い）'], ['svg', 'SVG（拡大してもぼやけない）'], ['move', '動く絵（APNG・3コマ）'], ['sheet', '全部を1枚に並べる'], ['css', '枠として使うCSS']];
const isFrame = (it) => it.make?.id === 'frame' && it.make.params.tail === 'none' && !['circle', 'hex'].includes(it.make.params.kind);
const movable = (it) => canMove(it.steps) || (it.make && makerOf(it.make.id).moves);
function openExport() {
  const check = (type, name, value, text, on) => el('label', {}, el('input', { type, name, value, checked: on, onchange: note }), text), studioOn = state.mode === 'studio';
  $('export-kinds').replaceChildren(el('legend', { text: '作る物' }), check('checkbox', 'kind', 'edit', '加工した絵', studioOn), ...KINDS.map((k) => check('checkbox', 'kind', k.id, k.name, !studioOn && k.id === state.kind)));
  $('export-items').replaceChildren(el('legend', { text: '絵' }), check('radio', 'which', 'one', `この絵（${item().name}）`, true), state.items.length > 1 ? check('radio', 'which', 'all', `開いた絵を全部（${state.items.length}枚）`, false) : '');
  $('export-format').replaceChildren(el('legend', { text: '形' }), ...FORMATS.map(([id, t]) => check('checkbox', 'format', id, t, id === 'png')));
  note(); $('export-dialog').showModal();
}
const chosen = (n) => [...$('export-dialog').querySelectorAll(`[name=${n}]:checked`)].map((i) => i.value);
const targets = () => (chosen('which')[0] === 'all' ? state.items : [item()]);
/** 選んだ物から、できるファイルの数と、作れない組み合わせの説明を出す。 */
function note() {
  const k = chosen('kind'), list = targets(), edit = k.includes('edit'), on = { svg: k.some((q) => ANY_SVG.includes(q)), move: edit && list.some(movable), sheet: list.length > 1, css: edit && list.some(isFrame) };
  for (const i of $('export-format').querySelectorAll('input')) { const ok = on[i.value] ?? true; i.closest('label').hidden = !ok; if (!ok) i.checked = false; }
  const f = chosen('format'), n = list.length * (k.length * (f.includes('png') + f.includes('webp')) + (f.includes('svg') ? k.filter((q) => ANY_SVG.includes(q)).length : 0)) + (f.includes('move') ? list.filter(movable).length : 0) + (f.includes('css') ? list.filter(isFrame).length : 0) + (f.includes('sheet') ? k.length * 2 : 0);
  $('export-note').textContent = !n ? '作る物と形を選んでください。' : `${n}個のファイル${n > 1 ? 'を、1つのZIPにまとめます。' : 'を保存します。'}${f.includes('svg') && k.some((q) => !ANY_SVG.includes(q)) ? '版画とシールは、SVGにはなりません。' : ''}${f.includes('svg') && edit ? '加工した絵のSVGは、12色までにまとめます。' : ''}`; $('export-go').disabled = !n;
}
async function runExport() {
  const kinds = chosen('kind'), formats = chosen('format'), list = targets(), files = [], sheets = Object.fromEntries(kinds.map((k) => [k, []])), miss = []; $('export-go').disabled = true;
  try {
    for (const [i, it] of list.entries()) {
      $('export-note').textContent = `作っています（${i + 1}/${list.length}）`;
      const out = {}, own = kinds.filter((k) => k !== 'edit'); if (own.length) { await needProfile(it); Object.assign(out, await ask('produce', jobFor(it, own))); }
      if (out.dot) out.dot = { cols: out.dot.cols, cells: cellsOf(it, out.dot) };
      if (kinds.includes('edit')) {
        if (it.start !== 'src') await needProfile(it);
        out.edit = (await ask('process', studio.job(it))).image;
        if (formats.includes('move') && movable(it)) { const frames = [out.edit]; for (const frame of [1, 2]) frames.push((await ask('process', studio.job(it, { frame }))).image); files.push({ name: `${it.name}-動き.png`, bytes: moving(frames) }); }
        if (formats.includes('css') && isFrame(it)) { if (out.edit.w === it.w && out.edit.h === it.h) files.push({ name: `${it.name}.css`, bytes: new TextEncoder().encode(frameCss('waku', frameSlice(it.make.params), `${it.make && !it.steps.length ? it.name : `${it.name}-加工`}.png`)) }); else miss.push(it.name); }
      }
      for (const k of kinds) {
        const name = k !== 'edit' ? `${it.name}-${k}` : it.make && !it.steps.length ? it.name : `${it.name}-加工`, set = { palette: state.palette, zoom: state.settings.zoom, background: k === 'edit' ? '' : state.settings.background, formats };
        files.push(...await toFiles(name, k, out[k], set, sheets[k]));
      }
    }
    if (formats.includes('sheet')) for (const k of kinds) files.push(...await sheetFiles(k === 'edit' ? '一覧-加工' : `一覧-${k}`, sheets[k].map((image, i) => ({ name: list[i].name, image }))));
    const name = saveFiles(files); $('export-dialog').close(); toast(miss.length ? `「${name}」を保存しました。大きさの変わる加工をした枠には、CSSを付けていません。` : `「${name}」を保存しました。`, miss.length ? 8000 : 4000);
  } catch (e) { $('export-note').textContent = `書き出せませんでした。${e.message}`; } finally { $('export-go').disabled = false; }
}

// ---- 全体 ----
function renderAll() {
  const has = !!item(); $('empty').hidden = has; $('work').hidden = !has; $('export').disabled = !has; for (const b of document.querySelectorAll('[data-mode]')) b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode));
  if (!has) { made = {}; return; }
  const portrait = state.mode === 'portrait'; $('kinds').hidden = !portrait; $('looks').hidden = portrait; studio.stop();
  if (!portrait) { $('out').style.cursor = ''; $('out').style.touchAction = 'auto'; renderSource(); studio.render(); return; }
  const it = item(); if (!it.profile) { needProfile(it).then(() => { if (it === item() && state.mode === 'portrait') renderAll(); }).catch((e) => toast(`色を調べられませんでした。${e.message}`)); return; }
  renderSource(); renderColors(); renderKinds(); renderBrush(); renderFinish(); refresh(0);
}
const studio = createStudio({ state, ask, item, keep, toast, jobFor, editKey, showDesk, addItem, needProfile, replaceImage, deskRow, paletteDetails, tableDetails, renderAll, renderSource });
for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => { state.mode = b.dataset.mode; state.part = -1; glow = null; keep(); renderAll(); });
for (const b of document.querySelectorAll('[data-make]')) b.addEventListener('click', () => studio.newMaker());
for (const b of document.querySelectorAll('[data-tool]')) b.addEventListener('click', () => { state.tool = b.dataset.tool; renderSource(); });
const choose = () => $('file').click(); $('open').addEventListener('click', choose); $('drop').addEventListener('click', choose);
$('file').addEventListener('change', (e) => { openFiles(e.target.files); e.target.value = ''; });
$('table-file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try { const raw = JSON.parse(await f.text()), t = checkProfiles(raw); Object.assign(state.palette, t.palette); Object.assign(state.characters, t.characters); state.recipes.push(...readRecipes(raw.recipes).filter((q) => !state.recipes.some((o) => JSON.stringify(o) === JSON.stringify(q)))); state.part = -1; keep(); renderAll(); toast('色の表を読み込みました。'); } catch (err) { toast(err instanceof SyntaxError ? 'JSONとして読めないファイルです。' : err.message, 7000); }
});
$('export').addEventListener('click', openExport); $('export-go').addEventListener('click', runExport); $('export-cancel').addEventListener('click', () => $('export-dialog').close());
let depth = 0; const hasFiles = (e) => e.dataTransfer?.types.includes('Files');
addEventListener('dragenter', (e) => { if (hasFiles(e)) { depth++; document.body.classList.add('over'); } }); addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; document.body.classList.remove('over'); } });
addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); }); addEventListener('drop', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; document.body.classList.remove('over'); openFiles(e.dataTransfer.files); });
addEventListener('paste', (e) => { if (e.clipboardData?.files.length) openFiles(e.clipboardData.files); });
addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !/^(text|number)$/.test(e.target.type) && !$('export-dialog').open && item()) { if (state.mode === 'studio') { e.preventDefault(); studio.undo(); } else if (state.kind === 'dot') { e.preventDefault(); undo(); } } });
addEventListener('resize', () => drawSrc());
document.documentElement.dataset.ready = 'yes';
