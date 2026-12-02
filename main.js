// main.js — 光る点線の狐が格子の床を歩き、足が着いたマスが鳴る。跡は 2 小節ごとに鳴り直し、だんだん消える
// createWork(canvas) → { render(t), score, resize(w, h) }。時刻 t（秒）だけで 1 枚が決まる

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { Motion, buildScore, noteOf, LOOP, CELL, LIFE, DECAY, TOTAL, TAIL } from './motion.js';

const GREEN = new THREE.Color(0.22, 1.0, 0.5);

// ---------- 毛の流れに沿った短い点線（狐の面の上に並べ、同じ骨で動かす） ----------
function furGeometry(mesh, count, seed = 1) {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const src = mesh.geometry.clone();
  src.computeVertexNormals();                      // 頂点を共有したまま法線を作る（なめらかな縁の光）
  const g = src.index ? src.toNonIndexed() : src;
  const P = g.attributes.position, Nn = g.attributes.normal, SI = g.attributes.skinIndex, SW = g.attributes.skinWeight, UV = g.attributes.uv;
  const tri = P.count / 3, area = new Float32Array(tri);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let total = 0;
  for (let i = 0; i < tri; i++) {
    a.fromBufferAttribute(P, i * 3); b.fromBufferAttribute(P, i * 3 + 1); c.fromBufferAttribute(P, i * 3 + 2);
    total += b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
    area[i] = total;
  }
  const pos = [], nor = [], si = [], sw = [], uv = [], rr = [], tex = [];
  const t2 = new THREE.Vector2(), tu = new THREE.Vector2();
  const p = new THREE.Vector3(), n = new THREE.Vector3(), d = new THREE.Vector3(), w = new THREE.Vector3(), flow = new THREE.Vector3();
  const nose = new THREE.Vector3(0, 42, 70);
  for (let k = 0; k < count; k++) {
    const r = rnd() * total;
    let lo = 0, hi = tri - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (area[m] < r) lo = m + 1; else hi = m; }
    const i = lo;
    let u = rnd(), v = rnd();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    const bw = [1 - u - v, u, v];
    p.set(0, 0, 0); n.set(0, 0, 0); tu.set(0, 0);
    for (let j = 0; j < 3; j++) {
      p.addScaledVector(a.fromBufferAttribute(P, i * 3 + j), bw[j]);
      n.addScaledVector(b.fromBufferAttribute(Nn, i * 3 + j), bw[j]);
      tu.addScaledVector(t2.fromBufferAttribute(UV, i * 3 + j), bw[j]);
    }
    n.normalize();
    // 毛の流れ: 胴は頭→尾、脚は下向き、顔は鼻先から放射状
    const leg = 1 - THREE.MathUtils.smoothstep(p.y, 24, 40);
    const face = THREE.MathUtils.smoothstep(p.z, 38, 52);
    flow.set(0, -0.35, -1).normalize().multiplyScalar(1 - leg).add(w.set(0, -1, 0).multiplyScalar(leg));
    flow.lerp(d.copy(p).sub(nose).normalize(), face).normalize();
    d.copy(flow).addScaledVector(n, -flow.dot(n)).normalize();
    w.copy(n).cross(d).normalize();
    const len = 1.8 + rnd() * 3.2, wid = 0.13;
    const vj = bw.indexOf(Math.max(...bw));         // 骨の重みはいちばん近い頂点のもの
    const base = p.clone().addScaledVector(n, 0.35);
    const corners = [[0, -1], [0, 1], [1, -1], [1, 1]];
    const q = rnd();
    for (const [cu, cv] of [corners[0], corners[2], corners[1], corners[1], corners[2], corners[3]]) {
      const x = base.clone().addScaledVector(d, cu * len).addScaledVector(w, cv * wid);
      pos.push(x.x, x.y, x.z); nor.push(n.x, n.y, n.z);
      si.push(SI.getX(i * 3 + vj), SI.getY(i * 3 + vj), SI.getZ(i * 3 + vj), SI.getW(i * 3 + vj));
      sw.push(SW.getX(i * 3 + vj), SW.getY(i * 3 + vj), SW.getZ(i * 3 + vj), SW.getW(i * 3 + vj));
      uv.push(cu, cv); rr.push(q); tex.push(tu.x, tu.y);
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
  out.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
  out.setAttribute('aUv', new THREE.Float32BufferAttribute(uv, 2));
  out.setAttribute('aRand', new THREE.Float32BufferAttribute(rr, 1));
  out.setAttribute('aTex', new THREE.Float32BufferAttribute(tex, 2));
  return out;
}

const furMaterial = (map) => new THREE.ShaderMaterial({
  uniforms: { uTime: { value: 0 }, uColor: { value: GREEN }, uGain: { value: 1 }, uMap: { value: map } },
  vertexShader: /* glsl */`
    #include <common>
    #include <skinning_pars_vertex>
    attribute vec2 aUv; attribute float aRand; attribute vec2 aTex;
    varying vec2 vUv; varying float vRand; varying float vFres; varying vec2 vTex;
    void main() {
      #include <beginnormal_vertex>
      #include <skinbase_vertex>
      #include <skinnormal_vertex>
      #include <begin_vertex>
      #include <skinning_vertex>
      vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
      vec3 nn = normalMatrix * objectNormal, vv = -mv.xyz;
      float ln = length(nn), lv = length(vv);
      float nd = (ln > 1e-6 && lv > 1e-6) ? dot(nn, vv) / (ln * lv) : 0.0;   // 長さ 0 で割ると NaN になり、にじみ光で黒い穴になる
      vFres = clamp(1.0 - abs(nd), 0.0, 1.0);
      vUv = aUv; vRand = aRand; vTex = aTex;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */`
    uniform float uTime; uniform vec3 uColor; uniform float uGain; uniform sampler2D uMap;
    varying vec2 vUv; varying float vRand; varying float vFres; varying vec2 vTex;
    void main() {
      float dots = 1.0 - smoothstep(0.12, 0.42, abs(fract(vUv.x * 6.0 + vRand * 7.0) - 0.5));   // 点線
      float across = clamp(1.0 - vUv.y * vUv.y, 0.0, 1.0);   // 映り込みの斜めの近平面で切られると vUv が範囲外になり、負の色が出る
      float flick = 0.75 + 0.25 * sin(uTime * (3.0 + vRand * 9.0) + vRand * 40.0);
      float sparkle = step(0.985, fract(vRand * 91.7 + floor(uTime * 8.0) * 0.137));       // ときどき強く光る点
      vec3 tc = texture2D(uMap, vTex).rgb;
      float lum = dot(tc, vec3(0.3, 0.5, 0.2));                 // 毛色の明るさ（胸・尾の先の白が明るく、目と脚先が暗い）
      float k = (0.012 + 0.06 * lum * lum + 0.95 * pow(vFres, 3.5)) * flick * (0.45 + 0.9 * lum) + sparkle * 0.6;
      gl_FragColor = vec4(max(uColor * k * dots * across * uGain, 0.0), 1.0);
    }`,
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
});

// ---------- 足跡（肉球）とマスの光 ----------
const printMaterial = () => new THREE.ShaderMaterial({
  uniforms: { uColor: { value: GREEN } },
  vertexShader: /* glsl */`
    attribute float aGlow; attribute float aAlpha;
    varying vec2 vUv; varying float vGlow; varying float vAlpha;
    void main() { vUv = uv * 2.0 - 1.0; vGlow = aGlow; vAlpha = aAlpha;
      gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform vec3 uColor; varying vec2 vUv; varying float vGlow; varying float vAlpha;
    float blob(vec2 p, vec2 c, vec2 r) { vec2 q = (p - c) / r; return 1.0 - smoothstep(0.55, 1.0, length(q)); }
    void main() {
      vec2 p = vUv;
      float paw = blob(p, vec2(0.0, -0.25), vec2(0.42, 0.36));
      paw = max(paw, blob(p, vec2(-0.48, 0.25), vec2(0.17, 0.2)));
      paw = max(paw, blob(p, vec2(-0.17, 0.5), vec2(0.17, 0.2)));
      paw = max(paw, blob(p, vec2(0.17, 0.5), vec2(0.17, 0.2)));
      paw = max(paw, blob(p, vec2(0.48, 0.25), vec2(0.17, 0.2)));
      float grain = step(0.5, fract(sin(dot(floor(p * 14.0), vec2(12.9, 78.2))) * 43758.5));   // 点でできた跡
      float halo = exp(-dot(p, p) * 2.5) * vGlow;
      float k = paw * (0.35 + 0.65 * grain) * (vAlpha + 1.6 * vGlow) + halo * 0.8;
      gl_FragColor = vec4(uColor * k, 1.0);
    }`,
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
});

const cellMaterial = () => new THREE.ShaderMaterial({
  uniforms: { uColor: { value: GREEN } },
  vertexShader: /* glsl */`
    attribute float aGlow; varying vec2 vUv; varying float vGlow;
    void main() { vUv = uv; vGlow = aGlow; gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform vec3 uColor; varying vec2 vUv; varying float vGlow;
    void main() {
      vec2 e = min(vUv, 1.0 - vUv);
      float edge = 1.0 - smoothstep(0.0, 0.06, min(e.x, e.y));
      float fill = 0.18;
      gl_FragColor = vec4(uColor * (edge + fill) * vGlow, 1.0);
    }`,
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
});

// ---------- 床（格子・点の地紋・揺れる映り込み） ----------
const floorShader = {
  name: 'HoloFloor',
  uniforms: { color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
    uTime: { value: 0 }, uFox: { value: new THREE.Vector2() }, uColor: { value: GREEN }, uCell: { value: CELL } },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix; varying vec4 vRefl; varying vec3 vWorld;
    void main() { vRefl = textureMatrix * vec4(position, 1.0); vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform float uTime; uniform vec2 uFox; uniform vec3 uColor; uniform float uCell;
    varying vec4 vRefl; varying vec3 vWorld;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }
    void main() {
      vec2 w = vWorld.xz;
      float dist = length(w - uFox);
      float near = exp(-dist * dist / 4.0);
      // 狐の近くで格子がたわむ
      vec2 wb = w + (w - uFox) * 0.06 * exp(-dist * dist / 0.6);
      vec2 g = abs(fract(wb / uCell - 0.5) - 0.5) * uCell;
      float lw = 0.0025 + 0.0015 * near;
      float grid = 1.0 - smoothstep(0.0, lw, min(g.x, g.y));
      vec2 sub = abs(fract(wb / (uCell / 4.0)) - 0.5);
      float dots = (1.0 - smoothstep(0.06, 0.16, length(sub))) * step(0.35, hash(floor(wb / (uCell / 4.0))));
      // 映り込み（水面のように揺らす）
      vec2 wob = vec2(noise(w * 6.0 + uTime * 0.7), noise(w * 6.0 - uTime * 0.6)) - 0.5;
      vec4 r = vRefl; r.xy += wob * 0.035 * r.w;
      vec3 refl = texture2DProj(tDiffuse, r).rgb;
      vec3 col = uColor * (grid * 0.22 + dots * 0.035) * near + refl * 0.45;
      gl_FragColor = vec4(col, 1.0);
    }`,
};

// a..b の間 1、前後 2.5 秒でなめらかに出入りする
const win = (t, a, b) => THREE.MathUtils.smoothstep(t, a - 1.25, a + 1.25) * (1 - THREE.MathUtils.smoothstep(t, b - 1.25, b + 1.25));

export async function createWork(canvas, { furCount = 52000, base = '.' } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x000000);
  scene.fog = new THREE.FogExp2(0x010302, 0.08);
  const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 80);

  const gltf = await new GLTFLoader().loadAsync(`${base}/assets/Fox.glb`);
  const motion = new Motion(gltf);
  const score = buildScore(motion.steps);
  scene.add(motion.root);

  let foxMesh = null;
  motion.scene.traverse((o) => { if (o.isSkinnedMesh) foxMesh = o; });
  // 面は見せず、奥の点線を隠すためだけに深度を書く
  const furMap = foxMesh.material.map;
  foxMesh.material = new THREE.MeshBasicMaterial({ colorWrite: false });
  foxMesh.renderOrder = -1;
  const furMat = furMaterial(furMap);
  const fur = new THREE.SkinnedMesh(furGeometry(foxMesh, furCount), furMat);
  fur.frustumCulled = false;
  foxMesh.parent.add(fur);
  fur.bind(foxMesh.skeleton, foxMesh.bindMatrix);
  foxMesh.frustumCulled = false;

  // 床（Reflector に自分の床の描き方を渡す）
  const floor = new Reflector(new THREE.PlaneGeometry(60, 60), { textureWidth: 1024, textureHeight: 1024, shader: floorShader, clipBias: 0.003 });
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const fu = floor.material.uniforms;
  fu.uFox.value = new THREE.Vector2();
  fu.uColor.value = GREEN;
  fu.uCell.value = CELL;

  // 足跡と、そのマス
  const steps = score.steps, S = steps.length;
  const printGeo = new THREE.PlaneGeometry(0.075, 0.09);
  printGeo.setAttribute('aGlow', new THREE.InstancedBufferAttribute(new Float32Array(S), 1));
  printGeo.setAttribute('aAlpha', new THREE.InstancedBufferAttribute(new Float32Array(S), 1));
  const prints = new THREE.InstancedMesh(printGeo, printMaterial(), S);
  const cellGeo = new THREE.PlaneGeometry(CELL * 0.96, CELL * 0.96);
  cellGeo.setAttribute('aGlow', new THREE.InstancedBufferAttribute(new Float32Array(S), 1));
  const cells = new THREE.InstancedMesh(cellGeo, cellMaterial(), S);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  steps.forEach((s, i) => {
    e.set(-Math.PI / 2, 0, s.h + Math.PI, 'YXZ');
    q.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)).premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), s.h + Math.PI));
    m4.compose(new THREE.Vector3(s.x, 0.003, s.z), q, new THREE.Vector3(1, 1, 1));
    prints.setMatrixAt(i, m4);
    const { row, col } = noteOf(s);
    m4.compose(new THREE.Vector3((col + 0.5) * CELL, 0.002, (row + 0.5) * CELL), new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0)), new THREE.Vector3(1, 1, 1));
    cells.setMatrixAt(i, m4);
  });
  prints.frustumCulled = cells.frustumCulled = false;
  scene.add(cells, prints);

  // 漂う光の粒
  const NP = 900, pp = new Float32Array(NP * 3), pr = new Float32Array(NP);
  for (let i = 0; i < NP; i++) { pr[i] = Math.random(); pp.set([(Math.random() - 0.5) * 8, Math.random() * 2.2, (Math.random() - 0.5) * 8], i * 3); }
  const partGeo = new THREE.BufferGeometry();
  partGeo.setAttribute('position', new THREE.BufferAttribute(pp, 3));
  partGeo.setAttribute('aRand', new THREE.BufferAttribute(pr, 1));
  const partMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uFox: { value: new THREE.Vector3() }, uColor: { value: GREEN }, uScale: { value: 1 } },
    vertexShader: /* glsl */`
      uniform float uTime; uniform vec3 uFox; uniform float uScale; attribute float aRand; varying float vA;
      void main() {
        vec3 p = position + uFox * vec3(1, 0, 1);
        p.y = mod(position.y + uTime * (0.04 + 0.08 * aRand), 2.2);
        p.x += sin(uTime * 0.3 + aRand * 30.0) * 0.15;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vA = (0.3 + 0.7 * aRand) * smoothstep(0.0, 0.3, p.y) * (1.0 - smoothstep(1.6, 2.2, p.y));
        gl_PointSize = max(1.0, uScale * (0.004 + 0.008 * aRand) / -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor; varying float vA;
      void main() { float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(uColor * (1.0 - smoothstep(0.0, 0.5, d)) * vA, 1.0); }`,
    transparent: true, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const parts = new THREE.Points(partGeo, partMat);
  parts.frustumCulled = false;
  scene.add(parts);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.8, 0.3, 0.22);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  // 各足跡が鳴る時刻（LOOP ごと、LIFE 回）。光は鳴った瞬間に強く、すぐ引く
  const aGlowP = printGeo.attributes.aGlow, aAlpha = printGeo.attributes.aAlpha, aGlowC = cellGeo.attributes.aGlow;
  const fox = new THREE.Vector3(), camPos = new THREE.Vector3(), look = new THREE.Vector3();

  function render(t) {
    motion.at(t);
    motion.root.getWorldPosition(fox);
    furMat.uniforms.uTime.value = t;
    fu.uTime.value = t;
    fu.uFox.value.set(fox.x, fox.z);
    partMat.uniforms.uTime.value = t;
    partMat.uniforms.uFox.value.copy(fox);
    partMat.uniforms.uScale.value = renderer.domElement.height * 0.9;
    for (let i = 0; i < S; i++) {
      const s = steps[i];
      let glow = 0, alpha = 0;
      if (t >= s.t) {
        const k = Math.min(LIFE - 1, Math.floor((t - s.t) / LOOP));
        const since = t - (s.t + k * LOOP);
        glow = DECAY ** k * Math.exp(-since * 7);
        const life = (t - s.t) / (LOOP * LIFE);         // 鳴り終わるころに消える
        alpha = (life < 1 ? 1 - 0.6 * life : Math.max(0, 0.4 - (life - 1) * 0.8)) * Math.min(1, (t - s.t) * 20);
        if ((t - s.t) > LOOP * LIFE && t - s.t - LOOP * LIFE > 0) glow = 0;
      }
      aGlowP.array[i] = glow; aAlpha.array[i] = alpha; aGlowC.array[i] = glow;
    }
    aGlowP.needsUpdate = aAlpha.needsUpdate = aGlowC.needsUpdate = true;
    // カメラ: 狐のまわりをゆっくり回る。低めの位置から少し見上げる
    // 近く低い位置（狐を見る）と、高く引いた位置（床の跡＝楽譜を見る）を行き来する
    const wide = Math.max(win(t, 3.5 * LOOP, 5 * LOOP), win(t, 7.6 * LOOP, 99));
    const ang = 0.6 + t * 0.11;
    const rad = THREE.MathUtils.lerp(1.75 + 0.35 * Math.sin(t * 0.07), 4.6, wide) * radK;
    const hgt = THREE.MathUtils.lerp(0.38 + 0.14 * Math.sin(t * 0.05), 2.9, wide);
    camPos.set(fox.x + Math.sin(ang) * rad, hgt, fox.z + Math.cos(ang) * rad);
    camera.position.copy(camPos);
    look.set(fox.x, 0.3 * (1 - wide), fox.z);
    camera.lookAt(look);
    composer.render();
  }

  let radK = 1;                                    // 縦長の画面では狐が横にはみ出さないよう引く
  function resize(w, h) {
    radK = w >= h ? 1 : 1.75;
    renderer.setSize(w, h, false);
    composer.setSize(w, h);
    camera.aspect = w / h;
    camera.fov = w >= h ? 38 : 52;
    camera.updateProjectionMatrix();
  }

  return { render, resize, score, total: TOTAL, tail: TAIL, renderer, debug: { scene, bloom, floor, fur, foxMesh, parts, prints, cells } };
}
