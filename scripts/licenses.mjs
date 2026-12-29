// 配る物に入っているライブラリのライセンスを、public/licenses.txt にまとめる。ライブラリを足したり上げたりしたら走らせる。
import fs from 'node:fs';
const root = new URL('../', import.meta.url), deps = Object.keys(JSON.parse(fs.readFileSync(new URL('package.json', root))).dependencies);
// パッケージに全文が入っていない物は、配布元の表示をここに書く
const MIT = (holder) => `MIT License\n\nCopyright (c) ${holder}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.`;
const TEXT = { 'onnxruntime-web': `${MIT('Microsoft Corporation')}\n\n中に含まれる部品の表示: https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt` };
const out = ['立ち絵工房が使っているライブラリ', '', '背景を消すAI: anime-seg（SkyTNT） https://github.com/SkyTNT/anime-segmentation', 'ライセンス: Apache-2.0（配布元の表示による）。この道具には入れず、使うときに https://huggingface.co/skytnt/anime-seg から取り込みます。', ''];
out.push('='.repeat(60), 'realesr-animevideov3（きれいに拡大するAI。src/models/に、形式だけをONNXへ直して入れている）', 'ライセンス: BSD-3-Clause', 'https://github.com/xinntao/Real-ESRGAN', '', fs.readFileSync(new URL('src/models/LICENSE-Real-ESRGAN.txt', root), 'utf8').trim(), '');
for (const d of deps) {
  const dir = new URL(`node_modules/${d}/`, root), p = JSON.parse(fs.readFileSync(new URL('package.json', dir))), f = fs.readdirSync(dir).find((n) => /^(un)?licen[sc]e/i.test(n));
  out.push('='.repeat(60), `${d} ${p.version}`, `ライセンス: ${p.license}`, p.homepage ?? '', '', f ? fs.readFileSync(new URL(f, dir), 'utf8').trim() : TEXT[d] ?? `全文: https://spdx.org/licenses/${p.license}.html`, '');
  if (!f && !TEXT[d]) console.warn(`${d}: ライセンスの全文がパッケージに入っていません`);
}
fs.writeFileSync(new URL('public/licenses.txt', root), out.join('\n'));
