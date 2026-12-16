import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";

const $ = (s) => document.querySelector(s);
const D = await (await fetch("data/twin.json")).json();
const FR = D.frames, N = FR.length, FPS = D.summary.fps;
const C = { amber: "#ffc21a", cyan: "#64d2ff", coral: "#ff6b5b", green: "#32d74b", red: "#ff453a", ink: "#eceae4" };

/* ------------------------------------------------------------------ camera model (OpenCV, k1 k2) */
const cam = D.camera, [fx, , cx] = cam.K[0], [, fy, cy] = cam.K[1];
const R = rodrigues(cam.rvec), T = cam.tvec;
function rodrigues(r) {
  const th = Math.hypot(...r); if (th < 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const [x, y, z] = r.map((v) => v / th), c = Math.cos(th), s = Math.sin(th), t = 1 - c;
  return [[c + x * x * t, x * y * t - z * s, x * z * t + y * s], [y * x * t + z * s, c + y * y * t, y * z * t - x * s], [z * x * t - y * s, z * y * t + x * s, c + z * z * t]];
}
function project(p, k1 = cam.dist[0], k2 = cam.dist[1]) {
  const X = R[0][0] * p[0] + R[0][1] * p[1] + R[0][2] * p[2] + T[0];
  const Y = R[1][0] * p[0] + R[1][1] * p[1] + R[1][2] * p[2] + T[1];
  const Z = R[2][0] * p[0] + R[2][1] * p[1] + R[2][2] * p[2] + T[2];
  if (Z <= 0.05) return null;
  const x = X / Z, y = Y / Z, r2 = x * x + y * y, f = 1 + k1 * r2 + k2 * r2 * r2;
  return [fx * x * f + cx, fy * y * f + cy];
}
const rotz = (a, p) => [Math.cos(a) * p[0] - Math.sin(a) * p[1], Math.sin(a) * p[0] + Math.cos(a) * p[1], p[2]];
const FORK = new Set(["fork_tip_L", "fork_tip_R", "fork_root_L", "fork_root_R"]);
function modelWorld(kind, s) {           // fitted rigid model -> world points
  const M = D.models[kind], out = {};
  for (const [n, q] of Object.entries(M)) {
    const p = [...q];
    if (kind === "F") { if (FORK.has(n)) p[2] += s[3]; } else p[2] += s[3];
    const w = rotz(s[2], p); out[n] = [w[0] + s[0], w[1] + s[1], w[2]];
  }
  return out;
}
const EDGES = {
  F: [["roof_FL", "roof_FR"], ["roof_FR", "roof_RR"], ["roof_RR", "roof_RL"], ["roof_RL", "roof_FL"],
      ["wheel_FL", "wheel_FR"], ["wheel_FR", "wheel_RR"], ["wheel_RR", "wheel_RL"], ["wheel_RL", "wheel_FL"],
      ["roof_FL", "wheel_FL"], ["roof_FR", "wheel_FR"], ["roof_RL", "wheel_RL"], ["roof_RR", "wheel_RR"],
      ["mast_top_L", "fork_root_L"], ["mast_top_R", "fork_root_R"], ["mast_top_L", "mast_top_R"],
      ["fork_root_L", "fork_tip_L"], ["fork_root_R", "fork_tip_R"], ["cw_rear_top", "roof_RL"], ["cw_rear_top", "roof_RR"]],
  P: [["top_FL", "top_FR"], ["top_FR", "top_RR"], ["top_RR", "top_RL"], ["top_RL", "top_FL"], ["base_FL", "base_FR"],
      ["base_FR", "base_RR"], ["top_FL", "base_FL"], ["top_FR", "base_FR"], ["top_RR", "base_RR"]],
};

/* ------------------------------------------------------------------ derived per-frame series */
const dist = [0], steer = [0], wkHead = [0], wkPhase = [0];
for (let i = 1; i < N; i++) {
  const a = FR[i - 1], b = FR[i];
  dist.push(dist[i - 1] + b.speed / FPS);
  const w = (((b.fk[2] - a.fk[2] + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
  const v = b.speed; let st = Math.abs(v) < 0.05 ? 0 : -Math.atan((1.65 * w * FPS) / v);
  st = Math.max(-1.1, Math.min(1.1, st)); steer.push(steer[i - 1] + (st - steer[i - 1]) * 0.3);
  const dx = b.wk[0] - a.wk[0], dy = b.wk[1] - a.wk[1], d = Math.hypot(dx, dy);
  const hd = d > 0.012 ? Math.atan2(dy, dx) : wkHead[i - 1];
  const dh = ((hd - wkHead[i - 1] + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
  wkHead.push(wkHead[i - 1] + dh * 0.15); wkPhase.push(wkPhase[i - 1] + (d > 0.012 ? d : 0));
}

/* ------------------------------------------------------------------ clock: video-driven, or internal */
const video = $("#video"); // play from memory: instant, frame-accurate seeking on any host
fetch("media/cctv.mp4").then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => { video.src = URL.createObjectURL(b); }).catch(() => {}); let useVideo = false, playing = false, rate = 1, tInternal = 0, lastNow = performance.now();
function videoReady() {
  if (useVideo) return; video.currentTime = Math.min(tInternal, video.duration || 0); video.playbackRate = rate; useVideo = true;
  $("#nofeed")?.remove(); if (playing) video.play().catch(() => {});
}
if (video.readyState >= 2) videoReady(); else video.addEventListener("loadeddata", videoReady, { once: true });
video.loop = false;
video.addEventListener("error", () => { useVideo = false; }, { once: true });
const time = () => (useVideo ? video.currentTime : tInternal);
const frameIdx = () => Math.max(0, Math.min(N - 1, Math.floor(time() * FPS)));
function setPlaying(p) {
  playing = p; $("#play").textContent = p ? "❚❚" : "▶";
  if (useVideo) { p ? video.play() : video.pause(); }
}
function seek(t) { t = Math.max(0, Math.min((N - 1) / FPS, t)); if (useVideo) video.currentTime = t; tInternal = t; }
$("#play").onclick = () => setPlaying(!playing);
document.querySelectorAll(".rates button").forEach((b) => (b.onclick = () => {
  document.querySelectorAll(".rates button").forEach((x) => x.classList.remove("on")); b.classList.add("on");
  rate = +b.dataset.r; video.playbackRate = rate;
}));
video.addEventListener("ended", () => { seek(0); video.play(); });
addEventListener("keydown", (e) => {
  if (e.code === "Space" && e.target === document.body) { e.preventDefault(); setPlaying(!playing); }
  if (e.code === "ArrowRight") seek(time() + 1 / FPS); if (e.code === "ArrowLeft") seek(time() - 1 / FPS);
});
$("#srcLabel").textContent = "detector: " + D.summary.source;

/* ------------------------------------------------------------------ 3D twin */
const twinCanvas = $("#twin"), stage = $("#twinStage");
const renderer = new THREE.WebGLRenderer({ canvas: twinCanvas, antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.85;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(); scene.background = new THREE.Color("#0b0c0f");
scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.55;
const B2T = (x, y, z = 0) => new THREE.Vector3(x, z, -y);        // Blender Z-up -> three Y-up
const view = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 200);
view.position.copy(B2T(-5.0, -10.5, 9.5));
const controls = new OrbitControls(view, twinCanvas); controls.target.copy(B2T(0.5, 2.5, 0.5));
controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.49; controls.minDistance = 3; controls.maxDistance = 40;
const label = new CSS2DRenderer(); label.domElement.style.cssText = "position:absolute;inset:0;pointer-events:none";
stage.appendChild(label.domElement);

scene.add(new THREE.HemisphereLight("#dfe6ff", "#3a3733", 0.6));
const sun = new THREE.DirectionalLight("#fff3e0", 1.3); sun.position.copy(B2T(-4, -6, 12)); sun.target.position.copy(B2T(0, 1, 0));
sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02;
Object.assign(sun.shadow.camera, { left: -13, right: 13, top: 12, bottom: -12, near: 1, far: 40 });
scene.add(sun, sun.target);
const doorLight = new THREE.SpotLight("#fff4e2", 60, 18, 0.7, 0.6); doorLight.position.copy(B2T(-5.5, 8.5, 3)); doorLight.target.position.copy(B2T(-5.5, 2, 0));
scene.add(doorLight, doorLight.target);

// procedural textures, world-scale UVs from the exporter (1 unit = 1 m)
function canvasTex(size, draw, repeatM, srgb = true) {
  const c = document.createElement("canvas"); c.width = c.height = size; const g = c.getContext("2d"); draw(g, size);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / repeatM, 1 / repeatM);
  t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
}
const rnd = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();
const TEX = {
  Concrete: canvasTex(1024, (g, n) => {
    g.fillStyle = "#e6e6e6"; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 260; i++) { const x = rnd() * n, y = rnd() * n, r = 30 + rnd() * 180, a = rnd() * 0.07;
      const gr = g.createRadialGradient(x, y, 0, x, y, r); const v = rnd() > 0.5 ? 255 : 120;
      gr.addColorStop(0, `rgba(${v},${v},${v},${a})`); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(x - r, y - r, 2 * r, 2 * r); }
    for (let i = 0; i < 26000; i++) { const v = 150 + rnd() * 105; g.fillStyle = `rgba(${v},${v},${v},.35)`; g.fillRect(rnd() * n, rnd() * n, 1.4, 1.4); }
    for (let i = 0; i < 14; i++) { g.strokeStyle = "rgba(60,60,60,.06)"; g.lineWidth = 18 + rnd() * 20; g.beginPath(); const y = rnd() * n;
      g.moveTo(0, y); g.bezierCurveTo(n * .3, y + rnd() * 200 - 100, n * .7, y + rnd() * 200 - 100, n, y + rnd() * 80 - 40); g.stroke(); }
    g.fillStyle = "rgba(70,70,70,.55)"; g.fillRect(0, 0, n, 2); g.fillRect(0, 0, 2, n);
  }, 6),
  Hazard: canvasTex(256, (g, n) => { g.fillStyle = "#e9a300"; g.fillRect(0, 0, n, n); g.fillStyle = "#121212";
    for (let i = -2; i < 4; i++) { g.beginPath(); g.moveTo(i * n / 2, 0); g.lineTo(i * n / 2 + n / 4, 0); g.lineTo(i * n / 2 + n / 4 + n, n); g.lineTo(i * n / 2 + n, n); g.fill(); } }, 0.5),
  Wood: canvasTex(512, (g, n) => { g.fillStyle = "#f2e2c8"; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 160; i++) { g.strokeStyle = `rgba(120,80,40,${0.05 + rnd() * 0.12})`; g.lineWidth = 1 + rnd() * 3; const y = rnd() * n;
      g.beginPath(); g.moveTo(0, y); for (let x = 0; x <= n; x += 32) g.lineTo(x, y + Math.sin(x * 0.02 + i) * 3); g.stroke(); } }, 0.8),
  Ribs: canvasTex(256, (g, n) => { for (let y = 0; y < n; y++) { const v = 205 + 50 * Math.sin((y / n) * Math.PI * 2 * 4); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(0, y, n, 1); } }, 1.0),
  RibsV: canvasTex(256, (g, n) => { for (let x = 0; x < n; x++) { const v = 200 + 55 * Math.sign(Math.sin((x / n) * Math.PI * 2 * 3)); g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, 0, 1, n); } }, 1.0),
  Diamond: canvasTex(256, (g, n) => { g.fillStyle = "#d4d4d4"; g.fillRect(0, 0, n, n); g.strokeStyle = "#fff"; g.lineWidth = 5;
    for (let y = 0; y < n; y += 32) for (let x = (y / 32) % 2 ? 16 : 0; x < n; x += 32) { g.beginPath(); g.moveTo(x, y + 6); g.lineTo(x + 12, y - 6); g.stroke(); } }, 0.25),
  Card: canvasTex(256, (g, n) => { g.fillStyle = "#f0f0f0"; g.fillRect(0, 0, n, n);
    for (let i = 0; i < 6000; i++) { const v = 200 + rnd() * 55; g.fillStyle = `rgba(${v},${v},${v},.5)`; g.fillRect(rnd() * n, rnd() * n, 2, 2); } }, 0.5),
};
const MATMAP = { Concrete: ["Concrete", false], Hazard: ["Hazard", true], Wood: ["Wood", false], ContainerFloor: ["Wood", false],
  RollerDoor: ["Ribs", false], ContainerWall: ["RibsV", false], DiamondPlate: ["Diamond", false], Cardboard: ["Card", false], Carton2: ["Card", false] };
function dress(root) {
  root.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    const m = o.material; const key = MATMAP[m.name];
    if (key) { m.map = TEX[key[0]]; if (key[1]) m.color.set("#ffffff"); m.needsUpdate = true; }
    if (m.name === "StretchWrap") { m.transparent = true; m.opacity = 0.16; m.depthWrite = false; m.roughness = 0.08; o.castShadow = false; }
    if (m.name === "Concrete") { m.color.multiplyScalar(0.85); m.roughness = 0.5; m.metalness = 0.0; o.castShadow = false; }
    if (/Daylight|SkyGlow|YardSunlit|LED|Lens|Beacon|TailLamp/.test(m.name)) o.castShadow = false;
  });
}

