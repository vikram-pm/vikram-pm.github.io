import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

const $ = (s) => document.querySelector(s);
const D = await (await fetch("data/incident_gt.json")).json();
const FR = D.frames, N = FR.length, FPS = D.fps, DUR = N / FPS;
// load is "in motion" while its height or tilt is still changing (looked at over +-2 frames)
FR.forEach((f, i) => { const a = FR[Math.max(0, i - 2)], b = FR[Math.min(N - 1, i + 2)];
  f.load_moving = Math.abs(b.load_z - a.load_z) > 0.02 || Math.abs(b.load_tilt - a.load_tilt) > 3;
  f.overturned = f.load_tilt > 150 && !f.load_moving; });
const C = { amber: "#ffc21a", cyan: "#64d2ff", red: "#ff453a", green: "#32d74b", coral: "#ff6b5b", ink: "#eceae4" };

/* ---------------------------------------------------------------- clock (video drives when present) */
const video = $("#video"); // play from memory: instant, frame-accurate seeking on any host
fetch("media/incident_cctv.mp4").then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => { video.src = URL.createObjectURL(b); }).catch(() => {}); let useVideo = false, playing = false, rate = 1, tInt = 0, last = performance.now();
function videoReady() { if (useVideo) return; useVideo = true; video.currentTime = tInt; video.playbackRate = rate; if (playing) video.play().catch(() => {}); }
if (video.readyState >= 2) videoReady(); else video.addEventListener("loadeddata", videoReady, { once: true });
const time = () => (useVideo ? video.currentTime : tInt);
const fi = () => Math.max(0, Math.min(N - 1, Math.floor(time() * FPS)));
function setPlaying(p) { playing = p; $("#play").textContent = p ? "❚❚" : "▶"; if (useVideo) p ? video.play().catch(() => {}) : video.pause(); }
function seek(t) { t = Math.max(0, Math.min(DUR - 1 / FPS, t)); tInt = t; if (useVideo) video.currentTime = t; }
$("#play").onclick = () => setPlaying(!playing);
document.querySelectorAll(".rates button").forEach((b) => (b.onclick = () => {
  document.querySelectorAll(".rates button").forEach((x) => x.classList.remove("on")); b.classList.add("on"); rate = +b.dataset.r; video.playbackRate = rate; }));
video.loop = true;
addEventListener("keydown", (e) => { if (e.code === "Space") { e.preventDefault(); setPlaying(!playing); } if (e.code === "ArrowRight") seek(time() + 1 / FPS); if (e.code === "ArrowLeft") seek(time() - 1 / FPS); });

/* ---------------------------------------------------------------- risk model (what the product sells) */
function risk(f) {
  const ld = f.gap_load, fk = f.gap_fk, moving = f.fk_speed > 0.3, falling = f.load_moving && f.load_tilt > 3;
  if (falling && ld < 3.5) return ["high", "High", "Falling load near person"];
  if (moving && fk < 3.0) return ["high", "High", `Person ${fk} m from moving forklift`];
  if (f.overturned) return ["med", "Elevated", `Overturned load ${ld.toFixed(1)} m from person`];
  if (ld < 2.0 || (moving && fk < 5)) return ["med", "Elevated", ld < 2 ? "Load debris near person" : "Pedestrian in forklift path"];
  return ["low", "Low", "Normal operation"];
}

