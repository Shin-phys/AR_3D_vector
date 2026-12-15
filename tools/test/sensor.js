/* =====================================================================
   tools/test/sensor.js — sensor-test.html を、合成のセンサーの値で通す

   ブラウザ（Chromium）に DeviceOrientationEvent / DeviceMotionEvent を約 60 回/秒で流す。
   値は「この向きで、この加速度」から逆算して作るので、答えが分かっている。
     - 机に置いた体：ずれ（0.05 m/s²）を足す → 2 のずれと積分の見積もり
     - 向きを次々に変えて止める → 3 の真上からの角度が 0° 付近
     - 上下が逆の端末の体 → 3 が「上下が逆」と言う
     - 水平な円運動（半径 30 cm、周期 1.2 s）→ 部屋の座標の加速度が円の中心を向く
   カメラは Chromium の偽のカメラ。WebXR は無い（iPhone の Safari と同じ扱いになる）。

     node tools/test/sensor.js [--shots]
   ===================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { launch, serve, ROOT } = require('./pw.js');

const SHOTS = process.argv.includes('--shots');
const OUT = path.join(__dirname, 'out');
let fails = 0;
function check(name, ok, detail) {
  console.log((ok ? '  ok   ' : '  FAIL ') + name + (detail ? '  … ' + detail : ''));
  if (!ok) fails++;
}

/* ページの中で動く、合成のセンサー */
function simulator() {
  const G = 9.80665;
  const M = HG.motion;
  /* 部屋の座標 → 端末の座標（earthFromDevice の逆＝転置） */
  function devFromEarth(v, o) {
    const ex = M.earthFromDevice({ x: 1, y: 0, z: 0 }, o.alpha, o.beta, o.gamma);
    const ey = M.earthFromDevice({ x: 0, y: 1, z: 0 }, o.alpha, o.beta, o.gamma);
    const ez = M.earthFromDevice({ x: 0, y: 0, z: 1 }, o.alpha, o.beta, o.gamma);
    const d = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
    return { x: d(ex, v), y: d(ey, v), z: d(ez, v) };
  }
  let n = 0;
  const gauss = () => { let u = 0; for (let i = 0; i < 6; i++) u += Math.random(); return u - 3; };
  /* flipG：重力こみが逆の端末、flipA：重力を引いた値が逆の端末（別々に逆になりうる） */
  window.__sim = { o: { alpha: 30, beta: 20, gamma: -10 }, mode: 'still', bias: { x: 0.03, y: -0.04, z: 0 }, flipG: false, flipA: false, noise: 0.02, t0: performance.now(), expect: null };
  setInterval(() => {
    const s = window.__sim, o = s.o, t = (performance.now() - s.t0) / 1000;
    let lin = { x: 0, y: 0, z: 0 };
    if (s.mode === 'circle') {
      const w = 2 * Math.PI / 1.2, R = 0.3;
      lin = { x: -w * w * R * Math.cos(w * t), y: -w * w * R * Math.sin(w * t), z: 0 };   // 中心を向く（東・北の面）
    }
    if (s.mode === 'lift') {
      /* 真上へ持ち上げて止める：上向き 10 m/s² を 0.15 s、そのあと下向き 10 m/s² を 0.15 s */
      lin = { x: 0, y: 0, z: t < 0.15 ? 10 : t < 0.3 ? -10 : 0 };
    }
    s.expect = lin;
    const b = s.bias;
    const aE = { x: lin.x + b.x + s.noise * gauss(), y: lin.y + b.y + s.noise * gauss(), z: lin.z + b.z + s.noise * gauss() };
    const kG = s.flipG ? -1 : 1, kA = s.flipA ? -1 : 1;
    const a = devFromEarth(aE, o), aIG = devFromEarth({ x: aE.x, y: aE.y, z: aE.z + G }, o);
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: o.alpha, beta: o.beta, gamma: o.gamma, absolute: false }));
    window.dispatchEvent(new DeviceMotionEvent('devicemotion', {
      acceleration: { x: kA * a.x, y: kA * a.y, z: kA * a.z },
      accelerationIncludingGravity: { x: kG * aIG.x, y: kG * aIG.y, z: kG * aIG.z },
      rotationRate: { alpha: 0, beta: 0, gamma: 0 }, interval: 16 }));
    n++;
  }, 16);
}