const loader = new GLTFLoader();
const load = (u) => new Promise((ok) => loader.load(u, (g) => ok(g.scene), undefined, () => ok(null)));
const [dock, fork, pallet, worker] = await Promise.all(["dock", "forklift", "pallet", "worker"].map((n) => load(`models/${n}.json`)));
function placeholder(w, d, h, color) { const g = new THREE.Group(); const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color }));
  m.position.y = h / 2; m.castShadow = true; g.add(m); return g; }
const DOCK = dock || (() => { const g = new THREE.Group(); const f = new THREE.Mesh(new THREE.PlaneGeometry(20, 17), new THREE.MeshStandardMaterial({ color: "#6a6c70" }));
  f.rotation.x = -Math.PI / 2; f.position.z = 1; f.receiveShadow = true; g.add(f); return g; })();
const FORK3 = fork || placeholder(2.8, 1.15, 2.2, "#e8a400");
const PAL3 = pallet || placeholder(1.2, 1.0, 1.15, "#b98a55");
const WK3 = worker || placeholder(0.4, 0.3, 1.8, "#ff6b1a");
// cutaway: drop roof, roof steel, side walls and light fittings so the floor reads from any angle
const CUT = /^(Ceiling|Joist_|Purlin_|Wall_Left|Wall_Right|HighBay|CCTV_|DaySky|Daylight_)/;
const cut = []; DOCK.traverse((o) => { if (CUT.test(o.name)) cut.push(o); }); cut.forEach((o) => o.removeFromParent());
[DOCK, FORK3, PAL3, WK3].forEach((o) => { dress(o); scene.add(o); });
$("#loading").remove();
const node = (root, n) => root.getObjectByName(n) || root.getObjectByName(n.replace("-", ""));
const FN = { mast: node(FORK3, "FL_Mast"), car: node(FORK3, "FL_Carriage"), head: node(FORK3, "FL_DriverHead"),
  tf: [node(FORK3, "FL_TyreF_-1"), node(FORK3, "FL_TyreF_1")], tr: [node(FORK3, "FL_TyreR_-1"), node(FORK3, "FL_TyreR_1")],
  st: [node(FORK3, "FL_Steer_-1"), node(FORK3, "FL_Steer_1")], beacon: [] };