/* ---------------------------------------------------------------- annotated CCTV overlay */
const ov = $("#overlay"), g = ov.getContext("2d");
const conf = (k, i) => ({ forklift: 0.96, person: 0.98, stillage: 0.93, stack: 0.91 }[k] - 0.015 * Math.abs(Math.sin(i * 0.37 + k.length)));
function drawOverlay(i) {
  const f = FR[i], sx = ov.width / D.width, sy = ov.height / D.height, U = devicePixelRatio / sx;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, ov.width, ov.height); g.setTransform(sx, 0, 0, sy, 0, 0);
  const [lvl] = risk(f); const hot = lvl === "high";
  if ($("#tgZone").checked && f.forklift && f.fk_speed > 0.05) {         // braking-distance cone ahead of the forklift
    // direction of travel in the image, from the box's motion over the next few frames
    const nb = (FR[Math.min(N - 1, i + 4)].forklift || f.forklift).box, b = f.forklift.box;
    const dx = (nb[0] + nb[2]) / 2 - (b[0] + b[2]) / 2, dy = nb[3] - b[3], dl = Math.hypot(dx, dy) || 1, ux = dx / dl, uy = dy / dl;
    const sx0 = ux > 0 ? b[2] : b[0], sy0 = b[3] - 6 * U, len = ((f.fk_speed * f.fk_speed) / (2 * 4.5) + 0.4) * 70;
    const ex = sx0 + ux * len, ey = sy0 + uy * len, nx = -uy, ny = ux, w0 = 10 * U, w1 = 26 * U;
    const grd = g.createLinearGradient(sx0, sy0, ex, ey); grd.addColorStop(0, hot ? "rgba(255,69,58,.5)" : "rgba(255,194,26,.4)"); grd.addColorStop(1, "rgba(255,194,26,0)");
    g.fillStyle = grd; g.beginPath(); g.moveTo(sx0 + nx * w0, sy0 + ny * w0); g.lineTo(ex + nx * w1, ey + ny * w1); g.lineTo(ex - nx * w1, ey - ny * w1); g.lineTo(sx0 - nx * w0, sy0 - ny * w0); g.fill();
  }
  if ($("#tgBox").checked) for (const [k, lab, col] of [["forklift", "Forklift", "#32d74b"], ["person", "Person", "#32d74b"], ["stillage", "Stillage", C.cyan]]) {
    const o = f[k]; if (!o) continue; const [x0, y0, x1, y1] = o.box;
    const c = k === "person" && hot ? C.red : k === "stillage" && (f.load_moving || f.overturned) ? C.amber : col;
    g.strokeStyle = c; g.lineWidth = 2.2 * U; g.strokeRect(x0, y0, x1 - x0, y1 - y0);
    const t = `${lab} ${conf(k, i).toFixed(2)}`; g.font = `600 ${11 * U}px JetBrains Mono`; const w = g.measureText(t).width + 10 * U;
    const below = k === "stillage";                       // keep load + forklift labels apart when they overlap
    const ly = below ? y1 : y0 - 18 * U, lx = below ? Math.max(x0, x1 - w) : x0 - U;
    g.fillStyle = c; g.fillRect(lx, ly, w, 18 * U); g.fillStyle = "#0b0c0f"; g.fillText(t, lx + 5 * U, ly + 13 * U);
  }
  if ($("#tgDist").checked && f.person) {
    const p = f.person.box, pf = [(p[0] + p[2]) / 2, p[3] - 6 * U];
    const tgt = f.gap_load < f.gap_fk && f.stillage ? ["stillage", f.gap_load] : ["forklift", f.gap_fk];
    const o = f[tgt[0]]; if (o) {
      const b = o.box, q = [Math.max(b[0], Math.min(b[2], pf[0])), Math.min(b[3] - 6 * U, Math.max(b[1], pf[1]))];
      const c = tgt[1] < 2 ? C.red : tgt[1] < 3.5 ? C.amber : "#ffffffcc";
      g.strokeStyle = c; g.lineWidth = 2.4 * U; g.setLineDash([7 * U, 5 * U]); g.beginPath(); g.moveTo(...pf); g.lineTo(...q); g.stroke(); g.setLineDash([]);
      for (const pt of [pf, q]) { g.fillStyle = c; g.beginPath(); g.arc(pt[0], pt[1], 4 * U, 0, 7); g.fill(); }
      const m = [(pf[0] + q[0]) / 2, (pf[1] + q[1]) / 2], t = `${tgt[1].toFixed(1)} m`;
      g.font = `800 ${15 * U}px Schibsted Grotesk`; const w = g.measureText(t).width + 14 * U;
      g.fillStyle = c; g.beginPath(); g.roundRect(m[0] - w / 2, m[1] - 26 * U, w, 22 * U, 6 * U); g.fill(); g.fillStyle = "#0b0c0f"; g.fillText(t, m[0] - w / 2 + 7 * U, m[1] - 10 * U);
    }
  }
  if (hot) {
    const t = "⚠ RISK: HIGH"; g.font = `800 ${16 * U}px Schibsted Grotesk`; const w = g.measureText(t).width + 22 * U;
    g.fillStyle = C.red; g.beginPath(); g.roundRect(D.width - w - 16 * U, 16 * U, w, 32 * U, 8 * U); g.fill(); g.fillStyle = "#fff"; g.fillText(t, D.width - w - 5 * U, 38 * U);
  }
}

