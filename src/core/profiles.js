import builtin from './profiles.json' with { type: 'json' };
import { isHex } from './color.js';
import { CORE_COLORS } from './recolor.js';

export const BUILTIN = builtin;
export const clone = (v) => JSON.parse(JSON.stringify(v));

const box = (v) => Array.isArray(v) && v.length === 4 && v.every(Number.isFinite) ? v.map(Math.round) : null;

/** 読み込んだ色の表を確かめる。形がおかしければ、直し方の分かる言葉で投げる。 */
export function checkProfiles(raw) {
  if (!raw || typeof raw !== 'object' || !raw.palette || !raw.characters) throw new Error('色の表のファイルではありません（paletteとcharactersが要ります）。');
  const palette = {};
  for (const [name, hex] of Object.entries(raw.palette)) { if (!isHex(hex)) throw new Error(`色「${name}」の値が #rrggbb の形ではありません。`); palette[name] = hex.toLowerCase(); }
  for (const name of CORE_COLORS) palette[name] ??= BUILTIN.palette[name];
  const characters = {};
  for (const [name, c] of Object.entries(raw.characters)) {
    const parts = (Array.isArray(c?.parts) ? c.parts : []).map((p, i) => {
      if (!Array.isArray(p) || !isHex(p[0])) throw new Error(`「${name}」の${i + 1}行目の元の色が #rrggbb の形ではありません。`);
      for (const n of p.slice(1, 3)) if (!(n in palette)) throw new Error(`「${name}」の${i + 1}行目の色「${n}」が、paletteにありません。`);
      if (p.length < 2) throw new Error(`「${name}」の${i + 1}行目に、塗る色がありません。`);
      return [p[0].toLowerCase(), ...p.slice(1, 3)];
    });
    if (!parts.length) throw new Error(`「${name}」に色が1つもありません。`);
    if (parts.length > 200) throw new Error(`「${name}」の色が多すぎます（200まで）。`);
    const o = { files: Array.isArray(c.files) ? c.files.map(String) : [], parts };
    if (typeof c.label === 'string') o.label = c.label;
    if (c.eyeColor in palette) o.eyeColor = c.eyeColor;
    if (c.whiteHair && isHex(c.whiteHair.hair) && isHex(c.whiteHair.skin)) o.whiteHair = Object.fromEntries(Object.entries(c.whiteHair).filter(([, v]) => isHex(v)));
    if (Number.isFinite(c.lineDark)) o.lineDark = c.lineDark;
    if (box(c.face)) o.face = box(c.face);
    o.crops = {};
    for (const [k, v] of Object.entries(c.crops ?? {})) if (box(v)) o.crops[k] = box(v);
    characters[name] = o;
  }
  return { palette, characters };
}

/** ファイル名から、合う色の表を探す。長く一致するものを選ぶ。 */
export function matchProfile(fileName, characters) {
  let best = null, len = 0;
  for (const [id, c] of Object.entries(characters)) for (const f of c.files ?? []) if (f && fileName.startsWith(f) && f.length > len) { best = id; len = f.length; }
  return best;
}
