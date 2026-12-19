/* =====================================================================
   sensor/live.js — スマホの加速度を、その場で矢印にするための計算（accel-ar.html）

   ★ 画面にも DOM にも触らない。★ tools/test/unit.js が node から直接読む。

   流れ（届いた値ごと）：
     端末の座標の加速度（符号を直す）− 0合わせのずれ
       → 向き（α β γ）で部屋の座標へ（motion.js）→ three.js の世界（x 東・y 上・z 南）
       → なめらかにする（部屋の座標でかける。端末の座標でかけると、回したときに向きがにじむ）
   ===================================================================== */
(function (HG) {
  'use strict';

  const G = 9.80665;

  /**
   * なめらかにする（指数の重み。時定数 tau 秒）。tau = 0 なら届いた値そのまま。
   * 間隔がばらついても同じ効き方になるよう、重みは時刻の差から決める。
   */
  function smoother(tau) {
    let v = null, tl = null;
    return {
      push(t, a) {
        if (!v || !(tau > 0) || t - tl > 0.5) v = { x: a.x, y: a.y, z: a.z };
        else {
          const k = 1 - Math.exp(-Math.max(0, t - tl) / tau);
          v.x += k * (a.x - v.x); v.y += k * (a.y - v.y); v.z += k * (a.z - v.z);
        }
        tl = t;
        return { x: v.x, y: v.y, z: v.z };
      },
      setTau(s) { tau = s; },
      reset() { v = null; tl = null; },
      get value() { return v ? { x: v.x, y: v.y, z: v.z } : null; }
    };
  }

  /** 0合わせ：置いたまま dur 秒ぶんの平均（端末の座標）。done() でずれを返す */
  function biasCollector(dur) {
    const list = [];
    let t0 = null;
    return {
      push(t, a) { if (t0 === null) t0 = t; list.push(a); return t - t0 >= dur; },
      done() {
        const n = list.length;
        if (n < 5) return null;
        const m = { x: 0, y: 0, z: 0 };
        list.forEach(v => { m.x += v.x / n; m.y += v.y / n; m.z += v.z / n; });
        /* 動かしていたら使わない（ばらつきが大きい） */
        let s = 0;
        list.forEach(v => { s += ((v.x - m.x) ** 2 + (v.y - m.y) ** 2 + (v.z - m.z) ** 2) / n; });
        return { bias: m, sd: Math.sqrt(s), n: n, moved: Math.sqrt(s) > 0.15 };
      }
    };
  }

  /**
   * 見かけの重力 g − a（three の世界、y 上）。
   * 乗り物の中でつり下げたおもりの糸の向き。止まっていれば真下に 9.8、
   * 前へ加速すると後ろへ傾く。
   */
  function apparentG(a) { return { x: -a.x, y: -G - a.y, z: -a.z }; }

  /** 大きさ・水平・上下（three の世界、y 上） */
  function parts(a) {
    return { mag: Math.hypot(a.x, a.y, a.z), horiz: Math.hypot(a.x, a.z), vert: a.y };
  }

  /** 矢印の長さ（m）：1 m/s² を scale m に。max で打ち切る（切ったかどうかも返す） */
  function arrowLen(mag, scale, max) {
    const L = mag * scale;
    return L > max ? { len: max, cut: true } : { len: L, cut: false };
  }

  /** 先端の跡：直近 span 秒の値をためる */
  function trail(span) {
    const list = [];
    return {
      push(t, v) {
        list.push({ t: t, x: v.x, y: v.y, z: v.z });
        while (list.length && t - list[0].t > span) list.shift();
      },
      clear() { list.length = 0; },
      get list() { return list; },
      setSpan(s) { span = s; }
    };
  }

  HG.live = { smoother, biasCollector, apparentG, parts, arrowLen, trail, G };
})(typeof window !== 'undefined' ? (window.HG = window.HG || {}) : (globalThis.HG = globalThis.HG || {}));
