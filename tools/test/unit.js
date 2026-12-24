/* =====================================================================
   tools/test/unit.js — 計算だけの受け入れテスト（ブラウザ不要）

     node tools/test/unit.js

   3D仕様.md §9 の受け入れ条件のうち、計算で決まるものをここで確かめる。
   ・等速円運動（R=20cm, T=1.8s）を斜めから撮った合成データで
       4-A の復元半径の誤差 3% 以内、Δv の向きが中心から ±5° 以内
   ・同じデータで、壁の影の周期が元の周期と一致する
   ・撮影位置（カメラの位置）が復元できる（「撮影位置から見る」の土台）
   ===================================================================== */
'use strict';
const path = require('path');
const ROOT = path.resolve(__dirname, '../..');
globalThis.HG = {};
require(ROOT + '/js/hg3d/geom.js');
require(ROOT + '/js/hg3d/testdata.js');
require(ROOT + '/js/hg3d/reconstruct.js');
require(ROOT + '/js/hg3d/stereo.js');
const HG = globalThis.HG;

let fails = 0;
function check(name, ok, detail) {
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (detail ? '  … ' + detail : ''));
  if (!ok) fails++;
}

/** 区間（1周ぶん）から n 点を等間隔に選ぶ（selection.setCount と同じ考え方の簡略版） */
function pick(frames, lo, hi, n) {
  const m = Math.max(1, Math.floor((hi - lo) / (n - 1)));
  const out = [];
  for (let i = lo; i <= hi && out.length < n; i += m) out.push(frames[i]);
  return out;
}

function run(label, opt, n) {
  const d = HG.testdata.circle(opt);
  HG.recon.clearCorners();
  HG.recon.setCorners(d.corners, 0);
  const s = HG.recon.solve(d.W, d.H);
  if (!s.ok) { check(label + '：射影変換が解ける', false, s.reason); return; }
  const lo = 0, hi = Math.round(opt.T ? opt.T * 30 : 54);
  const sel = pick(d.frames, lo, hi, n);
  const r = HG.recon.computeFrom(sel, d.frames.slice(lo, hi + 1));

  /* 復元半径：3D の点と真の中心の距離の平均（円を当てはめない）。
     3D の x はカメラの右に合わせて回してあるので、真の中心も同じ道で
     （ノイズなしで画像に写してから）3D に戻して比べる */
  const pc = d.camera.project(d.center);
  const c = HG.recon.toWorld(pc.x, pc.y);
  const rad = r.trackAll.map(p => Math.hypot(p.x - c.x, p.z - c.z));
  const mean = rad.reduce((s, v) => s + v, 0) / rad.length;
  const err = Math.abs(mean - d.R) / d.R * 100;
  check(label + '：復元半径の誤差 3% 以内', err <= 3,
        '平均 ' + (mean * 100).toFixed(2) + ' cm（真値 ' + (d.R * 100).toFixed(1) + ' cm）誤差 ' + err.toFixed(2) + '%');

  /* Δv の向き：r_{k+1} から真の中心への向きとの角度差 */
  let worst = 0;
  r.kin.a.forEach(a => {
    const tx = c.x - a.at.x, tz = c.z - a.at.z;
    const ang = Math.abs(Math.atan2(a.d2.x * tz - a.d2.z * tx, a.d2.x * tx + a.d2.z * tz)) * 180 / Math.PI;
    worst = Math.max(worst, ang);
  });
  check(label + '：Δv の向きが中心から ±5° 以内', worst <= 5,
        r.kin.a.length + ' 本、最大 ' + worst.toFixed(2) + '°');

  /* 壁の影（奥の壁 = x を見る）の周期。0 を上向きに横切る時刻の間隔 */
  const xs = r.trackAll.map(p => p.x);
  const mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const ups = [];
  for (let i = 1; i < r.trackAll.length; i++) {
    const a = xs[i - 1] - mx, b = xs[i] - mx;
    if (a < 0 && b >= 0) {
      const t0 = r.trackAll[i - 1].t, t1 = r.trackAll[i].t;
      ups.push(t0 + (t1 - t0) * (-a) / (b - a));
    }
  }
  return { d: d, r: r, ups: ups };
}

console.log('[合成データ] 等速円運動 R=20cm, T=1.8s, 1.5m・仰角40°, 追跡ノイズ σ=1px, 四隅 σ=2px');
const base = { R: 0.20, T: 1.8, fps: 30, dur: 4.0, cam: { dist: 1.5, elev: 40 }, seed: 11 };
run('斜め40°・8点', base, 8);
run('斜め40°・8点・VFR', Object.assign({}, base, { vfr: true, seed: 5 }), 8);
run('斜め30°・横から20°回り込み・8点', Object.assign({}, base, { cam: { dist: 1.5, elev: 30, azim: 20 }, seed: 3 }), 8);
run('真上・8点', Object.assign({}, base, { cam: { dist: 1.2, elev: 90 }, seed: 9 }), 8);

/* 周期：4秒ぶん（2周以上）の全コマで測る */
{
  const d = HG.testdata.circle(base);
  HG.recon.clearCorners(); HG.recon.setCorners(d.corners, 0); HG.recon.solve(d.W, d.H);
  const r = HG.recon.computeFrom([], d.frames);
  const xs = r.trackAll.map(p => p.x), mx = xs.reduce((s, v) => s + v, 0) / xs.length;
  const ups = [];
  for (let i = 1; i < xs.length; i++) {
    const a = xs[i - 1] - mx, b = xs[i] - mx;
    if (a < 0 && b >= 0) { const t0 = r.trackAll[i - 1].t, t1 = r.trackAll[i].t; ups.push(t0 + (t1 - t0) * (-a) / (b - a)); }
  }
  const per = (ups[ups.length - 1] - ups[0]) / (ups.length - 1);
  check('壁の影の周期が元の周期と一致（±2%）', Math.abs(per - 1.8) / 1.8 < 0.02,
        '影 ' + per.toFixed(3) + ' s（真値 1.800 s、上向きの交差 ' + ups.length + ' 回）');
}