FORK3.traverse((o) => { if (o.isMesh && o.material.name === "Beacon") FN.beacon.push(o.material); });
const WN = { hips: [node(WK3, "WK_Hip_-1"), node(WK3, "WK_Hip_1")], sh: [node(WK3, "WK_Shoulder_-1"), node(WK3, "WK_Shoulder_1")], torso: node(WK3, "WK_Torso") };
const pads = [1, 2, 3].map((i) => node(DOCK, `Pad_${i}`)).map((p) => { if (p && p.material) { p.material = p.material.clone(); } return p; });

// trail + near-miss ring + labels
const trailGeo = new THREE.BufferGeometry(); const trailPos = new Float32Array(N * 3);
FR.forEach((f, i) => { const v = B2T(f.fk[0], f.fk[1], 0.02); trailPos.set([v.x, v.y, v.z], i * 3); });
trailGeo.setAttribute("position", new THREE.BufferAttribute(trailPos, 3));
const trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: C.amber, transparent: true, opacity: 0.75 })); scene.add(trail);
const ring = new THREE.Mesh(new THREE.RingGeometry(1.85, 2.0, 64), new THREE.MeshBasicMaterial({ color: C.red, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
ring.rotation.x = -Math.PI / 2; scene.add(ring);
function tag(text, cls) { const d = document.createElement("div"); d.className = "tag3d " + cls; d.textContent = text; const o = new CSS2DObject(d); scene.add(o); return o; }
const tagF = tag("FL-07", "f"), tagW = tag("Person", "w");
const st = document.createElement("style"); st.textContent = `.tag3d{font:600 10.5px "JetBrains Mono";padding:3px 7px;border-radius:6px;background:#0b0c0fe0;border:1px solid #ffc21a66;color:#ffc21a;white-space:nowrap;transform:translateY(-14px)}
.tag3d.w{border-color:#ff6b5b66;color:#ff6b5b}.tag3d.alert{background:#ff453a;color:#111;border-color:#ff453a}`; document.head.appendChild(st);

// CCTV-pose camera (for the "CCTV pose" view and the ghost overlay)
function cctvCamera(c) {
  const Rt = [[R[0][0], R[1][0], R[2][0]], [R[0][1], R[1][1], R[2][1]], [R[0][2], R[1][2], R[2][2]]];
  const Cw = [-(Rt[0][0] * T[0] + Rt[0][1] * T[1] + Rt[0][2] * T[2]), -(Rt[1][0] * T[0] + Rt[1][1] * T[1] + Rt[1][2] * T[2]), -(Rt[2][0] * T[0] + Rt[2][1] * T[1] + Rt[2][2] * T[2])];
  const b = (v) => new THREE.Vector3(v[0], v[2], -v[1]);
  const X = b(R[0]), Y = b(R[1]).negate(), Z = b(R[2]).negate();
  c.position.copy(b(Cw)); c.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z)); c.updateMatrixWorld();
}
const IDEAL = 1.25;                         // render wider, then apply the real lens distortion in a shader
const cctv = new THREE.PerspectiveCamera((2 * Math.atan(cy / (fy / IDEAL)) * 180) / Math.PI, cam.w / cam.h, 0.1, 200);
cctvCamera(cctv);
const ghostCanvas = $("#ghost");
const ghostR = new THREE.WebGLRenderer({ canvas: ghostCanvas, antialias: true, preserveDrawingBuffer: true });
ghostR.toneMapping = THREE.ACESFilmicToneMapping; ghostR.shadowMap.enabled = true;
ghostR.setSize(cam.w, cam.h, false);
const rt = new THREE.WebGLRenderTarget(cam.w, cam.h, { samples: 4, colorSpace: THREE.SRGBColorSpace });
const lensMat = new THREE.ShaderMaterial({
  uniforms: { tex: { value: rt.texture }, k: { value: new THREE.Vector4(fx, fy, cx, cy) }, d: { value: new THREE.Vector2(cam.dist[0], cam.dist[1]) },
    s: { value: IDEAL }, wh: { value: new THREE.Vector2(cam.w, cam.h) } },
  vertexShader: "varying vec2 vUv; void main(){vUv=uv; gl_Position=vec4(position.xy,0.,1.);}",
  fragmentShader: `uniform sampler2D tex; uniform vec4 k; uniform vec2 d; uniform float s; uniform vec2 wh; varying vec2 vUv;
    void main(){ vec2 px = vec2(vUv.x, 1.0 - vUv.y) * wh; vec2 xd = (px - k.zw) / k.xy; vec2 xu = xd;
      for (int i = 0; i < 8; i++) { float r2 = dot(xu, xu); xu = xd / (1.0 + d.x * r2 + d.y * r2 * r2); }
      vec2 pi = xu * k.xy / s + k.zw; vec2 uv = vec2(pi.x / wh.x, 1.0 - pi.y / wh.y);
      gl_FragColor = (uv.x < 0. || uv.y < 0. || uv.x > 1. || uv.y > 1.) ? vec4(0.,0.,0.,1.) : texture2D(tex, uv); }`,
});
const lensScene = new THREE.Scene(); const lensCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
lensScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), lensMat));
function renderGhost() {
  ghostR.setRenderTarget(rt); ghostR.render(scene, cctv); ghostR.setRenderTarget(null); ghostR.render(lensScene, lensCam);
}

