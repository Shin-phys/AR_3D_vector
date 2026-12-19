/* =====================================================================
   tools/test/live.js — accel-ar.html（スマホの加速度を AR で）を、合成のセンサーの値で通す

   ブラウザ（Chromium）に DeviceOrientationEvent / DeviceMotionEvent を約 60 回/秒で流す。
   値は「この向きで、この加速度」から逆算して作るので、答えが分かっている。
     - 置いたまま（ずれ 0.05 m/s²）→ 0合わせで消える
     - 縦に立てて壁と平行な円 → 矢印が部屋の座標でも画面の上でも中心を向く
     - 手首をひねりながら水平な円 → 向きが変わっても、部屋の座標で中心を向く
     - 重力を引いた値が無い端末（重力こみだけ）→ 重力を引いて同じ向き
     - 符号が逆の端末（sensor-test の 3b の結果を使う）
     - 止める・g − a・跡・保存
   カメラは Chromium の偽のカメラ。

     node tools/test/live.js [--shots]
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
  const G = 9.80665, M = HG.motion;
  function devFromEarth(v, o) {
    const e = k => M.earthFromDevice(k, o.alpha, o.beta, o.gamma);
    const ex = e({ x: 1, y: 0, z: 0 }), ey = e({ x: 0, y: 1, z: 0 }), ez = e({ x: 0, y: 0, z: 1 });
    const d = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
    return { x: d(ex, v), y: d(ey, v), z: d(ez, v) };
  }
  /* o：端末の向き。β=90 で縦に立てる → 背面カメラは北、画面の右は東、上は上 */
  window.__sim = { o: { alpha: 0, beta: 90, gamma: 0 }, mode: 'still', bias: { x: 0.04, y: 0.03, z: 0 }, flipA: false, noLin: false,
    twist: false, t0: performance.now(), expect: null };
  setInterval(() => {
    const s = window.__sim, t = (performance.now() - s.t0) / 1000;
    const w = 2 * Math.PI / 1.0, R = 0.1;
    let lin = { x: 0, y: 0, z: 0 };
    if (s.mode === 'wall') lin = { x: -w * w * R * Math.cos(w * t), y: 0, z: -w * w * R * Math.sin(w * t) };   // 東・上の面
    if (s.mode === 'desk') lin = { x: -w * w * R * Math.cos(w * t), y: -w * w * R * Math.sin(w * t), z: 0 };   // 東・北の面
    if (s.twist) s.o = { alpha: 25 * Math.sin(1.7 * t), beta: 40 + 20 * Math.sin(2.3 * t), gamma: 15 * Math.cos(1.1 * t) };
    s.expect = { x: lin.x, y: lin.z, z: -lin.y };           // three の世界（x 東・y 上・z 南）
    const o = s.o, b = s.bias;
    const aE = { x: lin.x + b.x, y: lin.y + b.y, z: lin.z + b.z };
    const kA = s.flipA ? -1 : 1;
    const a = devFromEarth(aE, o), aIG = devFromEarth({ x: aE.x, y: aE.y, z: aE.z + G }, o);
    window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: o.alpha, beta: o.beta, gamma: o.gamma, absolute: false }));
    window.dispatchEvent(new DeviceMotionEvent('devicemotion', {
      acceleration: s.noLin ? null : { x: kA * a.x, y: kA * a.y, z: kA * a.z },
      accelerationIncludingGravity: { x: aIG.x, y: aIG.y, z: aIG.z },
      rotationRate: { alpha: 0, beta: 0, gamma: 0 }, interval: 16 }));
  }, 16);
}

/* 部屋の座標で、矢印（state().a）といまの答えの角度。画面の上の向きの角度も */
async function sample(pg, n, screen) {
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push(await pg.evaluate(scr => {
      const s = HG.accelAR.state(), e = window.__sim.expect, a = s.a;
      if (!a || !e) return null;
      const ang = (p, q) => Math.acos(Math.max(-1, Math.min(1, (p.x * q.x + p.y * q.y + (p.z || 0) * (q.z || 0)) /
        (Math.hypot(p.x, p.y, p.z || 0) * Math.hypot(q.x, q.y, q.z || 0))))) * 180 / Math.PI;
      const r = { world: ang(a, e) };
      if (scr) {
        const d = HG.liveView.screenDir(a);
        /* 縦に立てて北を向いた画面：右＝東（x）、上＝上（y） */
        r.screen = d ? ang(d, { x: e.x, y: e.y }) : 999;
      }
      return r;
    }, screen));
    await pg.waitForTimeout(70);
  }
  return out.filter(Boolean);
}
const median = a => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };

async function openPage(br, srv, init) {
  const ctx = await br.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, acceptDownloads: true });
  await ctx.grantPermissions(['camera', 'accelerometer', 'gyroscope', 'magnetometer']);
  await ctx.addInitScript(init || (() => { localStorage.setItem('hg3d-accel-ar', JSON.stringify({ scale: 2, smooth: 0, showG: false, showTrail: false })); }));
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(srv.url + 'accel-ar.html');
  await pg.evaluate(simulator);
  await pg.click('#open');
  await pg.waitForSelector('#camView:not(.hide)');
  await pg.waitForTimeout(400);
  return { ctx, pg, errs };
}

(async () => {
  const y4m = path.join(OUT, 'mark.y4m');
  const extra = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
  if (fs.existsSync(y4m)) extra.push('--use-file-for-fake-video-capture=' + y4m);
  const br = await launch(extra);
  const srv = await serve(ROOT);
  fs.mkdirSync(OUT, { recursive: true });

  console.log('\n[ブラウザ] スマホの加速度を AR で（accel-ar.html）');
  const { ctx, pg, errs } = await openPage(br, srv);

  /* 置いたまま：ずれが出る → 0合わせで消える */
  const before = await pg.evaluate(() => HG.live.parts(HG.accelAR.state().a).mag);
  await pg.click('#zero');
  await pg.waitForTimeout(1400);
  const after = await pg.evaluate(() => HG.live.parts(HG.accelAR.state().a).mag);
  check('0合わせ：置いたままのずれ（0.05 m/s²）が消える', before > 0.04 && after < 0.005, before.toFixed(3) + ' → ' + after.toFixed(4) + ' m/s²');
  const hudZero = await pg.textContent('#hudNote');
  check('0合わせ：やったことを画面で知らせる', /0合わせしました/.test(hudZero));

  /* 縦に立てて、壁と平行な円 */
  await pg.evaluate(() => { window.__sim.mode = 'wall'; });
  await pg.waitForTimeout(300);
  let s = await sample(pg, 25, true);
  check('壁と平行な円：矢印は部屋の座標で円の中心を向く', median(s.map(r => r.world)) < 1, '中央値 ' + median(s.map(r => r.world)).toFixed(2) + '°');
  check('壁と平行な円：画面の上でも中心を向いて見える', median(s.map(r => r.screen)) < 2, '中央値 ' + median(s.map(r => r.screen)).toFixed(2) + '°');
  const mag = await pg.textContent('#hudMag');
  check('大きさの表示（半径 10 cm・1周 1 秒 → 3.9 m/s²）', /^3\.[89] m\/s²$/.test(mag.trim()), mag);

  if (SHOTS) await pg.screenshot({ path: path.join(OUT, 'live-wall.png') });

  /* 止める */
  await pg.click('#freeze');
  const f1 = await pg.evaluate(() => HG.accelAR.state().a);
  await pg.waitForTimeout(400);
  const f2 = await pg.evaluate(() => HG.accelAR.state().a);
  const paused = await pg.evaluate(() => document.querySelector('#camVid').paused);
  check('止める：矢印と映像がその瞬間で止まる', f1.x === f2.x && f1.y === f2.y && paused && (await pg.textContent('#freeze')) === '再開');
  await pg.click('#freeze');
  await pg.waitForTimeout(200);
  const f3 = await pg.evaluate(() => HG.accelAR.state().a);
  check('再開：また動く', f3.x !== f2.x && !(await pg.evaluate(() => document.querySelector('#camVid').paused)));

  /* g − a と 跡 */
  await pg.click('#gBtn');
  await pg.click('#trailBtn');
  await pg.waitForTimeout(900);
  const gt = await pg.evaluate(() => { const s = HG.accelAR.state(); return { g: s.g, a: s.a, n: s.trail ? s.trail.length : 0 }; });
  check('g − a：見かけの重力 = 重力 − 加速度', gt.g && Math.abs(gt.g.y + 9.80665 + gt.a.y) < 1e-9 && Math.abs(gt.g.x + gt.a.x) < 1e-9);
  check('跡：直近の先端がたまる', gt.n > 15, gt.n + ' 個');
  check('g − a の大きさと傾きを出す', /g − a .*真下から/.test(await pg.textContent('#hudSub')));
  check('設定はこの端末に残す', await pg.evaluate(() => JSON.parse(localStorage.getItem('hg3d-accel-ar')).showG === true));
  if (SHOTS) { await pg.waitForTimeout(200); await pg.screenshot({ path: path.join(OUT, 'live-g-trail.png') }); }

  /* 矢印の倍率を変える */
  await pg.click('#scaleBtn');
  check('矢印の倍率を切り替える', /4 cm/.test(await pg.textContent('#scaleBtn')) && /1 m\/s² = 4 cm/.test(await pg.textContent('#hudNote')));
  await pg.waitForTimeout(150);
  check('長すぎる矢印は途中まで（知らせる）', /途中まで/.test(await pg.textContent('#hudNote')));

  /* 保存 */
  const dl = pg.waitForEvent('download', { timeout: 5000 }).catch(() => null);
  await pg.click('#save');
  const d = await dl;
  let size = 0;
  if (d) { const p = path.join(OUT, 'live-save.png'); await d.saveAs(p); size = fs.statSync(p).size; }
  check('保存：映像と矢印を 1 枚の画像に', d && /accel-ar-\d+\.png/.test(d.suggestedFilename()) && size > 5000, d ? d.suggestedFilename() + '（' + (size / 1024).toFixed(0) + ' KB）' : 'ダウンロードされない');

  /* 手首をひねりながら、水平な円 */
  await pg.evaluate(() => { window.__sim.mode = 'desk'; window.__sim.twist = true; });
  await pg.waitForTimeout(300);
  s = await sample(pg, 25, false);
  check('向きを変えながらでも、部屋の座標で中心を向く', median(s.map(r => r.world)) < 1, '中央値 ' + median(s.map(r => r.world)).toFixed(2) + '°');
  check('ページのエラーなし', errs.length === 0, errs.join(' / '));
  await ctx.close();

  /* 重力を引いた値が無い端末（重力こみだけ） */
  {
    const o = await openPage(br, srv);
    await o.pg.evaluate(() => { window.__sim.noLin = true; window.__sim.bias = { x: 0, y: 0, z: 0 }; window.__sim.mode = 'wall'; });
    await o.pg.waitForTimeout(300);
    const r = await sample(o.pg, 15, false);
    const src = await o.pg.evaluate(() => HG.accelAR.source());
    check('重力こみだけの端末：重力を引いて、同じく中心を向く', src === 'includingGravity' && median(r.map(x => x.world)) < 1, src + '、中央値 ' + median(r.map(x => x.world)).toFixed(2) + '°');
    await o.ctx.close();
  }
  /* 重力を引いた値の符号が逆の端末（sensor-test の 3b の結果があれば、それを使う） */
  {
    const o = await openPage(br, srv, () => {
      localStorage.setItem('hg3d-accel-ar', JSON.stringify({ scale: 2, smooth: 0 }));
      localStorage.setItem('hg3d-sensor-test-signA', '-1');
    });
    await o.pg.evaluate(() => { window.__sim.flipA = true; window.__sim.mode = 'wall'; window.__sim.bias = { x: 0, y: 0, z: 0 }; });
    await o.pg.waitForTimeout(300);
    const r = await sample(o.pg, 15, false);
    check('符号が逆の端末：3b の結果で直す', median(r.map(x => x.world)) < 1 && /反転/.test(await o.pg.textContent('#signInfo')), '中央値 ' + median(r.map(x => x.world)).toFixed(2) + '°');
    await o.ctx.close();
  }
  /* なめらかに（中）：手の細かい揺れが減る */
  {
    const o = await openPage(br, srv, () => localStorage.setItem('hg3d-accel-ar', JSON.stringify({ scale: 2, smooth: 2 })));
    check('なめらかにの既定は「中」', /中/.test(await o.pg.textContent('#smoothBtn')));
    await o.ctx.close();
  }

  await br.close(); srv.close();
  console.log(fails ? '\n' + fails + ' 件失敗' : '\nすべて通りました');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