/* 撮影位置の復元（「撮影位置から見る」の土台。3D 座標そのものには使わない） */
{
  const d = HG.testdata.circle(Object.assign({}, base, { tapNoise: 0 }));
  HG.recon.clearCorners(); HG.recon.setCorners(d.corners, 0); HG.recon.solve(d.W, d.H);
  const cw = HG.recon.cameraWorld();
  const e = Math.hypot(cw.pos.x - d.camera.pos.x, cw.pos.y - d.camera.pos.y, cw.pos.z - d.camera.pos.z);
  check('撮影位置の復元（四隅ずれ0）誤差 2cm 以内', e < 0.02,
        '誤差 ' + (e * 100).toFixed(2) + ' cm（合成カメラは標準カメラと同じ画角）');
  const d2 = HG.testdata.circle(base);
  HG.recon.clearCorners(); HG.recon.setCorners(d2.corners, 0); HG.recon.solve(d2.W, d2.H);
  const c2 = HG.recon.cameraWorld();
  const e2 = Math.hypot(c2.pos.x - d2.camera.pos.x, c2.pos.y - d2.camera.pos.y, c2.pos.z - d2.camera.pos.z);
  /* 四隅が 2px ずれると見る向きが数度ずれる（中央値 8°、90% で 12°。40通りで測った）。
     「撮影位置から見る」はおおよその視点なので、15° 以内を条件にする */
  const dir = (p, q) => { const v = [p.x - q.x, p.y - q.y, p.z - q.z]; const l = Math.hypot(...v); return v.map(x => x / l); };
  /* 3D は鉛直軸まわりに回してあるので、真の位置も同じだけ回して比べる。
     比べやすいよう、仰角（鉛直からの向き）と中心までの距離で見る */
  const cc = (() => { const p = d2.camera.project(d2.center); return HG.recon.toWorld(p.x, p.y); })();
  const u = dir(c2.pos, cc);
  const w0 = dir(d2.camera.pos, d2.center);
  const w = [0, w0[1], 0]; w[0] = Math.hypot(w0[0], w0[2]) * (u[0] / (Math.hypot(u[0], u[2]) || 1));
  w[2] = Math.hypot(w0[0], w0[2]) * (u[2] / (Math.hypot(u[0], u[2]) || 1));
  const ang = Math.acos(Math.min(1, u[0] * w[0] + u[1] * w[1] + u[2] * w[2])) * 180 / Math.PI;
  check('撮影位置の向き（四隅 σ=2px）誤差 15° 以内', ang < 15,
        '向き ' + ang.toFixed(1) + '°／距離の誤差 ' + (e2 * 100).toFixed(1) + ' cm（参考）');
  check('カメラは紙より上にある（y > 0）', c2.pos.y > 0, 'y = ' + c2.pos.y.toFixed(2) + ' m');
}

/* x は画面の右、z はカメラ側（3D仕様.md §3）。どの角から押し始めても同じ */
{
  const d = HG.testdata.circle(Object.assign({}, base, { cam: { dist: 1.5, elev: 35, azim: 50 }, tapNoise: 0 }));
  const res = [];
  for (let k = 0; k < 4; k++) {
    const q = [0, 1, 2, 3].map(i => d.corners[(i + k) % 4]);
    // 押し始める角を変えると長い辺／短い辺も入れ替わるので、紙の寸法も合わせる
    HG.recon.clearCorners(); HG.recon.state.paper = k % 2 ? { w: 0.210, h: 0.297 } : { w: 0.297, h: 0.210 };
    HG.recon.setCorners(q, 0); HG.recon.solve(d.W, d.H);
    const cam = HG.recon.cameraWorld();
    const pc = d.camera.project(d.center), c = HG.recon.toWorld(pc.x, pc.y);
    res.push(Math.atan2(cam.pos.x - c.x, cam.pos.z - c.z) * 180 / Math.PI);
  }
  HG.recon.state.paper = { w: 0.297, h: 0.210 };
  check('カメラが +z 側（手前）にある：押し始める角4通りとも ±3°', res.every(a => Math.abs(a) < 3),
        res.map(a => a.toFixed(1) + '°').join(' / '));
}

/* 反時計回りに押しても鏡像にならない（同じ円が同じ向きに回る） */
{
  const d = HG.testdata.circle(Object.assign({}, base, { tapNoise: 0, noise: 0 }));
  const cw = [d.corners[0], d.corners[1], d.corners[2], d.corners[3]];
  // A→D→C→B の順（反時計回り）＝ 長い辺の向きは変わらないよう A を D に置き換えて回る
  const ccw = [d.corners[3], d.corners[2], d.corners[1], d.corners[0]];
  HG.recon.clearCorners(); HG.recon.setCorners(cw, 0); HG.recon.solve(d.W, d.H);
  const a = HG.recon.computeFrom([], d.frames.slice(0, 10)).trackAll;
  HG.recon.clearCorners(); HG.recon.setCorners(ccw, 0); HG.recon.solve(d.W, d.H);
  const b = HG.recon.computeFrom([], d.frames.slice(0, 10)).trackAll;
  const turn = t => { // 上から見た回転の向き（y 成分の外積の符号）
    const u = [t[1].x - t[0].x, t[1].z - t[0].z], v = [t[2].x - t[1].x, t[2].z - t[1].z];
    return Math.sign(u[0] * v[1] - u[1] * v[0]);
  };
  check('押す向き（時計／反時計）で回転の向きが変わらない', turn(a) === turn(b) && turn(a) !== 0,
        '時計回りに押す ' + turn(a) + ' ／ 反時計回り ' + turn(b));
}


/* ===== 鉛直な面（ボードに沿った斜方投射）=====
   紙を壁に貼り、紙の近くに吊るした糸で鉛直を決める。
   見たいのは「Δv が鉛直下向き」「水平の速度が一定（床の影が等間隔）」 */