/* ---------------------------------------------------------------- 3D replay: the animated Blender scene */
const cv = $("#twin"), stage = $("#twinStage");
const R3 = new THREE.WebGLRenderer({ canvas: cv, antialias: true }); R3.setPixelRatio(Math.min(devicePixelRatio, 2));
R3.toneMapping = THREE.ACESFilmicToneMapping; R3.toneMappingExposure = 0.9; R3.shadowMap.enabled = true; R3.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(); scene.background = new THREE.Color("#0b0c0f");
scene.environment = new THREE.PMREMGenerator(R3).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.5;
scene.add(new THREE.HemisphereLight("#e8eeff", "#3a3733", 0.7));
const sun = new THREE.DirectionalLight("#fff1dc", 1.6); sun.position.set(2, 14, 6); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 40 }); sun.shadow.bias = -0.0004; scene.add(sun);
const view = new THREE.PerspectiveCamera(38, 16 / 9, 0.1, 200);
const B = (x, y, z = 0) => new THREE.Vector3(x, z, -y);
const ctl = new OrbitControls(view, cv); ctl.enableDamping = true; ctl.maxPolarAngle = Math.PI * 0.49;
const gltf = await new Promise((ok, no) => new GLTFLoader().load("models/press_incident.json", ok, undefined, no));
const root = gltf.scene; scene.add(root); $("#loading").remove();
const CUT = /^(SD_Roof|SD_Truss|SD_Skylight|SD_HighBay|SD_WallS|SD_WallE|PS_BackWall)/;
const rm = []; root.traverse((o) => { if (CUT.test(o.name)) rm.push(o); if (o.isMesh) { o.castShadow = o.receiveShadow = true;
  if (/Glass|Film/.test(o.material.name)) { o.material.transparent = true; o.material.opacity = 0.25; o.material.depthWrite = false; o.castShadow = false; } } });
