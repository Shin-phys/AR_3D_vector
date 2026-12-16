/* =====================================================================
   sensor/hold-test.js — hold-test.html の流れ

   カメラを開く → 印をタップ（色）→ 記録（センサーと印の位置を同時に）→ 計算 → 3D・AR
   計算は hold.js、印の追跡は mark.js、カメラの上の矢印は overlay.js。
   ===================================================================== */
(function (HG) {
  'use strict';

  const $ = s => document.querySelector(s);
  const M = HG.motion, Hd = HG.hold;
  const COLORS = { sens: '#8a3ffc', pos: '#ff7a00', stamp: '#ff2d6f', all: '#9aa3ae', mark: '#12161c', wall: '#dfe5ec' };

  /* ---------- 符号（sensor-test.html の結果。無ければ端末で決める） ----------
     iPhone の Safari（iOS 18.7）は、重力こみ・重力を引いた値の両方が仕様と上下逆（2026-12-15、実機）。 */
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let signA = ios ? -1 : 1, signSrc = ios ? 'iPhone の Safari で確かめた値（逆）' : '仕様どおりとみなす';
  try {
    const v = localStorage.getItem('hg3d-sensor-test-signA');
    if (v === '1' || v === '-1') { signA = +v; signSrc = 'センサーの確認（3b）の結果'; }
  } catch (e) { /* 無くても動く */ }

  /* ---------- センサー ---------- */
  const now = { a: null, orient: null };
  let rec = null;          // 記録中 { t0, until, frames:[], sens:[], tries }
  function aThree() {
    if (!now.a || !now.orient) return null;
    const o = now.orient, k = signA;
    return M.threeFromEarth(M.earthFromDevice({ x: k * now.a.x, y: k * now.a.y, z: k * now.a.z }, o.alpha, o.beta, o.gamma));
  }
  function onMotion(e) {
    const a = e.acceleration;
    now.a = a && a.x !== null ? { x: a.x, y: a.y, z: a.z } : null;
    if (rec) { const v = aThree(); if (v) rec.sens.push({ t: e.timeStamp / 1000, x: v.x, y: v.y, z: v.z }); }
    lastA = aThree() || lastA;
  }
  let lastA = null;
  function onOrient(e) {
    if (e.beta === null) return;
    now.orient = { alpha: e.alpha || 0, beta: e.beta, gamma: e.gamma };
    /* 記録中は向きも時刻つきで控える（コマが撮られた時刻の向きを、あとで引き直すため：hold.js solve） */
    if (rec) rec.ori.push({ t: e.timeStamp / 1000, alpha: now.orient.alpha, beta: e.beta, gamma: e.gamma });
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

  /* ---------- カメラ ---------- */
  let stream = null, mk = null, loopOn = false;
  let keepTarget = null;          // 撮り直しでは、同じ印（色・黒い丸）をそのまま追う
  async function open() {
    if (!await permit()) { alert('センサーが許可されませんでした。Safari を閉じて開き直すと、もう一度聞かれます。'); return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
    } catch (e) { alert('カメラを開けませんでした（' + e.name + '）'); return; }
    const v = $('#camVid');
    v.srcObject = stream;
    await v.play().catch(() => {});
    $('#camView').classList.remove('hide');
    HG.mark.setView($('#camDisp'));
    mk = HG.mark.create(v);
    if (keepTarget) mk.state.target = keepTarget;
    HG.overlay.open($('#camCv'), () => ({ orient: now.orient, screen: 0, aRoom: lastA }));
    loopOn = true;
    frameLoop();
  }
  function close() {
    loopOn = false; rec = null;
    HG.overlay.close();
    if (stream) stream.getTracks().forEach(t => t.stop());
    stream = null;
    $('#camView').classList.add('hide');
  }

  /** 毎コマ：印を探して、輪を描いて、記録中なら控える */
  function frameLoop() {
    const v = $('#camVid');
    const next = cb => (v.requestVideoFrameCallback ? v.requestVideoFrameCallback(cb) : requestAnimationFrame(t => cb(t, null)));
    next(function step(nowMs, md) {
      if (!loopOn) return;
      const ob = mk.state.target ? mk.find() : (mk.grab(), null);
      drawFrame();
      drawRing(ob);
      if (rec) {
        rec.tries++;
        /* 時刻はコマが撮られた時刻があればそれ、無ければ届いた時刻（ずれは後で estimateLag が直す） */
        const t = ((md && md.captureTime) || nowMs) / 1000;
        if (ob && now.orient) rec.frames.push({ t: t, u: ob.u, v: ob.v, r: ob.r, o: Object.assign({}, now.orient) });
        if (performance.now() >= rec.until) finish();
      }
      hud(ob);
      next(step);
    });
  }

  /** 映像（印を探したのと同じコマ）を、表示用のキャンバスに cover で描く */
  function drawFrame() {
    const cv = $('#camDisp'), v = $('#camVid'), src = mk.canvas;
    if (!src.width) return;
    const dpr = devicePixelRatio || 1;
    const w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
    const m = HG.mark.coverMap(v);
    const g = cv.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
    g.drawImage(src, m.ox * dpr, m.oy * dpr, src.width * m.k * dpr, src.height * m.k * dpr);
  }

  function drawRing(ob) {
    const cv = $('#markCv'), v = $('#camVid');
    const dpr = devicePixelRatio || 1;
    if (cv.width !== cv.clientWidth * dpr) { cv.width = cv.clientWidth * dpr; cv.height = cv.clientHeight * dpr; }
    const g = cv.getContext('2d');
    g.clearRect(0, 0, cv.width, cv.height);
    if (!ob) return;
    const s = HG.mark.videoToScreen(v, ob.u, ob.v);
    g.strokeStyle = rec ? '#ffd400' : '#00e0ff';
    g.lineWidth = 3 * dpr;
    g.beginPath(); g.arc(s.x * dpr, s.y * dpr, ob.r * s.k * dpr + 6 * dpr, 0, Math.PI * 2); g.stroke();
  }

  function cam() {
    const v = $('#camVid'), W = v.videoWidth, H = v.videoHeight;
    /* 焦点距離は「スマホの標準カメラ」の画角から（geom.js fallbackF と同じ）。横の位置には効かない（hold.js） */
    return { f: 0.73 * Math.max(W, H), cx: W / 2, cy: H / 2, W: W, H: H };
  }
  const markR = () => Math.max(0.005, (+$('#markD').value || 5) / 200);

  function hud(ob) {
    const c = cam();
    const portrait = c.H >= c.W;
    let t = '';
    const what = mk.state.target && mk.state.target.dark ? '黒い丸' : '色の印';
    if (!mk.state.target) t = '印をタップして色を決めてください';
    else if (!ob) t = what + '：探しています…';
    else {
      t = what + '：見えています（距離 約 ' + Math.round(c.f * markR() / ob.r * 100) + ' cm、半径 ' + ob.r.toFixed(0) + ' px）';
      /* 画面の端に近い（はみ出しそう）なら知らせる */
      const mx = Math.min(ob.u, c.W - ob.u) / c.W, my = Math.min(ob.v, c.H - ob.v) / c.H;
      if (mx < 0.12 || my < 0.08) t += '\n★印が画面の端に近い（少し離れるか、円を小さく）';
    }
    if (!portrait) t += '\n★縦持ちにしてください';
    if (countdown) t += '\nあと ' + Math.max(0, (countdown - performance.now()) / 1000).toFixed(1) + ' 秒で記録を始めます';
    if (rec) {
      /* いまの加速度の大きさ（水平・鉛直をまとめて）。小さすぎると向きがぶれるので目安を出す */
      const am = lastA ? Math.hypot(lastA.x, lastA.y, lastA.z) : 0;
      t += '\n記録中：あと ' + Math.max(0, (rec.until - performance.now()) / 1000).toFixed(1) + ' 秒　加速度 ' + am.toFixed(1) + ' m/s²（1 以上が目安）';
    }
    $('#camHud').textContent = t;
    $('#rec').disabled = !(ob && portrait) || !!rec || !!countdown;
    $('#camHint').textContent = !mk.state.target ? '画面の印をタップ'
      : countdown ? '動かし始めて（向きは変えずに）'
      : rec ? '向きを変えずに、印のまわりで円を'
      : '輪が付いたら「記録」（2 秒後に始まります）';
  }

  /* 押してから 2 秒待って記録を始める（そのあいだに円を描き始める。始めの「位置へ動かす」動きを入れないため。
     実機の1回目は、始めと終わりの動きが一筆書きの線になって混ざった） */
  let countdown = 0;
  function start() {
    countdown = performance.now() + 2000;
    $('#rec').disabled = true;
    const tick = () => {
      if (!loopOn) { countdown = 0; return; }
      if (performance.now() < countdown) { setTimeout(tick, 100); return; }
      countdown = 0;
      rec = { t0: performance.now(), until: performance.now() + (+$('#dur').value) * 1000, frames: [], sens: [], ori: [], tries: 0 };
    };
    tick();
  }

  /* ---------- 計算と結果 ---------- */
  let result = null;
  function finish() {
    const r = rec; rec = null;
    const c = cam();
    close();
    const R = markR();
    if (r.frames.length < 20 || r.sens.length < 40) {
      $('#resCard').classList.remove('hide');
      $('#resText').innerHTML = '<span class="warn">印の見えたコマが少なすぎました（' + r.frames.length + ' コマ）。</span>' +
        '明るい場所で、印が画面から外れないように、もう一度どうぞ。';
      return;
    }
    const sv = Hd.solve(r.frames, r.sens, r.ori, c, R);
    const pos = sv.pos, lag = sv.lag;
    /* 見やすい向きへ回す（鉛直軸のまわりだけ。位置もセンサーの加速度も同じだけ） */
    const F = Hd.facing(pos);
    const P = pos.map((p, i) => Object.assign({ t: p.t, o: sv.frames[i].o }, F(p)));
    const S = r.sens.map(s => Object.assign({ t: s.t }, F(s)));
    const rs = r.frames.map(f => f.r).sort((a, b) => a - b);
    result = { pos: P, sens: S, lag: lag, found: r.frames.length / Math.max(1, r.tries), cam: c, R: R,
               rpx: rs[rs.length >> 1], plane: Hd.planeInfo(P),
               kind: (document.querySelector('[name=kind]:checked') || {}).value || 'circle' };
    $('#resCard').classList.remove('hide');
    if (r3) r3.placed = false;          // 新しい記録は「正面」（印の面に垂直）から見始める
    result.sweep = Hd.sweep(P);
    setupRange();
    render();
    $('#resCard').scrollIntoView({ behavior: 'smooth' });
  }

  /* ---------- 3D ---------- */
  let r3 = null;
  function view3d() {
    if (r3) return r3;
    const cv = $('#resCv');
    const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: true, alpha: false });
    renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
    renderer.setClearColor(0xf4f6f9);
    const scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const dl = new THREE.DirectionalLight(0xffffff, 1.1); dl.position.set(0.5, 1, 0.8); scene.add(dl);
    const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 20);
    const ctl = new THREE.OrbitControls(camera, cv);
    ctl.enableDamping = true;
    const fit = () => { const w = cv.clientWidth, h = cv.clientHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); };
    addEventListener('resize', fit);
    fit();
    const loop = () => { requestAnimationFrame(loop); ctl.update(); renderer.render(scene, camera); };
    loop();
    r3 = { renderer, scene, camera, ctl, group: null, fit };
    return r3;
  }

  /** 結果の中身（ビューアと AR で同じもの。meshes.js の部品＝全部 Mesh） */
  function build(st, scale) {
    const Mh = HG.mesh, res = result;
    const g = new THREE.Group();
    /* 印の面（壁でも机でも：法線 n に垂直、印を通る）と印 */
    const n = res.plane.n, nv = new THREE.Vector3(n.x, n.y, n.z);
    const ext = Math.max(0.1, res.plane.radius * 1.6);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), nv);
    const wall = new THREE.Mesh(new THREE.PlaneGeometry(ext * 2.6, ext * 2.6), Mh.mat(COLORS.wall, 0.5).clone());
    wall.material.side = THREE.DoubleSide; wall.material.depthWrite = false;
    wall.quaternion.copy(q);
    g.add(wall);
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(res.R, res.R, 0.002, 24), Mh.mat(COLORS.mark));
    disc.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), nv);
    disc.position.copy(nv.clone().multiplyScalar(0.002));
    g.add(disc);
    /* 全部のコマの位置（小さな灰色の点） */
    /* 数が多いので粗い球にする（AR のファイルが大きくなりすぎないように。細かい球だと 8 秒で 7 MB になった） */
    if ($('#lyAll').checked) {
      const geo = new THREE.SphereGeometry(0.002, 6, 4), m = Mh.mat(COLORS.all);
      (res.sub || res.pos).forEach((p, i) => { if (i % 2 === 0) { const b = new THREE.Mesh(geo.clone(), m); b.position.set(p.x, p.y, p.z); g.add(b); } });
    }
    /* スタンプ：位置と矢印 */
    const stampGeo = new THREE.SphereGeometry(0.006, 12, 8);
    st.forEach(s => {
      const sb = new THREE.Mesh(stampGeo.clone(), Mh.mat(COLORS.stamp)); sb.position.set(s.p.x, s.p.y, s.p.z); g.add(sb);
      if ($('#lySens').checked) g.add(Mh.arrow(s.p, mul(s.aSens, scale), COLORS.sens, 0.0018));
      if ($('#lyPos').checked) g.add(Mh.arrow(s.p, mul(s.aPos, scale), COLORS.pos, 0.0018));
    });
    return g;
  }
  const mul = (v, k) => ({ x: v.x * k, y: v.y * k, z: v.z * k });

  /* ---------- 使う区間（スライダー）----------
     計算（時刻のずれ）は記録全体で行い、見せる・測るのは選んだ区間だけ。
     何周も回ると点と矢印が重なって見えにくい（実機の1回目の AR）。円なら「1周ぶん」に合わせるボタンで選べる。 */
  const rel = () => result.pos.map(p => p.t - result.pos[0].t);
  function setupRange() {
    const T = rel(), end = T[T.length - 1];
    ['#rA', '#rB'].forEach(s => { $(s).max = end.toFixed(2); });
    $('#rA').value = 0; $('#rB').value = end;
    /* 円なら、はじめから1周ぶんを最初に見せる（1周に満たなければ全部） */
    if (result.kind === 'circle') oneLap(true);
  }
  /** はじめのつまみから、回った角度が 360° になるところまで */
  function oneLap(quiet) {
    const T = rel(), sw = result.sweep, a = +$('#rA').value;
    const i0 = T.findIndex(t => t >= a);
    if (i0 < 0) return;
    for (let i = i0; i < T.length; i++) {
      if (Math.abs(sw[i] - sw[i0]) >= 360) { $('#rB').value = T[i]; if (!quiet) render(); return; }
    }
    if (!quiet) $('#rangeInfo').textContent = 'ここから先には1周ぶんがありません';
  }
  function range() {
    let a = +$('#rA').value, b = +$('#rB').value;
    if (b < a + 0.3) { b = Math.min(+$('#rB').max, a + 0.3); $('#rB').value = b; }
    const t0 = result.pos[0].t;
    return { a: a, b: b, pos: result.pos.filter(p => p.t >= t0 + a - 1e-9 && p.t <= t0 + b + 1e-9) };
  }

  function render() {
    if (!result) return;
    const h = +$('#step').value;
    const rg = range();
    const sub = rg.pos.length >= 10 ? rg.pos : result.pos;
    /* 1周ぶんを選んだら、その1周にスタンプが並ぶように（はじめ〜おわりの手前。おわり＝1周後の同じ位置なので重ねない） */
    const t0 = result.pos[0].t;
    const st = Hd.stamps(result.pos, result.sens, h, result.lag.lag, { from: Math.max(t0 + h, t0 + rg.a), to: Math.min(result.pos[result.pos.length - 1].t - h, t0 + rg.b - h * 0.5),
      a: t0 + rg.a, b: t0 + rg.b });
    /* 区間の様子：何周ぶんか（円のとき） */
    const T = rel(), sw = result.sweep;
    const ia = T.findIndex(t => t >= rg.a), ib = T.length - 1 - T.slice().reverse().findIndex(t => t <= rg.b);
    const laps = ia >= 0 && ib >= ia ? Math.abs(sw[ib] - sw[ia]) / 360 : 0;
    $('#rangeInfo').textContent = rg.a.toFixed(2) + '〜' + rg.b.toFixed(2) + ' 秒' +
      (result.kind === 'circle' ? '（約 ' + laps.toFixed(1) + ' 周）' : '') + '　全体 ' + T[T.length - 1].toFixed(1) + ' 秒';
    /* 矢印の倍率：自動なら、いちばん長い矢印が円の半径の半分くらい */
    let scale = $('#scale').value;
    const plSub = Hd.planeInfo(sub);
    if (scale === 'auto') {
      const amax = Math.max(0.1, ...st.map(s => Math.hypot(s.aSens.x, s.aSens.y, s.aSens.z)));
      const raw = 0.5 * Math.max(0.03, plSub.radius) / amax;
      const nice = [0.002, 0.005, 0.01, 0.02, 0.05, 0.1].reduce((b, v) => Math.abs(Math.log(v / raw)) < Math.abs(Math.log(b / raw)) ? v : b);
      scale = nice;
      $('#scale').options[0].textContent = '自動（1 m/s² = ' + (nice * 100) + ' cm）';
    } else scale = +scale;
    result.sub = sub; result.plSub = plSub;
    const V = view3d();
    if (V.group) { V.scene.remove(V.group); HG.mesh.dispose(V.group); }
    V.group = build(st, scale);
    V.scene.add(V.group);
    if (!V.placed) { setView('front'); V.placed = true; }
    /* 数字 */
    const pl = result.plSub || result.plane, face = { wall: '壁（鉛直な面）', desk: '机（水平な面）', slant: '斜めの面' }[pl.kind];
    const mPS = Hd.median(st.map(s => s.angPS)), mC = Hd.median(st.map(s => s.angC)), mM = Hd.median(st.map(s => s.angM));
    const mV = Hd.median(st.map(s => s.angV));
    /* 動きの真ん中（たどった道の重心）が印からどれだけずれているか（面の中で。面の向きは重力で決める：hold.js normal） */
    const offCm = pl.off * 100;
    /* 区間のあいだのスマホの向きの変化 */
    const sp = result.sub || result.pos;
    const turn = Hd.turn(sp.map(p => p.o).filter(Boolean));
    const lines = [
      '印の見えたコマ ' + Math.round(result.found * 100) + ' %（' + result.pos.length + ' コマ）、印の見かけの半径 ' + result.rpx.toFixed(0) + ' px',
      '印の面 ' + face + '、印からの距離 平均 ' + (pl.dist * 100).toFixed(0) + ' cm、スマホの向きの変化 最大 ' + turn.toFixed(0) + '°',
      'カメラとセンサーの時刻のずれ ' + (result.lag.lag * 1000).toFixed(0) + ' ms（直してから比べています）',
      (result.kind === 'circle' ? '円の半径（動きの真ん中から、面に平行に） 平均 ' : '動きの真ん中からの離れ（面に平行に） 平均 ') + (pl.radius * 100).toFixed(1) + ' cm、' +
        '動きの真ん中と印のずれ ' + offCm.toFixed(1) + ' cm',
      'センサーの加速度と、位置から出した加速度のなす角：中央値 ' + mPS.toFixed(1) + '°（' + st.length + ' 個）',
      'センサーの加速度と、印へ向かう向きのなす角：中央値 ' + mC.toFixed(1) + '°',
      'センサーの加速度と、動きの真ん中（たどった道の重心）へ向かう向きのなす角：中央値 ' + mM.toFixed(1) + '°'
    ].concat(result.kind === 'circle' ? ['センサーの加速度と、進行方向（速度）のなす角：中央値 ' + mV.toFixed(0) + '°（等速円運動なら 90°）'] : []);
    /* 加速度の大きさ（面の中、センサー）の平均と、1周の時間（円のとき） */
    const Pn = Hd.inPlane(pl.n);
    const aMean = st.length ? st.reduce((x, q) => { const v = Pn(q.aSens); return x + Math.hypot(v.x, v.y, v.z); }, 0) / st.length : 0;
    const period = laps > 0.5 ? (rg.b - rg.a) / laps : NaN;
    /* 結果の要点（大きく）。くわしい数字は「くわしい数字と説明」に畳む */
    const row = (val, label, note) => '<div class="k"><b>' + val + '</b><span>' + label + (note ? '<small>' + note + '</small>' : '') + '</span></div>';
    $('#resKey').innerHTML =
      (result.kind === 'circle' ? row(isNaN(mV) ? '—' : mV.toFixed(0) + '°', '加速度と進行方向のなす角', '等速円運動なら 90°') : '') +
      row(mM.toFixed(0) + '°', '加速度と、動きの真ん中へ向かう向きのずれ', '0° なら真ん中を向いている') +
      row(aMean.toFixed(1), '加速度の大きさ（m/s²、平均）', result.kind === 'circle' && !isNaN(period)
        ? '半径 ' + (pl.radius * 100).toFixed(0) + ' cm、1周 ' + period.toFixed(1) + ' 秒' : '動きの幅 ' + (pl.radius * 100).toFixed(0) + ' cm') +
      row(mPS.toFixed(0) + '°', 'センサーとカメラの加速度の差', '2つの測り方のずれ。小さいほど確か');
    /* 数字がおかしいときの手がかり */
    const warn = [];
    if (result.found < 0.9) warn.push('印が画面から外れたコマが ' + Math.round((1 - result.found) * 100) + ' % ありました（そこは飛ばして計算。動きの真ん中は、見えていた側へ少しずれます）。少し離れて持つと外れにくくなります。');
    if (aMean < 1) warn.push('加速度が小さく（' + aMean.toFixed(1) + ' m/s²）、向きがぶれやすいです。もう少し大きく速く（直径 30 cm、1周 1〜1.5 秒）回してください。');
    if (result.rpx < 8) warn.push('印が小さく写っています（' + result.rpx.toFixed(0) + ' px）。大きな印にするか、近づいてください。');
    if (pl.dist > 0.65 && pl.dist <= 2.5) warn.push('印から ' + (pl.dist * 100).toFixed(0) + ' cm と遠めです。40〜50 cm に近づくと、傾きによる位置のずれが小さくなります。');
    if (turn > 15) warn.push('スマホの向きが ' + turn.toFixed(0) + '° 変わりました。手首を回さず、平行に動かしてください。');
    if (pl.dist < 0.15 || pl.dist > 2.5) warn.push('印からの距離が ' + (pl.dist * 100).toFixed(0) + ' cm と出ました。印の直径の入力（いま ' + (result.R * 200).toFixed(1) + ' cm）を確かめてください。');
    $('#resWarn').innerHTML = warn.join('<br>');
    $('#resText').innerHTML = lines.map(l => '<div>' + l + '</div>').join('') +
      '<div class="spaced-sm">角度は印の面に平行な面の中で測っています（奥行きは印の見かけの大きさから出すので、横より粗い）。' +
      '手で描いた円の中心は印から少しずれることがあるので、「動きの真ん中」へ向かう向きとも比べています' +
      '（動きの真ん中は、たどった道で囲まれた形の重心。使う区間がちょうど1周のときに円の中心になる）。</div>';
    summaryText = ['持って動かす（壁の印） ' + new Date().toLocaleDateString('sv-SE'), 'UA: ' + navigator.userAgent,
      '印の直径 ' + (result.R * 200).toFixed(1) + ' cm、動き ' + (result.kind === 'circle' ? '円' : '往復') + '、符号 ' + signA + '（' + signSrc + '）',
      '映像 ' + result.cam.W + '×' + result.cam.H, 'スタンプの間隔 ' + h + ' 秒、使う区間 ' + $('#rangeInfo').textContent,
      '加速度の大きさ 平均 ' + aMean.toFixed(2) + ' m/s²' + (isNaN(period) ? '' : '、1周 ' + period.toFixed(2) + ' 秒')].concat(lines).join('\n');
    $('#summary').textContent = summaryText;
    try { localStorage.setItem('hg3d-hold-test', summaryText); } catch (e) { /* 残せなくても動く */ }
    makeAR();
  }
  let summaryText = '';

  function setView(kind) {
    const V = view3d(), res = result;
    if (!res) return;
    let cx = 0, cy = 0, cz = 0;
    res.pos.forEach(p => { cx += p.x; cy += p.y; cz += p.z; });
    const n = res.pos.length;
    /* 見る中心は動きの真ん中（壁から離れたところ）。上や横から見るときは壁まで入るよう、壁との中間 */
    /* 「正面」は印の面に垂直に（スマホの側から）。真上・真横は部屋の向き */
    const pl = res.plane, nv = new THREE.Vector3(pl.n.x, pl.n.y, pl.n.z);
    const m = new THREE.Vector3(cx / n, cy / n, cz / n);
    const c = kind === 'front' ? m : m.clone().multiplyScalar(0.5);
    const ext = Math.max(0.1, pl.radius * 1.3);
    const d = kind === 'front' ? ext * 5 : Math.max(ext * 5, pl.dist * 1.6);
    const dir = kind === 'top' ? new THREE.Vector3(0, 1, 0.001) : kind === 'side' ? new THREE.Vector3(1, 0, 0)
      : (Math.abs(nv.y) > 0.98 ? nv.clone().add(new THREE.Vector3(0, 0, 0.001)).normalize() : nv.clone());
    V.ctl.target.copy(c);
    V.camera.position.copy(c.clone().add(dir.multiplyScalar(d)));
    V.camera.lookAt(c);
  }

  /* ---------- AR（iPhone の Quick Look。実物大で、壁ごと机に立てる） ---------- */
  let arUrl = null, arTimer = 0;
  function makeAR() {
    clearTimeout(arTimer);
    arTimer = setTimeout(async () => {
      if (!HG.ar.quickLookSupported()) {
        $('#arLink').classList.add('hide');
        $('#arNote').textContent = 'AR は iPhone / iPad の Safari で開けます。';
        return;
      }
      $('#arNote').textContent = 'AR を用意しています…';
      try {
        const V = view3d();
        const blob = await HG.ar.toUSDZ(HG.ar.exportScene(V.group, 1));
        if (arUrl) URL.revokeObjectURL(arUrl);
        arUrl = URL.createObjectURL(blob);
        $('#arLink').href = arUrl + '#allowsContentScaling=1';
        $('#arLink').classList.remove('hide');
        $('#arNote').textContent = '壁の面が机に立った形で置かれます（実物大）。';
      } catch (e) { $('#arNote').textContent = 'AR のファイルを作れませんでした（' + e.message + '）'; }
    }, 300);
  }

  /* ---------- 配線 ---------- */
  $('#signInfo').textContent = '加速度の符号：' + (signA < 0 ? '反転して使う' : 'そのまま使う') + '（' + signSrc + '）';
  $('#insecure').classList.toggle('hide', !!window.isSecureContext);
  $('#open').onclick = () => { keepTarget = null; open(); };
  /* 撮り直す：同じ印をそのまま追う（タップし直さなくてよい） */
  $('#retake').onclick = () => { keepTarget = mk ? mk.state.target : null; open(); };
  $('#camOff').onclick = close;
  $('#rec').onclick = start;
  $('#camView').addEventListener('pointerdown', e => {
    if (e.target.closest('.cam-bar') || !mk || rec) return;
    const rect = $('#camDisp').getBoundingClientRect();
    mk.pick(e.clientX - rect.left, e.clientY - rect.top);
  });
  ['#lySens', '#lyPos', '#lyAll', '#step', '#scale'].forEach(s => { $(s).onchange = render; });
  /* スライダーは動かしているあいだ数字だけ、離したら描き直す（AR のファイルも作り直すので重い） */
  ['#rA', '#rB'].forEach(s => {
    $(s).oninput = () => { if (!result) return; const rg = range(); $('#rangeInfo').textContent = rg.a.toFixed(2) + '〜' + rg.b.toFixed(2) + ' 秒…'; };
    $(s).onchange = render;
  });
  $('#oneLap').onclick = () => oneLap(false);
  $('#allRange').onclick = () => { $('#rA').value = 0; $('#rB').value = $('#rB').max; render(); };
  document.querySelectorAll('[data-view]').forEach(b => { b.onclick = () => setView(b.dataset.view); });
  $('#copySum').onclick = () => { if (navigator.clipboard) navigator.clipboard.writeText($('#summary').textContent).then(() => { $('#copySum').textContent = 'コピーしました'; }); };
  try { $('#summary').textContent = localStorage.getItem('hg3d-hold-test') || ''; } catch (e) { /* 無くても動く */ }

  /* テスト用（tools/test/hold.js） */
  HG.holdTest = { now: now, result: () => result, signA: () => signA, group: () => (r3 ? r3.group : null), _finishWith: (frames, sens, c, ori) => {
    rec = { frames: frames, sens: sens, ori: ori || [], tries: frames.length, until: 0 };
    const cam0 = cam; cam = () => c; finish(); cam = cam0;
  } };
})(window.HG = window.HG || {});
