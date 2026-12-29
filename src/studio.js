// 「いろいろ加工」の画面。加工の一覧(core/studio/ops.js)から、見本・加工の並び・設定を組み立てる。
import { GROUPS, OPS, opOf } from './core/studio/ops.js';
import { PRESETS, canMove, newStep } from './core/studio/recipe.js';
import { MAKERS, makerOf, newMake } from './core/studio/make.js';
import { KINDS } from './core/materials.js';
import { button, controls, el, isDark } from './ui.js';
import { toCanvas } from './save.js';

const $ = (id) => document.getElementById(id), copy = (v) => JSON.parse(JSON.stringify(v)), VIEW = 1200;

export function createStudio(app) {
  const { state, ask, item, keep, toast } = app;
  let openStep = -1, adding = false, turn = 0, timer, galleryTimer, galleryKey = '', shown = null, playing = null, touched = 0;
  const boxOf = (it) => it.box ?? [0, 0, it.w, it.h];
  const base = (it) => ({ id: it.id, box: it.box, start: it.start ?? 'src', make: it.make, palette: state.palette, ...(it.start && it.start !== 'src' ? { ...app.jobFor(it, []), box: boxOf(it), edits: it.edits[app.editKey(it)] } : {}) });
  const job = (it, more = {}) => ({ ...base(it), steps: it.steps, ...more });
  const usesFree = () => { const s = item()?.steps[openStep]; return s && opOf(s.op).params.some((p) => p.free) ? s : null; };

  // ---- 作って見せる ----
  function refresh(wait = 60) { stop(); clearTimeout(timer); const t = ++turn; $('busy').hidden = false; timer = setTimeout(() => build(t), wait); }
  async function build(t) {
    const it = item(); if (!it) return;
    try {
      const out = await ask('process', job(it, { max: VIEW })); if (t !== turn || state.mode !== 'studio') return;
      shown = { id: it.id, ...out }; draw(); $('busy').hidden = true; clearTimeout(galleryTimer); galleryTimer = setTimeout(gallery, 80);
    } catch (e) { if (t === turn) { $('busy').hidden = true; toast(`作れませんでした。${e.message}`, 7000); } }
  }
  function paint(image) { const out = $('out'), c = toCanvas(image); out.width = c.width; out.height = c.height; out.style.imageRendering = Math.max(c.width, c.height) <= 128 || item()?.steps.some((s) => s.on && s.op === 'pixel') ? 'pixelated' : ''; out.getContext('2d').drawImage(c, 0, 0); app.showDesk(); }
  function draw() { if (!shown || shown.id !== item()?.id) return; paint(shown.image); renderInfo(); }
  function renderInfo() {
    const it = item(), k = shown?.k ?? 1, size = shown?.id === it.id ? `${k < 1 ? '約' : ''}${Math.round(shown.image.w / k)}×${Math.round(shown.image.h / k)}px` : '', moves = canMove(it.steps) || (it.make && makerOf(it.make.id).moves);
    $('brush').hidden = false;
    $('brush').replaceChildren(...[el('span', { class: 'note', text: size }), moves && button(playing ? '止める' : '動かして見る', () => (playing ? (stop(), draw()) : play())), button('1つ戻す', undo, { disabled: !it.past.length }), button('この結果を新しい絵にする', adopt, { class: 'plain' })].filter(Boolean));
  }
  function stop() { if (playing) { clearInterval(playing); playing = null; } }
  async function play() {
    const it = item(), t = turn; $('busy').hidden = false;
    try { const f = []; for (const frame of [0, 1, 2]) f.push((await ask('process', job(it, { max: VIEW, frame }))).image); if (t !== turn) return; let n = 0; playing = setInterval(() => paint(f[++n % 3]), 140); renderInfo(); } catch (e) { toast(`動かせませんでした。${e.message}`); } finally { if (t === turn) $('busy').hidden = true; }
  }

  // ---- 変えたことを覚えて、戻せるようにする ----
  const remember = (it) => { it.past.push(JSON.stringify([it.steps, it.start ?? 'src'])); if (it.past.length > 60) it.past.shift(); };
  function edit(f, open) { const it = item(); remember(it); touched = 0; f(it); if (open !== undefined) openStep = open; renderPanel(); refresh(); }
  function undo() { const it = item(), p = it.past.pop(); if (!p) return; [it.steps, it.start] = JSON.parse(p); openStep = -1; touched = 0; app.renderSource(); renderPanel(); refresh(); }
  async function adopt() {
    const it = item();
    try { $('busy').hidden = false; const { image } = await ask('process', job(it)); await app.addItem({ name: `${it.name}-加工`, image, from: { unit: 0 } }); app.renderAll(); toast('加工した絵を、新しい絵として開きました。'); } catch (e) { toast(`新しい絵にできませんでした。${e.message}`); } finally { $('busy').hidden = true; }
  }

  // ---- 見本 ----
  const recipes = () => [{ id: '', name: '加工なし', steps: [] }, ...PRESETS, ...state.recipes.map((r, i) => ({ ...r, id: `my${i}`, mine: i }))];
  async function gallery() {
    const it = item(); if (!it || state.mode !== 'studio') return;
    const list = recipes(), key = JSON.stringify([base(it), it.version, list.map((r) => r.steps)]);
    if (key === galleryKey) { mark(); return; }
    const out = await ask('gallery', { ...base(it), list: list.map((r) => r.steps) }).catch(() => []); if (it !== item() || state.mode !== 'studio') return;
    galleryKey = key; out.forEach((im, i) => { const c = $('looks').children[i]?.querySelector('canvas'); if (!c || !im) return; const s = toCanvas(im); c.width = s.width; c.height = s.height; c.getContext('2d').drawImage(s, 0, 0); c.className = isDark(c) ? 'light' : ''; }); mark();
  }
  function mark() { const now = JSON.stringify(item().steps), list = recipes(); [...$('looks').children].forEach((d, i) => d.querySelector('.look').setAttribute('aria-pressed', String(!!list[i] && JSON.stringify(list[i].steps) === now))); }
  function renderLooks() {
    galleryKey = '';
    $('looks').replaceChildren(...recipes().map((r) => el('div', {}, el('button', { type: 'button', class: 'look', 'data-look': r.id || 'none', onclick: () => edit((it) => { it.steps = copy(r.steps); }, -1) }, el('canvas'), el('span', { text: r.name })),
      r.mine !== undefined && button('×', () => { if (!confirm(`覚えた組み合わせ「${r.name}」を消しますか？`)) return; state.recipes.splice(r.mine, 1); keep(); renderLooks(); gallery(); }, { class: 'del', 'aria-label': `${r.name}を消す` }))));
    mark();
  }

  // ---- 右の欄 ----
  function stepBox(it, s, i) {
    const op = opOf(s.op), open = openStep === i;
    return el('div', { class: `step${s.on ? '' : ' off'}`, 'data-step': s.op },
      el('div', { class: 'step-head' }, el('input', { type: 'checkbox', checked: s.on, 'aria-label': `${op.name}を使う`, onchange: (e) => { const on = e.target.checked; edit(() => { s.on = on; }); } }),
        button(op.name, () => { openStep = open ? -1 : i; app.renderSource(); renderPanel(); }, { class: 'step-name', 'aria-expanded': String(open) }),
        button('↑', () => edit(() => { [it.steps[i - 1], it.steps[i]] = [s, it.steps[i - 1]]; }, openStep === i ? i - 1 : openStep === i - 1 ? i : openStep), { disabled: !i, 'aria-label': `${op.name}を先にする` }),
        button('↓', () => edit(() => { [it.steps[i + 1], it.steps[i]] = [s, it.steps[i + 1]]; }, openStep === i ? i + 1 : openStep === i + 1 ? i : openStep), { disabled: i === it.steps.length - 1, 'aria-label': `${op.name}を後にする` }),
        button('×', () => edit(() => it.steps.splice(i, 1), -1), { 'aria-label': `${op.name}を外す` })),
      open && el('div', { class: 'step-body' }, el('p', { class: 'note', text: op.note }), ...controls(op.params, s.params, state.palette, (redraw) => changed(it, i, redraw), `s${i}`)));
  }
  /** つまみを動かしているあいだは1回分として覚える。前の値はmarkBeforeで取っておく。 */
  let before = '';
  function changed(it, i, redraw) {
    const now = Date.now(); if (touched !== i + 1 || now - changed.at > 900) { it.past.push(before); if (it.past.length > 60) it.past.shift(); } touched = i + 1; changed.at = now;
    if (redraw) renderPanel(); before = JSON.stringify([it.steps, it.start ?? 'src']); refresh(60);
  }
  changed.at = 0;
  function renderPanel() {
    const it = item(); if (!it) return; before = JSON.stringify([it.steps, it.start ?? 'src']); if (openStep >= it.steps.length) openStep = -1;
    $('panel-title').textContent = '加工'; $('finish-title').hidden = true; $('finish').replaceChildren(app.deskRow());
    $('colors').replaceChildren(...[
      !it.make && el('div', { class: 'field' }, el('label', { for: 'start', text: 'もとにする絵' }), el('select', { id: 'start', onchange: async (e) => { const v = e.target.value; if (v !== 'src') await app.needProfile(it); edit(() => { it.start = v; }); } }, el('option', { value: 'src', text: '元の絵', selected: !it.start || it.start === 'src' }), ...KINDS.map((k) => el('option', { value: k.id, text: `立ち絵の素材の「${k.name}」`, selected: it.start === k.id })))),
      it.steps.length ? el('p', { class: 'note', text: '上から順にかかります。名前を押すと、細かく直せます。' }) : el('p', { class: 'note', text: '下の見本を押すか、加工を1つずつ足します。' }),
      el('div', { id: 'steps' }, ...it.steps.map((s, i) => stepBox(it, s, i))),
      button(adding ? '足すのをやめる' : '加工を足す', () => { adding = !adding; renderPanel(); }, { id: 'add-step', class: adding ? '' : 'main', 'aria-expanded': String(adding), disabled: it.steps.length >= 30 }),
      adding && el('div', { id: 'adder' }, ...GROUPS.map((g) => el('section', {}, el('h3', { text: g }), el('div', { class: 'ops' }, ...OPS.filter((o) => o.group === g).map((o) => button(o.name, () => { const at = openStep >= 0 ? openStep + 1 : it.steps.length; adding = false; edit(() => it.steps.splice(at, 0, newStep(o.id)), at); app.renderSource(); $('steps').children[at]?.scrollIntoView({ block: 'nearest' }); }, { title: o.note, 'data-op': o.id })))))),
      it.steps.length && el('div', { class: 'row more' },
        button('この組み合わせを覚える', () => { const n = prompt('組み合わせの名前')?.trim(); if (!n) return; state.recipes.push({ name: n.slice(0, 40), steps: copy(it.steps) }); keep(); renderLooks(); gallery(); toast('下の見本の最後に足しました。'); }),
        state.items.length > 1 && button('開いた絵の全部に同じ加工をする', () => { for (const q of state.items) if (q !== it) { remember(q); q.steps = copy(it.steps); if (!q.make) q.start = it.start; } toast(`${state.items.length}枚に同じ加工をしました。`); })),
      app.paletteDetails(), app.tableDetails(),
    ].filter(Boolean));
    mark();
  }

  // ---- 模様・枠 ----
  async function newMaker(id = 'asanoha') { const make = newMake(id); await app.addItem({ name: makerOf(id).name, image: await ask('make', { make, palette: state.palette }), make }); state.mode = 'studio'; keep(); app.renderAll(); }
  let makeTimer, makeTurn = 0;
  function remake(it, wait = 80) {
    clearTimeout(makeTimer); const t = ++makeTurn;
    makeTimer = setTimeout(async () => { try { const image = await ask('make', { make: it.make, palette: state.palette }); if (t !== makeTurn) return; await app.replaceImage(it, image); if (it === item()) refresh(0); } catch (e) { toast(`作れませんでした。${e.message}`, 7000); } }, wait);
  }
  function makerPanel(it) {
    const m = makerOf(it.make.id), pick = (e) => { const old = makerOf(it.make.id).name; it.make = newMake(e.target.value); if (it.name.startsWith(old)) it.name = makerOf(it.make.id).name; app.renderSource(); remake(it, 0); };
    return [el('div', { class: 'field' }, el('label', { for: 'maker', text: '作る物' }), el('select', { id: 'maker', onchange: pick }, ...['模様', '枠'].map((g) => el('optgroup', { label: g === '枠' ? '枠・背景' : g }, ...MAKERS.filter((q) => q.group === g).map((q) => el('option', { value: q.id, text: q.name, selected: q.id === m.id })))))),
      ...controls(m.params, it.make.params, state.palette, (redraw) => { if (redraw) app.renderSource(); remake(it); }, 'make')];
  }

  return {
    refresh, stop, job, undo, newMaker, makerPanel, remake, usesFree, renderPanel,
    pickColor(hex) { const s = usesFree(); if (!s) return; edit(() => { s.params[opOf(s.op).params.find((p) => p.free).key] = hex; }); },
    reset() { openStep = -1; adding = false; touched = 0; },
    render() { renderLooks(); renderPanel(); renderInfo(); refresh(0); },
  };
}
