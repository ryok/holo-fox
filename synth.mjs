// synth.mjs — 楽譜（score.json の notes）から曲を 1 本の波形にする。ブラウザ（AudioBuffer）と node（WAV）の両方がこれを使う
//   renderSong(score, sr) → [Float32Array L, Float32Array R]
// 前足 = 鐘（FM）、後ろ足 = 木の鍵盤（低い音）。初めて鳴る音（その場の足音）は強く、後ろ足には足音の低い打音を足す。
// 鳴り直すたびに弱く・暗くなる（記憶が薄れる）。全体に D の持続音と、短い残響。

const TAU = Math.PI * 2;
const mtof = (m) => 440 * 2 ** ((m - 69) / 12);

export function renderSong(score, sr = 48000) {
  const N = Math.ceil(score.total * sr);
  const L = new Float32Array(N), R = new Float32Array(N);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);

  const add = (t0, len, pan, fn) => {
    const i0 = Math.round(t0 * sr), n = Math.min(Math.round(len * sr), N - i0);
    const gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4);
    for (let i = 0; i < n; i++) { const v = fn(i / sr); L[i0 + i] += v * gl; R[i0 + i] += v * gr; }
  };

  for (const n of score.notes) {
    const f = mtof(n.midi), age = n.live ? 0 : Math.round(Math.log(n.gain) / Math.log(score.decay));
    const bright = 1 / (1 + age * 0.8);                 // 鳴り直すほど暗く
    const pan = (n.foot % 2 === 0 ? -0.35 : 0.35) * (n.front ? 1 : 0.6);
    const g = n.gain * (n.live ? 1 : 0.8);
    if (n.front) {
      // 鐘: 正弦波を 3.5 倍の正弦波で揺らす。揺れは速く減る
      add(n.t, 2.2, pan, (t) => {
        const a = Math.min(1, t / 0.002) * Math.exp(-t * 2.4);
        const I = (2.2 * Math.exp(-t * 7) + 0.25) * bright;
        return Math.sin(TAU * f * t + I * Math.sin(TAU * 3.5 * f * t)) * a * 0.11 * g;
      });
    } else {
      // 木の鍵盤: 基音＋4 倍音（すぐ消える）
      add(n.t, 1.4, pan, (t) => {
        const a = Math.min(1, t / 0.003) * Math.exp(-t * 3.2);
        return (Math.sin(TAU * f * t) + 0.35 * bright * Math.sin(TAU * 4 * f * t) * Math.exp(-t * 14)) * a * 0.16 * g;
      });
      if (n.live) {
        // 足音: 低い打音（ピッチが落ちる正弦波）＋土を踏む雑音
        let lp = 0;
        add(n.t, 0.3, pan * 0.5, (t) => {
          const ph = TAU * (55 * t + 60 * (1 - Math.exp(-t * 35)) / 35);
          const x = rnd() - 0.5; lp += 0.08 * (x - lp);
          return Math.sin(ph) * Math.exp(-t * 18) * 0.22 + lp * Math.exp(-t * 40) * 0.9;
        });
      }
    }
  }

  // D の持続音（D2 と A2、ゆっくり揺れる）。始まりと終わりで膨らむ
  const end = score.total - 3;
  for (let i = 0; i < N; i++) {
    const t = i / sr;
    const env = Math.min(1, t / 3) * (t > end ? Math.max(0, 1 - (t - end) / 3) : 1);
    const v = (Math.sin(TAU * 73.42 * t) * 0.6 + Math.sin(TAU * 110 * t + Math.sin(TAU * 0.13 * t)) * 0.4) * (0.5 + 0.5 * Math.sin(TAU * 0.07 * t)) * 0.035 * env;
    L[i] += v; R[i] += v;
  }

  // 残響（櫛形フィルタ 4 本＋全域通過 2 本、左右でずらす）
  const reverb = (x, off) => {
    const out = new Float32Array(N);
    for (const [d, fb] of [[1557, 0.8], [1617, 0.79], [1491, 0.81], [1422, 0.8]]) {
      const D = Math.round((d + off) * sr / 44100), buf = new Float32Array(D);
      let k = 0, lp = 0;
      for (let i = 0; i < N; i++) { const y = buf[k]; lp += 0.6 * (y - lp); buf[k] = x[i] + lp * fb; k = (k + 1) % D; out[i] += y * 0.25; }
    }
    for (const d of [225, 556]) {
      const D = Math.round((d + off) * sr / 44100), buf = new Float32Array(D);
      let k = 0;
      for (let i = 0; i < N; i++) { const b = buf[k], y = -out[i] + b; buf[k] = out[i] + b * 0.5; out[i] = y; k = (k + 1) % D; }
    }
    return out;
  };
  const rl = reverb(L, 0), rr = reverb(R, 23);
  let peak = 0;
  for (let i = 0; i < N; i++) {
    L[i] = Math.tanh((L[i] + rl[i] * 0.28) * 1.2);
    R[i] = Math.tanh((R[i] + rr[i] * 0.28) * 1.2);
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
  }
  const gain = 0.89 / (peak || 1);
  for (let i = 0; i < N; i++) { L[i] *= gain; R[i] *= gain; }
  return [L, R];
}
