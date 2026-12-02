// motion.js — 狐の歩き方の台本（いつ・どの歩き方で・どちらへ曲がるか）と、そこから決まる姿勢・位置・足が着く瞬間
// 時刻 t（秒）だけで全部が決まる（rAF に依らない）。足が着いた瞬間の一覧（steps）が曲の楽譜になる。

import * as THREE from 'three';

export const BPM = 90;
export const BEAT = 60 / BPM;
export const BAR = BEAT * 4;
export const LOOP = BAR * 2;            // 跡が鳴り直す周期（2 小節）
export const SCALE = 0.01;              // モデルの単位（cm）→ m
export const CELL = 0.25;               // 床の 1 マス（m）

// 歩き方の台本。from..to（周の番号、LOOP 単位）でその歩き方、turn は向きの変わる速さ（度/秒）
// Walk は 1 周期 = 1 拍、Run は 1 周期 = 2 拍になるよう再生速度を合わせる
export const PLAN = [
  { from: 0, to: 1, gait: 'Survey', turn: 0 },
  { from: 1, to: 2, gait: 'Walk', turn: 20 },
  { from: 2, to: 3, gait: 'Walk', turn: 45 },
  { from: 3, to: 4, gait: 'Walk', turn: -40 },
  { from: 4, to: 5, gait: 'Walk', turn: -10 },
  { from: 5, to: 6, gait: 'Run', turn: -55 },
  { from: 6, to: 7, gait: 'Run', turn: 50 },
  { from: 7, to: 8, gait: 'Walk', turn: 35 },
  { from: 8, to: 10, gait: 'Survey', turn: 0 },
];
export const TAIL = 3;                  // 最後の周のあとの余韻（秒）
export const TOTAL = PLAN[PLAN.length - 1].to * LOOP + TAIL;
const XFADE = 0.45;                     // 歩き方の切り替え（秒）

const FEET = [
  { bone: 'b_LeftHand_011', name: 'LF', front: true },
  { bone: 'b_RightHand_08', name: 'RF', front: true },
  { bone: 'b_LeftFoot02_018', name: 'LH', front: false },
  { bone: 'b_RightFoot02_022', name: 'RH', front: false },
];

const gaitAt = (t) => PLAN.find((p) => t >= p.from * LOOP && t < p.to * LOOP) || PLAN[PLAN.length - 1];

export class Motion {
  constructor(gltf) {
    this.scene = gltf.scene;
    this.mixer = new THREE.AnimationMixer(this.scene);
    this.clips = Object.fromEntries(gltf.animations.map((c) => [c.name, c]));
    // 再生速度: Walk は 1 周期 = 1 拍、Run は 1 周期 = 2 拍、Survey はそのまま
    this.ts = { Walk: this.clips.Walk.duration / BEAT, Run: this.clips.Run.duration / (2 * BEAT), Survey: 1 };
    this.actions = {};
    for (const name of ['Survey', 'Walk', 'Run']) {
      const a = this.mixer.clipAction(this.clips[name]);
      a.play();
      a.setEffectiveWeight(0);
      this.actions[name] = a;
    }
    this.feet = FEET.map((f) => ({ ...f, obj: this.scene.getObjectByName(f.bone) }));
    this.root = new THREE.Group();          // 位置と向き（この下に狐）
    this.root.add(this.scene);
    this.scene.scale.setScalar(SCALE);
    this.speed = this.measureSpeeds();
    this.simulate();
  }

  // 各歩き方の重み（切り替えは XFADE 秒で重ねる）
  weights(t) {
    const w = { Survey: 0, Walk: 0, Run: 0 };
    const p = gaitAt(t);
    const t0 = p.from * LOOP;
    const prev = PLAN[PLAN.indexOf(p) - 1];
    const k = prev && prev.gait !== p.gait ? Math.min(1, (t - t0) / XFADE) : 1;
    w[p.gait] += k;
    if (k < 1) w[prev.gait] += 1 - k;
    return w;
  }

  // 時刻 t の姿勢（その場の動き）。根元の移動は root が受け持つ
  pose(t) {
    const w = this.weights(t);
    for (const [name, a] of Object.entries(this.actions)) {
      a.time = (t * this.ts[name]) % this.clips[name].duration;
      a.setEffectiveWeight(w[name]);
    }
    this.mixer.update(0);
    return w;
  }