// post: gentle bloom for LEDs, daylight, beacon
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, view));
const bloom = new UnrealBloomPass(new THREE.Vector2(512, 288), 0.25, 0.4, 0.97); composer.addPass(bloom);
composer.addPass(new OutputPass());
function resize() {
  const r = stage.getBoundingClientRect(); renderer.setSize(r.width, r.height, false); composer.setSize(r.width, r.height);
  label.setSize(r.width, r.height); view.aspect = r.width / r.height; view.updateProjectionMatrix();
  const c = $("#camStage").getBoundingClientRect(); const ov = $("#overlay"); ov.width = c.width * devicePixelRatio; ov.height = c.height * devicePixelRatio;
  drawChart();
}
addEventListener("resize", resize);

// view presets
let viewMode = "orbit";
function setView(m) {
  viewMode = m; ["#viewOrbit", "#viewTop", "#viewCctv"].forEach((s) => $(s).classList.remove("on"));
  $({ orbit: "#viewOrbit", top: "#viewTop", cctv: "#viewCctv" }[m]).classList.add("on");
  controls.enabled = m !== "cctv";
  view.up.set(0, 1, 0);
  if (m === "orbit") { view.position.copy(B2T(-5.0, -10.5, 9.5)); controls.target.copy(B2T(1.0, 2.6, 0.3)); view.fov = 40; }
  if (m === "top") { view.up.set(0, 0, -1); view.position.copy(B2T(0, 0.6, 21)); controls.target.copy(B2T(0, 0.6, 0)); view.fov = 50; }
  if (m === "cctv") { view.position.copy(cctv.position); view.quaternion.copy(cctv.quaternion); view.fov = cctv.fov; }
  view.updateProjectionMatrix(); controls.update();
}
$("#viewOrbit").onclick = () => setView("orbit"); $("#viewTop").onclick = () => setView("top"); $("#viewCctv").onclick = () => setView("cctv");
setView("orbit");

