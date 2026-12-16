/* =====================================================================
   tools/test/hold.js — hold-test.html（持って動かす：壁の印）を通す

   1) 偽のカメラ：Chromium に、ピンクの印（半径 20 px）が1つ写った縦長の映像を流す
      （ここで y4m を作る。リポジトリには入れない）。印をタップ → 色が決まり、印が見つかるか。
   2) 計算から結果まで：合成の記録（testdata.holdCircle：半径 15 cm の円、時刻のずれ 80 ms）を
      ページの計算に渡し、結果の数字・3D・AR の案内が出るか。

     node tools/test/hold.js [--shots]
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

/** 灰色の壁にピンクの印（中心 (180, 300)、半径 20 px）。360×640、30 fps、4 コマ（繰り返し流れる）
    black：茶色の机に白い紙（120×120）、その真ん中に黒い丸（半径 20 px） */
function makeY4m(file, black) {
  const W = 360, H = 640, N = 4;
  const Y = Buffer.alloc(W * H), U = Buffer.alloc(W * H / 4), V = Buffer.alloc(W * H / 4);
  const yuv = (r, g, b) => [0.299 * r + 0.587 * g + 0.114 * b, -0.168736 * r - 0.331264 * g + 0.5 * b + 128, 0.5 * r - 0.418688 * g - 0.081312 * b + 128];
  const bg = black ? yuv(120, 90, 60) : yuv(200, 202, 205), pk = black ? yuv(25, 25, 25) : yuv(255, 45, 111), paper = yuv(235, 235, 230);
  const inside = (x, y) => (x - 180) ** 2 + (y - 300) ** 2 <= 400;
  const onPaper = (x, y) => black && Math.abs(x - 180) <= 60 && Math.abs(y - 300) <= 60;
  const col = (x, y) => inside(x, y) ? pk : onPaper(x, y) ? paper : bg;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) Y[y * W + x] = Math.round(col(x, y)[0]);
  for (let y = 0; y < H / 2; y++) for (let x = 0; x < W / 2; x++) {
    const c = col(2 * x + 0.5, 2 * y + 0.5);
    U[y * W / 2 + x] = Math.round(c[1]); V[y * W / 2 + x] = Math.round(c[2]);
  }
  const parts = [Buffer.from('YUV4MPEG2 W' + W + ' H' + H + ' F30:1 Ip A1:1 C420jpeg\n')];
  for (let i = 0; i < N; i++) parts.push(Buffer.from('FRAME\n'), Y, U, V);
  fs.writeFileSync(file, Buffer.concat(parts));
}