function throwRun(label, opt, n, usePlumb) {
  const d = HG.testdata.projectile(opt);
  HG.recon.clearCorners();
  HG.recon.state.paper = { w: (opt.paper || {}).w || 0.297, h: (opt.paper || {}).h || 0.210 };
  HG.recon.setPlane('vertical');
  HG.recon.setPlumb(usePlumb ? d.plumb : [], 0);
  HG.recon.setCorners(d.corners, 0);
  const sv = HG.recon.solve(d.W, d.H);
  if (!sv.ok) { check(label + '：解ける', false, sv.reason); return null; }
  const m = Math.max(1, Math.floor((d.frames.length - 1) / (n - 1)));
  const sel = d.frames.filter((f, i) => i % m === 0).slice(0, n);
  const r = HG.recon.computeFrom(sel, d.frames);
  let worst = 0;
  r.kin.a.forEach(a => {
    const ang = Math.atan2(Math.hypot(a.d2.x, a.d2.z), -a.d2.y) * 180 / Math.PI;   // 真下からの角
    worst = Math.max(worst, ang);
  });
  const vx = r.kin.v.map(v => v.vx);
  const vxs = Math.max(...vx) - Math.min(...vx), vxm = vx.reduce((s, v) => s + v, 0) / vx.length;
  const gm = r.kin.a.reduce((s, a) => s - a.ay, 0) / r.kin.a.length;
  return { worst: worst, vxSpread: vxs / Math.abs(vxm) * 100, g: gm, r: r, d: d };
}
const HALF = { w: 0.788, h: 0.545 };   // 模造紙を半分に切ったもの（788×545 mm）
console.log('\n[合成データ] ボードに沿った斜方投射（1.6 m・仰角8°、追跡 σ=1px、四隅・糸 σ=2px、60 fps、基準は模造紙の半分）');
{
  const base = { seed: 4, cam: { dist: 1.6, elev: 8, azim: 0 }, paper: HALF };
  const a = throwRun('正面', base, 5, true);
  check('投射・正面・5点：Δv が鉛直下向き ±5° 以内', a.worst <= 5, '最大 ' + a.worst.toFixed(2) + '°');
  check('投射・正面・5点：水平の速度が一定（ばらつき 5% 以内）', a.vxSpread <= 5, a.vxSpread.toFixed(2) + '%');
  check('投射・正面・5点：Δv÷Δt が 9.8 m/s² の ±5%', Math.abs(a.g - 9.8) / 9.8 < 0.05, a.g.toFixed(2) + ' m/s²');
  const b = throwRun('斜め', Object.assign({}, base, { cam: { dist: 1.6, elev: 15, azim: 25 }, seed: 6 }), 5, true);
  check('投射・横から25°・仰角15°：Δv が鉛直下向き ±5° 以内', b.worst <= 5, '最大 ' + b.worst.toFixed(2) + '°');
  /* ボールがボードの手前 3.5 cm を飛ぶ：大きさは d/L ≒ 2% ずれる見積もり。向きは変わらないはず */
  const c = throwRun('手前3.5cm', Object.assign({}, base, { offset: 0.035, seed: 8 }), 5, true);
  check('投射・ボードの手前 3.5 cm：Δv の向き ±5°（大きさは参考）', c.worst <= 5,
        '最大 ' + c.worst.toFixed(2) + '°、g = ' + c.g.toFixed(2) + '（見積もり 9.8×1.6/(1.6−0.035) = ' + (9.8 * 1.6 / 1.565).toFixed(2) + '）');
  /* 糸が無いとき：画面の下を下とみなす。スマホを 4° 傾けて構えると、そのぶんずれる */
  const e = throwRun('糸なし・ロール4°', Object.assign({}, base, { cam: { dist: 1.6, elev: 8, roll: 4 } }), 5, false);
  const f = throwRun('糸あり・ロール4°', Object.assign({}, base, { cam: { dist: 1.6, elev: 8, roll: 4 } }), 5, true);
  check('投射・スマホを4°傾けた：糸ありなら ±5° に収まる', f.worst <= 5, '糸あり 最大 ' + f.worst.toFixed(2) + '°');
  check('投射・スマホを4°傾けた：糸なしは傾けたぶんずれる', e.worst > f.worst + 2,
        '糸なし 最大 ' + e.worst.toFixed(2) + '°');
  /* ★ 基準が小さいと、紙の外で誤差がふくらむ ★
     A4 1枚（軌道の幅の約3分の1）だと、四隅の 2px のずれが紙の外へ引き伸ばされる。40通りの中央値で比べる */
  const med = (paper, n) => { const v = []; for (let s = 1; s <= 40; s++) v.push(throwRun('', Object.assign({}, base, { paper: paper, seed: s }), n, true).worst);
    v.sort((x, y) => x - y); return v[20]; };
  const mA4 = med({ w: 0.297, h: 0.210 }, 5), mHalf = med(HALF, 5);
  check('投射：基準が A4 だと向きのずれが大きい（見積もりの裏付け）', mA4 > mHalf * 1.8,
        '中央値 A4 ' + mA4.toFixed(1) + '° ／ 模造紙の半分 ' + mHalf.toFixed(1) + '°（5点、40通り）');
  /* 座標系：カメラは +z（手前）、上は +y */
  HG.recon.clearCorners(); HG.recon.state.paper = HALF; HG.recon.setPlumb(a.d.plumb, 0); HG.recon.setCorners(a.d.corners, 0); HG.recon.solve(a.d.W, a.d.H);
  const cw = HG.recon.cameraWorld();
  check('投射：カメラが手前（z > 0）、Δv は −y', cw.pos.z > 0.5 && a.r.kin.a.every(q => q.d2.y < 0),
        'カメラ z = ' + cw.pos.z.toFixed(2) + ' m');
  HG.recon.setPlane('horizontal'); HG.recon.setPlumb([], null); HG.recon.state.paper = { w: 0.297, h: 0.210 };
}