function poseTwin(i) {
  const f = FR[i];
  FORK3.position.copy(B2T(f.fk[0], f.fk[1], 0)); FORK3.rotation.set(0, f.fk[2], 0);
  const lift = f.fk[3] - D.models.lift0;
  if (FN.car) FN.car.position.y = -0.24 + lift;
  if (FN.mast) FN.mast.rotation.z = THREE.MathUtils.degToRad(lift > 0.1 ? 4 : 0);
  FN.tf.forEach((t) => t && (t.rotation.z = -dist[i] / 0.33)); FN.tr.forEach((t) => t && (t.rotation.z = -dist[i] / 0.27));
  FN.st.forEach((t) => t && (t.rotation.y = steer[i]));
  if (FN.head) FN.head.rotation.y = f.speed < -0.2 ? -1.1 : 0;
  FN.beacon.forEach((m) => (m.emissiveIntensity = Math.floor(i / 10) % 2 ? 0.3 : 30));
  PAL3.position.copy(B2T(f.pl[0], f.pl[1], f.pl[3])); PAL3.rotation.set(0, f.pl[2], 0);
  WK3.position.copy(B2T(f.wk[0], f.wk[1], 0)); WK3.rotation.set(0, wkHead[i], 0);
  const ph = (wkPhase[i] / 0.75) * Math.PI, moving = i > 0 && wkPhase[i] - wkPhase[i - 1] > 0.012 ? 1 : 0;
  WN.hips.forEach((h, k) => h && (h.rotation.z = -0.42 * Math.sin(ph + (k ? 0 : Math.PI)) * moving));
  WN.sh.forEach((h, k) => h && (h.rotation.z = 0.35 * Math.sin(ph + (k ? 0 : Math.PI)) * moving));
  trailGeo.setDrawRange(0, i + 1);
  const alert = f.gap < 2 && Math.abs(f.speed) > 0.3;
  ring.position.copy(B2T(f.wk[0], f.wk[1], 0.02)); ring.material.opacity += ((alert ? 0.75 : 0) - ring.material.opacity) * 0.25;
  tagF.position.copy(B2T(f.fk[0], f.fk[1], 2.6)); tagF.element.textContent = `FL-07 · ${Math.abs(f.speed).toFixed(1)} m/s`;
  tagW.position.copy(B2T(f.wk[0], f.wk[1], 2.1)); tagW.element.classList.toggle("alert", alert);
  tagW.element.textContent = alert ? `Near-miss · ${f.gap} m` : "Person";
  pads.forEach((p, k) => { if (!p || !p.material) return; const busy = f.pad_pl === k + 1 || f.pad_fk === k + 1;
    p.material.emissive = new THREE.Color(busy ? "#1e7a55" : "#000"); p.material.emissiveIntensity = busy ? 0.6 : 0; });
}

/* ------------------------------------------------------------------ CCTV overlay */
const ov = $("#overlay"), og = ov.getContext("2d");
let U = 1;   // overlay units: keeps labels a constant on-screen size
const BAYS = [-5.5, 0, 5.5].map((x, k) => ({ id: k + 1, at: project([x, 7.0, 4.35]) }));
function drawOverlay(i) {
  const f = FR[i], sx = ov.width / cam.w, sy = ov.height / cam.h; U = devicePixelRatio / sx;
  og.setTransform(1, 0, 0, 1, 0, 0); og.clearRect(0, 0, ov.width, ov.height); og.setTransform(sx, 0, 0, sy, 0, 0);
  og.lineJoin = "round"; og.lineCap = "round";
  if ($("#tgBays").checked) for (const b of BAYS) {
    if (!b.at) continue; const meta = D.bays[b.id - 1];
    const busy = f.pad_pl === b.id ? "Pallet staged" : f.pad_fk === b.id ? "Forklift in bay" : meta.trailer;
    box(b.at[0] - [96, 20, 46][b.id - 1] * U, b.at[1] - 40 * U, `BAY ${b.id}`, meta.door, busy, f.pad_pl === b.id || f.pad_fk === b.id);
  }
  if ($("#tgFit").checked) {
    wire(modelWorld("F", f.fk), EDGES.F, "rgba(255,194,26,.9)", 1.6 * U); wire(modelWorld("P", f.pl), EDGES.P, "rgba(100,210,255,.9)", 1.4 * U);
  }
  if ($("#tgKp").checked) for (const [n, p] of Object.entries(f.kp)) {
    og.fillStyle = n[0] === "F" ? C.amber : C.cyan; og.strokeStyle = "#000"; og.lineWidth = 1 * U;
    og.beginPath(); og.arc(p[0], p[1], 2.8 * U, 0, 7); og.fill(); og.stroke();
  }
  // person box from the floor point
  const base = [f.wk[0], f.wk[1], 0], top = [f.wk[0], f.wk[1], 1.85]; const a = project(base), b = project(top);
  if (a && b) { const h = a[1] - b[1], w = h * 0.38, alert = f.gap < 2 && Math.abs(f.speed) > 0.3;
    og.strokeStyle = alert ? C.red : C.coral; og.lineWidth = (alert ? 2 : 1.2) * U; og.setLineDash(alert ? [] : [4 * U, 3 * U]);
    og.strokeRect(a[0] - w / 2, b[1], w, h); og.setLineDash([]);
    if (alert) chipAt(a[0] - w / 2, b[1] - 24 * U, `NEAR-MISS ${f.gap} m`, C.red, "#111"); }
  const roof = project([f.fk[0], f.fk[1], 2.75]);
  if (roof) chipAt(roof[0] - 44 * U, roof[1] - 14 * U, `FL-07  ${Math.abs(f.speed).toFixed(1)} m/s`, "#0b0c0fd0", C.amber);
}
function wire(P, E, col, w) {
  og.strokeStyle = col; og.lineWidth = w; og.beginPath();
  for (const [a, b] of E) { const pa = project(P[a]), pb = project(P[b]); if (!pa || !pb) continue; og.moveTo(...pa); og.lineTo(...pb); }
  og.stroke();
}
function chipAt(x, y, t, bg, fg) { og.font = `600 ${10.5 * U}px JetBrains Mono`; const w = og.measureText(t).width + 12 * U;
  og.fillStyle = bg; rr(x, y, w, 19 * U, 5 * U); og.fill(); og.fillStyle = fg; og.fillText(t, x + 6 * U, y + 13.5 * U); }
function box(x, y, t1, t2, t3, hot) {
  og.fillStyle = hot ? "rgba(255,194,26,.95)" : "rgba(10,11,14,.82)"; rr(x, y, 92 * U, 34 * U, 5 * U); og.fill();
  og.strokeStyle = hot ? C.amber : "rgba(255,255,255,.18)"; og.lineWidth = U; og.stroke();
  og.fillStyle = hot ? "#111" : "#fff"; og.font = `600 ${9.5 * U}px JetBrains Mono`; og.fillText(`${t1} · ${t2}`, x + 7 * U, y + 14 * U);
  og.font = `${8.5 * U}px JetBrains Mono`; og.fillStyle = hot ? "#111" : "#bfc2c8"; og.fillText(t3, x + 7 * U, y + 27 * U);
}
function rr(x, y, w, h, r) { og.beginPath(); og.roundRect(x, y, w, h, r); }

