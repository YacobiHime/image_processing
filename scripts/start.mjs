// start.bat と start.sh から呼ばれる。足りない物を入れて、画面を作り、ブラウザで開く。
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const run = (command) => spawnSync(command, { cwd, stdio: 'inherit', shell: true }).status === 0;
const [major, minor] = process.versions.node.split('.').map(Number);
const stop = (text) => { console.error(`\n${text}`); process.exit(1); };

if (major < 22 || (major === 22 && minor < 12)) stop(`Node.js が古いようです（いまは ${process.versions.node}）。 https://nodejs.org/ から新しい LTS 版を入れてください。`);
if (!existsSync(new URL('../node_modules/vite', import.meta.url))) {
  console.log('はじめての準備をしています。少し待ってください。');
  if (!run('npm ci')) stop('準備に失敗しました。通信を確かめて、もう一度開いてください。');
}
console.log('使っているあいだは、この画面を閉じないでください。終わるときは閉じてかまいません。');
if (!run('npm start')) stop('立ち絵工房が止まりました。上に出ている文を確かめてください。');