/* ===== 2台のカメラ（ステレオ、3D仕様.md §4-C）=====
   基準は L字（机に置いた A4 と、その奥の辺に立てた A4。角は6つ）。
   円錐振り子（半径 15 cm、糸 50 cm、周期 約 1.4 s）を、正面の左右 75° 離れた2台で撮る。
   カメラ②はカメラ①より 0.8 s 早く録画を始め、カメラ②の音は映像より 25 ms 遅れている体。
   追跡 σ=1px、6点のタップ σ=2px、VFR の揺れ ±2 ms。40 通りの中央値と 90% 点で見る。 */
console.log('\n[合成データ] 2台のカメラ・円錐振り子（L字 A4×2、1.1〜1.2 m、追跡 σ=1px、6点 σ=2px、30 fps）');
{
  const S = HG.stereoMath;
  const q = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
  const f2 = a => q(a, 0.5).toFixed(2) + ' / ' + q(a, 0.9).toFixed(2);

  /* 6点だけでカメラが決まる（ずれ0なら焦点距離も位置も合う） */
  {
    const d = HG.testdata.stereoConical({ tapNoise: 0, noise: 0 });
    const c = S.calibrate(d.cam1.taps, d.ref, d.cam1.W, d.cam1.H);
    const e = Math.hypot(c.C.x - d.cam1.camera.pos.x, c.C.y - d.cam1.camera.pos.y, c.C.z - d.cam1.camera.pos.z);
    check('ステレオ：6点（ずれ0）で焦点距離と位置が合う', Math.abs(c.f / d.cam1.camera.f - 1) < 0.002 && e < 0.002,
          '焦点距離の比 ' + (c.f / d.cam1.camera.f).toFixed(4) + '、位置の誤差 ' + (e * 1000).toFixed(2) + ' mm');
    /* 押す順を左右逆にすると、鏡に映した配置になる。カメラとしては合わないので ok にならない */
    const m = [1, 0, 5, 4, 3, 2].map(i => d.cam1.taps[i]);
    const cm = S.calibrate(m, d.ref, d.cam1.W, d.cam1.H);
    check('ステレオ：押す順が左右逆なら「合わない」と分かる', !cm.ok, '写し戻しのずれ ' + cm.err.toFixed(1) + ' px');
  }

  /* 手拍子：音の立ち上がりの時刻（カメラ②は 25 ms 遅れて録音される体） */
  {
    const d = HG.testdata.stereoConical({ seed: 2, cam2: { dist: 1.2, elev: 25, azim: 40, start: -0.8 } });
    const a = S.clapTime(d.cam1.audio, d.cam1.rate), b = S.clapTime(d.cam2.audio, d.cam2.rate);
    const e1 = (a.t - d.cam1.clapVideoT) * 1000, e2 = (b.t - d.cam2.clapVideoT - 0.025) * 1000;
    check('ステレオ：手拍子の立ち上がりを ±3 ms で見つける', Math.abs(e1) < 3 && Math.abs(e2) < 3,
          'カメラ① ' + e1.toFixed(1) + ' ms ／ カメラ② ' + e2.toFixed(1) + ' ms（音の遅れを除いて）');
  }

  function study(o, opt) {
    const R = { rad6: [], rad: [], dv6: [], dv: [], ysd: [], sA: [], s: [], gap: [], f6: [], f: [], ok: 0 };
    for (let seed = 1; seed <= 40; seed++) {
      const d = HG.testdata.stereoConical(Object.assign({ seed: seed }, o));
      const c1 = S.calibrate(d.cam1.taps, d.ref, d.cam1.W, d.cam1.H), c2 = S.calibrate(d.cam2.taps, d.ref, d.cam2.W, d.cam2.H);
      if (c1.ok && c2.ok) R.ok++;
      const tr1 = d.cam1.frames.map(f => ({ t: f.t, x: f.x, y: f.y }));
      const a = S.clapTime(d.cam1.audio, d.cam1.rate), b = S.clapTime(d.cam2.audio, d.cam2.rate);
      const offA = a.t - b.t;
      R.sA.push(Math.abs(offA - d.off) * 1000);
      const g = S.syncByGeometry(c1, tr1, c2, d.cam2.frames, offA, 0.15);
      const p = S.refinePair(c1, c2, d.ref, d.cam1.taps, d.cam2.taps, tr1, d.cam2.frames, g.off, { withOff: true });
      R.s.push(Math.abs(p.off - d.off) * 1000);
      R.f6.push(Math.abs(c1.f / d.cam1.camera.f - 1) * 100); R.f.push(Math.abs(p.cam1.f / d.cam1.camera.f - 1) * 100);
      const m = Math.round(d.T * 30 / 8);
      const sel = d.cam2.frames.filter((f, i) => i % m === 0).slice(0, 9);
      const ev = (k1, k2, off) => {
        const r = S.computeFrom(sel, d.cam2.frames, k1, tr1, k2, off);
        const rad = r.trackAll.map(p => Math.hypot(p.x - d.axis.x, p.z - d.axis.z));
        const mr = rad.reduce((s, v) => s + v, 0) / rad.length;
        const ys = r.trackAll.map(p => p.y), my = ys.reduce((s, v) => s + v, 0) / ys.length;
        let worst = 0;
        r.kin.a.forEach(k => {
          const t = [d.axis.x - k.at.x, d.c.y - k.at.y, d.axis.z - k.at.z], v = [k.d2.x, k.d2.y, k.d2.z];
          const cs = (t[0] * v[0] + t[1] * v[1] + t[2] * v[2]) / Math.hypot(...t) / Math.hypot(...v);
          worst = Math.max(worst, Math.acos(Math.min(1, cs)) * 180 / Math.PI);
        });
        return { rad: Math.abs(mr - d.R) / d.R * 100, dv: worst, gap: r.gap * 1000,
                 ysd: Math.sqrt(ys.reduce((s, v) => s + (v - my) * (v - my), 0) / ys.length) * 1000 };
      };
      const e6 = ev(c1, c2, g.off), e = ev(p.cam1, p.cam2, p.off);
      R.rad6.push(e6.rad); R.rad.push(e.rad); R.dv6.push(e6.dv); R.dv.push(e.dv); R.ysd.push(e.ysd); R.gap.push(e.gap);
    }
    return R;
  }
  const base = { cam2: { dist: 1.2, elev: 25, azim: 40, start: -0.8 } };
  const R = study(base);
  check('ステレオ：6点から決めたカメラが「合う」と判定される（40 通りすべて）', R.ok === 40, R.ok + ' / 40');
  check('ステレオ：手拍子だけの時刻のずれ（音の遅れ 25 ms がそのまま残る）', q(R.sA, 0.5) > 20,
        '中央値 / 90% ' + f2(R.sA) + ' ms');
  check('ステレオ：2台をいっしょに合わせ直すと、時刻のずれ 10 ms 以内（90%）', q(R.s, 0.9) < 10, f2(R.s) + ' ms');
  check('ステレオ：焦点距離の誤差が小さくなる（6点だけ → 2台いっしょ）', q(R.f, 0.9) < q(R.f6, 0.9),
        f2(R.f6) + ' % → ' + f2(R.f) + ' %');
  check('ステレオ：復元半径の誤差 3% 以内（90%）', q(R.rad, 0.9) <= 3, '6点だけ ' + f2(R.rad6) + ' % → 2台いっしょ ' + f2(R.rad) + ' %');
  check('ステレオ：Δv の向きが回る軸から ±5° 以内（90%、各回の最大）', q(R.dv, 0.9) <= 5, f2(R.dv) + '°（6点だけ ' + f2(R.dv6) + '°）');
  check('ステレオ：高さが一定（ばらつき 5 mm 以内、90%）', q(R.ysd, 0.9) <= 5, f2(R.ysd) + ' mm');
  check('ステレオ：2本の線のすれ違い（中央値）が 3 mm 以内', q(R.gap, 0.9) <= 3, f2(R.gap) + ' mm');

  /* 音が無いとき：線のすれ違いだけで ±1.5 s を探す。周期運動では1周ずれても同じ軌道になる（どちらでも 3D は同じ） */
  {
    const errs = [];
    for (let seed = 1; seed <= 10; seed++) {
      const d = HG.testdata.stereoConical(Object.assign({ seed: seed }, base));
      const c1 = S.calibrate(d.cam1.taps, d.ref, d.cam1.W, d.cam1.H), c2 = S.calibrate(d.cam2.taps, d.ref, d.cam2.W, d.cam2.H);
      const tr1 = d.cam1.frames.map(f => ({ t: f.t, x: f.x, y: f.y }));
      const g = S.syncByGeometry(c1, tr1, c2, d.cam2.frames, 0, 1.5);
      const p = S.refinePair(c1, c2, d.ref, d.cam1.taps, d.cam2.taps, tr1, d.cam2.frames, g.off, { withOff: true });
      const k = Math.round((p.off - d.off) / d.T);
      errs.push(Math.abs(p.off - d.off - k * d.T) * 1000);
    }
    check('ステレオ：音が無くても、線のすれ違いだけで時刻が合う（1周の違いは同じ軌道）', q(errs, 0.9) < 10, f2(errs) + ' ms（10 通り）');
  }

  /* 条件を変えると（参考：数字を README に書く） */
  const show = (label, o) => { const r = study(o); console.log('    参考 ' + label + '：半径 ' + f2(r.rad) + ' %、Δv ' + f2(r.dv) + '°、時刻 ' + f2(r.s) + ' ms、焦点距離 ' + f2(r.f) + ' %'); return r; };
  show('A3×2', Object.assign({ ref: { w: 0.42, d: 0.297, h: 0.297 } }, base));
  const nar = show('2台の間が 40°', { cam1: { dist: 1.1, elev: 30, azim: -20 }, cam2: { dist: 1.2, elev: 25, azim: 20, start: -0.8 } });
  const far = show('2 m から', { cam1: { dist: 2, elev: 30, azim: -35 }, cam2: { dist: 2, elev: 25, azim: 40, start: -0.8 } });
  const tl = show('立てた紙が 3° 倒れている', Object.assign({ tilt: 3 }, base));
  show('2台の画角が違う（60°と75°）', { cam1: { dist: 1.1, elev: 30, azim: -35, hfov: 60 }, cam2: { dist: 1.2, elev: 25, azim: 40, hfov: 75, start: -0.8 } });
  check('ステレオ：2台の間が狭いと悪くなる（見積もりの裏付け）', q(nar.rad, 0.9) > q(R.rad, 0.9), '');
}