async function flow(pg, label) {
  const errs = [];
  pg.on('pageerror', e => errs.push(e.message));
  pg.on('response', r => { if (r.status() >= 400 && !/favicon/.test(r.url())) errs.push(r.status() + ' ' + r.url()); });
  const shot = async name => { if (SHOTS) await pg.screenshot({ path: path.join(OUT, label + '-sensor-' + name + '.png') }); };
  await pg.goto(pg.__base + 'sensor-test.html');
  await pg.evaluate(simulator);
  const xr = await pg.textContent('#xrSupport');
  check(label + '：AR のセッションが無いと分かる（5 のボタンは出ない）', /ありません|使えません/.test(xr) && await pg.isHidden('#xrTry'), xr);

  /* 1 */
  await pg.click('#perm');
  await pg.waitForFunction(() => /回\/秒|届きません/.test(document.querySelector('#r1').textContent), null, { timeout: 8000 });
  const r1 = await pg.textContent('#r1');
  const hz = +(r1.match(/加速度 ([\d.]+) 回/) || [0, 0])[1];
  check(label + '：1 回数/秒を数える（合成は約 60）', hz > 40 && hz < 70, r1.slice(0, 60));

  /* 2 机に置いて 5 秒（ずれ 0.05 m/s²） */
  await pg.click('#still');
  await pg.waitForFunction(() => /ずれ/.test(document.querySelector('#r2').textContent), null, { timeout: 15000 });
  const r2 = await pg.textContent('#r2');
  const bias = +(r2.match(/ずれ ([\d.]+) m/) || [0, 0])[1];
  const d3 = +(r2.match(/3 秒 ([\d.]+) cm/) || [0, 0])[1];
  check(label + '：2 ずれ（真値 0.05 m/s²）と積分の見積もり（3 秒で約 22 cm）', Math.abs(bias - 0.05) < 0.01 && Math.abs(d3 - 22.5) < 5, r2.slice(0, 120));
  await shot('2');

  /* 3 傾けて止める：向きを次々に変える */
  const poses = [[30, 20, -10], [0, 90, 0], [200, -40, 60], [90, 10, 80], [0, 170, 0], [300, 60, -45], [45, -120, 20], [10, 0, 0]];
  const run3 = async flip => {
    await pg.evaluate(f => { window.__sim.flipG = f; window.__sim.flipA = f; }, flip);
    await pg.click('#tilt');
    for (let i = 0; i < 12; i++) { await pg.evaluate(o => { window.__sim.o = { alpha: o[0], beta: o[1], gamma: o[2] }; }, poses[i % poses.length]); await pg.waitForTimeout(1250); }
    await pg.waitForFunction(() => /真上からの角度|止まっている/.test(document.querySelector('#r3').textContent), null, { timeout: 10000 });
    return pg.textContent('#r3');
  };
  const r3 = await run3(false);
  const med = +(r3.match(/中央値 ([\d.]+)°/) || [0, 999])[1];
  check(label + '：3 どの向きで止めても重力は真上（中央値 2° 以内）', med < 2 && !/逆/.test(r3), r3);
  await shot('3');
  const r3f = await run3(true);
  check(label + '：3 上下が逆の端末なら「上下が逆」と言い、以降は反転して使う', /上下が逆/.test(r3f) && await pg.evaluate(() => HG.sensorTest.signG() === -1), r3f.slice(0, 80));

  /* 3b 持ち上げる：重力を引いた値の向きを、重力こみとは別に決める */
  const lift = async flipA => {
    await pg.evaluate(f => { window.__sim.flipA = f; window.__sim.mode = 'still'; window.__sim.o = { alpha: 10, beta: 70, gamma: 5 }; }, flipA);
    await pg.click('#lift');
    await pg.waitForTimeout(2400);
    await pg.evaluate(() => { window.__sim.mode = 'lift'; window.__sim.t0 = performance.now(); });
    await pg.waitForFunction(() => /最初の山|見つかりません/.test(document.querySelector('#r3b').textContent), null, { timeout: 10000 });
    await pg.evaluate(() => { window.__sim.mode = 'still'; });
    return { text: await pg.textContent('#r3b'), signA: await pg.evaluate(() => HG.sensorTest.signA()) };
  };
  const l1 = await lift(true);
  check(label + '：3b 両方逆の端末：重力を引いた値も逆と分かる', l1.signA === -1 && /逆/.test(l1.text) && /合っている/.test(l1.text), l1.text);
  const l2 = await lift(false);
  check(label + '：3b 重力こみだけ逆の端末：重力を引いた値は仕様どおりと分かる', l2.signA === 1 && /仕様どおり/.test(l2.text), l2.text);

  /* 4 カメラ＋矢印：水平な円運動。部屋の座標の加速度が中心を向くか */
  await pg.evaluate(() => { window.__sim.mode = 'circle'; window.__sim.o = { alpha: 40, beta: 75, gamma: 5 }; });
  await pg.click('#camOn');
  await pg.waitForSelector('#camView:not(.hide)');
  await pg.waitForTimeout(1500);
  const ang = await pg.evaluate(async () => {
    const out = [];
    for (let i = 0; i < 20; i++) {
      const a = HG.sensorTest.aEarth(), e = window.__sim.expect;
      const c = (a.x * e.x + a.y * e.y + a.z * e.z) / Math.hypot(a.x, a.y, a.z) / Math.hypot(e.x, e.y, e.z);
      out.push(Math.acos(Math.min(1, c)) * 180 / Math.PI);
      await new Promise(r => setTimeout(r, 50));
    }
    return out;
  });
  const worst = Math.max.apply(null, ang);
  /* ずれ 0.05 と揺らぎがあるので、向心加速度 8.2 m/s² に対して 1° 前後は出る */
  check(label + '：4 円運動の加速度（部屋の座標）が中心を向く（重力こみだけ逆の端末の体）', worst < 3, '最大 ' + worst.toFixed(2) + '°');
  const hud = await pg.textContent('#camHud');
  check(label + '：4 カメラを開いたまま値が届く', /[1-9][\d.]* 回\/秒/.test(hud), hud.split('\n')[0]);
  await pg.click('[data-ans=center]');
  await shot('4');
  await pg.click('#camOff');
  const r4 = await pg.textContent('#r4');
  check(label + '：4 閉じると結果が残る', /印を指した/.test(r4), r4);

  const sum = await pg.textContent('#summary');
  check(label + '：結果の控えに 1〜5 がまとまる', ['1 センサー', '2 静止', '3 傾けて', '3b 持ち上げる', '4 カメラ', '5 位置'].every(k => sum.includes(k)) && !/：未/.test(sum.split('\n').slice(3).join('\n')), '');
  check(label + '：エラーなし', !errs.length, errs.slice(0, 3).join(' | '));
}

(async () => {
  if (SHOTS) fs.mkdirSync(OUT, { recursive: true });
  const srv = await serve(ROOT);
  const b = await launch(['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']);
  for (const [label, vp] of [['phone', { width: 390, height: 844 }]]) {
    console.log('[' + label + ' ' + vp.width + '×' + vp.height + ']');
    const ctx = await b.newContext({ viewport: vp, deviceScaleFactor: 2, permissions: ['camera', 'accelerometer', 'gyroscope', 'magnetometer'] });
    const pg = await ctx.newPage();
    pg.__base = srv.url;
    try { await flow(pg, label); } catch (e) { check(label + '：最後まで通る', false, e.message.split('\n')[0]); }
    await ctx.close();
  }
  await b.close(); srv.close();
  console.log(fails ? '\n' + fails + ' 件失敗' : '\nすべて通りました');
  process.exit(fails ? 1 : 0);
})();