/* ------------------------------------------------------------------ timeline chart */
const ch = $("#chart"), cg = ch.getContext("2d");
function drawChart(i = frameIdx()) {
  const r = ch.getBoundingClientRect(); ch.width = r.width * devicePixelRatio; ch.height = r.height * devicePixelRatio;
  const W = ch.width, H = ch.height, p = 10 * devicePixelRatio; cg.clearRect(0, 0, W, H);
  const xAt = (k) => p + (k / (N - 1)) * (W - 2 * p);
  const half = H / 2;
  cg.strokeStyle = "#23262c"; cg.lineWidth = 1; for (const y of [half, H - 1]) { cg.beginPath(); cg.moveTo(p, y); cg.lineTo(W - p, y); cg.stroke(); }
  for (let s = 0; s <= N / FPS; s += 5) { const x = xAt(s * FPS); cg.fillStyle = "#5f636b"; cg.font = `${10 * devicePixelRatio}px JetBrains Mono`; cg.fillText(`${s}s`, x + 3, H - 4); cg.fillRect(x, 0, 1, H); }
  const line = (get, y0, sc, col, w) => { cg.strokeStyle = col; cg.lineWidth = w * devicePixelRatio; cg.beginPath();
    FR.forEach((f, k) => { const y = y0 - get(f) * sc; k ? cg.lineTo(xAt(k), y) : cg.moveTo(xAt(k), y); }); cg.stroke(); };
  line((f) => Math.abs(f.speed), half - 6, (half - 16) / 2.2, C.amber, 1.4);
  line((f) => f.jit_raw, half + half / 2, half / 2 / 4, "rgba(255,69,58,.8)", 1);
  line((f) => f.jit_f, half + half / 2, half / 2 / 4, C.green, 1.4);
  for (const e of D.events) { const x = xAt(e.t * FPS); cg.fillStyle = e.type === "near" ? C.red : e.type === "pick" || e.type === "drop" ? C.cyan : "#5f636b";
    cg.beginPath(); cg.arc(x, 7 * devicePixelRatio, 3 * devicePixelRatio, 0, 7); cg.fill(); }
  const x = xAt(i); cg.fillStyle = "rgba(255,194,26,.12)"; cg.fillRect(p, 0, x - p, H);
  cg.fillStyle = C.ink; cg.fillRect(x - 1, 0, 2 * devicePixelRatio, H);
}
const seekFromChart = (e) => { const r = ch.getBoundingClientRect(); seek(((e.clientX - r.left - 10) / (r.width - 20)) * (N - 1) / FPS); };
let dragging = false; ch.onpointerdown = (e) => { dragging = true; seekFromChart(e); }; addEventListener("pointerup", () => (dragging = false));
ch.onpointermove = (e) => dragging && seekFromChart(e);

/* ------------------------------------------------------------------ rail */
const S = D.summary;
$("#kpis").innerHTML = [
  [S.distance_m, "m", "Distance driven"], [S.busy_pct, "%", "Forklift busy"], [S.max_speed, "m/s", "Peak speed"],
  [S.near_misses, "", "Near-misses", S.near_misses > 0]]
  .map(([v, u, l, w], k) => `<div class="kpi ${w ? "warn" : ""}" style="animation-delay:${0.1 + k * 0.06}s"><b>${v}<small>${u}</small></b><span>${l}</span></div>`).join("");
$("#events").innerHTML = D.events.map((e) => `<li class="${e.type}" data-t="${e.t}"><time>${fmt(e.t)}</time><i></i><span>${e.msg}</span></li>`).join("");
$("#events").onclick = (e) => { const li = e.target.closest("li"); if (li) seek(+li.dataset.t); };
$("#acc").innerHTML = [["Forklift position", `${S.fk_pos_err_cm} cm`], ["Forklift heading", `${S.fk_yaw_err_deg}°`], ["Pallet position", `${S.pl_pos_err_cm} cm`],
  ["Camera located within", `${D.calib.cam_pos_err_cm} cm`], ["Heading jitter cut", `${Math.round(100 * (1 - S.jitter_f_deg / S.jitter_raw_deg))}%`]]
  .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("") + `<p class="src">Mean error over ${S.frames} frames · ${S.source}</p>`;
function fmt(t) { const m = Math.floor(t / 60), s = t - m * 60; return `${String(m).padStart(2, "0")}:${s.toFixed(1).padStart(4, "0")}`; }
function updateRail(i) {
  const f = FR[i], t = i / FPS; $("#clock").textContent = fmt(t);
  $("#bays").innerHTML = D.bays.map((b) => { const busy = f.pad_pl === b.id || f.pad_fk === b.id;
    return `<li><span class="no">${b.id}</span><span><span class="t">${b.door} · ${b.trailer}</span><br><span class="s">${busy ? (f.pad_fk === b.id ? "forklift working" : "pallet staged") : "floor clear"}</span></span>
      <span class="pill ${busy ? "busy" : b.trailer === "Container" ? "cont" : ""}">${busy ? "ACTIVE" : b.trailer === "Container" ? "LOADING" : "IDLE"}</span></li>`; }).join("");
  document.querySelectorAll("#events li").forEach((li) => { const et = +li.dataset.t; li.classList.toggle("past", et <= t); li.classList.toggle("now", et <= t && t - et < 1.2); });
}

/* ------------------------------------------------------------------ ghost toggle */
$("#ghostAmt").oninput = (e) => { ghostCanvas.style.opacity = e.target.value / 100; };

