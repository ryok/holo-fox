// render-audio.mjs — score.json（狐の足が着いた瞬間から作った楽譜）を曲にして WAV に書く。ブラウザと同じ synth.mjs を使う
//   node render-audio.mjs [score.json] [out/song.wav]
import fs from 'node:fs';
import { renderSong } from './synth.mjs';
const score = JSON.parse(fs.readFileSync(process.argv[2] || 'score.json', 'utf8'));
const out = process.argv[3] || 'out/song.wav', SR = 48000;
const [L, R] = renderSong(score, SR);
const n = L.length, buf = Buffer.alloc(44 + n * 4);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVEfmt ', 8);
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
let nan = 0;
for (let i = 0; i < n; i++) for (const [c, ch] of [[L, 0], [R, 1]]) {
  let v = c[i]; if (!Number.isFinite(v)) { nan++; v = 0; }
  buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + (i * 2 + ch) * 2);
}
fs.mkdirSync('out', { recursive: true });
fs.writeFileSync(out, buf);
console.log(`${out}: ${(n / SR).toFixed(2)}s notes=${score.notes.length} nan=${nan}`);
