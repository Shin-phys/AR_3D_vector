/* =====================================================================
   sensor/motion.js — スマホ自身の加速度（センサー）を扱う計算

   ★ 画面にも DOM にも触らない。★ tools/test/unit.js が node から直接読む。

   ★ 端末の座標と、部屋の座標 ★
   ブラウザの加速度（DeviceMotionEvent）は「端末に貼り付いた座標」で出る：
     x＝画面の右、y＝画面の上（端末の上の辺の向き）、z＝画面から手前（見ている人の向き）。
   そのまま矢印にすると、スマホを回すと矢印も一緒に回る（円運動で回しても、
   端末から見た向心加速度はいつも同じ向きに出る）。
   部屋に対して向きを固定するには、向き（DeviceOrientationEvent の α β γ）で回して戻す。
   仕様（W3C Device Orientation）では、端末の座標 → 地面の座標（x 東・y 北・z 上）の回転は
     R = Rz(α)·Rx(β)·Ry(γ)
   （α は z 軸まわり、β は x 軸まわり、γ は y 軸まわり。度）。
   α は端末によっては「北」ではなく、ページを開いたときの向きが基準（absolute = false）。
   上下（z）はどちらでも正しいので、重力の確認にはそれで足りる。

   ★ 重力 ★
   accelerationIncludingGravity は「加速度 − 重力加速度」。机に置くと上向きに約 9.8 m/s²。
   acceleration は OS が重力を引いた推定値（端末によっては null）。
   ===================================================================== */
(function (HG) {
  'use strict';

  const D = Math.PI / 180;

  /** 端末の座標のベクトル v（{x,y,z}）を、地面の座標（x 東・y 北・z 上）へ。角は度 */
  function earthFromDevice(v, alpha, beta, gamma) {
    const a = (alpha || 0) * D, b = (beta || 0) * D, g = (gamma || 0) * D;
    /* Ry(γ) */
    let x = v.x * Math.cos(g) + v.z * Math.sin(g);
    let y = v.y;
    let z = -v.x * Math.sin(g) + v.z * Math.cos(g);
    /* Rx(β) */
    const y2 = y * Math.cos(b) - z * Math.sin(b);
    const z2 = y * Math.sin(b) + z * Math.cos(b);
    y = y2; z = z2;
    /* Rz(α) */
    const x3 = x * Math.cos(a) - y * Math.sin(a);
    const y3 = x * Math.sin(a) + y * Math.cos(a);
    return { x: x3, y: y3, z: z };
  }

  /** 地面の座標（東・北・上）→ three.js の世界（x 東、y 上、z 南）。3d.html の「y 上」と同じ向き */
  function threeFromEarth(v) { return { x: v.x, y: v.z, z: -v.y }; }

  const len = v => Math.hypot(v.x, v.y, v.z);

  /** 上（地面の z）からの角度（度）。静止時の accelerationIncludingGravity なら 0° 付近のはず */
  function angleFromUp(v) {
    const L = len(v);
    if (!L) return NaN;
    return Math.acos(Math.max(-1, Math.min(1, v.z / L))) / D;
  }

  /** 平均・標準偏差（各成分） */
  function stats(list) {
    const n = list.length;
    if (!n) return null;
    const m = { x: 0, y: 0, z: 0 };
    list.forEach(v => { m.x += v.x / n; m.y += v.y / n; m.z += v.z / n; });
    const s = { x: 0, y: 0, z: 0 };
    list.forEach(v => { s.x += (v.x - m.x) ** 2 / n; s.y += (v.y - m.y) ** 2 / n; s.z += (v.z - m.z) ** 2 / n; });
    return { mean: m, sd: { x: Math.sqrt(s.x), y: Math.sqrt(s.y), z: Math.sqrt(s.z) }, n: n };
  }

  /** 時刻の列（ms）から、1秒あたりの回数と、間隔の中央値・最大（ms） */
  function rate(ts) {
    if (ts.length < 3) return null;
    const d = [];
    for (let i = 1; i < ts.length; i++) d.push(ts[i] - ts[i - 1]);
    const s = d.slice().sort((a, b) => a - b);
    return { hz: (ts.length - 1) / ((ts[ts.length - 1] - ts[0]) / 1000), median: s[s.length >> 1], max: s[s.length - 1], n: ts.length };
  }

  /**
   * 加速度のずれ b（m/s²）が残ったまま2回積分すると、位置は ½·b·t² ずれる（cm）。
   * 「センサーだけで空間に軌跡を描けるか」の見積もり。
   */
  function driftCm(b, t) { return 0.5 * b * t * t * 100; }

  /** 軌跡の長さ（m）。WebXR の位置の列から */
  function pathLength(ps) {
    let L = 0;
    for (let i = 1; i < ps.length; i++) L += Math.hypot(ps[i].x - ps[i - 1].x, ps[i].y - ps[i - 1].y, ps[i].z - ps[i - 1].z);
    return L;
  }

  HG.motion = { earthFromDevice, threeFromEarth, angleFromUp, stats, rate, driftCm, pathLength, len };
})(typeof window !== 'undefined' ? (window.HG = window.HG || {}) : (globalThis.HG = globalThis.HG || {}));