/* ------------------------------------------------------------------ main loop */
let lastI = -1, lastRail = -1;
function frameImage() { if (useVideo && video.readyState >= 2) return video; renderGhost(); return ghostCanvas; }
function tick(now) {
  const dt = (now - lastNow) / 1000; lastNow = now;
  if (playing && !useVideo) { tInternal += dt * rate; if (tInternal > (N - 1) / FPS) tInternal = 0; }
  const i = frameIdx();
  if (i !== lastI) { poseTwin(i); drawOverlay(i); drawChart(i); lastI = i; }
  if (i !== lastRail && (i % 3 === 0 || !playing)) { updateRail(i); lastRail = i; }
  if (viewMode !== "cctv") controls.update();
  composer.render(); label.render(scene, view);
  if (+$("#ghostAmt").value > 0 || !useVideo) renderGhost();
  requestAnimationFrame(tick);
}
resize(); poseTwin(0); updateRail(0); requestAnimationFrame(tick);
setPlaying(true);

/* ------------------------------------------------------------------ How it works */
const STEPS = [
  { t: "Lens correction", b: "CCTV lenses bend straight lines. A one-time checkerboard calibration recovers the lens model — radial terms k1, k2 — so every pixel can be traced back to a straight ray.",
    note: "Drag k1 until the overlay hugs the door frames and lane lines." },
  { t: "Floor homography", b: "Twelve painted pad corners are clicked once, pairing image pixels with floor coordinates in metres. That pins down where the camera hangs and maps any floor pixel to the dock plan.",
    note: () => `${D.calib.landmarks.length} / ${D.calib.landmarks.length} matches · RMS ${D.calib.landmark_rms_px} px · camera located within ${D.calib.cam_pos_err_cm} cm` },
  { t: "3D pose estimation", b: "A keypoint model finds 15 forklift and 7 pallet points per frame. Rigid 3D models are fitted to them by minimising reprojection error: roof corners constrain yaw, fork tips reveal lift height.",
    note: () => `Live fit residual ${FR[frameIdx()].rms ?? "–"} px · ${FR[frameIdx()].n} keypoints this frame` },
  { t: "Motion filtering", b: "Per-frame fits jitter. An α-β filter predicts each pose from the last velocity and blends in the new measurement, giving smooth motion and honest speed.",
    note: () => `α = 0.32, β = 0.05 · heading jitter ${S.jitter_raw_deg}° → ${S.jitter_f_deg}° per frame` },
];
let step = 0, k1user = -0.02, stepRAF = 0;
$("#stepsNav").innerHTML = STEPS.map((s, k) => `<button data-k="${k}">${String(k + 1).padStart(2, "0")} ${s.t}</button>`).join("");
$("#stepsNav").onclick = (e) => { const b = e.target.closest("button"); if (b) showStep(+b.dataset.k); };
function showStep(k) {
  step = k; document.querySelectorAll("#stepsNav button").forEach((b, j) => b.classList.toggle("on", j === k));
  const s = STEPS[k]; $("#stepNo").textContent = `${String(k + 1).padStart(2, "0")} / 04`; $("#stepTitle").textContent = s.t; $("#stepBody").textContent = s.b;
  $("#stepCtl").innerHTML = k === 0 ? `<div class="big" id="k1v">k1 ${k1user.toFixed(4)}</div><label>RADIAL COEFFICIENT<input type="range" id="k1" min="-0.2" max="0.05" step="0.001" value="${k1user}"></label>` : "";
  if (k === 0) $("#k1").oninput = (e) => { k1user = +e.target.value; $("#k1v").textContent = `k1 ${k1user.toFixed(4)}`; $("#k1v").style.color = Math.abs(k1user - cam.dist[0]) < 0.006 ? C.green : C.amber; };
}
const sc = $("#stepCanvas"), sg = sc.getContext("2d");
function drawStep() {
  const img = frameImage(); sg.drawImage(img, 0, 0, 1280, 720); sg.fillStyle = "rgba(0,0,0,.25)"; sg.fillRect(0, 0, 1280, 720);
  const s = STEPS[step]; $("#stepNote").textContent = typeof s.note === "function" ? s.note() : s.note;
  const i = frameIdx(), f = FR[i];
  if (step === 0) {           // straight 3D edges drawn through the user's lens guess
    const k2 = cam.dist[1] * (k1user / cam.dist[0]);
    const lines = [];
    for (const d of [-5.5, 0, 5.5]) for (const sx of [-1, 1]) lines.push([[d + sx * 1.68, 6.87, 0], [d + sx * 1.68, 6.87, 3.6]]);
    lines.push([[-9.6, 2.0, 0.003], [9.6, 2.0, 0.003]], [[-9.6, 1.75, 0.003], [9.6, 1.75, 0.003]], [[-10, 7, 7.3], [10, 7, 7.3]], [[-10, 7, 0], [10, 7, 0]]);
    sg.strokeStyle = Math.abs(k1user - cam.dist[0]) < 0.006 ? C.green : C.amber; sg.lineWidth = 2;
    for (const [a, b] of lines) { sg.beginPath(); let first = true;
      for (let t = 0; t <= 1.0001; t += 0.02) { const p = project([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t], k1user, k2);
        if (!p) continue; first ? sg.moveTo(...p) : sg.lineTo(...p); first = false; } sg.stroke(); }
  }
  if (step === 1) {
    D.calib.landmarks.forEach((l, k) => { const [x, y] = l.px; sg.fillStyle = C.amber; sg.beginPath(); sg.arc(x, y, 11, 0, 7); sg.fill();
      sg.fillStyle = "#111"; sg.font = "600 12px JetBrains Mono"; sg.textAlign = "center"; sg.fillText(k + 1, x, y + 4); sg.textAlign = "left"; });
    // inset: floor plan with the same numbered points
    const X0 = 880, Y0 = 400, Wp = 380, Hp = 300; sg.fillStyle = "rgba(10,11,14,.92)"; sg.fillRect(X0, Y0, Wp, Hp); sg.strokeStyle = "#30343b"; sg.strokeRect(X0, Y0, Wp, Hp);
    const m = (x, y) => [X0 + 20 + ((x + 10) / 20) * (Wp - 40), Y0 + 26 + ((7.5 - y) / 10) * (Hp - 50)];
    sg.fillStyle = "#5f636b"; sg.font = "11px JetBrains Mono"; sg.fillText("3D MODEL · FLOOR PLAN (m)", X0 + 12, Y0 + 16);
    for (const d of [-5.5, 0, 5.5]) { const a = m(d - 1.6, 4.9), b = m(d + 1.6, 2.3); sg.fillStyle = "#1e5b43"; sg.fillRect(a[0], a[1], b[0] - a[0], b[1] - a[1]); }
    sg.strokeStyle = "#eceae4"; sg.beginPath(); sg.moveTo(...m(-10, 7)); sg.lineTo(...m(10, 7)); sg.stroke();
    D.calib.landmarks.forEach((l, k) => { const [x, y] = m(...l.floor); sg.fillStyle = C.amber; sg.beginPath(); sg.arc(x, y, 8, 0, 7); sg.fill();
      sg.fillStyle = "#111"; sg.font = "600 10px JetBrains Mono"; sg.textAlign = "center"; sg.fillText(k + 1, x, y + 3.5); sg.textAlign = "left"; });
    const fk = m(f.fk[0], f.fk[1]); sg.fillStyle = C.amber; sg.fillRect(fk[0] - 4, fk[1] - 4, 8, 8);
  }
  if (step === 2) {
    const sx = 1; og.save();
    const P = modelWorld("F", f.fk), Q = modelWorld("P", f.pl);
    const w = (PP, E, col) => { sg.strokeStyle = col; sg.lineWidth = 2.4; sg.beginPath(); for (const [a, b] of E) { const pa = project(PP[a]), pb = project(PP[b]); if (pa && pb) { sg.moveTo(...pa); sg.lineTo(...pb); } } sg.stroke(); };
    w(P, EDGES.F, C.amber); w(Q, EDGES.P, C.cyan);
    for (const [n, p] of Object.entries(f.kp)) { const mp = project((n[0] === "F" ? P : Q)[n.slice(2)]);
      if (mp) { sg.strokeStyle = "rgba(255,255,255,.7)"; sg.lineWidth = 1; sg.beginPath(); sg.moveTo(...p); sg.lineTo(...mp); sg.stroke(); }
      sg.fillStyle = n[0] === "F" ? C.amber : C.cyan; sg.beginPath(); sg.arc(p[0], p[1], 4.5, 0, 7); sg.fill(); }
    og.restore();
  }
  if (step === 3) {
    sg.fillStyle = "rgba(8,9,11,.88)"; sg.fillRect(0, 0, 1280, 720);
    const plot = (y0, key, col, title) => { sg.fillStyle = "#9a9da4"; sg.font = "600 18px JetBrains Mono"; sg.fillText(title, 40, y0 - 120);
      sg.strokeStyle = "#23262c"; sg.beginPath(); sg.moveTo(40, y0); sg.lineTo(1240, y0); sg.stroke();
      sg.strokeStyle = col; sg.lineWidth = 2; sg.beginPath(); FR.forEach((fr, k) => { const x = 40 + (k / (N - 1)) * 1200, y = y0 - fr[key] * 40; k ? sg.lineTo(x, y) : sg.moveTo(x, y); }); sg.stroke();
      const x = 40 + (i / (N - 1)) * 1200; sg.fillStyle = "#eceae4"; sg.fillRect(x, y0 - 110, 2, 220); };
    plot(230, "jit_raw", C.red, "BEFORE · yaw change per frame (°)"); plot(560, "jit_f", C.green, "AFTER · α-β filter");
  }
  stepRAF = requestAnimationFrame(drawStep);
}

