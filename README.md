# holo-fox — Footprint Score

光る点線の狐が格子の床を歩き、足が着いたマスが鳴る。跡は 2 小節ごとに鳴り直し、鳴るたびに弱く・暗くなって消える。狐が歩くほど曲が積み上がる小品（RIOKADA、2026-12）。

A fox made of glowing dotted fur walks across a grid. Every cell it steps on plays a note, and every footprint plays again each loop, fainter, until it fades.

- 出発点: @threejs が投稿した動画（緑のホログラムの猫が格子の床を歩く。作者・作り方の記載なし）https://x.com/threejs/status/2127697474056024173 。見た目は動画から組み直した。動物は狐
- 狐のモデル: Khronos glTF Sample Assets の [Fox](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Fox)
  - Model: PixelMannen — CC0 1.0
  - Rigging & animation: tomkranis — CC BY 4.0
  - Conversion to glTF: @AsoboStudio and @scurest — CC BY 4.0

## しくみ

- `motion.js`: 歩き方の台本（周ごとに Survey / Walk / Run と曲がる速さ）。Walk は 1 周期 = 1 拍、Run は 1 周期 = 2 拍（90BPM）に再生速度を合わせる。位置と向きは 1/240 秒ごとに積分し、4 本の足の骨の高さが下がった瞬間を「足が着いた」として拾う（`steps`）。進む速さは接地中の足が後ろへ動く速さの平均
- 楽譜: 足が着いたマスの行で音の高さ（D の五音音階、2 オクターブで折り返し）、前足は鐘・後ろ足は低い木の鍵盤＋足音。跡は 2 小節（LOOP）ごとに 4 回鳴り直し、1 回ごとに 0.62 倍・暗くなる。`score.json` は実行時に狐の動きから作ったものと同じ（書き出し時に照合）
- `synth.mjs`: 楽譜から波形を作る（ブラウザの再生も node の WAV も同じ関数）
- `main.js`: 狐の面に沿って短い点線を 5.2 万本並べ、同じ骨で動かす（SkinnedMesh）。縁ほど明るく（Fresnel）、毛色の明るさで濃淡。面は深度だけ書いて奥の線を隠す。床は格子・点の地紋・揺れる映り込み（Reflector）。足跡とマスは鳴った瞬間に光る

## 実行

```
node serve.mjs                          # http://127.0.0.1:8780/ （クリックで音と動きが始まる）
# 楽譜: tools/dump-score.html を開く → out/score.json → score.json にコピー
node render-audio.mjs                   # score.json → out/song.wav
# 映像: export.html?w=1080&h=1080&name=square → out/square-video.mp4（t = フレーム番号/60）
# 縦長: export.html?w=1080&h=1920&name=portrait → out/portrait-video.mp4（同じ ffmpeg で out/footprint-portrait.mp4）
ffmpeg -i out/square-video.mp4 -i out/song.wav -map 0:v -map 1:a -c:v libx264 -crf 20 -pix_fmt yuv420p -c:a aac -b:a 320k -shortest out/footprint-square.mp4
```

確認したこと（2026-12-02）: 書き出しは 56.33 秒 × 60 = 3,380 フレームちょうど。実行時の楽譜と `score.json` が一致。初めて鳴る音 192 個の直後 10ms は直前より中央値 8.5dB 大きい（任意の時刻では -0.6dB）。足が着いたフレームでそのマスが光る。音は AI には聴けないので、聴いての確認はしていない。

制約: Fox の歩き・走りのアニメーションは左右の足で接地中の速さが違う（Walk の後ろ足 1.38 m/s と 0.71 m/s）ため、平均の速さで進めると足が少し滑る（着地から 0.12 秒で 5〜20cm）。