/* ===== スマホ自身の加速度（sensor-test.html）=====
   端末の座標 → 部屋の座標の回し方（motion.js）と、カメラの向き（overlay.js、three.js の旧
   DeviceOrientationControls と同じ式）が、同じ回転になっているか。食い違うと、矢印が映像とずれる。 */
console.log('\n[計算] スマホ自身の加速度：端末の座標 → 部屋の座標');
{
  globalThis.window = globalThis.window || globalThis;
  require(ROOT + '/vendor/three-bundle.js');
  require(ROOT + '/js/sensor/motion.js');
  require(ROOT + '/js/sensor/overlay.js');
  const M = HG.motion;
  /* 静止時の「重力こみ」は上向き。どんな向きでも、部屋の座標に直すと真上 */
  let worstUp = 0, worstCam = 0;
  const rnd = HG.testdata.rng(5);
  for (let i = 0; i < 500; i++) {
    const a = rnd.u() * 360, b = rnd.u() * 360 - 180, g = rnd.u() * 180 - 90;
    const col = v => M.earthFromDevice(v, a, b, g);
    const ex = col({ x: 1, y: 0, z: 0 }), ey = col({ x: 0, y: 1, z: 0 }), ez = col({ x: 0, y: 0, z: 1 });
    const up = { x: ex.z * 9.8, y: ey.z * 9.8, z: ez.z * 9.8 };          // 上向き 9.8 を端末の座標で
    worstUp = Math.max(worstUp, M.angleFromUp(M.earthFromDevice(up, a, b, g)));
    const q = HG.overlay.cameraQuaternion(a, b, g, 0);
    [[{ x: 0, y: 0, z: -1 }, [0, 0, -1]], [{ x: 1, y: 0, z: 0 }, [1, 0, 0]], [{ x: 0, y: 1, z: 0 }, [0, 1, 0]]].forEach(([dv, cv]) => {
      const w = new THREE.Vector3(cv[0], cv[1], cv[2]).applyQuaternion(q), m = M.threeFromEarth(M.earthFromDevice(dv, a, b, g));
      worstCam = Math.max(worstCam, Math.hypot(w.x - m.x, w.y - m.y, w.z - m.z));
    });
  }
  check('センサー：どの向きでも、重力こみの加速度は部屋の座標で真上', worstUp < 1e-6, '最大 ' + worstUp.toExponential(1) + '°（500 通り）');
  check('センサー：カメラの向き（overlay.js）と部屋の座標（motion.js）が同じ回転', worstCam < 1e-9, '最大のずれ ' + worstCam.toExponential(1));
  check('センサー：積分した位置のずれの見積もり ½·b·t²', Math.abs(M.driftCm(0.05, 3) - 22.5) < 1e-9, '0.05 m/s² で 3 秒 → ' + M.driftCm(0.05, 3).toFixed(1) + ' cm');
}

