// 画面の部品。文字はtextで渡し、HTMLとしては読ませない。
import { isHex } from './core/color.js';

export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null) continue;
    if (k === 'text') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'vars') for (const [n, c] of Object.entries(v)) e.style.setProperty(n, c);
    else if (k in e && k !== 'list' && typeof v !== 'string') e[k] = v; else e.setAttribute(k, v);
  }
  e.append(...kids.filter(Boolean)); return e;
}
/** 透明な所があり、描いてある所が暗い絵か。暗い台では見えないので、白い台に載せる。 */
export function isDark(canvas) {
  const c = document.createElement('canvas'); c.width = c.height = 40; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(canvas, 0, 0, 40, 40);
  const d = g.getImageData(0, 0, 40, 40).data; let sum = 0, all = 0;
  for (let i = 0; i < d.length; i += 4) { sum += (d[i] * .299 + d[i + 1] * .587 + d[i + 2] * .114) * d[i + 3]; all += d[i + 3]; }
  return all > 0 && all < 1600 * 250 && sum / all < 75;
}
export const button = (text, onclick, more = {}) => el('button', { type: 'button', text, onclick, ...more });

/** 色の見本の列。noneは「透明」などの名前、freeなら好きな色も選べる。 */
export function swatches(palette, now, pick, { none = null, free = false } = {}) {
  const other = free && isHex(now);
  return el('div', { class: 'swatches' }, none && el('button', { type: 'button', class: 'swatch none', title: none, 'aria-label': none, 'aria-pressed': String(now === ''), onclick: () => pick('') }),
    ...Object.keys(palette).map((n) => el('button', { type: 'button', class: 'swatch', title: n, 'aria-label': n, vars: { '--c': palette[n] }, 'aria-pressed': String(now === n), onclick: () => pick(n) })),
    free && el('label', { class: `swatch any${other ? ' on' : ''}`, title: 'ほかの色', vars: other ? { '--c': now } : {} }, el('input', { type: 'color', value: other ? now : palette[now] ?? '#ffffff', 'aria-label': 'ほかの色', onchange: (e) => pick(e.target.value) }), other ? null : el('span', { text: '＋' })));
}

/** 加工や模様の設定の一覧から、つまみや選択を組み立てる。change(作り直すか)は値が変わるたびに呼ばれる。 */
export function controls(defs, values, palette, change, id) {
  return defs.map((p) => {
    const name = `${id}-${p.key}`, v = values[p.key], set = (n, redraw) => { values[p.key] = n; change(redraw); };
    if (p.type === 'range') { const show = el('span', { text: String(v) }); return el('div', { class: 'field' }, el('label', { for: name }, p.unit ? `${p.label}(px)` : p.label, show), el('input', { id: name, type: 'range', min: String(p.min), max: String(p.max), step: String(p.step), value: String(v), oninput: (e) => { show.textContent = e.target.value; set(+e.target.value, false); } })); }
    if (p.type === 'number') return el('div', { class: 'field' }, el('label', { for: name, text: `${p.label}(px)` }), el('input', { id: name, type: 'number', min: String(p.min), max: String(p.max), value: String(v), onchange: (e) => { const n = Math.round(Math.max(p.min, Math.min(p.max, +e.target.value || p.value))); e.target.value = String(n); set(n, false); } }));
    if (p.type === 'toggle') return el('label', { class: 'field check' }, el('input', { type: 'checkbox', checked: v, onchange: (e) => set(e.target.checked, false) }), p.label);
    if (p.type === 'choice') return el('div', { class: 'field' }, el('label', { for: name, text: p.label }), el('select', { id: name, onchange: (e) => set(e.target.value, false) }, ...p.options.map(([o, t]) => el('option', { value: o, text: t, selected: o === v }))));
    return el('div', { class: 'field' }, el('span', { text: p.label }), swatches(palette, v, (n) => set(n, true), { none: p.none, free: true }));
  });
}
