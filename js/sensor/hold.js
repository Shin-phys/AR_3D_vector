/* =====================================================================
   sensor/hold.js — 「持って動かす」：壁の印で位置、センサーで加速度

   ★ 画面にも DOM にも触らない。★ tools/test/unit.js が node から直接読む。

   ★ なぜ印か（壁に貼っても、机に置いてもよい）★
   iPhone の Safari ではスマホの位置が取れない（WebXR が無い。sensor-test.html の 5）。
   加速度を積分すると 3 秒で 20 cm 以上ずれる（同 2）。
   そこで、スマホのカメラで壁の印（大きさの分かる色のシール）を写し続け、
   「印から見てスマホがどこにあるか」をカメラで測る。加速度はセンサーで測る。
   位置と加速度が別々の測定なので、「加速度が円の中心を向く」は本物の結果になる。
   （「加速度と逆向きにずらして置く」は、どんな動きでも全部の矢印が1点を向く絵になるので採らない。2026-12-15）

   ★ 位置の求め方 ★
     印の見かけの半径 r（px）と本当の半径 R（m）から、奥行き z = f·R / r。
     画面の中の位置 (u, v) から、カメラ座標の印 = ((u−cx)·R/r, (v−cy)·R/r, z)。
       ← 横方向は R/r だけで決まり、焦点距離 f によらない（f が分からなくても横は正しい）。
     カメラ座標（x 右・y 下・z 前）→ 端末の座標（x 右・y 上・z 手前）は (x, −y, −z)（縦持ちの背面カメラ）。
     端末の座標 → 部屋の座標は向き（α β γ。motion.js）。スマホの位置＝ −（印の位置）。

   ★ 位置から出す加速度と、センサーの加速度を比べる ★
     位置から：間隔 Δt の3点で (r₊ − 2r₀ + r₋) / Δt²（＝ Δv / Δt。このアプリの Δv と同じもの）。
     これは本当の加速度を [t−Δt, t+Δt] で三角形の重みで平均したものに等しい。
     なのでセンサーの値も、同じ三角形の重みで平均してから比べる（triAvg）。ならしではなく、同じ量にそろえるため。

   ★ 比べるのは壁に平行な面の中 ★
     奥行き（印の見かけの大きさから）は、横（印の位置から）よりずっと粗い。
     合成データ（印 33 px、半径の揺らぎ 0.3 px）で、奥行きの揺らぎは横の約 8 倍。
     2回差分すると、位置からの加速度の奥行き成分は揺らぎで 15° ほど傾く。
     なので角度（2つの加速度のなす角・円の中心へ向かう向き）は、壁の法線 n（印からスマホへの平均の向き）を
     除いた面の中で測る。円の中心は「印」ではなく「印を通って壁に垂直な線」なので、中心へ向かう向きも同じく面の中で。

   ★ カメラとセンサーの時刻のずれ ★
     カメラの映像は数十〜百 ms 遅れて届く。1 秒に 1 周の円なら 0.1 s で 36° ずれるので、放っておけない。
     位置から出した加速度とセンサーの加速度が最もよく重なる時刻のずれを探す（estimateLag）。
   ===================================================================== */