/* ===== 持って動かす（hold.js）=====
   壁の印（直径 5 cm）から 70 cm、壁と平行な半径 15 cm の円を 1 秒に 1 周。
   カメラ 30 fps（印の位置 σ=0.5 px、半径 σ=0.3 px）、センサー 60 回/秒（ずれ 0.05 m/s²、揺らぎ 0.02）、
   センサーはカメラより 80 ms 進んでいる（カメラの映像は遅れて届く）体。 */
console.log('\n[合成データ] 持って動かす：壁の印で位置、センサーで加速度');
{
  require(ROOT + '/js/sensor/hold.js');
  const Hd = HG.hold;
  const run = (o, fScale) => {
    const d = HG.testdata.holdCircle(o);
    const cam = { f: d.cam.f * (fScale || 1), cx: d.cam.cx, cy: d.cam.cy };
    const pos = d.frames.map(f => Object.assign({ t: f.t }, Hd.phonePos(f, cam, d.Rm, f.o)));
    const lag = Hd.estimateLag(pos, d.sens, 0.1, 0.3);
    const st = Hd.stamps(pos, d.sens, 0.1, lag.lag);
    const pl = Hd.planeInfo(pos), mr = pl.radius;
    return { d: d, lag: lag, rErr: (mr - d.R) / d.R * 100, pl: pl, angPS: Hd.median(st.map(s => s.angPS)), angC: Hd.median(st.map(s => s.angC)),
             worstC: Math.max.apply(null, st.map(s => s.angC)), n: st.length };
  };
  /* 印の見え方 → 位置 → 見え方 が元に戻る */
  {
    const d = HG.testdata.holdCircle({ wobble: 8 });
    let worst = 0;
    d.frames.slice(0, 50).forEach(f => {
      const ob = Hd.observe(d.pos(f.t), d.cam, d.Rm, f.o), p = Hd.phonePos(ob, d.cam, d.Rm, f.o), q = d.pos(f.t);
      worst = Math.max(worst, Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z));
    });
    check('持って動かす：印の見え方から位置が戻る（向きが揺れても）', worst < 1e-9, '最大のずれ ' + worst.toExponential(1) + ' m');
  }
  const r = run({});
  check('持って動かす：カメラとセンサーの時刻のずれを ±10 ms で見つける', Math.abs(r.lag.lag - r.d.lag) < 0.01,
        (r.lag.lag * 1000).toFixed(1) + ' ms（真値 ' + r.d.lag * 1000 + ' ms）');
  check('持って動かす：円の半径を 3% 以内で', Math.abs(r.rErr) < 3, r.rErr.toFixed(2) + ' %');
  check('持って動かす：位置からの加速度とセンサーの加速度がそろう（中央値 5° 以内）', r.angPS < 5, r.angPS.toFixed(2) + '°（' + r.n + ' 個）');
  check('持って動かす：センサーの加速度が印（円の中心）を向く（中央値 5° 以内）', r.angC < 5, '中央値 ' + r.angC.toFixed(2) + '°、最大 ' + r.worstC.toFixed(2) + '°');
  const rw = run({ wobble: 8 });
  check('持って動かす：向きが ±8° 揺れても', rw.angC < 5 && Math.abs(rw.rErr) < 3, '半径 ' + rw.rErr.toFixed(2) + ' %、中心から ' + rw.angC.toFixed(2) + '°');
  const rf = run({}, 1.15);
  check('持って動かす：焦点距離が 15% ずれても横（円の面）は変わらない', Math.abs(rf.rErr) < 3 && rf.angC < 5, '半径 ' + rf.rErr.toFixed(2) + ' %');
  const rd = run({ plane: 'desk', dist: 0.45, wobble: 5 });
  check('持って動かす：印を机に置いて、上から水平な円でも（面は「机」、半径・中心の向き）',
        rd.pl.kind === 'desk' && Math.abs(rd.rErr) < 3 && rd.angC < 5 && Math.abs(rd.pl.dist - 0.45) < 0.01,
        '面 ' + rd.pl.kind + '（法線と鉛直 ' + rd.pl.tilt.toFixed(1) + '°）、高さ ' + (rd.pl.dist * 100).toFixed(1) + ' cm、半径 ' + rd.rErr.toFixed(2) + ' %、中心から ' + rd.angC.toFixed(2) + '°');
  check('持って動かす：壁のときは面が「壁」', r.pl.kind === 'wall', '法線と鉛直 ' + r.pl.tilt.toFixed(1) + '°');
  {
    const d = r.d, pos = d.frames.map(f => Object.assign({ t: f.t }, Hd.phonePos(f, d.cam, d.Rm, f.o)));
    const sw = Hd.sweep(pos);
    const i1 = pos.findIndex(p => p.t >= 1.0);
    check('持って動かす：回った角度（1 秒に 1 周なら 1 秒で 360°）', Math.abs(Math.abs(sw[i1] - sw[0]) - 360) < 15,
          Math.abs(sw[i1] - sw[0]).toFixed(1) + '°（6 秒で ' + Math.abs(sw[sw.length - 1]).toFixed(0) + '°）');
  }
  /* 円の中心が印から 5 cm ずれた（手で描く円はずれる）。机・壁なら面の向きは重力で決まるので、ずれが測れる */
  {
    const ro = run({ plane: 'desk', dist: 0.45, off: 0.05 });
    const d = ro.d, pos = d.frames.map(f => Object.assign({ t: f.t }, Hd.phonePos(f, d.cam, d.Rm, f.o)));
    const st = Hd.stamps(pos, d.sens, 0.1, ro.lag.lag);
    const mM = Hd.median(st.map(s => s.angM)), mC = Hd.median(st.map(s => s.angC)), mV = Hd.median(st.map(s => s.angV));
    check('持って動かす：円の中心が印から 5 cm ずれても、ずれと「動きの真ん中へ向かう向き」が出る',
          Math.abs(ro.pl.off - 0.05) < 0.005 && Math.abs(ro.rErr) < 3 && mM < 5 && mC > 10,
          'ずれ ' + (ro.pl.off * 100).toFixed(1) + ' cm、半径 ' + ro.rErr.toFixed(2) + ' %、真ん中へ ' + mM.toFixed(1) + '°（印へ ' + mC.toFixed(1) + '°）');
    check('持って動かす：等速円運動なら加速度と進行方向は 90°', Math.abs(mV - 90) < 5, mV.toFixed(1) + '°');
    check('持って動かす：向きの変化（±8° 揺らしたとき）', Math.abs(Hd.turn(HG.testdata.holdCircle({ wobble: 8 }).frames.map(f => f.o)) - 14) < 8,
          Hd.turn(HG.testdata.holdCircle({ wobble: 8 }).frames.map(f => f.o)).toFixed(1) + '°');
  }
  /* 印が画面から外れたコマ（1周のうち 0.25 秒ぶん × 毎周）が抜けても、抜けたところは飛ばして計算する */
  {
    const d = HG.testdata.holdCircle({});
    const keep = d.frames.filter(f => (f.t % 1) < 0.6 || (f.t % 1) > 0.85);
    const pos = keep.map(f => Object.assign({ t: f.t }, Hd.phonePos(f, d.cam, d.Rm, f.o)));
    const lag = Hd.estimateLag(pos, d.sens, 0.1, 0.3);
    const st = Hd.stamps(pos, d.sens, 0.1, lag.lag);
    const inGap = st.filter(q => (q.t % 1) > 0.6 && (q.t % 1) < 0.85).length;
    check('持って動かす：印が外れたコマは飛ばす（抜けたところにスタンプを置かない）',
          inGap === 0 && Hd.median(st.map(q => q.angC)) < 5 && Math.abs(lag.lag - d.lag) < 0.01,
          'スタンプ ' + st.length + ' 個、抜けの中 ' + inGap + ' 個、印（＝円の中心）へ ' + Hd.median(st.map(q => q.angC)).toFixed(1) + '°');
    /* ただし「動きの真ん中」（位置の平均）は、毎周同じ側が抜けると、抜けていない側へずれる（参考） */
    console.log('    参考 毎周 90° ぶん抜けると、動きの真ん中へ向かう向き ' + Hd.median(st.map(q => q.angM)).toFixed(1) + '°（位置の平均がずれる）');
  }
  /* コマに付いた向きが古い（50 ms 遅れ）とき：向きの列から撮られた時刻の向きを引き直す（solve） */
  {
    const d = HG.testdata.holdCircle({ plane: 'desk', dist: 0.75, wobble: 7, wobSync: true, oriLag: 0.05 });
    const one = d.frames.map(f => Object.assign({ t: f.t }, Hd.phonePos(f, d.cam, d.Rm, f.o)));
    const l1 = Hd.estimateLag(one, d.sens, 0.1, 0.3), s1 = Hd.stamps(one, d.sens, 0.1, l1.lag);
    const sv = Hd.solve(d.frames, d.sens, d.ori, d.cam, d.Rm), s2 = Hd.stamps(sv.pos, d.sens, 0.1, sv.lag.lag);
    const a1 = Hd.median(s1.map(q => q.angPS)), a2 = Hd.median(s2.map(q => q.angPS));
    check('持って動かす：コマの向きが古くても、撮られた時刻の向きで直す（75 cm・手首が円と同じ周期で ±7° 傾く）', a2 < 5 && a2 < a1 && Math.abs(sv.lag.lag - d.lag) < 0.01,
          '2つの加速度の差 ' + a1.toFixed(1) + '° → ' + a2.toFixed(1) + '°、時刻のずれ ' + (sv.lag.lag * 1000).toFixed(0) + ' ms');
  }
  /* 速さが一定でない円（手で回す円）：時間の平均は遅い側へずれるが、道の重心はずれない */
  {
    const d = HG.testdata.holdCircle({ plane: 'desk', dist: 0.3, R: 0.06, off: 0.03, nonuni: 0.5 });
    const pos = d.frames.map(f => Object.assign({ t: f.t }, Hd.phonePos(f, d.cam, d.Rm, f.o))).filter(p => p.t <= 1.0);
    const mean = pos.reduce((a, p) => ({ x: a.x + p.x / pos.length, z: a.z + p.z / pos.length }), { x: 0, z: 0 });
    const c = Hd.center(pos);
    const eMean = Math.hypot(mean.x - 0.03, mean.z) * 100, eC = Math.hypot(c.x - 0.03, c.z) * 100;
    check('持って動かす：速さが一定でない円でも、動きの真ん中（道の重心）は円の中心', eC < 0.3 && eMean > 1,
          '道の重心のずれ ' + eC.toFixed(2) + ' cm（時間の平均だと ' + eMean.toFixed(1) + ' cm）');
  }
  /* 時刻のずれを直さないと（参考） */
  {
    const d = r.d, pos = d.frames.map(f => Object.assign({ t: f.t }, Hd.phonePos(f, d.cam, d.Rm, f.o)));
    const st0 = Hd.stamps(pos, d.sens, 0.1, 0);
    console.log('    参考 時刻のずれ 80 ms を直さないと：中心からの角 中央値 ' + Hd.median(st0.map(s => s.angC)).toFixed(1) + '°');
  }
}