/** 偽のカメラで、印をタップして見つかるか（黒い丸なら black） */
async function camOnly(srv, black) {
  const y4m = path.join(OUT, black ? 'mark-black.y4m' : 'mark.y4m');
  makeY4m(y4m, black);
  const b = await launch(['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=' + y4m]);
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    permissions: ['camera', 'accelerometer', 'gyroscope', 'magnetometer'] });
  const pg = await ctx.newPage();
  try {
    await pg.goto(srv.url + 'hold-test.html');
    await pg.click('#open');
    await pg.waitForFunction(() => document.querySelector('#camVid').videoWidth > 0, null, { timeout: 10000 });
    const vs = await pg.evaluate(() => { const v = document.querySelector('#camVid'); return { W: v.videoWidth, H: v.videoHeight }; });
    const s = await pg.evaluate(([W, H]) => { const v = document.querySelector('#camVid'), r = document.querySelector('#camDisp').getBoundingClientRect();
      const p = HG.mark.videoToScreen(v, 180 * W / 360, 300 * H / 640); return { x: r.left + p.x, y: r.top + p.y }; }, [vs.W, vs.H]);
    await pg.mouse.click(s.x, s.y);
    await pg.waitForFunction(() => /見えています/.test(document.querySelector('#camHud').textContent), null, { timeout: 8000 });
    const hud = await pg.textContent('#camHud');
    const rpx = +(hud.match(/半径 (\d+) px/) || [0, 0])[1], want = 20 * vs.W / 360;
    check('偽のカメラ：白い紙の黒い丸をタップすると「黒い丸」として見つかる（半径）', /黒い丸/.test(hud) && Math.abs(rpx - want) <= 2, hud.split('\n')[0]);
    if (SHOTS) await pg.screenshot({ path: path.join(OUT, 'phone-hold-cam-black.png') });
  } catch (e) { check('黒い丸：最後まで通る', false, e.message.split('\n')[0]); }
  await ctx.close(); await b.close();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const y4m = path.join(OUT, 'mark.y4m');
  makeY4m(y4m);
  const srv = await serve(ROOT);
  await camOnly(srv, true);
  const b = await launch(['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-file-for-fake-video-capture=' + y4m]);
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2,
    permissions: ['camera', 'accelerometer', 'gyroscope', 'magnetometer'] });
  const pg = await ctx.newPage();
  const errs = [];
  pg.on('pageerror', e => errs.push(e.message));
  pg.on('response', r => { if (r.status() >= 400 && !/favicon/.test(r.url())) errs.push(r.status() + ' ' + r.url()); });
  console.log('[phone 390×844]');
  try {
    await pg.goto(srv.url + 'hold-test.html');
    /* 向きのイベントを流す（印の検出の HUD は向きが無くても動くが、記録には要る） */
    await pg.evaluate(() => setInterval(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta: 90, gamma: 0 })), 16));
    await pg.click('#open');
    await pg.waitForSelector('#camView:not(.hide)');
    await pg.waitForFunction(() => document.querySelector('#camVid').videoWidth > 0, null, { timeout: 10000 });
    const vs = await pg.evaluate(() => { const v = document.querySelector('#camVid'); return { W: v.videoWidth, H: v.videoHeight }; });
    /* 映像の (180, 300) → 画面の位置をタップ */
    const s = await pg.evaluate(([W, H]) => { const v = document.querySelector('#camVid'), r = document.querySelector('#camDisp').getBoundingClientRect();
      const p = HG.mark.videoToScreen(v, 180 * W / 360, 300 * H / 640); return { x: r.left + p.x, y: r.top + p.y }; }, [vs.W, vs.H]);
    await pg.mouse.click(s.x, s.y);
    await pg.waitForFunction(() => /見えています/.test(document.querySelector('#camHud').textContent), null, { timeout: 8000 });
    const hud = await pg.textContent('#camHud');
    const rpx = +(hud.match(/半径 (\d+) px/) || [0, 0])[1];
    const want = 20 * vs.W / 360;
    check('偽のカメラ：印をタップすると色が決まり、印が見つかる（半径）', Math.abs(rpx - want) <= 2, hud.split('\n')[0] + '（真値 ' + want.toFixed(0) + ' px、映像 ' + vs.W + '×' + vs.H + '）');
    check('偽のカメラ：縦長の映像なら「記録」が押せる', !(await pg.isDisabled('#rec')));
    if (SHOTS) await pg.screenshot({ path: path.join(OUT, 'phone-hold-cam.png') });
    await pg.click('#camOff');

    /* 2) 合成の記録を計算に渡す */
    await pg.addScriptTag({ url: srv.url + 'js/hg3d/testdata.js' });
    const r = await pg.evaluate(() => {
      const d = HG.testdata.holdCircle({});
      const frames = d.frames.map(f => ({ t: f.t, u: f.u, v: f.v, r: f.r, o: f.o }));
      document.querySelector('#markD').value = (d.Rm * 200).toFixed(1);
      HG.holdTest._finishWith(frames, d.sens, { f: d.cam.f, cx: d.cam.cx, cy: d.cam.cy, W: d.W, H: d.H }, d.ori);
      const res = HG.holdTest.result();
      return { lag: res.lag.lag, text: document.querySelector('#resText').textContent, n: res.pos.length };
    });
    await pg.waitForTimeout(800);
    check('結果：時刻のずれ（真値 80 ms）を見つけて直す', Math.abs(r.lag - 0.08) < 0.01, (r.lag * 1000).toFixed(1) + ' ms');
    const mPS = +(r.text.match(/位置から出した加速度のなす角：中央値 ([\d.]+)°/) || [0, 99])[1];
    const mC = +(r.text.match(/印へ向かう向きのなす角：中央値 ([\d.]+)°/) || [0, 99])[1];
    const mM = +(r.text.match(/位置の平均）へ向かう向きのなす角：中央値 ([\d.]+)°/) || [0, 99])[1];
    check('結果：印の面は「壁」、動きの真ん中へ向かう向きとも比べる', /壁（鉛直な面）/.test(r.text) && mM < 5, mM + '°');
    check('結果：センサーの加速度と位置からの加速度がそろう／中心を向く（5° 以内）', mPS < 5 && mC < 5, mPS + '° ／ ' + mC + '°');
    check('結果：円の半径（真値 15 cm）', /円の半径[^0-9]*15\.\d cm/.test(r.text), (r.text.match(/円の半径[^0-9]*([\d.]+) cm/) || [])[1] + ' cm');
    /* 机に置いた印（上から見下ろして水平な円）。実機の1回目はこれで「半径 40 cm、距離 3 cm」と出た */
    const rd = await pg.evaluate(() => {
      const d = HG.testdata.holdCircle({ plane: 'desk', dist: 0.45, wobble: 5 });
      HG.holdTest._finishWith(d.frames.map(f => ({ t: f.t, u: f.u, v: f.v, r: f.r, o: f.o })), d.sens, { f: d.cam.f, cx: d.cam.cx, cy: d.cam.cy, W: d.W, H: d.H });
      return document.querySelector('#resText').textContent;
    });
    check('結果：机に置いた印なら面は「机」、高さ 45 cm・半径 15 cm', /机（水平な面）、印からの距離 平均 45 cm/.test(rd) && /円の半径[^0-9]*15\.\d cm/.test(rd),
          (rd.match(/印の面[^円]*/) || [''])[0].slice(0, 40));
    if (SHOTS) { await pg.waitForTimeout(500); await pg.locator('#resCard').screenshot({ path: path.join(OUT, 'phone-hold-desk.png') }); }
    /* 使う区間：円なら最初は「はじめから1周ぶん」 */
    const ri = await pg.textContent('#rangeInfo');
    const laps = +(ri.match(/約 ([\d.]+) 周/) || [0, 0])[1];
    check('使う区間：円なら最初は1周ぶん', Math.abs(laps - 1) < 0.15, ri);
    await pg.evaluate(() => { const a = document.querySelector('#rA'); a.value = 2; a.dispatchEvent(new Event('change')); });
    await pg.click('#oneLap');
    const ri2 = await pg.textContent('#rangeInfo');
    check('使う区間：2 秒から1周ぶん（1 秒に 1 周なので 3 秒まで）', /^2\.00〜3\.0\d 秒/.test(ri2) && /約 1\.\d 周/.test(ri2), ri2);
    await pg.click('#allRange');
    const ri3 = await pg.textContent('#rangeInfo');
    check('使う区間：全部なら 6 周', /約 (5\.[89]|6\.\d) 周/.test(ri3), ri3);
    const sc = await pg.evaluate(() => document.querySelector('#scale').options[0].textContent);
    check('矢印の倍率：自動（半径 15 cm・5.9 m/s² なら 1 m/s² = 1 cm 前後）', /自動（1 m\/s² = (1|2) cm）/.test(sc), sc);
    await pg.check('#lyPos');
    await pg.selectOption('#step', '0.15');
    await pg.click('[data-view=top]');
    await pg.waitForTimeout(500);
    const note = await pg.textContent('#arNote');
    check('結果：AR の案内（Chromium では iPhone で開くよう案内）', /iPhone/.test(note), note);
    if (SHOTS) {
      await pg.click('[data-view=front]'); await pg.waitForTimeout(400);
      await pg.locator('#resCard').screenshot({ path: path.join(OUT, 'phone-hold-result.png') });
    }
    /* 要点は大きく、くわしい数字は畳む */
    const key = await pg.evaluate(() => ({ rows: document.querySelectorAll('#resKey .k').length, open: document.querySelector('#resText').closest('details').open }));
    check('結果：要点は4行（円）、くわしい数字は畳んである', key.rows === 4 && !key.open, key.rows + ' 行');
    /* 撮り直す：同じ印をタップし直さずに追う */
    await pg.click('#retake');
    await pg.waitForSelector('#camView:not(.hide)');
    await pg.waitForFunction(() => /見えています/.test(document.querySelector('#camHud').textContent), null, { timeout: 8000 });
    check('撮り直す：同じ印をタップし直さずに追う', true);
    await pg.click('#camOff');
    /* AR のファイル（USDZ）が作れるか（Chromium でも作るだけはできる） */
    const usdz = await pg.evaluate(async () => { const g = HG.holdTest.group(); let n = 0; g.traverse(o => { if (o.isMesh) n++; });
      return { size: (await HG.ar.toUSDZ(HG.ar.exportScene(g, 1))).size, meshes: n }; });
    check('結果：見ている中身から USDZ を作れる', usdz.size > 50000 && usdz.meshes > 50, (usdz.size / 1024).toFixed(0) + ' KB、部品 ' + usdz.meshes);
  } catch (e) { check('最後まで通る', false, e.message.split('\n')[0]); }
  check('エラーなし', !errs.length, errs.slice(0, 3).join(' | '));
  await ctx.close(); await b.close(); srv.close();
  console.log(fails ? '\n' + fails + ' 件失敗' : '\nすべて通りました');
  process.exit(fails ? 1 : 0);
})();
