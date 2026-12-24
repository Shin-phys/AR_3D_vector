/* =====================================================================
   sensor/accel-ar.js — accel-ar.html の流れ

   センサーの値が届くたびに：符号を直す → 0合わせのずれを引く → 部屋の座標へ → なめらかに
   （計算は live.js / motion.js）。矢印の絵は live-view.js が毎フレーム描く。
   数字の表示は 0.1 秒ごと（毎フレームだと読めない）。
   ===================================================================== */
(function (HG) {
  'use strict';

  const $ = s => document.querySelector(s);
  const M = HG.motion, L = HG.live;

  /* ---------- 符号（sensor-test.html の結果。無ければ端末で決める） ----------
     iPhone の Safari（iOS 18.7）は、重力こみ・重力を引いた値の両方が仕様と上下逆（2026-12-15、実機）。 */
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let signA = ios ? -1 : 1, signG = ios ? -1 : 1, signSrc = ios ? 'iPhone の Safari で確かめた値（逆）' : '仕様どおりとみなす';
  try {
    const v = localStorage.getItem('hg3d-sensor-test-signA');
    if (v === '1' || v === '-1') { signA = +v; signSrc = 'センサーの確認（3b）の結果'; }
    const r = JSON.parse(localStorage.getItem('hg3d-sensor-test') || '{}');
    if (r['3']) signG = /上下が逆/.test(r['3']) ? -1 : 1;
  } catch (e) { /* 無くても動く */ }

  /* ---------- 設定（この端末に残す） ---------- */
  const SCALES = [0.005, 0.01, 0.02, 0.04];                 // 1 m/s² あたりの矢印の長さ（m）
  const SMOOTH = [{ t: 0, n: 'なし' }, { t: 0.05, n: '弱' }, { t: 0.1, n: '中' }, { t: 0.25, n: '強' }];
  const TRAIL_SPAN = 0.8;                                   // 跡の長さ（秒）
  const KEY = 'hg3d-accel-ar';
  const set = { scale: 2, smooth: 2, showG: false, showTrail: false };
  try { Object.assign(set, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) { /* 無くても動く */ }
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(set)); } catch (e) { /* 残せなくても動く */ } };

  /* ---------- センサー ---------- */
  const sm = L.smoother(SMOOTH[set.smooth].t);
  const tr = L.trail(TRAIL_SPAN);
  let orient = null, cur = null, bias = { x: 0, y: 0, z: 0 }, zeroing = null, source = null, count = 0;
  let frozen = null;            // 止めているときの、選んでいるコマ
  let snap = null, pick = 0;    // 止めたときの直前 3 秒（live.js recorder.snapshot）と、選んでいる番号

  /* ---------- 巻き戻し用：直前 3 秒の映像のコマ（15 コマ/秒）とセンサーの値 ----------
     コマは画面と同じ切り取り（cover）で、幅 400 px の小さなキャンバスに入れて使い回す（45 枚 ≈ 50 MB）。 */
  const REWIND = 3, FPS = 15, NSLOT = REWIND * FPS, FW = 400;
  const rec = L.recorder(REWIND);
  let pool = [], slotNext = 0, lastCap = 0;
  function poolFit() {
    const h = Math.round(FW * innerHeight / innerWidth);
    if (pool.length && pool[0].height === h) return;
    pool = [];
    for (let i = 0; i < NSLOT; i++) { const c = document.createElement('canvas'); c.width = FW; c.height = h; pool.push(c); }
    rec.clear();
  }
  function coverDraw(g, v, W, H) {
    const k = Math.max(W / v.videoWidth, H / v.videoHeight), w = v.videoWidth * k, h = v.videoHeight * k;
    g.drawImage(v, (W - w) / 2, (H - h) / 2, w, h);
  }
  let capRaf = 0;
  function capture() {
    capRaf = requestAnimationFrame(capture);
    if (frozen || !orient) return;
    const now = performance.now() / 1000;
    if (now - lastCap < 1 / FPS - 0.004) return;
    lastCap = now;
    const v = $('#camVid');
    let slot = null;
    if (v.videoWidth && v.readyState >= 2) {
      poolFit();
      slot = slotNext; slotNext = (slotNext + 1) % NSLOT;
      const c = pool[slot];
      coverDraw(c.getContext('2d'), v, c.width, c.height);
    }
    rec.frame(now, { slot: slot, orient: Object.assign({}, orient), screen: screenAngle() });
  }

  const vec = o => (o && o.x !== null && o.x !== undefined) ? { x: o.x, y: o.y, z: o.z } : null;

  /** 端末の座標の「重力を引いた加速度」（符号を直したもの）。acceleration が無い端末では重力こみから重力を引く */
  function deviceLinear(e) {
    const a = vec(e.acceleration);
    if (a) { source = 'acceleration'; return { x: signA * a.x, y: signA * a.y, z: signA * a.z }; }
    const g = vec(e.accelerationIncludingGravity);
    if (!g || !orient) return null;
    source = 'includingGravity';
    /* 重力（地面の上向き 9.8）を端末の座標へ：earthFromDevice の逆＝転置。z 成分の行だけ要る */
    const o = orient, zr = k => M.earthFromDevice(k, o.alpha, o.beta, o.gamma).z * L.G;
    const gd = { x: zr({ x: 1, y: 0, z: 0 }), y: zr({ x: 0, y: 1, z: 0 }), z: zr({ x: 0, y: 0, z: 1 }) };
    return { x: signG * g.x - gd.x, y: signG * g.y - gd.y, z: signG * g.z - gd.z };
  }

  function onMotion(e) {
    const d = deviceLinear(e);
    if (!d || !orient) return;
    const t = e.timeStamp / 1000;
    count++;
    if (zeroing) {
      if (zeroing.c.push(t, d)) finishZero();
    }
    const dv = { x: d.x - bias.x, y: d.y - bias.y, z: d.z - bias.z };
    const w = M.threeFromEarth(M.earthFromDevice(dv, orient.alpha, orient.beta, orient.gamma));
    cur = sm.push(t, w);
    tr.push(t, cur);
    rec.sensor(performance.now() / 1000, cur);
  }
  function onOrient(e) {
    if (e.beta === null) return;
    orient = { alpha: e.alpha || 0, beta: e.beta, gamma: e.gamma };
  }

  async function permit() {
    const ask = async C => (C && typeof C.requestPermission === 'function') ? C.requestPermission() : 'granted';
    try {
      const m = await ask(window.DeviceMotionEvent), o = await ask(window.DeviceOrientationEvent);
      if (m !== 'granted' || o !== 'granted') return false;
    } catch (e) { return false; }
    addEventListener('devicemotion', onMotion);
    addEventListener('deviceorientation', onOrient);
    return true;
  }

  function screenAngle() {
    if (screen.orientation && typeof screen.orientation.angle === 'number') return screen.orientation.angle;
    return typeof window.orientation === 'number' ? window.orientation : 0;
  }

  /* ---------- 0合わせ ---------- */
  function startZero() {
    if (zeroing) return;
    bias = { x: 0, y: 0, z: 0 };
    zeroing = { c: L.biasCollector(1.0) };
    note('0合わせ中… 置いたまま 1 秒', 1500);
  }
  function finishZero() {
    const r = zeroing.c.done();
    zeroing = null;
    if (!r) { note('0合わせできませんでした（センサーの値が来ていません）', 2500); return; }
    if (r.moved) { note('動いていたので 0合わせしませんでした。机に置いてもう一度', 3000); return; }
    bias = r.bias;
    sm.reset(); tr.clear();
    note('0合わせしました（ずれ ' + Math.hypot(bias.x, bias.y, bias.z).toFixed(2) + ' m/s²）', 2500);
  }

  /* ---------- いま描くもの ---------- */
  function liveState() {
    return { orient: orient, screen: screenAngle(), a: cur, g: cur && set.showG ? L.apparentG(cur) : null,
      trail: set.showTrail ? tr.list : null, scale: SCALES[set.scale] };
  }
  function state() {
    if (frozen) return Object.assign({}, frozen, { scale: SCALES[set.scale], g: frozen.a && set.showG ? L.apparentG(frozen.a) : null,
      trail: set.showTrail ? frozen.trailAll : null });
    return liveState();
  }

  /* ---------- 数字の表示 ---------- */
  let noteText = '', noteUntil = 0;
  function note(s, ms) { noteText = s; noteUntil = performance.now() + ms; hud(); }
  const sgn = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1);
  function hud() {
    const s = state();
    const sc = SCALES[set.scale] * 100;
    if (!s.a) {
      $('#hudMag').textContent = '— m/s²';
      $('#hudSub').textContent = count ? '' : 'センサーの値を待っています';
    } else {
      const p = L.parts(s.a);
      $('#hudMag').textContent = p.mag.toFixed(1) + ' m/s²';
      let sub = '水平 ' + p.horiz.toFixed(1) + '　上下 ' + sgn(p.vert);
      if (s.g) sub += '\ng − a ' + L.parts(s.g).mag.toFixed(1) + ' m/s²（真下から ' +
        (Math.acos(Math.max(-1, Math.min(1, -s.g.y / L.parts(s.g).mag))) * 180 / Math.PI).toFixed(0) + '°）';
      $('#hudSub').textContent = sub;
    }
    const last = HG.liveView.last();
    let n = '矢印 1 m/s² = ' + (sc < 1 ? sc.toFixed(1) : sc.toFixed(0)) + ' cm（50 cm 先で）';
    if (last && (last.info.cutA || last.info.cutG)) n += '\n長すぎる矢印は途中まで';
    if (frozen && playing) n = '▶ 直前 3 秒をゆっくり再生中' + '\n' + n;
    else if (frozen) n = '■ 止めています' + (snap && snap.list.length > 1 ?
      '（' + Math.max(0, snap.tEnd - frozen.t).toFixed(2) + ' 秒前' + (pick === snap.peak ? '・いちばん大きい' : '') + '）' : '') + '\n' + n;
    if (performance.now() < noteUntil) n = noteText + '\n' + n;
    $('#hudNote').textContent = n;
  }

  /* ---------- 止める・再開 ----------
     止めると、直前 3 秒をまず半分の速さで一度再生し（速度の変化＝流れの中で矢印を見る）、
     終わったら加速度がいちばん大きいコマで止まる。スライダー・グラフ・◀ ▶ で前後に選べる。
     加速している最中に押さなくてよい（動かし終わってから押せばよい）。 */
  function freeze() {
    const v = $('#camVid');
    if (!frozen) {
      if (!cur || !orient) return;
      snap = rec.snapshot(TRAIL_SPAN);
      if (snap.list.length) { showPick(snap.list.length > 1 ? 0 : snap.peak); }
      else {                      // まだコマが無い（開いた直後）：いまのものだけ
        snap = null;
        frozen = { t: performance.now() / 1000, slot: null, orient: Object.assign({}, orient), screen: screenAngle(),
          a: Object.assign({}, cur), trailAll: tr.list.map(p => Object.assign({}, p)) };
      }
      v.pause();
      $('#freeze').textContent = '再開';
      $('#scrubRow').classList.toggle('hide', !snap || snap.list.length < 2);
      if (snap && snap.list.length > 1) { drawGraph(); play(); }
    } else {
      stopPlay();
      frozen = null; snap = null;
      $('#freezeCv').classList.add('hide');
      $('#scrubRow').classList.add('hide');
      v.play().catch(() => {});
      $('#freeze').textContent = '止める';
    }
    hud();
  }
  /** 止めた中の i 番目のコマを出す */
  function showPick(i) {
    if (!snap || !snap.list.length) return;
    pick = Math.max(0, Math.min(snap.list.length - 1, i));
    frozen = snap.list[pick];
    const sc = $('#scrub');
    sc.max = snap.list.length - 1; sc.value = pick;
    const fc = $('#freezeCv');
    if (frozen.slot !== null && pool[frozen.slot]) {
      const src = pool[frozen.slot];
      fc.width = src.width; fc.height = src.height;
      fc.getContext('2d').drawImage(src, 0, 0);
      fc.classList.remove('hide');
    } else fc.classList.add('hide');
    drawGraph();
    hud();
  }

  /* ---------- 再生（半分の速さ。コマの間隔は記録したときの時刻どおり） ---------- */
  const SLOW = 0.5;
  let playing = false, playTimer = 0;
  function play() {
    if (!snap || snap.list.length < 2) return;
    stopPlay();
    playing = true;
    $('#playF').textContent = '■';
    showPick(0);
    const step = () => {
      if (!playing) return;
      if (pick >= snap.list.length - 1) { stopPlay(); showPick(snap.peak); return; }   // 終わったら最大の瞬間へ
      const dt = snap.list[pick + 1].t - snap.list[pick].t;
      playTimer = setTimeout(() => { showPick(pick + 1); step(); }, Math.max(10, dt / SLOW * 1000));
    };
    step();
  }
  function stopPlay() {
    playing = false; clearTimeout(playTimer);
    $('#playF').textContent = '▶ 再生';
  }
  /** 手で選んだら再生をやめる */
  const byHand = i => { stopPlay(); showPick(i); };

  /* ---------- 加速度の大きさのグラフ（直前 3 秒）：山の位置と、いま見ているコマ ---------- */
  function drawGraph() {
    const cv = $('#scrubGraph');
    if (!snap || snap.list.length < 2 || !cv.clientWidth) return;
    const dpr = Math.min(2, devicePixelRatio || 1), W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    const g = cv.getContext('2d'), list = snap.list, n = list.length;
    const t0 = list[0].t, t1 = list[n - 1].t, mags = list.map(f => Math.hypot(f.a.x, f.a.y, f.a.z));
    const top = Math.max(1, Math.max.apply(null, mags) * 1.1), pad = 3 * dpr;
    const X = t => pad + (W - 2 * pad) * (t - t0) / (t1 - t0 || 1), Y = m => H - pad - (H - 2 * pad) * m / top;
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(255,122,0,.25)'; g.strokeStyle = '#ff9a3c'; g.lineWidth = 2 * dpr;
    g.beginPath(); g.moveTo(X(t0), Y(0));
    list.forEach((f, i) => g.lineTo(X(f.t), Y(mags[i])));
    g.lineTo(X(t1), Y(0)); g.closePath(); g.fill();
    g.beginPath(); list.forEach((f, i) => (i ? g.lineTo : g.moveTo).call(g, X(f.t), Y(mags[i]))); g.stroke();
    const pk = list[snap.peak];                                   // 最大の印
    g.fillStyle = '#ffd400'; g.beginPath(); g.arc(X(pk.t), Y(mags[snap.peak]), 4 * dpr, 0, 7); g.fill();
    g.strokeStyle = '#fff'; g.lineWidth = 2 * dpr;               // いま見ているコマ
    g.beginPath(); g.moveTo(X(list[pick].t), 0); g.lineTo(X(list[pick].t), H); g.stroke();
    g.fillStyle = 'rgba(255,255,255,.8)'; g.font = (10 * dpr) + 'px system-ui, sans-serif';
    g.fillText(mags[snap.peak].toFixed(1) + ' m/s²', Math.min(X(pk.t) + 6 * dpr, W - 52 * dpr), 12 * dpr);
  }
  /** グラフを触った位置のコマへ */
  function graphPick(e) {
    if (!snap || snap.list.length < 2) return;
    const r = $('#scrubGraph').getBoundingClientRect(), list = snap.list;
    const t = list[0].t + (list[list.length - 1].t - list[0].t) * Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    let best = 0;
    list.forEach((f, i) => { if (Math.abs(f.t - t) < Math.abs(list[best].t - t)) best = i; });
    byHand(best);
  }

  /* ---------- ボタンの表示 ---------- */
  function labels() {
    const sc = SCALES[set.scale] * 100;
    $('#scaleBtn').textContent = '矢印 ' + (sc < 1 ? sc.toFixed(1) : sc.toFixed(0)) + ' cm';
    $('#smoothBtn').textContent = 'なめらか ' + SMOOTH[set.smooth].n;
    $('#gBtn').classList.toggle('picked', !!set.showG);
    $('#trailBtn').classList.toggle('picked', !!set.showTrail);
  }

  /* ---------- 保存：映像＋矢印＋数字を 1 枚に ---------- */
  async function save() {
    const v = $('#camVid'), cv = $('#camCv');
    const W = cv.width, H = cv.height;
    const out = document.createElement('canvas');
    out.width = W; out.height = H;
    const g = out.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    if (frozen && frozen.slot !== null && pool[frozen.slot]) g.drawImage(pool[frozen.slot], 0, 0, W, H);   // 止めて選んだコマ
    else if (v.videoWidth) coverDraw(g, v, W, H);          // 映像は画面と同じ切り取り（cover）
    g.drawImage(cv, 0, 0);
    const px = Math.round(W / 22);
    const lines = $('#hudSub').textContent.split('\n').filter(Boolean)
      .concat([$('#scaleBtn').textContent.replace('矢印 ', '矢印 1 m/s² = ')]);
    g.fillStyle = 'rgba(0,0,0,.5)'; g.fillRect(0, 0, W, px * (1.9 + lines.length * 0.85));
    g.fillStyle = '#fff'; g.font = '700 ' + px + 'px system-ui, sans-serif';
    g.fillText($('#hudMag').textContent, px * 0.5, px * 1.3);
    g.font = Math.round(px * 0.6) + 'px system-ui, sans-serif';
    lines.forEach((t, i) => g.fillText(t, px * 0.5, px * (2.3 + i * 0.85)));
    const blob = await new Promise(r => out.toBlob(r, 'image/png'));
    if (!blob) return;
    const name = 'accel-ar-' + new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '') + '.png';
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  /* ---------- カメラ ---------- */
  let stream = null, hudTimer = 0;
  async function open() {
    if (!await permit()) { alert('センサーが許可されませんでした。Safari を閉じて開き直すと、もう一度聞かれます。'); return; }
    let camNote = '';
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      const v = $('#camVid');
      v.srcObject = stream;
      await v.play().catch(() => {});
    } catch (e) { camNote = 'カメラを開けませんでした（' + e.name + '）。矢印だけ出します'; }
    $('#camView').classList.remove('hide');
    HG.liveView.open($('#camCv'), state);
    clearInterval(hudTimer);
    hudTimer = setInterval(hud, 100);
    rec.clear(); cancelAnimationFrame(capRaf); capture();
    if (camNote) note(camNote, 4000);
    labels();
  }
  function close() {
    HG.liveView.close();
    clearInterval(hudTimer);
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
    cancelAnimationFrame(capRaf);
    if (frozen) freeze();
    $('#camView').classList.add('hide');
  }

  /* ---------- つなぐ ---------- */
  if (!window.isSecureContext) $('#insecure').classList.remove('hide');
  $('#signInfo').textContent = '加速度の符号：' + (signA < 0 ? '反転して使う' : 'そのまま使う') + '（' + signSrc + '）';
  $('#open').addEventListener('click', open);
  $('#camOff').addEventListener('click', close);
  $('#freeze').addEventListener('click', freeze);
  $('#zero').addEventListener('click', startZero);
  $('#save').addEventListener('click', save);
  $('#scrub').addEventListener('input', e => byHand(+e.target.value));
  $('#prevF').addEventListener('click', () => byHand(pick - 1));
  $('#nextF').addEventListener('click', () => byHand(pick + 1));
  $('#peakF').addEventListener('click', () => snap && byHand(snap.peak));
  $('#playF').addEventListener('click', () => { if (playing) stopPlay(); else play(); hud(); });
  const gcv = $('#scrubGraph');
  gcv.addEventListener('pointerdown', e => { gcv.setPointerCapture(e.pointerId); graphPick(e); });
  gcv.addEventListener('pointermove', e => { if (e.buttons) graphPick(e); });
  $('#scaleBtn').addEventListener('click', () => { set.scale = (set.scale + 1) % SCALES.length; keep(); labels(); hud(); });
  $('#smoothBtn').addEventListener('click', () => {
    set.smooth = (set.smooth + 1) % SMOOTH.length; sm.setTau(SMOOTH[set.smooth].t); keep(); labels();
  });
  $('#gBtn').addEventListener('click', () => { set.showG = !set.showG; keep(); labels(); hud(); });
  $('#trailBtn').addEventListener('click', () => { set.showTrail = !set.showTrail; keep(); labels(); });
  labels();

  /* テスト用（tools/test/live.js） */
  HG.accelAR = { state: state, set: set, bias: () => bias, frozen: () => !!frozen, source: () => source,
    snap: () => snap, pick: () => pick, show: byHand, playing: () => playing,
    signA: () => signA, count: () => count };
})(window.HG = window.HG || {});