(function (HG) {
  'use strict';

  const M = HG.motion;

  /** 部屋の座標（東・北・上）→ 端末の座標（earthFromDevice の逆＝転置） */
  function deviceFromEarth(v, o) {
    const ex = M.earthFromDevice({ x: 1, y: 0, z: 0 }, o.alpha, o.beta, o.gamma);
    const ey = M.earthFromDevice({ x: 0, y: 1, z: 0 }, o.alpha, o.beta, o.gamma);
    const ez = M.earthFromDevice({ x: 0, y: 0, z: 1 }, o.alpha, o.beta, o.gamma);
    const d = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
    return { x: d(ex, v), y: d(ey, v), z: d(ez, v) };
  }

  /**
   * 印の見え方 → スマホの位置（印が原点、three の世界：x 東・y 上・z 南）
   * @param ob  {u, v, r}  画面の中の印の中心と半径（px）
   * @param cam {f, cx, cy}
   * @param R   印の本当の半径（m）
   * @param o   向き {alpha, beta, gamma}（度）
   */
  function phonePos(ob, cam, R, o) {
    const k = R / ob.r;
    const c = { x: (ob.u - cam.cx) * k, y: (ob.v - cam.cy) * k, z: cam.f * k };     // カメラ座標の印
    const dev = { x: c.x, y: -c.y, z: -c.z };                                          // 端末の座標
    const e = M.earthFromDevice(dev, o.alpha, o.beta, o.gamma);
    const w = M.threeFromEarth(e);
    return { x: -w.x, y: -w.y, z: -w.z, depth: c.z };
  }

  /** 部屋の座標の点を、カメラの画面に写す（テスト用。phonePos の逆） */
  function observe(p, cam, R, o) {
    const w = { x: -p.x, y: -p.y, z: -p.z };                 // スマホから見た印（three）
    const e = { x: w.x, y: -w.z, z: w.y };                    // three → 地面（東・北・上）
    const dev = deviceFromEarth(e, o);
    const c = { x: dev.x, y: -dev.y, z: -dev.z };
    return { u: cam.cx + cam.f * c.x / c.z, v: cam.cy + cam.f * c.y / c.z, r: cam.f * R / c.z };
  }

  /** 時刻順の列を t で直線補間（{t, x, y, z}）。外なら null */
  /* ★ 印が画面から外れたコマは位置が無い。★ 両側のコマが 0.1 秒より離れていたら（3 コマ以上抜けていたら）
     補間しない（null）。抜けたところを直線でつなぐと、円の一部が弦になり、Δv がでたらめになる */
  const MAX_GAP = 0.1;
  function interp(list, t) {
    const n = list.length;
    if (n < 2 || t < list[0].t || t > list[n - 1].t) return null;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (list[m].t <= t) lo = m; else hi = m; }
    const a = list[lo], b = list[hi], u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
    if (b.t - a.t > MAX_GAP) return null;
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, z: a.z + (b.z - a.z) * u };
  }

  /**
   * センサーの加速度を [t−h, t+h] で三角形の重み（1 − |s−t|/h）で平均する。
   * 位置の3点から出した (r₊ − 2r₀ + r₋)/h² と同じ量になる。
   */
  function triAvg(samples, t, h) {
    let sw = 0, x = 0, y = 0, z = 0;
    let lo = 0, hi = samples.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (samples[m].t < t - h) lo = m + 1; else hi = m; }
    for (let i = lo; i < samples.length && samples[i].t <= t + h; i++) {
      const w = 1 - Math.abs(samples[i].t - t) / h;
      if (w <= 0) continue;
      sw += w; x += w * samples[i].x; y += w * samples[i].y; z += w * samples[i].z;
    }
    return sw ? { x: x / sw, y: y / sw, z: z / sw } : null;
  }

  /** 位置の列から、間隔 h の3点で加速度（Δv/Δt） */
  function accFromPos(pos, t, h) {
    const a = interp(pos, t - h), b = interp(pos, t), c = interp(pos, t + h);
    if (!a || !b || !c) return null;
    return { x: (a.x - 2 * b.x + c.x) / (h * h), y: (a.y - 2 * b.y + c.y) / (h * h), z: (a.z - 2 * b.z + c.z) / (h * h) };
  }

  /**
   * カメラとセンサーの時刻のずれ（センサーの時刻 = カメラの時刻 + lag）。
   * 位置から出した加速度とセンサーの加速度の差（二乗の和）が最小になる lag を ±range で探す。
   */
  function estimateLag(pos, sens, h, range) {
    h = h || 0.1; range = range || 0.3;
    const P = inPlane(normal(pos));
    const t0 = pos[0].t + h, t1 = pos[pos.length - 1].t - h;
    const ts = [];
    for (let t = t0; t <= t1; t += 1 / 60) ts.push(t);
    const acc = ts.map(t => accFromPos(pos, t, h));
    const nAcc = acc.filter(Boolean).length;
    const cost = lag => {
      let s = 0, n = 0;
      ts.forEach((t, i) => {
        let a = acc[i], b = triAvg(sens, t + lag, h);
        if (!a || !b) return;
        a = P(a); b = P(b);
        s += (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2; n++;
      });
      /* 印が外れて位置の無い時刻は数えない（位置のある時刻の 6 割以上で比べられれば可） */
      return n > nAcc * 0.6 ? s / n : Infinity;
    };
    let best = { lag: 0, cost: Infinity };
    for (let l = -range; l <= range + 1e-9; l += 0.005) { const c = cost(l); if (c < best.cost) best = { lag: l, cost: c }; }
    for (let l = best.lag - 0.005; l <= best.lag + 0.005 + 1e-9; l += 0.0005) { const c = cost(l); if (c < best.cost) best = { lag: l, cost: c }; }
    return { lag: best.lag, rms: Math.sqrt(best.cost) };
  }

  const ang = (a, b) => {
    const la = Math.hypot(a.x, a.y, a.z), lb = Math.hypot(b.x, b.y, b.z);
    if (!la || !lb) return NaN;
    return Math.acos(Math.max(-1, Math.min(1, (a.x * b.x + a.y * b.y + a.z * b.z) / la / lb))) * 180 / Math.PI;
  };

  /**
   * スタンプ（等間隔 h のコマ）。それぞれに位置・位置からの加速度・センサーの加速度。
   * @returns [{t, p, aPos, aSens, angPS（2つの加速度のなす角）, angC（センサーの加速度と、印＝原点へ向かう向きの角）,
   *            angM（センサーの加速度と、動きの真ん中＝位置の平均へ向かう向きの角）}]
   */
  function stamps(pos, sens, h, lag, opt) {
    const out = [];
    /* opt {from, to}：スタンプを置く時刻の範囲（使う区間）。前後のコマは区間の外でも Δv の計算に使う
       （区間の端のスタンプが欠けないように）。面と「動きの真ん中」は区間の中の位置で決める */
    const from = opt && opt.from !== undefined ? opt.from : pos[0].t + h;
    const to = opt && opt.to !== undefined ? opt.to : pos[pos.length - 1].t - h;
    /* 面と真ん中は「使う区間」全体（opt.a〜opt.b）の位置で。スタンプの範囲（from〜to）は端が欠けるので使わない
       （1周から端を除くと、位置の平均が円の中心から 2〜3 cm ずれ、中心へ向かう向きが 8° ずれた） */
    const ra = opt && opt.a !== undefined ? opt.a : from, rb = opt && opt.b !== undefined ? opt.b : to;
    const ref = pos.filter(p => p.t >= ra - 1e-9 && p.t <= rb + 1e-9);
    const use = ref.length >= 3 ? ref : pos;
    const P = inPlane(normal(use));
    /* 動きの真ん中（たどった道の重心。center）。手で描く円の中心は、印からずれることがある */
    const m = center(use);
    for (let t = from; t <= to + 1e-9; t += h) {
      const p = interp(pos, t);
      const aPos = accFromPos(pos, t, h), aSens = triAvg(sens, t + lag, h);
      if (!p || !aPos || !aSens) continue;
      /* 速度（進行方向）：前後のコマから。加速度と進行方向のなす角（等速円運動なら 90°） */
      const pa = interp(pos, t - h), pb = interp(pos, t + h);
      const vel = pa && pb ? { x: (pb.x - pa.x) / (2 * h), y: (pb.y - pa.y) / (2 * h), z: (pb.z - pa.z) / (2 * h) } : null;
      out.push({ t: t, p: p, aPos: aPos, aSens: aSens, vel: vel, angPS: ang(P(aPos), P(aSens)), angC: ang(P(aSens), P({ x: -p.x, y: -p.y, z: -p.z })),
                 angM: ang(P(aSens), P({ x: m.x - p.x, y: m.y - p.y, z: m.z - p.z })),
                 angV: vel ? ang(P(aSens), P(vel)) : NaN });
    }
    return out;
  }

  /** 壁の法線：印からスマホへの平均の向き */
  /**
   * 印の面の法線。重力（本当の上下）を手がかりにする：
     印からスマホへの平均の向きが鉛直に近ければ（30° 以内）机 → 法線は真上、
     水平に近ければ（60° 以上）壁 → 法線はその向きの水平成分、どちらでもなければ斜め → 平均の向きそのまま。
   ★ 平均の向きをそのまま法線にすると、動きの真ん中が必ず法線の上に乗り、「真ん中と印のずれ」がいつも 0 になる。★
     実機（2026-12-16）で、円でも往復でも「ずれ 0.0 cm」と出て、「印へ向かう向き」と「動きの真ん中へ向かう向き」が
     同じ数字になった。机・壁なら面の向きは分かっているので、重力で決める。
   */
  function normal(pos) {
    let x = 0, y = 0, z = 0;
    pos.forEach(p => { x += p.x; y += p.y; z += p.z; });
    const L = Math.hypot(x, y, z) || 1;
    const m = { x: x / L, y: y / L, z: z / L };
    const tilt = Math.acos(Math.min(1, Math.abs(m.y))) * 180 / Math.PI;
    if (tilt < 30) return { x: 0, y: m.y >= 0 ? 1 : -1, z: 0 };
    if (tilt > 60) { const h = Math.hypot(m.x, m.z) || 1; return { x: m.x / h, y: 0, z: m.z / h }; }
    return m;
  }
  /** n の成分を除く（壁に平行な面へ） */
  function inPlane(n) {
    return v => { const k = v.x * n.x + v.y * n.y + v.z * n.z; return { x: v.x - k * n.x, y: v.y - k * n.y, z: v.z - k * n.z }; };
  }

  /**
   * 動きの真ん中：たどった道（面に投影した閉じた形）の重心（面積の重心）。
   * ★ 位置の平均（時間の平均）ではない。★ 手で回す円は速さが一定でなく、ゆっくりのところにコマが多く集まるので、
   * 時間の平均は遅い側へずれる。実機（2026-12-16、半径 5.6 cm）で、真ん中へ向かう向きが 21.6°、印へ 9.8° と逆転した。
   * 面積の重心は速さによらない。往復（面積がほとんど無い）では、時間の平均に戻す。
   */
  function center(pos) {
    const n = normal(pos), P = inPlane(n);
    const N = pos.length;
    const mean = { x: 0, y: 0, z: 0 };
    pos.forEach(p => { mean.x += p.x / N; mean.y += p.y / N; mean.z += p.z / N; });
    if (N < 6) return mean;
    const ref = Math.abs(n.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    let e1 = P(ref); const l1 = Math.hypot(e1.x, e1.y, e1.z); e1 = { x: e1.x / l1, y: e1.y / l1, z: e1.z / l1 };
    const e2 = { x: n.y * e1.z - n.z * e1.y, y: n.z * e1.x - n.x * e1.z, z: n.x * e1.y - n.y * e1.x };
    const d = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
    const q = pos.map(p => [d(p, e1), d(p, e2)]);
    let A = 0, cx = 0, cy = 0, per = 0;
    for (let i = 0; i < N; i++) {
      const [x0, y0] = q[i], [x1, y1] = q[(i + 1) % N];
      const c = x0 * y1 - x1 * y0;
      A += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
      per += Math.hypot(x1 - x0, y1 - y0);
    }
    A /= 2;
    /* 面積が道の長さに比べて小さい（往復・閉じていない）なら、時間の平均 */
    if (Math.abs(A) < 0.02 * per * per) return mean;
    cx /= 6 * A; cy /= 6 * A;
    const dn = d(mean, n);
    return { x: cx * e1.x + cy * e2.x + dn * n.x, y: cx * e1.y + cy * e2.y + dn * n.y, z: cx * e1.z + cy * e2.z + dn * n.z };
  }

  /**
   * 回った角度（度、つないだもの）。位置の平均のまわりで、印の面に平行な面の中で測る。
   * 「1周ぶん」を選ぶのに使う（360° 進んだら1周）。
   */
  function sweep(pos) {
    const n = normal(pos), P = inPlane(n);
    const m = { x: 0, y: 0, z: 0 };
    pos.forEach(p => { m.x += p.x / pos.length; m.y += p.y / pos.length; m.z += p.z / pos.length; });
    /* 面の中の2つの軸 */
    const ref = Math.abs(n.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
    let e1 = P(ref); const l1 = Math.hypot(e1.x, e1.y, e1.z); e1 = { x: e1.x / l1, y: e1.y / l1, z: e1.z / l1 };
    const e2 = { x: n.y * e1.z - n.z * e1.y, y: n.z * e1.x - n.x * e1.z, z: n.x * e1.y - n.y * e1.x };
    let prev = null, acc = 0;
    return pos.map(p => {
      const q = P({ x: p.x - m.x, y: p.y - m.y, z: p.z - m.z });
      const a = Math.atan2(q.x * e2.x + q.y * e2.y + q.z * e2.z, q.x * e1.x + q.y * e1.y + q.z * e1.z) * 180 / Math.PI;
      if (prev !== null) { let d = a - prev; d = ((d + 540) % 360) - 180; acc += d; }
      prev = a;
      return acc;
    });
  }

  /** 向きの列（時刻順、{t, alpha, beta, gamma}）から、t にいちばん近いもの（60 回/秒なら 8 ms 以内） */
  function orientAt(list, t) {
    const n = list.length;
    if (!n) return null;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (list[m].t <= t) lo = m; else hi = m; }
    const k = Math.abs(list[lo].t - t) <= Math.abs(list[hi].t - t) ? lo : hi;
    return Math.abs(list[k].t - t) < 0.05 ? list[k] : null;
  }

  /**
   * 記録 → 位置の列と時刻のずれ（2回まわす）。
   * ★ 位置は「コマが撮られた時刻の向き」で直す必要がある。★
   * 印から 76 cm 離れていると、向きが 1° 違うだけで位置が 1.3 cm ずれる。コマが届いたときの向きを使うと、
   * そのあいだ（数十 ms）に変わった向きのぶんだけ位置が揺れ、Δv が乱れた（実機：2つの加速度の差 18°）。
   * 向きのイベントはセンサーと同じ時計なので、カメラとの時刻のずれ（lag）がわかれば「撮られた時刻の向き」が引ける。
   *   1回目：コマに付けた向きで位置 → lag。2回目：向きの列から t + lag の向きで位置 → lag を求め直す。
   * @param frames [{t, u, v, r, o}]  sens [{t,x,y,z}]  ori [{t, alpha, beta, gamma}]（センサーの時計）
   */
  function solve(frames, sens, ori, cam, R) {
    const pos1 = frames.map(f => Object.assign({ t: f.t }, phonePos(f, cam, R, f.o)));
    const lag1 = estimateLag(pos1, sens, 0.1, 0.3);
    if (!ori || ori.length < 10) return { pos: pos1, lag: lag1, frames: frames };
    const fr2 = frames.map(f => Object.assign({}, f, { o: orientAt(ori, f.t + lag1.lag) || f.o }));
    const pos2 = fr2.map(f => Object.assign({ t: f.t }, phonePos(f, cam, R, f.o)));
    const lag2 = estimateLag(pos2, sens, 0.1, 0.3);
    /* 2回目のほうが2つの加速度がよく合えば、そちらを使う */
    return lag2.rms <= lag1.rms ? { pos: pos2, lag: lag2, frames: fr2, pass: 2 } : { pos: pos1, lag: lag1, frames: frames, pass: 1 };
  }

  /** 中央値 */
  function median(a) { const s = a.filter(v => !isNaN(v)).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : NaN; }

  /**
   * 見せやすい向きに回す：鉛直軸のまわりにだけ回して、印からスマホへの向きの水平成分を +z（手前）にする。
   * 「上」は本当の上のまま（重力の向きを動かさない）。原点は印のまま。回すだけなので、角度も大きさも変わらない。
   * 印を机に置いたとき（向きがほぼ真上）は、水平成分がほとんど無いので回さない。
   */
  function facing(pos) {
    const n = normal(pos);
    if (Math.hypot(n.x, n.z) < 0.2) return v => ({ x: v.x, y: v.y, z: v.z });
    const th = Math.atan2(n.x, n.z);       // +z からの角
    const c = Math.cos(-th), s = Math.sin(-th);
    return v => ({ x: c * v.x + s * v.z, y: v.y, z: -s * v.x + c * v.z });
  }

  /**
   * 印の面（壁でも机でも）：法線 n、印から動きの面までの距離、面の中での半径（印を通って面に垂直な線から）。
   * ★ 印は壁に貼っても、机に置いても（上から見下ろして水平な円）よい。★
   * 最初は「壁」だけを考えて、半径を「水平と鉛直の2成分」で測っていた。机に置くと、印の上の高さ（40 cm）が
   * 半径に入り、「半径 40 cm、距離 3 cm」と出た（2026-12-16、実機）。面は n で決める。
   */
  function planeInfo(pos) {
    const n = normal(pos), P = inPlane(n);
    let d = 0;
    pos.forEach(p => { d += (p.x * n.x + p.y * n.y + p.z * n.z) / pos.length; });
    const m = center(pos);
    /* 半径は「動きの真ん中」から（印からではない。手の円の中心は印からずれる）。ずれは off */
    let r = 0;
    pos.forEach(p => { const q = P({ x: p.x - m.x, y: p.y - m.y, z: p.z - m.z }); r += Math.hypot(q.x, q.y, q.z) / pos.length; });
    const o = P(m);
    const tilt = Math.acos(Math.min(1, Math.abs(n.y))) * 180 / Math.PI;      // 法線と鉛直のなす角
    return { n: n, dist: d, radius: r, off: Math.hypot(o.x, o.y, o.z), tilt: tilt, kind: tilt < 30 ? 'desk' : tilt > 60 ? 'wall' : 'slant' };
  }

  /**
   * 記録のあいだにスマホの向きがどれだけ変わったか（度、最初の向きからの最大）。
   * ★ 向きが変わると、カメラ（レンズ）とセンサーの場所の違い（数 cm）が効く。★
   * 1 秒に 1 回転の速さで回ると、5 cm 離れた2点の加速度は ω²r ≈ 2 m/s² も違う。
   * 実機で、円（手首が回りやすい）は2つの加速度が 12° ずれ、往復は 3.8° だった（2026-12-16）。
   */
  function turn(os) {
    if (!os.length) return 0;
    const axes = o => [M.earthFromDevice({ x: 1, y: 0, z: 0 }, o.alpha, o.beta, o.gamma), M.earthFromDevice({ x: 0, y: 1, z: 0 }, o.alpha, o.beta, o.gamma)];
    const a0 = axes(os[0]);
    let worst = 0;
    os.forEach(o => {
      const a = axes(o);
      a.forEach((v, i) => { worst = Math.max(worst, ang(v, a0[i])); });
    });
    return worst;
  }

  HG.hold = { deviceFromEarth, phonePos, observe, interp, triAvg, accFromPos, estimateLag, stamps, median, facing, planeInfo, sweep, center, turn, orientAt, solve, ang, normal, inPlane };
})(typeof window !== 'undefined' ? (window.HG = window.HG || {}) : (globalThis.HG = globalThis.HG || {}));
