/* =====================================================================
   sensor/sensor-test.js — sensor-test.html の流れ（1〜5 の確認と、結果の控え）

   計算は motion.js、カメラの上の矢印は overlay.js。
   ここはイベントを受けて数え、結果を文にするだけ。
   ===================================================================== */
(function (HG) {
  'use strict';

  const $ = s => document.querySelector(s);
  const M = HG.motion;
  const G = 9.80665;

  /* ---------- いまの値（イベントが来るたびに上書き） ---------- */
  const now = { a: null, aIG: null, rr: null, interval: null, orient: null, motionTs: [], orientTs: [], listening: false };
  /* ★ 符号は2つ別に持つ。★
     signG：重力こみ（accelerationIncludingGravity）。3 で上下が逆と分かったら −1。
            iPhone（iOS 18.7・Safari）は逆だった（2026-12-15、実機）。仕様と逆に、置くと下向きに 9.8 が出る。
     signA：重力を引いた値（acceleration）。3b で「持ち上げた最初の向き」から決める。
            重力こみと同じだけ逆とは限らない（ブラウザがどちらか一方だけ直している場合がある）ので、
            3b を済ませるまでは signG と同じとみなす。 */
  let signG = 1, signA = null;
  const sa = () => signA === null ? signG : signA;

  function screenAngle() {
    if (screen.orientation && typeof screen.orientation.angle === 'number') return screen.orientation.angle;
    return typeof window.orientation === 'number' ? window.orientation : 0;
  }
  const vec = o => (o && o.x !== null && o.x !== undefined) ? { x: o.x, y: o.y, z: o.z } : null;

  function onMotion(e) {
    now.a = vec(e.acceleration);
    now.aIG = vec(e.accelerationIncludingGravity);
    now.rr = e.rotationRate && e.rotationRate.alpha !== null ? { a: e.rotationRate.alpha, b: e.rotationRate.beta, g: e.rotationRate.gamma } : null;
    now.interval = e.interval;
    now.motionTs.push(e.timeStamp);
    if (now.motionTs.length > 2000) now.motionTs.splice(0, 1000);
    taps.forEach(f => f(e.timeStamp));
  }
  function onOrient(e) {
    if (e.beta === null) return;
    now.orient = { alpha: e.alpha, beta: e.beta, gamma: e.gamma, absolute: !!e.absolute };
    now.orientTs.push(e.timeStamp);
    if (now.orientTs.length > 2000) now.orientTs.splice(0, 1000);
  }
  /* 測定中だけ、届いた値ごとに呼ぶもの */
  const taps = new Set();

  /** 部屋の座標（地面：東・北・上）の加速度（重力を引いたもの）。acceleration が無い端末では aIG から重力を引く */
  function aEarth() {
    if (!now.orient) return null;
    const o = now.orient;
    if (now.a) {
      const k = sa();
      const v = M.earthFromDevice({ x: k * now.a.x, y: k * now.a.y, z: k * now.a.z }, o.alpha, o.beta, o.gamma);
      return v;
    }
    if (!now.aIG) return null;
    const v = M.earthFromDevice({ x: signG * now.aIG.x, y: signG * now.aIG.y, z: signG * now.aIG.z }, o.alpha, o.beta, o.gamma);
    return { x: v.x, y: v.y, z: v.z - G };
  }

  /* ---------- 結果の控え（この端末のこのブラウザにだけ残る） ---------- */
  const KEY = 'hg3d-sensor-test';
  function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { return {}; } }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(res)); } catch (e) { /* 残せなくても動く */ } }
  const res = load();
  function put(k, text) { res[k] = text; save(); summary(); }

  const f1 = v => v.toFixed(1), f2 = v => v.toFixed(2), f3 = v => v.toFixed(3);

  /* ---------- この端末 ---------- */
  const dev = {};
  async function device() {
    dev.ua = navigator.userAgent;
    dev.secure = !!window.isSecureContext;
    dev.motion = typeof DeviceMotionEvent !== 'undefined';
    dev.perm = dev.motion && typeof DeviceMotionEvent.requestPermission === 'function';
    dev.cam = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
    dev.xr = !!navigator.xr;
    dev.xrAR = false;
    if (navigator.xr && navigator.xr.isSessionSupported) {
      try { dev.xrAR = await navigator.xr.isSessionSupported('immersive-ar'); } catch (e) { dev.xrAR = false; }
    }
    const yn = b => b ? 'あり' : 'なし';
    $('#dev').innerHTML = [
      ['ブラウザ', dev.ua],
      ['https', dev.secure ? 'はい' : '<span class="warn">いいえ</span>'],
      ['加速度（DeviceMotion）', yn(dev.motion) + (dev.perm ? '（許可が要る端末）' : '')],
      ['カメラ', yn(dev.cam)],
      ['WebXR の AR（位置の追跡）', dev.xr ? yn(dev.xrAR) : 'なし（navigator.xr が無い）']
    ].map(r => '<tr><td>' + r[0] + '</td><td>' + r[1] + '</td></tr>').join('');
    $('#insecure').classList.toggle('hide', dev.secure);
    xrInfo(dev);
    summary();
  }

  /* ---------- 1 センサーを使う ---------- */
  async function permit() {
    const ask = async C => {
      if (C && typeof C.requestPermission === 'function') return C.requestPermission();
      return 'granted';
    };
    let m = 'granted', o = 'granted';
    try {
      /* iPhone：ボタンを押した直後でないと許可を聞けない。2つ続けて聞く */
      m = await ask(window.DeviceMotionEvent);
      o = await ask(window.DeviceOrientationEvent);
    } catch (e) { m = 'error: ' + e.message; }
    if (m !== 'granted' || o !== 'granted') {
      $('#r1').innerHTML = '<span class="warn">許可されませんでした（' + m + ' / ' + o + '）。</span>' +
        'iPhone なら、Safari を閉じて開き直すと、もう一度聞かれます。';
      put('1', '許可されない（' + m + ' / ' + o + '）');
      return;
    }
    if (!now.listening) {
      addEventListener('devicemotion', onMotion);
      addEventListener('deviceorientation', onOrient);
      now.listening = true;
      liveLoop();
    }
    $('#perm').disabled = true;
    $('#r1').textContent = '3 秒数えています…';
    now.motionTs.length = 0; now.orientTs.length = 0;
    await wait(3000);
    const r = M.rate(now.motionTs), ro = M.rate(now.orientTs);
    if (!r) {
      $('#r1').innerHTML = '<span class="warn">3 秒のあいだ、値が届きませんでした。</span>この端末・ブラウザでは使えないかもしれません。';
      put('1', '値が届かない');
      $('#perm').disabled = false;
      return;
    }
    /* interval は仕様では ms だが、iPhone（Safari）は秒で返した（0.0167）。そのまま控えに残す */
    const txt = '加速度 ' + f1(r.hz) + ' 回/秒（間隔の中央値 ' + f1(r.median) + ' ms、最大 ' + f1(r.max) + ' ms、interval=' + (+now.interval).toPrecision(3) + '）' +
      ' ／ 重力を引いた値 ' + (now.a ? 'あり' : 'なし') + ' ／ 回転の速さ ' + (now.rr ? 'あり' : 'なし') +
      ' ／ 向き ' + (ro ? f1(ro.hz) + ' 回/秒' : '届かない') + (now.orient ? '（α の基準：' + (now.orient.absolute ? '北' : '開いたときの向き') + '）' : '');
    $('#r1').textContent = txt;
    put('1', txt);
    ['#still', '#tilt', '#lift', '#camOn'].forEach(s => { $(s).disabled = false; });
  }

  /** 1 の表：いまの値 */
  function liveLoop() {
    const v = x => x ? f2(x.x) + ', ' + f2(x.y) + ', ' + f2(x.z) : '—';
    const o = now.orient;
    $('#live').innerHTML = [
      ['加速度（重力を引く）', v(now.a)],
      ['加速度（重力こみ）', v(now.aIG)],
      ['向き α β γ', o ? f1(o.alpha || 0) + '°, ' + f1(o.beta) + '°, ' + f1(o.gamma) + '°' : '—'],
      ['部屋の座標（東・北・上）', v(aEarth())]
    ].map(r => '<tr><td>' + r[0] + '</td><td class="mono">' + r[1] + '</td></tr>').join('');
    setTimeout(liveLoop, 200);
  }

  const wait = ms => new Promise(r => setTimeout(r, ms));

  /* ---------- 2 机に置いて 5 秒 ---------- */
  async function still() {
    $('#still').disabled = true;
    for (let i = 3; i > 0; i--) { $('#r2').textContent = i + ' 秒後に始めます。手を離してください。'; await wait(1000); }
    $('#r2').textContent = '測っています（5 秒）…';
    const A = [], AIG = [], OR = [];
    const tap = () => {
      if (now.a) A.push(now.a);
      if (now.aIG) AIG.push(now.aIG);
      if (now.orient) OR.push(Object.assign({}, now.orient));
    };
    taps.add(tap);
    await wait(5000);
    taps.delete(tap);
    $('#still').disabled = false;
    if (AIG.length < 10) { $('#r2').textContent = '値がほとんど届きませんでした。'; return; }
    const sg = M.stats(AIG), g = M.len(sg.mean);
    let txt = '重力こみの大きさ ' + f2(g) + ' m/s²（' + AIG.length + ' 回）';
    if (A.length) {
      const s = M.stats(A), b = M.len(s.mean), sd = Math.hypot(s.sd.x, s.sd.y, s.sd.z);
      txt += ' ／ 重力を引いた値：ずれ ' + f3(b) + ' m/s²、揺らぎ ' + f3(sd) + ' m/s²' +
        ' ／ 積分した位置のずれ（見積もり）1 秒 ' + f1(M.driftCm(b, 1)) + ' cm、3 秒 ' + f1(M.driftCm(b, 3)) + ' cm';
    } else txt += ' ／ 重力を引いた値は無い端末';
    if (OR.length > 2) {
      /* α のずれ（360° をまたぐぶんを直す） */
      let d = OR[OR.length - 1].alpha - OR[0].alpha;
      d = ((d + 540) % 360) - 180;
      txt += ' ／ 置いたままの α の変化 ' + f2(d) + '°';
    }
    $('#r2').textContent = txt;
    put('2', txt);
  }

  /* ---------- 3 傾けて止める ---------- */
  let tiltBusy = false;
  async function tilt() {
    if (tiltBusy) return;
    tiltBusy = true; $('#tilt').disabled = true;
    const ang = [], bins = new Set();
    const tap = () => {
      if (!now.aIG || !now.orient) return;
      const m = M.len(now.aIG);
      const rot = now.rr ? Math.hypot(now.rr.a, now.rr.b, now.rr.g) : 0;
      if (Math.abs(m - G) > 0.4 || rot > 15) return;          // 止まっているときだけ
      const o = now.orient;
      ang.push(M.angleFromUp(M.earthFromDevice(now.aIG, o.alpha, o.beta, o.gamma)));
      bins.add(Math.round(o.beta / 30) + ',' + Math.round(o.gamma / 30));
    };
    taps.add(tap);
    const t0 = performance.now();
    while (performance.now() - t0 < 15000) {
      const left = Math.ceil((15000 - (performance.now() - t0)) / 1000);
      $('#r3').textContent = 'あと ' + left + ' 秒。いろいろな向きで止めてください（いま ' + bins.size + ' 通り）';
      await wait(250);
    }
    taps.delete(tap);
    tiltBusy = false; $('#tilt').disabled = false;
    if (ang.length < 10) { $('#r3').textContent = '止まっている時間がほとんどありませんでした。もう一度どうぞ。'; return; }
    const s = ang.slice().sort((a, b) => a - b);
    const med = s[s.length >> 1], p90 = s[Math.floor(s.length * 0.9)];
    const flip = med > 90;
    signG = flip ? -1 : 1;
    const txt = '止めた向き ' + bins.size + ' 通り ／ 真上からの角度：中央値 ' + f1(med) + '°、90% ' + f1(p90) + '°、最大 ' + f1(s[s.length - 1]) + '°' +
      (flip ? ' ／ ★上下が逆（この端末では重力が下向きに出る。以降は符号を反転）' : '');
    $('#r3').textContent = txt;
    put('3', txt);
  }
  /** 3 の大きな表示：いまの真上からの角度 */
  function gauge() {
    if (now.aIG && now.orient) {
      const o = now.orient;
      const a = M.angleFromUp(M.earthFromDevice({ x: signG * now.aIG.x, y: signG * now.aIG.y, z: signG * now.aIG.z }, o.alpha, o.beta, o.gamma));
      $('#tiltNow').textContent = f1(a) + '°';
      $('#tiltGauge').className = 'tilt-gauge spaced ' + (a < 5 ? 'ok' : a > 20 ? 'bad' : '');
    }
    requestAnimationFrame(gauge);
  }

  /* ---------- 3b 持ち上げて確かめる ----------
     重力を引いた値の符号は、止めていては分からない（0 だから）。
     動かし始めの向きが分かっている動き＝「真上へ素早く持ち上げる」の、最初の大きな山の向きで決める。
     部屋の座標の上下（z）だけを見るので、α（北の向き）が不確かでも決まる。 */
  async function lift() {
    $('#lift').disabled = true;
    for (let i = 2; i > 0; i--) { $('#r3b').textContent = i + ' 秒後に「どうぞ」と出ます。スマホを持って止めていてください。'; await wait(1000); }
    $('#r3b').textContent = 'どうぞ：1回だけ、素早く真上へ 20 cm ほど持ち上げて止めてください（4 秒）';
    const zA = [], zG = [];
    const tap = () => {
      if (!now.orient) return;
      const o = now.orient;
      if (now.a) zA.push(M.earthFromDevice(now.a, o.alpha, o.beta, o.gamma).z);                         // 符号を付けない生の値
      if (now.aIG) zG.push(signG * M.earthFromDevice(now.aIG, o.alpha, o.beta, o.gamma).z - G);         // 重力こみ（3 の符号で直す）から
    };
    taps.add(tap);
    await wait(4000);
    taps.delete(tap);
    $('#lift').disabled = false;
    /* 最初に 2.5 m/s² を超えた山の向き */
    const first = list => { for (const v of list) if (Math.abs(v) > 2.5) return Math.sign(v); return 0; };
    const fa = first(zA), fg = first(zG);
    if (!fa) {
      $('#r3b').innerHTML = '<span class="warn">大きな動きが見つかりませんでした。</span>もう少し素早く持ち上げてください。';
      return;
    }
    signA = fa;              // 生の値の最初の山が上（+）なら仕様どおり、下（−）なら逆
    try { localStorage.setItem(KEY + '-signA', String(signA)); } catch (e) { /* 残せなくても動く */ }
    const txt = '持ち上げた最初の山：重力を引いた値（生）は ' + (fa > 0 ? '上向き（仕様どおり）' : '下向き（★逆。以降は反転）') +
      ' ／ 重力こみ（3 の符号で直した値）は ' + (fg > 0 ? '上向き' : fg < 0 ? '下向き' : '山なし') +
      (fg > 0 ? '（3 の判定と合っている）' : fg < 0 ? '（★3 の判定と合わない）' : '');
    $('#r3b').textContent = txt;
    put('3b', txt);
  }

  /* ---------- 4 カメラ＋矢印 ---------- */
  let stream = null;
  const hist = [];          // [{t, v}]（部屋の座標、three の世界）
  const camTs = [];
  let camAnswer = null;
  function camTap(ts) {
    const e = aEarth();
    if (!e) return;
    hist.push({ t: ts, v: M.threeFromEarth(e) });
    camTs.push(ts);
    while (hist.length && ts - hist[0].t > 1000) hist.shift();
    while (camTs.length && ts - camTs[0] > 2000) camTs.shift();
  }
  function smoothed() {
    const w = +$('#smooth').value * 1000;
    if (!hist.length) return null;
    const last = hist[hist.length - 1];
    if (!w) return last.v;
    const use = hist.filter(h => last.t - h.t <= w);
    const m = { x: 0, y: 0, z: 0 };
    use.forEach(h => { m.x += h.v.x / use.length; m.y += h.v.y / use.length; m.z += h.v.z / use.length; });
    return m;
  }
  async function camOn() {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
    } catch (e) {
      $('#r4').innerHTML = '<span class="warn">カメラを開けませんでした（' + e.name + '）。</span>';
      put('4', 'カメラを開けない（' + e.name + '）');
      return;
    }
    $('#camVid').srcObject = stream;
    $('#camView').classList.remove('hide');
    taps.add(camTap);
    HG.overlay.open($('#camCv'), () => ({ orient: now.orient, screen: screenAngle(), aRoom: smoothed() }));
    hud();
  }
  function hud() {
    if ($('#camView').classList.contains('hide')) return;
    const r = M.rate(camTs), v = smoothed();
    $('#camHud').textContent = 'カメラを開いたまま：' + (r ? f1(r.hz) : '—') + ' 回/秒\n' +
      '|a| = ' + (v ? f2(Math.hypot(v.x, v.y, v.z)) : '—') + ' m/s²（1 m/s² = 1.5 cm）\n' +
      'ならし：' + $('#smooth').selectedOptions[0].textContent;
    setTimeout(hud, 250);
  }
  function camOff() {
    const r = M.rate(camTs);
    HG.overlay.close();
    taps.delete(camTap);
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
    $('#camView').classList.add('hide');
    const ans = { center: '壁の印を指した', other: 'どちらでもない', out: '印と反対を指した', unsure: 'よく分からない' }[camAnswer] || '未回答';
    const txt = 'カメラを開いたままの加速度 ' + (r ? f1(r.hz) + ' 回/秒' : '—') + ' ／ 印のまわりで円を描いたときの矢印：' + ans;
    $('#r4').textContent = txt;
    put('4', txt);
  }

  /* ---------- 5 位置の追跡（WebXR） ---------- */
  function xrInfo(d) {
    $('#xrSupport').textContent = !d.xr ? 'この端末・ブラウザには WebXR がありません（iPhone の Safari はこれ）。'
      : d.xrAR ? 'AR のセッションが使えます。' : 'WebXR はあるが、AR のセッションは使えません。';
    $('#xrTry').classList.toggle('hide', !d.xrAR);
    if (!d.xrAR) put('5', d.xr ? 'WebXR あり、AR なし' : 'WebXR なし');
  }
  async function xrTry() {
    const cv = document.createElement('canvas');
    const gl = cv.getContext('webgl2', { xrCompatible: true }) || cv.getContext('webgl', { xrCompatible: true });
    let session;
    try {
      session = await navigator.xr.requestSession('immersive-ar', { optionalFeatures: ['local-floor'] });
    } catch (e) {
      $('#r5').innerHTML = '<span class="warn">AR を開けませんでした（' + e.name + '）。</span>';
      put('5', 'AR を開けない（' + e.name + '）');
      return;
    }
    try { if (gl.makeXRCompatible) await gl.makeXRCompatible(); } catch (e) { /* 続ける */ }
    const layer = new XRWebGLLayer(session, gl);
    session.updateRenderState({ baseLayer: layer });
    let ref;
    try { ref = await session.requestReferenceSpace('local'); } catch (e) { ref = await session.requestReferenceSpace('viewer'); }
    const P = [], T = [];
    let lost = 0, emu = 0;
    const motionCount = [];
    const tap = ts => motionCount.push(ts);
    taps.add(tap);
    const t0 = performance.now();
    const frame = (t, fr) => {
      const pose = fr.getViewerPose(ref);
      gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      if (!pose) lost++;
      else {
        if (pose.emulatedPosition) emu++;
        const p = pose.transform.position;
        P.push({ x: p.x, y: p.y, z: p.z }); T.push(t);
      }
      if (performance.now() - t0 < 8000) session.requestAnimationFrame(frame);
      else session.end();
    };
    session.requestAnimationFrame(frame);
    await new Promise(r => session.addEventListener('end', r));
    taps.delete(tap);
    const r = M.rate(T), rm = M.rate(motionCount);
    const txt = '位置 ' + (r ? f1(r.hz) + ' 回/秒' : '取れない') + '、動いた道のり ' + f2(M.pathLength(P)) + ' m' +
      '、見失い ' + lost + ' フレーム、位置の推定なし（向きだけ） ' + emu + ' フレーム' +
      ' ／ AR のあいだの加速度 ' + (rm ? f1(rm.hz) + ' 回/秒' : '届かない');
    $('#r5').textContent = txt;
    put('5', txt);
  }

  /* ---------- 控え ---------- */
  function summary() {
    const name = { 1: '1 センサー', 2: '2 静止 5 秒', 3: '3 傾けて止める', '3b': '3b 持ち上げる', 4: '4 カメラ＋矢印', 5: '5 位置の追跡' };
    $('#summary').textContent = [
      'センサーの確認 ' + new Date().toLocaleDateString('sv-SE'),
      'UA: ' + (dev.ua || navigator.userAgent),
      'https: ' + (dev.secure ? 'はい' : 'いいえ') + ' ／ WebXR AR: ' + (dev.xrAR ? 'あり' : 'なし')
    ].concat(Object.keys(name).map(k => name[k] + '：' + (res[k] || '未'))).join('\n');
  }

  /* ---------- 配線 ---------- */
  $('#perm').onclick = permit;
  $('#still').onclick = still;
  $('#tilt').onclick = tilt;
  $('#lift').onclick = lift;
  $('#camOn').onclick = camOn;
  $('#camOff').onclick = camOff;
  document.querySelector('.cam-bar').addEventListener('click', e => {
    const b = e.target.closest('[data-ans]');
    if (!b) return;
    camAnswer = b.dataset.ans;
    document.querySelectorAll('.cam-bar [data-ans]').forEach(x => x.classList.toggle('picked', x === b));
  });
  $('#xrTry').onclick = xrTry;
  $('#copySum').onclick = () => {
    const t = $('#summary').textContent;
    if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => { $('#copySum').textContent = 'コピーしました'; });
  };
  $('#clearSum').onclick = () => {
    Object.keys(res).forEach(k => delete res[k]); save(); summary();
    signG = 1; signA = null;
    try { localStorage.removeItem(KEY + '-signA'); } catch (e) { /* 無くても動く */ }
  };

  /* 前回の判定を戻す（同じ端末・同じブラウザなら変わらない） */
  if (res['3'] && /上下が逆/.test(res['3'])) signG = -1;
  try { const v = localStorage.getItem(KEY + '-signA'); if (v === '1' || v === '-1') signA = +v; } catch (e) { /* 無くても動く */ }

  device();
  gauge();

  /* テスト用（tools/test/sensor.js が合成のイベントを流して確かめる） */
  HG.sensorTest = { now: now, aEarth: aEarth, signG: () => signG, signA: () => signA };
})(window.HG = window.HG || {});