/* ------------------------------------------------------------------ OpenUSD sheet */
$("#usdTree").innerHTML = `<span class="c">#usda 1.0  ·  metersPerUnit = 1  ·  upAxis = "Z"  ·  timeCodesPerSecond = ${FPS}</span>
<span class="k">def</span> Xform <span class="t">"World"</span>
├─ <span class="k">def</span> Xform <span class="t">"Dock"</span>                <span class="c"># static: slab, walls, 3 bays, racking (payload)</span>
│   ├─ Bay_01   <span class="c">custom string twin:door = "Open"   twin:trailer = "None"</span>
│   ├─ Bay_02   <span class="c">custom string twin:trailer = "Container"</span>
│   └─ Bay_03   <span class="c">custom string twin:trailer = "Container"</span>
├─ <span class="k">def</span> Xform <span class="t">"Forklift_FL07"</span>       <span class="c"># xformOp:translate / rotateZ  .timeSamples  (${N} frames)</span>
│   ├─ Mast / Carriage           <span class="c"># xformOp:translate:lift .timeSamples</span>
│   └─ twin:speed, twin:state    <span class="c"># custom attrs, time-sampled</span>
├─ <span class="k">def</span> Xform <span class="t">"Pallet_0001"</span>         <span class="c"># pose .timeSamples · twin:location</span>
├─ <span class="k">def</span> Xform <span class="t">"Person_01"</span>           <span class="c"># floor position .timeSamples</span>
├─ <span class="k">def</span> Camera <span class="t">"CCTV_Dock02"</span>         <span class="c"># calibrated intrinsics + pose, k1/k2 as custom attrs</span>
└─ <span class="k">def</span> Scope <span class="t">"Events"</span>               <span class="c"># ${D.events.length} events: pick, drop, near-miss…</span>`;
fetch("usd/dock_twin.usda", { method: "HEAD" }).then((r) => { if (!r.ok) throw 0; }).catch(() => { $("#usdDl").textContent = "USD export coming with the next build"; $("#usdDl").removeAttribute("href"); });

/* ------------------------------------------------------------------ tabs */
function openSheet(id) {
  document.querySelectorAll(".sheet").forEach((s) => (s.hidden = s.id !== id)); cancelAnimationFrame(stepRAF);
  if (id === "how") { showStep(step); drawStep(); }
  document.querySelectorAll(".tab").forEach((t) => t.classList.toggle("on", t.dataset.view === (id || "live")));
}
document.querySelectorAll(".tab").forEach((t) => (t.onclick = () => openSheet(t.dataset.view === "live" ? null : t.dataset.view)));
document.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => openSheet(null)));
addEventListener("keydown", (e) => e.key === "Escape" && openSheet(null));
