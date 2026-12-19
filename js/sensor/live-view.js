/* =====================================================================
   sensor/live-view.js — カメラ映像の上に、いまの加速度の矢印を重ねる（accel-ar.html）

   overlay.js（センサーの確認・持って動かすの画面）と同じ「向きだけの AR」：
   three.js のカメラを端末の向き（α β γ）で回し、矢印の根元は「いつも画面の 50 cm 先」。
   矢印の向きは部屋の座標なので、スマホを回しても部屋に対して向きが保たれる。
   位置は追わない（iPhone の Safari に WebXR が無い：sensor-test.html の 5）。

   出すもの：
     加速度 a（橙）、見かけの重力 g − a（青、任意）、
     先端の跡（直近の a の先端をつないだ線。等速円運動なら円になる＝ホドグラフ）、
     水平の輪（部屋の水平面の手がかり）。
   ===================================================================== */
(function (HG) {
  'use strict';

  const AHEAD = 0.5;           // 矢印の根元：画面の 50 cm 先
  const MAXLEN = 0.24;         // 矢印の長さの上限（m）。50 cm 先で縦持ちの画面の半分弱
  const TRAIL_MAX = 240;

  let renderer = null, scene, camera, arA, arG, ring, line, lineGeo, raf = 0, getState = null;
  const tmpV = () => new THREE.Vector3();

  function makeArrow(color) {
    const mat = new THREE.MeshStandardMaterial({ color: color, roughness: 0.45 });
    const g = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 14), mat);
    const head = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 18), mat);
    g.add(shaft, head);
    g.userData = { shaft: shaft, head: head };
    g.visible = false;
    return g;
  }

  function build() {
    scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 0.85));
    const dl = new THREE.DirectionalLight(0xffffff, 1.2); dl.position.set(1, 2, 1); scene.add(dl);
    arA = makeArrow(0xff7a00);
    arG = makeArrow(0x2f7bff);
    scene.add(arA, arG);
    ring = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.0012, 8, 64),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 }));
    ring.rotation.x = Math.PI / 2;
    scene.add(ring);
    lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL_MAX * 3), 3));
    line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: 0xffd400, transparent: true, opacity: 0.9 }));
    line.frustumCulled = false;
    scene.add(line);
    camera = new THREE.PerspectiveCamera(60, 1, 0.01, 20);
  }

  /** 矢印 g を、origin から v（m/s²）の向きに、長さ len（m）で */
  function setArrow(g, origin, v, len) {
    const u = g.userData;
    g.position.copy(origin);
    const r = 0.0035, headL = Math.min(len * 0.35, 0.022), shaftL = Math.max(1e-4, len - headL);
    u.shaft.scale.set(r, shaftL, r); u.shaft.position.y = shaftL / 2;
    u.head.scale.set(r * 2.6, Math.max(1e-4, headL), r * 2.6); u.head.position.y = shaftL + headL / 2;
    g.visible = len > 2e-3;
    const L = Math.hypot(v.x, v.y, v.z);
    if (L > 1e-9) g.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(v.x / L, v.y / L, v.z / L));
  }

  function fit() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.fov = w < h ? 60 : 40;       // 背面カメラの画角に近い値（overlay.js と同じ）
    camera.updateProjectionMatrix();
  }

  let last = null;     // 直前に描いたもの（テストと「止める」の確認用）
  function draw(s) {
    HG.overlay.cameraQuaternion(s.orient.alpha || 0, s.orient.beta || 0, s.orient.gamma || 0, s.screen || 0, camera.quaternion);
    camera.updateMatrixWorld();
    const origin = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion).multiplyScalar(AHEAD);
    ring.position.copy(origin);
    const L = HG.live;
    let info = { cutA: false, cutG: false };
    if (s.a) {
      const al = L.arrowLen(Math.hypot(s.a.x, s.a.y, s.a.z), s.scale, MAXLEN);
      setArrow(arA, origin, s.a, al.len); info.cutA = al.cut;
    } else arA.visible = false;
    if (s.g) {
      const gl = L.arrowLen(Math.hypot(s.g.x, s.g.y, s.g.z), s.scale, MAXLEN);
      setArrow(arG, origin, s.g, gl.len); info.cutG = gl.cut;
    } else arG.visible = false;
    /* 先端の跡：根元（いまの位置）から、それぞれの a の先端へ */
    const tr = s.trail || [];
    const pos = lineGeo.attributes.position.array;
    const n = Math.min(tr.length, TRAIL_MAX), off = tr.length - n;
    for (let i = 0; i < n; i++) {
      const p = tr[off + i];
      const m = Math.hypot(p.x, p.y, p.z), len = L.arrowLen(m, s.scale, MAXLEN).len, k = m > 1e-9 ? len / m : 0;
      pos[i * 3] = origin.x + p.x * k; pos[i * 3 + 1] = origin.y + p.y * k; pos[i * 3 + 2] = origin.z + p.z * k;
    }
    lineGeo.setDrawRange(0, n);
    lineGeo.attributes.position.needsUpdate = true;
    line.visible = n > 1;
    renderer.render(scene, camera);
    last = { origin: origin.clone(), a: s.a, g: s.g, info: info };
    return info;
  }

  /** 世界の向き v が、画面の上でどちらを向いて見えるか（右＝+x、上＝+y、長さ1）。テスト用 */
  function screenDir(v) {
    if (!last || !v) return null;
    const L = Math.hypot(v.x, v.y, v.z);
    const p0 = last.origin.clone().project(camera);
    const p1 = last.origin.clone().add(new THREE.Vector3(v.x / L, v.y / L, v.z / L).multiplyScalar(0.03)).project(camera);
    const dx = (p1.x - p0.x) * camera.aspect, dy = p1.y - p0.y, d = Math.hypot(dx, dy);
    return d > 1e-9 ? { x: dx / d, y: dy / d } : null;
  }

  function loop() {
    raf = requestAnimationFrame(loop);
    const s = getState();
    if (s && s.orient) draw(s);
  }

  /** 開く。state() は毎フレーム {orient, screen, a, g, trail, scale} を返す（a・g は three の世界、m/s²） */
  function open(canvas, state) {
    getState = state;
    if (!renderer) {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
      renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
      renderer.setClearColor(0x000000, 0);
      build();
      addEventListener('resize', () => { if (raf) fit(); });
    }
    fit();
    cancelAnimationFrame(raf);
    loop();
  }
  function close() { cancelAnimationFrame(raf); raf = 0; }

  HG.liveView = { open, close, screenDir, last: () => last, AHEAD, MAXLEN };
})(window.HG = window.HG || {});