/* ===== スマホの加速度をその場で（live.js）===== */
console.log('\n[計算] スマホの加速度を AR で（なめらかに・0合わせ・見かけの重力）');
{
  require(ROOT + '/js/sensor/live.js');
  const L = HG.live;
  /* なめらかに：時定数 0.1 s で 1 の段差 → 0.1 s 後に 1 − e⁻¹ ≈ 0.632（間隔 1/60 s でも 1/30 s でも同じ） */
  const step = dt => { const s = L.smoother(0.1); s.push(0, { x: 0, y: 0, z: 0 }); let v; for (let t = dt; t <= 0.1 + 1e-9; t += dt) v = s.push(t, { x: 1, y: 0, z: 0 }); return v.x; };
  const s60 = step(1 / 60), s30 = step(1 / 30);
  check('なめらかに：時定数どおりに追いつく（間隔によらない）', Math.abs(s60 - 0.632) < 0.01 && Math.abs(s30 - 0.632) < 0.01, '60 回/秒 ' + s60.toFixed(3) + '、30 回/秒 ' + s30.toFixed(3));
  const s0 = L.smoother(0); s0.push(0, { x: 0, y: 0, z: 0 });
  check('なめらかに：「なし」なら届いた値そのまま', s0.push(0.016, { x: 2, y: 0, z: 0 }).x === 2);
  /* 0合わせ：置いたまま（ずれ 0.05＋揺らぎ）なら使う、動かしていたら使わない */
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.04;
  const bc = L.biasCollector(1); let t = 0, done = false;
  while (!done) { done = bc.push(t, { x: 0.05 + rnd(), y: -0.03 + rnd(), z: rnd() }); t += 1 / 60; }
  const r = bc.done();
  check('0合わせ：置いたままのずれを平均で拾う', !r.moved && Math.abs(r.bias.x - 0.05) < 0.005 && Math.abs(r.bias.y + 0.03) < 0.005, 'ずれ ' + r.bias.x.toFixed(3) + ', ' + r.bias.y.toFixed(3) + '（' + r.n + ' 個）');
  const bm = L.biasCollector(1); t = 0; done = false;
  while (!done) { done = bm.push(t, { x: 3 * Math.sin(2 * Math.PI * t), y: 0, z: 0 }); t += 1 / 60; }
  check('0合わせ：動かしていたら使わない', bm.done().moved);
  /* 見かけの重力：前（東）へ 2 m/s² で加速 → 後ろ（西）へ傾く。真下から atan(2/9.8) */
  const g = L.apparentG({ x: 2, y: 0, z: 0 }), tilt = Math.atan2(-g.x, -g.y) * 180 / Math.PI;
  check('見かけの重力 g − a：前へ加速すると後ろへ傾く', g.x < 0 && Math.abs(tilt - Math.atan(2 / 9.80665) * 180 / Math.PI) < 1e-9, '真下から ' + tilt.toFixed(1) + '°（後ろへ）');
  const p = L.parts({ x: 3, y: 4, z: 0 });
  check('大きさ・水平・上下', p.mag === 5 && p.horiz === 3 && p.vert === 4);
  check('矢印の長さの上限', L.arrowLen(20, 0.02, 0.24).cut && L.arrowLen(20, 0.02, 0.24).len === 0.24 && !L.arrowLen(5, 0.02, 0.24).cut);
  const tl = L.trail(0.8); for (let i = 0; i <= 120; i++) tl.push(i / 60, { x: i, y: 0, z: 0 });
  check('先端の跡：直近 0.8 秒だけ残す', tl.list.length === 49 && tl.list[0].x === 72, tl.list.length + ' 個');
  /* 巻き戻し：直前 3 秒を覚え、止めたらいちばん大きい瞬間を選ぶ */
  const rc = L.recorder(3);
  for (let i = 0; i <= 300; i++) {                     // 5 秒ぶん。4.0〜4.6 秒に押して止める（山は 4.3 秒）
    const t = i / 60, u = t - 4.0, ax = (u >= 0 && u <= 0.6) ? 6 * Math.sin(Math.PI * u / 0.6) : 0;
    rc.sensor(t, { x: ax, y: 0, z: 0 });
    if (i % 4 === 0) rc.frame(t, { slot: (i / 4) % 45, orient: { alpha: 0, beta: 90, gamma: 0 }, screen: 0 });
  }
  const sn = rc.snapshot(0.8), pk = sn.list[sn.peak];
  check('巻き戻し：直前 3 秒だけ覚える', rc.sens[0].t >= 2 - 1e-9 && sn.list[0].t >= 2 - 1e-9 && sn.list.length <= 46, 'コマ ' + sn.list.length + '、センサー ' + rc.sens.length);
  check('巻き戻し：いちばん大きい瞬間を選ぶ', Math.abs(pk.t - 4.3) < 0.04 && pk.a.x > 5.9, (5 - pk.t).toFixed(2) + ' 秒前、' + pk.a.x.toFixed(2) + ' m/s²');
  check('巻き戻し：コマごとに先端の跡（直前 0.8 秒）', pk.trailAll.length >= 47 && pk.trailAll[pk.trailAll.length - 1].t <= pk.t);
  check('時刻で値をとる（間は直線で）', Math.abs(L.atTime([{ t: 0, x: 0, y: 0, z: 0 }, { t: 1, x: 2, y: 4, z: 0 }], 0.25).y - 1) < 1e-12);
  rc.frame(5.1, { slot: 3, orient: {}, screen: 0 });
  check('巻き戻し：使い回したキャンバスの古いコマは消す', rc.frames.filter(f => f.slot === 3).length === 1);
}

console.log(fails ? '\n' + fails + ' 件失敗' : '\nすべて通りました');
process.exit(fails ? 1 : 0);
