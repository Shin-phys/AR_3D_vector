/* =====================================================================
   sensor/mark.js — カメラの映像から、壁の印（色のシール）を追う（その場で、毎コマ）

   色の判定は共有の color.js・blob.js（2D・3D の追跡と同じ HSV のしきい値と連結成分）。
   見失っているあいだは画面全体を 1/4 に縮めて探し、見つけたら印のまわりだけを
   元の解像度で調べる（中心と半径の精度は元の解像度で決まる。半径は奥行きに効く）。

   ★ 色の印と、黒い丸（白い紙に黒）★
   タップした所が鮮やかな色なら、色合いで追う（共有の color.js・blob.js）。
   黒っぽければ「暗い丸」として追う：その範囲の明るい所（白い紙）の明るさの半分より暗い画素。
   黒には色合いが無いので、色合いの判定では追えない（2026-12-16、石井先生「白い紙に黒ではダメ？」）。
   黒い丸は、どのプリンタでも作れて、照明の色にも左右されない。

   ★ 画面の座標と映像の座標 ★
   映像は object-fit: cover で画面いっぱいに切り取って表示している。
   タップした点（画面）→ 映像の画素、映像の画素 → 画面（印の輪を描く）の変換がここにある。
   ===================================================================== */
(function (HG) {
  'use strict';

  /* ★ 映像は <video> のまま見せず、自分のキャンバス（view）に描いて見せる。★
     iPhone の Safari で「撮り直す」（同じ <video> に新しいカメラをつなぐ）と、<video> が画面いっぱいにならず
     小さく表示され、印の輪が印からずれた（2026-12-16、実機）。自分で描けば、表示と座標の変換が必ず一致する。 */
  let view = null;
  function setView(el) { view = el; }

  /** 画面に cover で表示した映像の、倍率とずれ */
  function coverMap(video) {
    const el = view || video;
    const vw = video.videoWidth, vh = video.videoHeight, sw = el.clientWidth, sh = el.clientHeight;
    const k = Math.max(sw / vw, sh / vh);
    return { k: k, ox: (sw - vw * k) / 2, oy: (sh - vh * k) / 2 };
  }
  function screenToVideo(video, sx, sy) { const m = coverMap(video); return { x: (sx - m.ox) / m.k, y: (sy - m.oy) / m.k }; }
  function videoToScreen(video, x, y) { const m = coverMap(video); return { x: x * m.k + m.ox, y: y * m.k + m.oy, k: m.k }; }

  /** 丸い塊か（細長くない・外接四角形をほどよく埋める）。円なら埋まり方は π/4 ≈ 0.79 */
  function round(b) {
    const fill = b.area / ((b.x1 - b.x0 + 1) * (b.y1 - b.y0 + 1));
    return b.elongation < 2.2 && fill > 0.55;
  }

  function create(video) {
    const full = document.createElement('canvas'), fctx = full.getContext('2d', { willReadFrequently: true });
    const small = document.createElement('canvas'), sctx = small.getContext('2d', { willReadFrequently: true });
    const tr = { target: null, last: null, lostFor: 0 };

    function tol() {
      const t = tr.target;
      return { hueTol: 18, satMin: Math.max(0.25, t.s * 0.55), valMin: Math.max(0.15, t.v * 0.4) };
    }

    /** いまのコマを元の解像度で描く */
    function grab() {
      const W = video.videoWidth, H = video.videoHeight;
      if (!W) return false;
      if (full.width !== W || full.height !== H) { full.width = W; full.height = H; }
      fctx.drawImage(video, 0, 0, W, H);
      return true;
    }

    /** 暗い丸のマスク：この範囲の明るい所（明るさの上から 10%）の半分より暗い画素 */
    function darkMask(img) {
      const d = img.data, n = img.width * img.height, hist = new Uint32Array(64), vv = new Uint8Array(n);
      for (let i = 0, k = 0; i < n; i++, k += 4) {
        const v = Math.max(d[k], d[k + 1], d[k + 2]);
        vv[i] = v; hist[v >> 2]++;
      }
      let acc = 0, p90 = 255;
      for (let b = 63; b >= 0; b--) { acc += hist[b]; if (acc >= n * 0.1) { p90 = b * 4 + 2; break; } }
      const thr = p90 * 0.5;
      const mask = new Uint8Array(n);
      let count = 0;
      for (let i = 0; i < n; i++) if (vv[i] < thr) { mask[i] = 1; count++; }
      return { mask: mask, count: count, width: img.width, height: img.height };
    }
    /** 追う印のマスク（色の印か、暗い丸か） */
    function mask(img) { return tr.target.dark ? darkMask(img) : HG.blob.buildMask(img, tr.target, tol()); }

    /** 画面をタップした点の色を、追う色にする（黒っぽければ「暗い丸」） */
    function pick(sx, sy) {
      if (!grab()) return null;
      const p = screenToVideo(video, sx, sy);
      const r = 8;
      const x0 = Math.max(0, Math.round(p.x - r)), y0 = Math.max(0, Math.round(p.y - r));
      const img = fctx.getImageData(x0, y0, 2 * r + 1, 2 * r + 1);
      /* タップした所の平均の明るさと鮮やかさ */
      let sv = 0, ss = 0, nn = 0;
      for (let k = 0; k < img.data.length; k += 4) {
        const h = HG.color.rgbToHsv(img.data[k], img.data[k + 1], img.data[k + 2]);
        sv += h.v; ss += h.s; nn++;
      }
      const dark = nn && sv / nn < 0.4 && ss / nn < 0.4;
      const c = dark ? { dark: true, h: 0, s: ss / nn, v: sv / nn } : HG.color.sampleAround(img, p.x - x0, p.y - y0, r);
      if (!c) return null;
      tr.target = c; tr.last = null;
      /* タップした点を含む塊を、最初の印にする（同じ色の別のものを最初から追わないように） */
      const half = 200;
      const ax = Math.max(0, Math.round(p.x - half)), ay = Math.max(0, Math.round(p.y - half));
      const bx = Math.min(full.width, Math.round(p.x + half)), by = Math.min(full.height, Math.round(p.y + half));
      const blobs = HG.blob.findBlobs(mask(fctx.getImageData(ax, ay, bx - ax, by - ay)), 10);
      const hit = blobs.filter(b => p.x - ax >= b.x0 - 2 && p.x - ax <= b.x1 + 2 && p.y - ay >= b.y0 - 2 && p.y - ay <= b.y1 + 2)
                       .sort((a, b) => Math.hypot(a.cx + ax - p.x, a.cy + ay - p.y) - Math.hypot(b.cx + ax - p.x, b.cy + ay - p.y))[0];
      if (hit) tr.last = { u: ax + hit.cx, v: ay + hit.cy, r: Math.sqrt(hit.area / Math.PI) };
      return c;
    }

    /** 印のまわり（または全体）で探す。見つかれば {u, v, r, area, elong} */
    function find() {
      if (!tr.target || !grab()) return null;
      const W = full.width, H = full.height;
      let guess = tr.last;
      if (!guess) {
        /* 全体を 1/4 で */
        const sw = Math.max(1, Math.round(W / 4)), sh = Math.max(1, Math.round(H / 4));
        if (small.width !== sw || small.height !== sh) { small.width = sw; small.height = sh; }
        sctx.drawImage(full, 0, 0, sw, sh);
        const b = HG.blob.findBlobs(mask(sctx.getImageData(0, 0, sw, sh)), 4).filter(round)[0];
        if (!b) { tr.lostFor++; return null; }
        guess = { u: b.cx * W / sw, v: b.cy * H / sh, r: Math.sqrt(b.area / Math.PI) * W / sw };
      }
      /* 印のまわりを元の解像度で */
      const half = Math.max(40, Math.round(guess.r * 3));
      const x0 = Math.max(0, Math.round(guess.u - half)), y0 = Math.max(0, Math.round(guess.v - half));
      const x1 = Math.min(W, Math.round(guess.u + half)), y1 = Math.min(H, Math.round(guess.v + half));
      if (x1 - x0 < 4 || y1 - y0 < 4) { tr.last = null; return null; }
      const blobs = HG.blob.findBlobs(mask(fctx.getImageData(x0, y0, x1 - x0, y1 - y0)), 10);
      /* いちばん大きい塊ではなく、前の印に近くて、大きさが急に変わらず、丸い塊を選ぶ
         （背景に似た色の広い所があると、いちばん大きい塊はそちらになる） */
      const gu = guess.u - x0, gv = guess.v - y0, ga = Math.PI * guess.r * guess.r;
      const b = blobs.filter(round).filter(q => q.area > ga * 0.35 && q.area < ga * 2.8)
        .sort((p1, p2) => Math.hypot(p1.cx - gu, p1.cy - gv) - Math.hypot(p2.cx - gu, p2.cy - gv))[0];
      if (!b) { tr.last = null; tr.lostFor++; return null; }
      /* 調べた範囲の縁に触れていたら、印の一部しか見ていない（半径が小さく出る）。次は広げて調べ直す */
      const touches = b.x0 === 0 || b.y0 === 0 || b.x1 >= x1 - x0 - 1 || b.y1 >= y1 - y0 - 1;
      const ob = { u: x0 + b.cx, v: y0 + b.cy, r: Math.sqrt(b.area / Math.PI), area: b.area, elong: b.elongation, edge: touches };
      tr.last = ob; tr.lostFor = 0;
      return touches ? null : ob;
    }

    return { pick: pick, find: find, grab: grab, canvas: full, state: tr, size: () => ({ W: video.videoWidth, H: video.videoHeight }) };
  }

  HG.mark = { create, screenToVideo, videoToScreen, setView, coverMap };
})(window.HG = window.HG || {});
