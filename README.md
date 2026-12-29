# 立ち絵工房

立ち絵1枚から、決めた色にそろえた素材を作る道具です。ブラウザで動き、絵は端末の外へ出ません。

![立ち絵工房の画面。左に元の絵、中央にできた素材、右に色の表が並ぶ](docs/screen.webp)

| 作れる物 | どんな絵になるか | 書き出せる形 |
| --- | --- | --- |
| 版画 | 平らな色で塗り、かげを網点にする。色のずれとインクのかすれも付く | PNG |
| ドット | 升目に直す。升は1つずつ手で直せる | PNG・SVG |
| 線画 | 線と輪郭だけを残す | PNG・SVG |
| 影絵 | 形を1色で塗る | PNG・SVG |
| シール | 版画に太い縁を付ける | PNG |

## 使い始める

[Node.js](https://nodejs.org/)のLTS版（22.12以上）を入れてから、次のどちらかで開きます。初回は部品の取り込みに少し時間がかかります。

- Windows: `start.bat`をダブルクリックする
- Mac・Linux: `./start.sh`を実行する

ブラウザに画面が開きます。使っているあいだは、黒い画面を閉じないでください。

## 使い方

1. 立ち絵を画面に置きます。押して選ぶことも、貼り付けることもでき、何枚でも一度に開けます。
2. 背景が付いている絵では、左下に背景を消すボタンが出ます。1色の背景は「1色の背景を消す」、景色などは「AIで消す」を使います。
3. 色が違う所を「色を直す」で押し、右で塗る色とかげの色を選びます。色は自動で下書きされているので、違う所だけ直せば済みます。
4. 顔だけ使うときなどは、「切り抜く」で範囲を囲みます。よく使う範囲は名前を付けて覚えられます。
5. 下の5つから種類を選び、右で網点の大きさや線の太さを変えます。
6. 「書き出す」で保存します。2個以上のファイルは1つのZIPになります。

ドットの顔がくずれるときは、「目と口」でその範囲を囲みます。残った所は、筆の色を選んで升を塗って直します。Ctrl+Zで1つ戻せます。

色の表と仕上げの設定はブラウザが覚えています。開いた絵とドットの手直しは覚えていないので、閉じる前に書き出してください。

### 向いている絵

塗りがはっきり分かれたアニメ塗りの立ち絵が向いています。厚塗りの絵や写真は、色がまだらになります。長い辺が3000pxを超える絵は、3000pxに縮めて開きます。

### 色の表

「元の絵のこの色を、この色で塗る」という決まりを集めたものです。桜乃百花と天鷺羽音の表が初めから入っています。ファイル名が`sakurano-momoka`か`hanane`で始まる絵には、その表が自動で当たります。

「色の表の保存と読み込み」からファイルに書き出せます。形はshogi-matchの`scripts/portrait/colors.json`と同じです。

## ネットに公開する

Firebase Hostingの設定が`firebase.json`に入っています。公開先のプロジェクトは決めていないので、最初に選びます。

```sh
npx firebase-tools login
npx firebase-tools use --add
npm test && npm run build
npx firebase-tools deploy --only hosting
```

`dist/`をほかの静的な置き場所に置いても動きます。その場合に`Cross-Origin-Opener-Policy: same-origin`と`Cross-Origin-Embedder-Policy: require-corp`を付けると、AIの背景消しが速くなります。

## 開発

```sh
npm ci
npm run dev    # 直しながら見る
npm test       # 画像処理のテスト
npm run build  # dist/ を作る
```

| 場所 | 中身 |
| --- | --- |
| `src/core/recolor.js` | 色の表を当てる処理、線を見つける処理、色の表の下書き |
| `src/core/materials.js` | 5種類の仕上げ |
| `src/core/filters.js` | 縮小・ぼかしなどの基本の処理 |
| `src/core/cutout.js` | 1色の背景を消す処理 |
| `src/core/profiles.json` | 初めから入っている色の表 |
| `src/core/pipeline.js` | 1枚の絵から、頼まれた素材を作る入口 |
| `src/worker.js`・`src/ai-worker.js` | 画面を止めずに処理を動かす所と、AIの背景消し |
| `src/main.js`・`src/save.js` | 画面と書き出し |

`src/core/`は画面に頼らないので、Node.jsからもそのまま使えます。

## 使っている公開ソフト

| 名前 | 使い道 | ライセンス |
| --- | --- | --- |
| [anime-seg](https://huggingface.co/skytnt/anime-seg) | アニメの人物の切り出し（AI） | Apache-2.0 |
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime) | AIをブラウザで動かす | MIT |
| [imagetracerjs](https://github.com/jankovicsandras/imagetracerjs) | 線画と影絵をSVGにする | Unlicense |
| [fflate](https://github.com/101arrowz/fflate) | ZIPを作る | MIT |
| Zen Kaku Gothic New・Dela Gothic One | 画面の文字 | OFL-1.1 |

AIのデータ（約176MB）は、「AIで消す」を初めて押したときに配布元から取り込み、ブラウザに残します。ライセンスは配布元の表示に従って書いています。配布元には[データにも同じライセンスが及ぶかを尋ねる質問](https://huggingface.co/skytnt/anime-seg/discussions/4)が出ているので、商用で使う前に確かめてください。

ライブラリを足したり上げたりしたら、`npm run licenses`で`public/licenses.txt`を作り直します。