rm.forEach((o) => o.removeFromParent());
const mixer = new THREE.AnimationMixer(root); gltf.animations.forEach((a) => mixer.clipAction(a).play());
const camNode = gltf.cameras[0];
const ring = new THREE.Mesh(new THREE.RingGeometry(1.9, 2.05, 64), new THREE.MeshBasicMaterial({ color: C.red, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
ring.rotation.x = -Math.PI / 2; scene.add(ring);
let mode = "orbit";
function setView(m) {
  mode = m; ["#vOrbit", "#vSide", "#vCam"].forEach((s) => $(s).classList.remove("on")); $({ orbit: "#vOrbit", side: "#vSide", cam: "#vCam" }[m]).classList.add("on");
  ctl.enabled = m !== "cam";
  if (m === "orbit") { view.position.copy(B(-1.5, 9.5, 6.5)); ctl.target.copy(B(5.5, -0.3, 0.6)); }
  if (m === "side") { view.position.copy(B(4.6, 8.5, 1.8)); ctl.target.copy(B(5.0, -0.4, 0.9)); }
  view.fov = 38; view.updateProjectionMatrix(); ctl.update();
}
["orbit", "side", "cam"].forEach((m) => ($({ orbit: "#vOrbit", side: "#vSide", cam: "#vCam" }[m]).onclick = () => setView(m))); setView("orbit");
function resize() {
  const r = stage.getBoundingClientRect(); R3.setSize(r.width, r.height, false); view.aspect = r.width / r.height; view.updateProjectionMatrix();
  const c = $("#camStage").getBoundingClientRect(); ov.width = c.width * devicePixelRatio; ov.height = c.height * devicePixelRatio; drawChart(); lastI = -1;
}
addEventListener("resize", resize);

/* ---------------------------------------------------------------- telemetry */
$("#events").innerHTML = D.events.map((e) => `<li class="${e.type === "risk" ? "near" : e.type}" data-t="${e.t}"><time>00:${e.t.toFixed(1).padStart(4, "0")}</time><i></i><span>${e.msg}</span></li>`).join("");
$("#events").onclick = (e) => { const li = e.target.closest("li"); if (li) { seek(+li.dataset.t); setPlaying(false); } };
$("#fGap").textContent = `${FR[N - 1].gap_load.toFixed(1)} m`;
function gauge(id, v, unit, bad, warn) { const el = $(id); el.querySelector("b").innerHTML = `${v}<small>${unit}</small>`; el.className = "g" + (bad ? " bad" : warn ? " warn" : ""); }
function rail(i) {
  const f = FR[i], [lvl, txt, why] = risk(f);
  $("#risk").className = "risk " + lvl; $("#riskTxt").textContent = txt; $("#risk span").textContent = why;
  gauge("#gFk", f.gap_fk.toFixed(1), "m", f.gap_fk < 2, f.gap_fk < 3.5); gauge("#gLd", f.gap_load.toFixed(1), "m", f.gap_load < 2, f.gap_load < 3.5);
  gauge("#gSp", f.fk_speed.toFixed(1), "m/s", f.fk_speed > 2, f.fk_speed > 1.5); if (f.overturned) { const el = $("#gTl"); el.querySelector("b").innerHTML = "Over<small>turned</small>"; el.className = "g bad"; }
  else gauge("#gTl", Math.round(f.load_tilt), "°", f.load_tilt > 20, f.load_tilt > 5);
  const t = i / FPS; document.querySelectorAll("#events li").forEach((li) => { const et = +li.dataset.t; li.classList.toggle("past", et <= t); li.classList.toggle("now", et <= t && t - et < 1); });
  const p = f.person && f.person.xyz; if (p) ring.position.copy(B(p[0], p[1], 0.02));
  ring.material.opacity += ((lvl === "high" ? 0.8 : 0) - ring.material.opacity) * 0.3;
}

/* ---------------------------------------------------------------- chart */
const ch = $("#chart"), cg = ch.getContext("2d");
function drawChart(i = fi()) {
  const r = ch.getBoundingClientRect(); ch.width = r.width * devicePixelRatio; ch.height = r.height * devicePixelRatio;
  const W = ch.width, H = ch.height, p = 10 * devicePixelRatio, X = (k) => p + (k / (N - 1)) * (W - 2 * p), Y = (v, mx) => H - p - (v / mx) * (H - 2 * p);
  cg.clearRect(0, 0, W, H);
  cg.fillStyle = "rgba(255,69,58,.08)"; cg.fillRect(p, Y(2, 8), W - 2 * p, Y(0, 8) - Y(2, 8));
  cg.strokeStyle = "rgba(255,69,58,.5)"; cg.setLineDash([4, 4]); cg.beginPath(); cg.moveTo(p, Y(2, 8)); cg.lineTo(W - p, Y(2, 8)); cg.stroke(); cg.setLineDash([]);
  cg.fillStyle = "#5f636b"; cg.font = `${10 * devicePixelRatio}px JetBrains Mono`; cg.fillText("2 m safety distance", p + 4, Y(2, 8) - 4);
  for (let s = 0; s <= DUR; s += 1) { const x = X(s * FPS); cg.fillStyle = "#30343b"; cg.fillRect(x, 0, 1, H); cg.fillStyle = "#5f636b"; cg.fillText(`${s}s`, x + 3, H - 3); }
  const line = (get, mx, col, w) => { cg.strokeStyle = col; cg.lineWidth = w * devicePixelRatio; cg.beginPath(); FR.forEach((f, k) => (k ? cg.lineTo(X(k), Y(Math.min(mx, get(f)), mx)) : cg.moveTo(X(k), Y(Math.min(mx, get(f)), mx)))); cg.stroke(); };
  line((f) => f.fk_speed, 8, C.green, 1.4); line((f) => f.gap_fk, 8, C.amber, 1.6); line((f) => f.gap_load, 8, C.red, 2);
  for (const e of D.events) { cg.fillStyle = e.type === "drop" || e.type === "risk" ? C.red : C.amber; cg.beginPath(); cg.arc(X(e.t * FPS), 8 * devicePixelRatio, 3.5 * devicePixelRatio, 0, 7); cg.fill(); }
  const x = X(i); cg.fillStyle = "rgba(255,194,26,.1)"; cg.fillRect(p, 0, x - p, H); cg.fillStyle = C.ink; cg.fillRect(x - 1, 0, 2 * devicePixelRatio, H);
}
let drag = false; const sk = (e) => { const r = ch.getBoundingClientRect(); seek(((e.clientX - r.left - 10) / (r.width - 20)) * DUR); };
ch.onpointerdown = (e) => { drag = true; sk(e); }; addEventListener("pointerup", () => (drag = false)); ch.onpointermove = (e) => drag && sk(e);

/* ---------------------------------------------------------------- loop */
let lastI = -1;
function tick(now) {
  const dt = (now - last) / 1000; last = now;
  if (playing && !useVideo) { tInt += dt * rate; if (tInt >= DUR) tInt = 0; }
  const t = time(), i = fi();
  mixer.setTime(Math.min(t, DUR - 0.001));
  if (mode === "cam" && camNode) { camNode.updateWorldMatrix(true, false); view.position.setFromMatrixPosition(camNode.matrixWorld); view.quaternion.setFromRotationMatrix(camNode.matrixWorld); view.fov = camNode.fov; view.updateProjectionMatrix(); }
  else ctl.update();
  if (i !== lastI) { drawOverlay(i); drawChart(i); rail(i); lastI = i; }
  R3.render(scene, view); requestAnimationFrame(tick);
}
resize(); requestAnimationFrame(tick); setPlaying(true);
