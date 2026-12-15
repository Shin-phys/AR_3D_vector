/* =====================================================================
   sensor/overlay.js — カメラ映像の上に、スマホ自身の加速度の矢印を重ねる（向きだけの AR）

   ★ 位置は追わない。★ ブラウザで端末の位置を追えるのは WebXR の AR だけで、
   iPhone の Safari には無い（sensor-test.html の 5 で確かめる）。ここでは向き（α β γ）だけで
   three.js のカメラを回し、矢印は「いつも画面の 50 cm 先」に置く。
   矢印の向きは部屋の座標（motion.js）で決めるので、スマホを回しても部屋に対して向きが保たれる。

   カメラの回し方は three.js の旧 DeviceOrientationControls と同じ
   （Euler(β, α, −γ, 'YXZ') → 背面カメラを向けるため x 軸まわりに −90° → 画面の回転）。
   この向きと motion.js の earthFromDevice → threeFromEarth が同じ回転であることは
   tools/test/unit.js で確かめている（背面カメラの向き＝端末の −z）。
   ===================================================================== */
(function (HG) {
  'use strict';

  const M = HG.motion;
  const SCALE = 0.015;         // 1 m/s² を 1.5 cm の矢印に（手で回す円運動は 5〜15 m/s²。画面の 50 cm 先で収まる長さ）
  const AHEAD = 0.5;           // 矢印の根元：画面の 50 cm 先

  let renderer = null, scene, camera, arrow, ring, raf = 0, getState = null;

  /** 端末の向き（度）と画面の回転（度）から、three.js のカメラの向き */
  function cameraQuaternion(alpha, beta, gamma, screenDeg, out) {
    const D = Math.PI / 180;
    const q = out || new THREE.Quaternion();
    const e = new THREE.Euler(beta * D, alpha * D, -gamma * D, 'YXZ');
    q.setFromEuler(e);
    q.multiply(new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5)));   // 背面カメラ：x 軸まわりに −90°
    q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -screenDeg * D));
    return q;
  }

  function build() {
    scene = new THREE.Scene();
    scene.add(new THREE.AmbientLight(0xffffff, 0.8));
    const dl = new THREE.DirectionalLight(0xffffff, 1.2); dl.position.set(1, 2, 1); scene.add(dl);
    /* 矢印：長さ 1 の軸（+y 向き）を、毎回のばして向ける */
    const mat = new THREE.MeshStandardMaterial({ color: 0xff7a00, roughness: 0.5 });
    arrow = new THREE.Group();
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12), mat);
    const head = new THREE.Mesh(new THREE.ConeGeometry(1, 1, 16), mat);
    arrow.add(shaft, head);
    arrow.userData = { shaft: shaft, head: head };
    scene.add(arrow);
    /* 水平の輪（部屋の水平面。向きの手がかり） */
    ring = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.0015, 8, 64),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.6 }));
    ring.rotation.x = Math.PI / 2;
    scene.add(ring);
    camera = new THREE.PerspectiveCamera(60, 1, 0.01, 20);
  }

  /** 矢印を v（three の世界、m/s²）に合わせる */
  function setArrow(origin, v) {
    const L = Math.hypot(v.x, v.y, v.z) * SCALE;
    arrow.position.copy(origin);
    const r = 0.003, headL = Math.min(L * 0.4, 0.02), shaftL = Math.max(1e-4, L - headL);
    const u = arrow.userData;
    u.shaft.scale.set(r, shaftL, r); u.shaft.position.y = shaftL / 2;
    u.head.scale.set(r * 2.6, Math.max(1e-4, headL), r * 2.6); u.head.position.y = shaftL + headL / 2;
    arrow.visible = L > 1e-3;
    if (L > 1e-6) arrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(v.x, v.y, v.z).normalize());
  }

  function fit() {
    const w = innerWidth, h = innerHeight;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    /* 背面カメラの画角はおよそ（長い辺で 65°）。映像は cover で切り取られるので、近い値で十分 */
    camera.fov = w < h ? 60 : 40;
    camera.updateProjectionMatrix();
  }

  function loop() {
    raf = requestAnimationFrame(loop);
    const s = getState();
    if (!s.orient) return;
    cameraQuaternion(s.orient.alpha || 0, s.orient.beta || 0, s.orient.gamma || 0, s.screen || 0, camera.quaternion);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    const origin = dir.multiplyScalar(AHEAD);
    ring.position.copy(origin);
    if (s.aRoom) setArrow(origin, s.aRoom); else arrow.visible = false;
    renderer.render(scene, camera);
  }

  /**
   * 開く。state() は毎フレーム {orient:{alpha,beta,gamma}, screen, aRoom:{x,y,z}（three の世界）} を返す
   */
  function open(canvas, state) {
    getState = state;
    if (!renderer) {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, alpha: true, antialias: true });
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

  HG.overlay = { open, close, cameraQuaternion, SCALE, AHEAD };
})(window.HG = window.HG || {});