  // 接地している足が後ろへ動く速さ = 地面を進む速さ（m/秒、その歩き方の再生速度で）
  measureSpeeds() {
    const out = { Survey: 0 };
    const v = new THREE.Vector3();
    const ylow = this.feet.map((f) => (f.front ? 7.5 : 2.2) * SCALE);
    for (const name of ['Walk', 'Run']) {
      for (const a of Object.values(this.actions)) a.setEffectiveWeight(0);
      const a = this.actions[name];
      a.setEffectiveWeight(1);
      const dur = this.clips[name].duration, N = 480;
      const sum = this.feet.map(() => 0), cnt = this.feet.map(() => 0);
      let prev = null;
      for (let i = 0; i <= N; i++) {
        a.time = (dur * i) / N;
        this.mixer.update(0);
        this.scene.updateMatrixWorld(true);
        const cur = this.feet.map((f) => f.obj.getWorldPosition(v.clone()));
        if (prev) cur.forEach((p, j) => {
          if (p.y < ylow[j] && prev[j].y < ylow[j]) { sum[j] += -(p.z - prev[j].z) / (dur / N); cnt[j]++; }   // 接地中の足の後ろ向きの速さ
        });
        prev = cur;
      }
      const per = sum.map((x, j) => x / Math.max(1, cnt[j]));
      out[name] = (per.reduce((x, y) => x + y, 0) / per.length) * this.ts[name];   // 4 本の足の平均
      out[name + 'PerFoot'] = per.map((x) => +(x * this.ts[name]).toFixed(3));
    }
    return out;
  }

  // 位置と向きを 1/240 秒ごとに積分し、足が着いた瞬間（steps）を拾う
  simulate() {
    const dt = 1 / 240, N = Math.ceil(TOTAL / dt) + 1;
    this.track = new Float32Array(N * 3);   // x, z, heading
    let x = 0, z = 0, h = 0;
    const v = new THREE.Vector3();
    const down = this.feet.map(() => true);
    const ylow = this.feet.map((f) => (f.front ? 7.5 : 2.2) * SCALE);
    const yhigh = ylow.map((y) => y + 3 * SCALE);
    this.steps = [];
    for (let i = 0; i < N; i++) {
      const t = i * dt;
      this.track[i * 3] = x; this.track[i * 3 + 1] = z; this.track[i * 3 + 2] = h;
      const w = this.pose(t);
      this.place(t);
      this.root.updateMatrixWorld(true);
      this.feet.forEach((f, j) => {
        f.obj.getWorldPosition(v);
        if (down[j] && v.y > yhigh[j]) down[j] = false;
        else if (!down[j] && v.y < ylow[j]) {
          down[j] = true;
          if (w.Survey < 0.5) this.steps.push({ t: +t.toFixed(4), foot: j, front: f.front, x: +v.x.toFixed(4), z: +v.z.toFixed(4), h: +h.toFixed(4) });
        }
      });
      const speed = w.Walk * this.speed.Walk + w.Run * this.speed.Run;
      h += (gaitAt(t).turn * Math.PI / 180) * dt * (1 - w.Survey);
      x += Math.sin(h) * speed * dt;
      z += Math.cos(h) * speed * dt;
    }
  }

  place(t) {
    const f = Math.min(t * 240, this.track.length / 3 - 1.001), i = Math.floor(f), u = f - i, T = this.track;
    const L = (k) => T[i * 3 + k] * (1 - u) + T[(i + 1) * 3 + k] * u;
    this.root.position.set(L(0), 0, L(1));
    this.root.rotation.y = L(2);
  }

  // 時刻 t の姿勢と位置にする
  at(t) {
    this.pose(t);
    this.place(t);
    this.root.updateMatrixWorld(true);
  }
}

// 足が着いた瞬間 → 音符。行（z）で音の高さ（D の五音音階を 2 オクターブで折り返す）、前足は高い音、後ろ足は低い音
// 跡は LOOP ごとに鳴り直し、1 周ごとに弱まって LIFE 周で消える
export const LIFE = 4;
export const DECAY = 0.62;
const PENTA = [0, 2, 5, 7, 9];          // D: D E G A B
export function noteOf(step) {
  const row = Math.floor(step.z / CELL), col = Math.floor(step.x / CELL);
  const deg = ((row % 10) + 10) % 10;
  const midi = 62 + 12 * Math.floor(deg / 5) + PENTA[deg % 5] + (step.front ? 12 : -12);
  return { row, col, midi };
}

export function buildScore(steps) {
  const notes = [];
  for (const s of steps) {
    const { row, col, midi } = noteOf(s);
    for (let k = 0; k < LIFE; k++) {
      const t = s.t + k * LOOP;
      if (t > TOTAL - TAIL + 0.5) break;
      notes.push({ t: +t.toFixed(4), midi, foot: s.foot, front: s.front, gain: +(DECAY ** k).toFixed(4), live: k === 0, row, col });
    }
  }
  notes.sort((a, b) => a.t - b.t);
  return { bpm: BPM, loop: LOOP, total: TOTAL, cell: CELL, life: LIFE, decay: DECAY, steps, notes };
}
