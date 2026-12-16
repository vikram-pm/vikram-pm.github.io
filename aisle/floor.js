import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import * as SkeletonUtils from "three/addons/utils/SkeletonUtils.js";

const $ = (s) => document.querySelector(s);
const SYS = { green: "#30d158", orange: "#ff9f0a", red: "#ff453a", blue: "#0a84ff", teal: "#64d2ff", yellow: "#ffd60a" };
const LIB = await (await fetch("data/library.json")).json();
let D = null, FR = [], FPS = 25, N = 0, cur = null, lastI = -1;
/* ---------------------------------------------------------------- safety model (sight lines + stopping) */
const EYE = 2.0, SEAT = -0.35, STK_NEAR = 0.84, STK_FAR = 2.04, STK_W = 1.0, LANE = 0.95, REACT = 0.75, DECEL = 1.5, HEAD = 1.7;
const OPT = { limit: null, stack: null, reverse: false };
function frameRisk(f, o = OPT) {
  const r = { hidden: [], critical: [], stop: 0, blind: null, moving: false };
  if (!f.fk) return r;
  const h = f.fk.h, dir = [Math.cos(h), Math.sin(h)], v0 = f.fk.v, v = o.limit ? Math.min(v0, o.limit) : v0;
  r.moving = v > 0.3; r.v = v;
  const load = f.ld ? (o.stack ? 0.2 + 0.66 * o.stack : f.ld.h) : 0;
  const base = f.ld ? [f.fk.p[0] - dir[0] * 1.44, f.fk.p[1] - dir[1] * 1.44] : f.fk.p;   // forklift origin
  const eye = [base[0] + dir[0] * SEAT, base[1] + dir[1] * SEAT];
  const reversing = o.reverse && load > EYE - 0.15;                                         // driver faces backwards, clear view
  // forward blind zone over the stack: hidden ground from the stack face out to `far`
  if (f.ld && !reversing) {
    const s = STK_NEAR - SEAT, half = Math.atan((STK_W / 2) / s);
    const far = load >= EYE ? 12 : Math.min(12, s * EYE / (EYE - load));
    r.blind = { eye, h, half, near: STK_FAR - SEAT, far, load };
  }
  r.stop = r.moving ? v * REACT + (v * v) / (2 * DECEL) : 0;
  const front = [base[0] + dir[0] * (f.ld ? STK_FAR : 1.9), base[1] + dir[1] * (f.ld ? STK_FAR : 1.9)];
  for (const p of f.ps) {
    const dx = p.p[0] - eye[0], dz = p.p[1] - eye[1], dist = Math.hypot(dx, dz);
    if (r.blind && r.moving && dist > r.blind.near) {
      const ang = Math.abs(Math.atan2(dir[0] * dz - dir[1] * dx, dir[0] * dx + dir[1] * dz));
      const lineAtStack = EYE + (HEAD - EYE) * (STK_NEAR - SEAT) / dist;                 // sight line to the head, at the stack
      if (ang < r.blind.half && lineAtStack < r.blind.load) r.hidden.push(p.id);
    }
    const ax = p.p[0] - front[0], az = p.p[1] - front[1], along = ax * dir[0] + az * dir[1], lat = Math.abs(ax * dir[1] - az * dir[0]);
    if (r.moving && along > -0.3 && along < r.stop + 0.5 && lat < LANE) r.critical.push(p.id);
  }
  return r;
}
function scoreClip(frames, fps, o) {
  let hidden = 0, critical = 0, hEv = 0, cEv = 0, ph = false, pc = false, stop = 0;
  for (const f of frames) { const r = frameRisk(f, o), h = r.hidden.length > 0, c = r.critical.length > 0; stop = Math.max(stop, r.stop);
    hidden += h; critical += c; if (h && !ph) hEv++; if (c && !pc) cEv++; ph = h; pc = c; }
  return { hidden: hidden / fps, critical: critical / fps, hEv, cEv, stop };
}
const ALL = {};
const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const gapCol = (g) => (g < 2 ? SYS.red : g < 3 ? SYS.orange : SYS.green);

/* ---------------------------------------------------------------- library */
$("#clips").innerHTML = LIB.map((m, i) => `<button class="clip" data-c="${esc(m.clip)}"><img src="media/${esc(m.clip)}.jpg" alt="">
  <span><b>Pass ${String(i + 1).padStart(2, "0")}</b><small>${m.dur.toFixed(0)} s · ${m.people} ${m.people === 1 ? "person" : "people"}</small></span>
  ${m.near ? `<span class="dot">${m.near}</span>` : ""}</button>`).join("");
$("#clips").onclick = (e) => { const b = e.target.closest(".clip"); if (b) open(b.dataset.c); };
Promise.all(LIB.map(async (m) => (ALL[m.clip] = await (await fetch(`data/${m.clip}.json`)).json()))).then(() => whatIf());

/* ---------------------------------------------------------------- video + clock */
const video = $("#video"); video.loop = true; let rate = 1;
async function open(clip) {
  if (clip === cur) return; cur = clip;
  document.querySelectorAll(".clip").forEach((b) => b.classList.toggle("on", b.dataset.c === clip));
  const i = LIB.findIndex((m) => m.clip === clip), m = LIB[i];
  $("#title").textContent = `Pass ${String(i + 1).padStart(2, "0")}`;
  $("#meta").textContent = `Cam 03 · Press aisle · ${m.dur.toFixed(1)} s · ${m.people} ${m.people === 1 ? "person" : "people"} detected`;
  D = await (await fetch(`data/${clip}.json`)).json(); FR = D.frames; FPS = D.meta.fps; N = FR.length;
  const blob = await (await fetch(`media/${clip}.mp4`)).blob();
  if (video.src.startsWith("blob:")) URL.revokeObjectURL(video.src);
  video.src = URL.createObjectURL(blob); video.playbackRate = rate; video.play().catch(() => {});
  strip(); events(); spark(); trailBuild(); fitView(); lanes(); lastI = -1;
}
const fi = () => Math.max(0, Math.min(N - 1, Math.floor(video.currentTime * FPS)));
$("#pp").onclick = () => (video.paused ? video.play() : video.pause());
video.addEventListener("play", () => ($("#ppi").innerHTML = '<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>'));
video.addEventListener("pause", () => ($("#ppi").innerHTML = '<path d="M7 4.5v15l13-7.5z"/>'));
$("#rate").onclick = () => { rate = rate === 1 ? 0.5 : rate === 0.5 ? 0.25 : 1; video.playbackRate = rate; $("#rate").textContent = rate === 1 ? "1×" : rate === 0.5 ? "½×" : "¼×"; };
const scrub = $("#scrub"); let drag = false;
const seekX = (e) => { const r = scrub.getBoundingClientRect(); video.currentTime = Math.max(0, Math.min(0.999, (e.clientX - r.left) / r.width)) * video.duration; };
scrub.onpointerdown = (e) => { drag = true; scrub.setPointerCapture(e.pointerId); seekX(e); };
scrub.onpointermove = (e) => drag && seekX(e); scrub.onpointerup = () => (drag = false);
addEventListener("keydown", (e) => {
  if (e.code === "Space") { e.preventDefault(); $("#pp").click(); }
  if (e.code === "ArrowRight") video.currentTime = Math.min(video.duration, video.currentTime + 1 / FPS);
  if (e.code === "ArrowLeft") video.currentTime = Math.max(0, video.currentTime - 1 / FPS);
  if (e.code === "ArrowDown" || e.code === "ArrowUp") { const i = LIB.findIndex((m) => m.clip === cur) + (e.code === "ArrowDown" ? 1 : -1); if (LIB[i]) open(LIB[i].clip); e.preventDefault(); }
});
let idleT; const hud = $("#hud"); $("#stage").onpointermove = () => { hud.classList.remove("idle"); clearTimeout(idleT); idleT = setTimeout(() => !video.paused && hud.classList.add("idle"), 2200); };

/* ---------------------------------------------------------------- overlays */
let mode = "all";
$("#seg").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; mode = b.dataset.o; document.querySelectorAll("#seg button").forEach((x) => x.classList.toggle("on", x === b)); lastI = -1; };
const ov = $("#ov"), g = ov.getContext("2d");
function pill(x, y, text, sub, col, U) {
  g.font = `600 ${12 * U}px -apple-system, BlinkMacSystemFont, sans-serif`; const w1 = g.measureText(text).width;
  g.font = `500 ${12 * U}px -apple-system, BlinkMacSystemFont, sans-serif`; const w2 = sub ? g.measureText(sub).width + 6 * U : 0;
  const w = 22 * U + w1 + w2, h = 22 * U; y = Math.max(4 * U, y);
  g.fillStyle = "rgba(20,20,22,.72)"; g.beginPath(); g.roundRect(x, y, w, h, h / 2); g.fill();
  g.strokeStyle = "rgba(255,255,255,.14)"; g.lineWidth = U * .75; g.stroke();
  g.fillStyle = col; g.beginPath(); g.arc(x + 11 * U, y + h / 2, 3.5 * U, 0, 7); g.fill();
  g.fillStyle = "#f5f5f7"; g.font = `600 ${12 * U}px -apple-system, BlinkMacSystemFont, sans-serif`; g.fillText(text, x + 19 * U, y + 15 * U);
  if (sub) { g.fillStyle = "rgba(235,235,245,.6)"; g.font = `500 ${12 * U}px -apple-system, BlinkMacSystemFont, sans-serif`; g.fillText(sub, x + 25 * U + w1, y + 15 * U); }
}
function box(b, col, U, dash) {
  const [x0, y0, x1, y1] = b; g.strokeStyle = col; g.lineWidth = 1.6 * U; g.setLineDash(dash ? [5 * U, 4 * U] : []);
  g.beginPath(); g.roundRect(x0, y0, x1 - x0, y1 - y0, 8 * U); g.stroke(); g.setLineDash([]);
  // corner ticks, a little brighter
  g.lineWidth = 2.6 * U; const k = Math.min(18 * U, (x1 - x0) / 4, (y1 - y0) / 4);
  for (const [x, y, dx, dy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]]) { g.beginPath(); g.moveTo(x, y + dy * k); g.lineTo(x, y); g.lineTo(x + dx * k, y); g.stroke(); }
}
function draw(i) {
  const W = ov.width, H = ov.height, sx = W / 1920, U = devicePixelRatio / sx;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, W, H); if (mode === "clean" || !FR[i]) return;
  g.setTransform(sx, 0, 0, H / 1080, 0, 0); g.lineCap = g.lineJoin = "round";
  const f = FR[i];
  // forklift path: last 3 s of ground points, fading
  if (f.fk) {
    const pts = []; for (let k = Math.max(0, i - 3 * FPS); k <= i; k++) if (FR[k].fk) pts.push([FR[k].ld ? (FR[k].ld.b[0] + FR[k].ld.b[2]) / 2 : FR[k].fk.f[0], FR[k].ld ? FR[k].ld.b[3] : FR[k].fk.f[1], k]);
    for (let k = 1; k < pts.length; k++) { const a = (pts[k][2] - (i - 3 * FPS)) / (3 * FPS);
      g.strokeStyle = `rgba(10,132,255,${0.85 * a})`; g.lineWidth = (2 + 4 * a) * U; g.beginPath(); g.moveTo(pts[k - 1][0], pts[k - 1][1]); g.lineTo(pts[k][0], pts[k][1]); g.stroke(); }
  }
  if (mode === "paths") return;
  if (f.fk) { box(f.fk.b, SYS.blue, U); pill(f.fk.b[0], f.fk.b[1] - 30 * U, "Forklift", `${f.fk.v.toFixed(1)} m/s`, SYS.blue, U); }
  if (f.ld) { box(f.ld.b, SYS.orange, U, true); pill(f.ld.b[0], f.ld.b[3] + 8 * U, "Load", `${f.ld.h.toFixed(1)} m`, SYS.orange, U); }
  for (const p of f.ps) {
    const col = p.g !== undefined ? gapCol(p.g) : SYS.green; box(p.b, col, U);
    pill(p.b[0], p.b[1] - 30 * U, `Person ${p.id}`, p.c.toFixed(2), col, U);
    if (f.fk && p.g !== undefined && p.g < 4) {     // proximity link
      const a = [(p.b[0] + p.b[2]) / 2, p.b[3]], fb = f.fk.b, q = [Math.max(fb[0], Math.min(fb[2], a[0])), Math.min(fb[3], Math.max(fb[1], a[1]))];
      g.strokeStyle = col; g.lineWidth = 1.6 * U; g.setLineDash([2 * U, 5 * U]); g.beginPath(); g.moveTo(...a); g.lineTo(...q); g.stroke(); g.setLineDash([]);
      const m = [(a[0] + q[0]) / 2, (a[1] + q[1]) / 2], t = `${p.g.toFixed(1)} m`;
      g.font = `700 ${14 * U}px ui-rounded, -apple-system, sans-serif`; const w = g.measureText(t).width + 18 * U;
      g.fillStyle = col; g.beginPath(); g.roundRect(m[0] - w / 2, m[1] - 13 * U, w, 26 * U, 13 * U); g.fill();
      g.fillStyle = p.g < 2 || p.g >= 3 ? "#fff" : "#1c1c1e"; g.fillText(t, m[0] - w / 2 + 9 * U, m[1] + 5 * U);
    }
  }
}

/* ---------------------------------------------------------------- ambient (Apple TV style) */
const amb = $("#ambient"), ag = amb.getContext("2d"); let ambT = 0;

/* ---------------------------------------------------------------- activity lanes */
function runs(test) {   // contiguous frame runs where test(f) is true -> [[start,end,maxValue]]
  const out = []; let s = -1;
  FR.forEach((f, k) => { const on = test(f); if (on && s < 0) s = k; if ((!on || k === N - 1) && s >= 0) { out.push([s, on ? k : k - 1]); s = -1; } });
  return out.filter(([a, b]) => b - a >= 3);
}
function lanes() {
  const minGap = (f) => { const g = f.ps.filter((p) => p.g !== undefined).map((p) => p.g); return g.length ? Math.min(...g) : 99; };
  const L = [["Forklift moving", runs((f) => f.fk && f.fk.v > 0.3), SYS.green],
    ["Person < 3 m", runs((f) => minGap(f) < 3 && minGap(f) >= 2), SYS.orange],
    ["Person < 2 m", runs((f) => minGap(f) < 2), SYS.red],
    ["Load over 1.9 m", runs((f) => f.ld && f.ld.h > 1.9 && f.fk && f.fk.v > 0.3), SYS.yellow],
    ["Hidden from driver", runs((f) => frameRisk(f).hidden.length > 0), "#bf5af2"],
    ["In stopping path", runs((f) => frameRisk(f).critical.length > 0), SYS.red]];
  const pct = (k) => `${(k / (N - 1)) * 100}%`;
  $("#lanes").innerHTML = `<h4>Activity<span>${D.meta.dur.toFixed(1)} s · ${N} frames analysed</span></h4>` +
    L.map(([name, rs, col]) => `<div class="lane"><span>${name}</span><div class="tr" data-lane>${rs.map(([a, b]) =>
      `<i class="cap" style="left:${pct(a)};width:calc(${pct(b)} - ${pct(a)});background:${col}"></i>`).join("")}</div></div>`).join("") +
    `<div class="axis"><span></span><div>${[0, 0.25, 0.5, 0.75, 1].map((r) => `<span>${(r * D.meta.dur).toFixed(1)}s</span>`).join("")}</div></div><i class="ph" id="ph"></i>`;
  $("#lanes").querySelectorAll("[data-lane]").forEach((tr) => (tr.onclick = (e) => { const r = tr.getBoundingClientRect(); video.currentTime = ((e.clientX - r.left) / r.width) * video.duration; }));
}
function lanePlayhead(i) {
  const ph = $("#ph"), tr = $("#lanes [data-lane]"); if (!ph || !tr) return;
  const box = $("#lanes").getBoundingClientRect(), r = tr.getBoundingClientRect();
  const last = [...$("#lanes").querySelectorAll("[data-lane]")].pop().getBoundingClientRect();
  ph.style.left = `${r.left - box.left + (i / (N - 1)) * r.width}px`; ph.style.top = `${r.top - box.top - 4}px`; ph.style.height = `${last.bottom - r.top + 8}px`; ph.style.bottom = "auto";
}

/* ---------------------------------------------------------------- strip + inspector */
function strip() {
  const m = D.meta;
  const k = [[m.dist ? m.dist.toFixed(1) : "—", m.dist ? "m" : "", "Distance travelled"], [m.avg_speed ? m.avg_speed.toFixed(1) : "—", m.avg_speed ? "m/s" : "", "Average speed"],
    [m.min_gap == null ? "—" : m.min_gap.toFixed(1), m.min_gap == null ? "" : "m", "Closest approach"], [m.max_load ? m.max_load.toFixed(1) : "—", m.max_load ? "m" : "", "Tallest load"]];
  $("#strip").innerHTML = k.map(([v, u, l]) => `<div class="kpi"><b>${v}<small>${u}</small></b><span>${l}</span></div>`).join("");
  $("#scrub").querySelectorAll(".ev").forEach((e) => e.remove());
  for (const e of D.events) if (e.type !== "move" && e.type !== "stop") {
    const d = document.createElement("i"); d.className = "ev"; d.style.left = `${(e.t / D.meta.dur) * 100}%`;
    d.style.background = e.type === "near" ? SYS.red : SYS.orange; $("#scrub").appendChild(d); }
}
function events() {
  const ev = D.events.filter((e, k, a) => !(e.type === "stop" && a[k + 1] && a[k + 1].type === "move" && a[k + 1].t - e.t < 0.6));
  $("#evs").innerHTML = ev.length ? ev.map((e) => `<li class="${esc(e.type)}" data-t="${e.t}"><i></i><span>${esc(e.msg)}</span><time>${fmt(e.t)}.${Math.floor((e.t % 1) * 10)}</time></li>`).join("") : '<p class="empty">No events in this pass.</p>';
}
$("#evs").onclick = (e) => { const li = e.target.closest("li"); if (li) { video.currentTime = Math.max(0, +li.dataset.t - 0.4); video.pause(); } };
const sp = $("#spark"), sg = sp.getContext("2d");
let sparkPath = null;
function spark() { sparkPath = FR.map((f) => (f.fk ? f.fk.v : null)); }
function sparkDraw(i) {
  const W = (sp.width = sp.clientWidth * devicePixelRatio), H = (sp.height = sp.clientHeight * devicePixelRatio);
  if (!sparkPath) return; const mx = Math.max(2, ...sparkPath.filter((v) => v != null));
  const X = (k) => (k / (N - 1)) * W, Y = (v) => H - 3 - (v / mx) * (H - 8);
  const grd = sg.createLinearGradient(0, 0, 0, H); grd.addColorStop(0, "rgba(48,209,88,.35)"); grd.addColorStop(1, "rgba(48,209,88,0)");
  // draw each continuous run separately (forklift may leave the frame)
  let run = []; const runsS = [];
  sparkPath.forEach((v, k) => { if (v == null) { if (run.length) runsS.push(run); run = []; } else run.push([X(k), Y(v)]); }); if (run.length) runsS.push(run);
  for (const r of runsS) {
    sg.beginPath(); r.forEach(([x, y], k) => (k ? sg.lineTo(x, y) : sg.moveTo(x, y))); sg.strokeStyle = SYS.green; sg.lineWidth = 1.6 * devicePixelRatio; sg.stroke();
    sg.lineTo(r[r.length - 1][0], H); sg.lineTo(r[0][0], H); sg.fillStyle = grd; sg.fill(); }
  if (!runsS.length) { sg.fillStyle = "rgba(235,235,245,.3)"; sg.font = `${11 * devicePixelRatio}px -apple-system, sans-serif`; sg.fillText("No forklift in this pass", 0, H / 2 + 4); }
  sg.fillStyle = "rgba(255,255,255,.85)"; sg.fillRect(X(i), 0, 1.5 * devicePixelRatio, H);
}
function inspector(i) {
  const f = FR[i]; if (!f) return;
  const v = f.fk ? f.fk.v : 0, moving = v > 0.3;
  $("#spd").innerHTML = `${v.toFixed(1)}<small>m/s</small>`;
  $("#spdSub").textContent = f.fk ? `${(v * 3.6).toFixed(1)} km/h · ${moving ? "travelling" : "holding"}` : "Not in view";
  const st = $("#state"); st.textContent = !f.fk ? "Out of view" : moving ? "Moving" : "Stopped"; st.className = moving ? "" : "stop";
  const gaps = f.ps.filter((p) => p.g !== undefined).map((p) => p.g), gmin = gaps.length ? Math.min(...gaps) : null;
  $("#gap").textContent = gmin == null ? "—" : `${gmin.toFixed(1)} m`;
  const arc = $("#arc"); const frac = gmin == null ? 0 : Math.min(1, gmin / 5);
  arc.style.strokeDashoffset = 314.16 * (1 - frac); arc.style.stroke = gmin == null ? "rgba(255,255,255,.2)" : gapCol(gmin);
  const lh = f.ld ? f.ld.h : 0; $("#ldh").textContent = f.ld ? `${lh.toFixed(1)} m` : "No load";
  const lb = $("#ldbar"); lb.style.width = `${Math.min(100, (lh / 3) * 100)}%`; lb.style.background = lh > 1.9 ? SYS.orange : SYS.green;
  $("#ldv").textContent = !f.ld ? "Clear" : lh > 1.9 ? "Blocked — drive in reverse" : "Clear";
  const t = i / FPS; document.querySelectorAll("#evs li").forEach((li) => li.classList.toggle("past", +li.dataset.t <= t));
}

/* ---------------------------------------------------------------- spatial view (realistic) */
const sc3 = $("#spatial");
const R = new THREE.WebGLRenderer({ canvas: sc3, antialias: true }); R.setPixelRatio(Math.min(devicePixelRatio, 2));
R.toneMapping = THREE.ACESFilmicToneMapping; R.toneMappingExposure = 0.88; R.outputColorSpace = THREE.SRGBColorSpace;
R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene(); const FOG = new THREE.Color("#262729"); scene.background = FOG; scene.fog = new THREE.Fog(FOG, 10, 21);
scene.environment = new THREE.PMREMGenerator(R).fromScene(new RoomEnvironment(), 0.04).texture; scene.environmentIntensity = 0.7;
scene.add(new THREE.HemisphereLight("#eef2ff", "#4a4640", 0.55));
const key = new THREE.DirectionalLight("#fff4e6", 2.4); key.position.set(-4, 12, -2); key.target.position.set(0, 0, -5); scene.add(key, key.target);
key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.radius = 5; key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02;
Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 1, far: 30 });
const fill = new THREE.DirectionalLight("#cfe0ff", 0.5); fill.position.set(6, 5, 4); scene.add(fill);
const cam = new THREE.PerspectiveCamera(34, 4 / 3, 0.1, 100);
const P = (x, z, y = 0) => new THREE.Vector3(x, y, -z);
// ground: the real aisle floor, reprojected from the CCTV view, on a matching concrete apron
const FB = await (await fetch("models/floor.json")).json();
const tex = await new THREE.TextureLoader().loadAsync("models/floor.jpg"); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = R.capabilities.getMaxAnisotropy();
const apron = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: "#7e7f7f", roughness: 0.82 }));
apron.rotation.x = -Math.PI / 2; apron.position.y = -0.003; apron.receiveShadow = true; scene.add(apron);
const fw = FB.x1 - FB.x0, fd = FB.z1 - FB.z0;
const floorM = new THREE.Mesh(new THREE.PlaneGeometry(fw, fd), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.62, metalness: 0.0, envMapIntensity: 0.6 }));
floorM.rotation.x = -Math.PI / 2; floorM.position.copy(P((FB.x0 + FB.x1) / 2, (FB.z0 + FB.z1) / 2)); floorM.receiveShadow = true; scene.add(floorM);
// CCTV mast at the camera position, low-key
const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 4.5, 12), new THREE.MeshStandardMaterial({ color: "#c8c8c8", metalness: 0.6, roughness: 0.4 }));
mast.position.set(0, 2.25, 0.4); mast.castShadow = true; scene.add(mast);
const ccHead = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.42), new THREE.MeshStandardMaterial({ color: "#f2f2f2", roughness: 0.35 }));
ccHead.position.set(0, 4.5, 0.2); ccHead.rotation.x = -0.5; scene.add(ccHead);
const loader = new GLTFLoader();
const gltf = await new Promise((ok) => loader.load("models/forklift_cab.json", ok, undefined, () => ok(null)));
const FK = gltf ? gltf.scene : new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.2, 1.1), new THREE.MeshStandardMaterial({ color: "#d9c9a0" }));
FK.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; if (/Glass|Film/.test(o.material.name)) { o.material.transparent = true; o.material.opacity = 0.3; o.material.depthWrite = false; o.castShadow = false; } } });
scene.add(FK); const STACK = FK.getObjectByName("StillageStack");
const WG = await new Promise((ok) => loader.load("models/worker_rig.json", ok, undefined, () => ok(null)));
const CLIPS = WG ? Object.fromEntries(WG.animations.map((c) => [c.name, c])) : {};
const people = new Map(); const clock = new THREE.Clock();
function personMesh() {
  let grp;
  if (WG) { grp = SkeletonUtils.clone(WG.scene); grp.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; } }); }
  else { grp = new THREE.Mesh(new THREE.CapsuleGeometry(0.2, 1.1, 6, 16), new THREE.MeshStandardMaterial({ color: "#ff7a1a" })); }
  const root = new THREE.Group(); root.add(grp);
  const halo = new THREE.Mesh(new THREE.RingGeometry(1.75, 2.0, 64), new THREE.MeshBasicMaterial({ color: SYS.red, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
  halo.rotation.x = -Math.PI / 2; halo.position.y = 0.012; root.add(halo); root.userData.halo = halo;
  if (WG) { const mx = new THREE.AnimationMixer(grp); const walk = mx.clipAction(CLIPS.walk), idle = mx.clipAction(CLIPS.idle);
    walk.play(); idle.play(); walk.setEffectiveWeight(0); idle.setEffectiveWeight(1); idle.time = Math.random() * 2; root.userData = { ...root.userData, mx, walk, idle, w: 0 }; }
  scene.add(root); return root;
}
let trail = null, PV = new Map();   // per-person velocity (m/s, plan) by frame
function trailBuild() {
  if (trail) scene.remove(trail);
  const pts = FR.filter((f) => f.fk).map((f) => P(f.fk.p[0], f.fk.p[1], 0.015));
  trail = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.length > 1 ? pts : [P(0, 0), P(0, 0)]), new THREE.LineBasicMaterial({ color: SYS.blue, transparent: true, opacity: 0.9 }));
  scene.add(trail); people.forEach((m) => scene.remove(m)); people.clear();
  // smoothed person velocities: centred difference over +-6 frames of the same track
  PV = new Map(); const byId = new Map();
  FR.forEach((f, k) => f.ps.forEach((p) => { if (!byId.has(p.id)) byId.set(p.id, new Map()); byId.get(p.id).set(k, p.p); }));
  byId.forEach((m, id) => { const v = new Map(); m.forEach((p, k) => { const a = m.get(k - 6) || p, b = m.get(k + 6) || p; const n = ((m.has(k + 6) ? 6 : 0) + (m.has(k - 6) ? 6 : 0)) / FPS;
    v.set(k, n ? [(b[0] - a[0]) / n, (b[1] - a[1]) / n] : [0, 0]); }); PV.set(id, v); });
}
let target = P(0, 5), camGoal = new THREE.Vector3(), focus = P(0, 5), clipCenter = [0, 5];
function fitView() {
  const xs = [], zs = []; FR.forEach((f) => { if (f.fk) { xs.push(f.fk.p[0]); zs.push(f.fk.p[1]); } f.ps.forEach((p) => { xs.push(p.p[0]); zs.push(p.p[1]); }); });
  if (!xs.length) { xs.push(0); zs.push(5); }
  const cx = Math.max(-4, Math.min(4, (Math.min(...xs) + Math.max(...xs)) / 2)), cz = Math.max(3.5, Math.min(7.5, (Math.min(...zs) + Math.max(...zs)) / 2));
  clipCenter = [cx, cz]; focus.copy(P(cx, cz + 0.4, 0.4)); target.copy(focus); camGoal.copy(P(cx - 6.5, cz - 7.5, 7.2)); cam.position.copy(camGoal); cam.lookAt(target);
}
function spatial(i) {
  const f = FR[i]; if (!f) return;
  FK.visible = !!f.fk;
  if (f.fk) {
    const h = f.fk.h, dir = new THREE.Vector3(Math.cos(h), 0, -Math.sin(h)), base = P(f.fk.p[0], f.fk.p[1]);
    FK.position.copy(f.ld ? base.sub(dir.clone().multiplyScalar(1.44)) : base); FK.rotation.y = h;
    if (STACK) STACK.visible = !!f.ld;
  }
  const seen = new Set();
  for (const p of f.ps) {
    seen.add(p.id); let m = people.get(p.id); if (!m) { m = personMesh(); people.set(p.id, m); }
    m.visible = true; const tgt = P(p.p[0], p.p[1]); if (!m.userData.init) { m.position.copy(tgt); m.userData.init = true; } m.userData.tgt = tgt;
    const v = (PV.get(p.id) && PV.get(p.id).get(i)) || [0, 0], sp = Math.hypot(v[0], v[1]);
    m.userData.speed = sp; if (sp > 0.25) m.userData.yaw = Math.atan2(v[1], v[0]);   // rig faces +X; same convention as the forklift heading
    m.userData.hot = p.g !== undefined && p.g < 2;
  }
  people.forEach((m, id) => { if (!seen.has(id)) m.visible = false; });
  if (trail) trail.geometry.setDrawRange(0, FR.slice(0, i + 1).filter((x) => x.fk).length);
  // follow the action: the forklift (or the people) pulled 35% back toward the clip centre
  const pts = f.fk ? [f.fk.p] : f.ps.map((p) => p.p);
  if (pts.length) { const fx = pts.reduce((s, p) => s + p[0], 0) / pts.length, fz = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    const cx = fx * 0.65 + clipCenter[0] * 0.35, cz = fz * 0.65 + clipCenter[1] * 0.35;
    focus.copy(P(cx, cz + 0.4, 0.4)); camGoal.copy(P(cx - 6.5, cz - 7.5, 7.2)); }
}
function spatialTick(dt) {
  const play = !video.paused ? rate : 0;
  people.forEach((m) => {
    if (!m.visible) return;
    if (m.userData.tgt) m.position.lerp(m.userData.tgt, 1 - Math.exp(-dt * 10));
    if (m.userData.yaw !== undefined) { let d = m.userData.yaw - m.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); m.rotation.y += d * (1 - Math.exp(-dt * 8)); }
    const hl = m.userData.halo, on = m.userData.hot || m.userData.hidden || m.userData.crit; hl.material.color.set(m.userData.crit || m.userData.hot ? SYS.red : SYS.orange); hl.material.opacity += ((on ? 0.8 : 0) - hl.material.opacity) * (1 - Math.exp(-dt * 8));
    if (m.userData.mx) {
      const want = m.userData.speed > 0.3 && play ? 1 : 0; m.userData.w += (want - m.userData.w) * (1 - Math.exp(-dt * 6));
      m.userData.walk.setEffectiveWeight(m.userData.w); m.userData.idle.setEffectiveWeight(1 - m.userData.w);
      m.userData.walk.timeScale = Math.max(0.5, Math.min(1.6, (m.userData.speed || 1.25) / 1.25));
      m.userData.mx.update(dt * (play || 0.0) + (play ? 0 : dt * 0.6 * (1 - m.userData.w)));
    }
  });
  if (viewCamera(dt)) return;
  const k = 1 - Math.exp(-dt * 1.8); cam.position.lerp(camGoal, k); target.lerp(focus, k); cam.lookAt(target);
}

/* ---------------------------------------------------------------- prevent: what-if over every recorded pass */
function whatIf() {
  if (Object.keys(ALL).length < LIB.length) return;
  const base = { limit: null, stack: null, reverse: false };
  const sum = (o) => Object.values(ALL).reduce((a, d) => { const s = scoreClip(d.frames, d.meta.fps, o); a.hidden += s.hidden; a.critical += s.critical; a.hEv += s.hEv; a.cEv += s.cEv; a.stop = Math.max(a.stop, s.stop); return a; }, { hidden: 0, critical: 0, hEv: 0, cEv: 0, stop: 0 });
  const A = sum(base), B = sum(OPT), changed = OPT.limit || OPT.stack || OPT.reverse;
  const row = (label, a, b, unit, ev) => { const mx = Math.max(a, 0.001), pct = a ? Math.round(100 * (1 - b / a)) : 0;
    return `<div class="cmpr"><div class="hd"><span>${label}</span><b>${a.toFixed(1)}${unit}${changed ? ` → ${b.toFixed(1)}${unit}` : ""}</b></div>
      <div class="bars"><div style="width:${a ? 100 : 0}%;min-width:${a ? 0 : 100}%;background:${a ? "rgba(255,69,58,.75)" : "rgba(255,255,255,.1)"}"></div>${changed && a ? `<div style="width:${(b / mx) * 100}%;background:${b < a ? "#30d158" : "rgba(255,69,58,.75)"};min-width:3px"></div>` : ""}</div>
      ${changed && !a ? `<span class="sub">None recorded in any pass</span>` : ""}${changed && a ? `<span class="save">${pct > 0 ? `−${pct}%` : "No change"} · ${ev}</span>` : ""}</div>`; };
  $("#cmp").innerHTML = row("Person hidden from driver", A.hidden, B.hidden, " s", `${A.hEv} → ${B.hEv} occurrences`) +
    row("Longest stopping distance", A.stop, B.stop, " m", "worst case across all passes") +
    row("Person inside stopping path", A.critical, B.critical, " s", `${A.cEv} → ${B.cEv} occurrences`) +
    (changed ? "" : '<span class="sub">Move a control to replay all 9 passes under new rules.</span>');
  lastI = -1; if (D) lanes();
}
function setOpt() {
  const l = +$("#lim").value, s = +$("#stk").value;
  OPT.limit = l >= 2.6 ? null : l; OPT.stack = s >= 4 ? null : s; OPT.reverse = $("#rev").checked;
  $("#limV").textContent = OPT.limit ? `${OPT.limit.toFixed(1)} m/s` : "Off";
  $("#stkV").textContent = OPT.stack ? `${OPT.stack} stillage${OPT.stack > 1 ? "s" : ""} · ${(0.2 + 0.66 * OPT.stack).toFixed(1)} m` : "As recorded";
  whatIf();
}
["#lim", "#stk", "#rev"].forEach((s) => $(s).addEventListener("input", setOpt));

/* ---------------------------------------------------------------- blind zone + stopping envelope in 3D */
const blindMat = new THREE.MeshBasicMaterial({ color: SYS.red, transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });
const stopMat = new THREE.MeshBasicMaterial({ color: SYS.orange, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide });
const blindMesh = new THREE.Mesh(new THREE.BufferGeometry(), blindMat), stopMesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), stopMat);
blindMesh.renderOrder = stopMesh.renderOrder = 2; stopMesh.rotation.x = -Math.PI / 2; scene.add(blindMesh, stopMesh);
let VIEW = "orbit", RISK = null;
function riskVisuals(f) {
  RISK = frameRisk(f);
  const b = RISK.blind;
  blindMesh.visible = !!b && RISK.moving;
  if (b && RISK.moving) {
    const pts = [], n = 16;
    for (let k = 0; k <= n; k++) { const a = b.h - b.half + (2 * b.half * k) / n; pts.push([b.eye[0] + Math.cos(a) * b.near, b.eye[1] + Math.sin(a) * b.near]); }
    for (let k = n; k >= 0; k--) { const a = b.h - b.half + (2 * b.half * k) / n; pts.push([b.eye[0] + Math.cos(a) * b.far, b.eye[1] + Math.sin(a) * b.far]); }
    const shape = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, z)));
    const g = new THREE.ShapeGeometry(shape); g.rotateX(Math.PI / 2); g.scale(1, 1, -1); g.translate(0, 0.02, 0);
    blindMesh.geometry.dispose(); blindMesh.geometry = g;
  }
  stopMesh.visible = RISK.moving && RISK.stop > 0.05;
  if (stopMesh.visible) {
    const h = f.fk.h, dir = [Math.cos(h), Math.sin(h)], base = f.ld ? [f.fk.p[0] - dir[0] * 1.44, f.fk.p[1] - dir[1] * 1.44] : f.fk.p;
    const fr = f.ld ? STK_FAR : 1.9, mid = fr + RISK.stop / 2;
    stopMesh.scale.set(RISK.stop, LANE * 2, 1); stopMesh.position.copy(P(base[0] + dir[0] * mid, base[1] + dir[1] * mid, 0.025)); stopMesh.rotation.z = h;
    stopMat.color.set(RISK.critical.length ? SYS.red : SYS.orange);
  }
  $("#hidTag").classList.toggle("on", RISK.hidden.length > 0);
  people.forEach((m, id) => { m.userData.hidden = RISK.hidden.includes(id); m.userData.crit = RISK.critical.includes(id); });
}
$("#views").onclick = (e) => { const b = e.target.closest("button"); if (!b) return; VIEW = b.dataset.v; document.querySelectorAll("#views button").forEach((x) => x.classList.toggle("on", x === b)); };
const tmpV = new THREE.Vector3();
function viewCamera(dt) {
  const f = FR[lastI]; if (!f) return false;
  people.forEach((m) => (m.visible = m.visible && !(VIEW === "ped" && m.userData.isPov)));
  if (VIEW === "driver" && f.fk) {
    const h = f.fk.h, dir = new THREE.Vector3(Math.cos(h), 0, -Math.sin(h)), o = FK.position;
    cam.fov = 70; cam.near = 0.05; cam.updateProjectionMatrix();
    cam.position.copy(o).addScaledVector(dir, SEAT + 0.05).setY(EYE); cam.lookAt(tmpV.copy(cam.position).addScaledVector(dir, 5).setY(1.0)); return true;
  }
  if (VIEW === "ped" && f.ps.length && f.fk) {
    const near = f.ps.reduce((a, p) => (p.g !== undefined && (!a || p.g < a.g) ? p : a), null) || f.ps[0];
    const m = people.get(near.id); people.forEach((x) => (x.userData.isPov = x === m)); if (m) m.visible = false;
    cam.fov = 65; cam.near = 0.05; cam.updateProjectionMatrix();
    cam.position.copy(P(near.p[0], near.p[1], HEAD - 0.1)); cam.lookAt(tmpV.copy(FK.position).setY(1.2)); return true;
  }
  people.forEach((x) => (x.userData.isPov = false));
  cam.fov = 34; cam.near = 0.1; cam.updateProjectionMatrix();
  if (VIEW === "top") { const t = f.fk ? FK.position : target; cam.position.set(t.x, 16, t.z + 0.01); cam.lookAt(t.x, 0, t.z); return true; }
  if (VIEW === "cctv") { cam.fov = 48; cam.updateProjectionMatrix(); cam.position.set(0, 4.6, 0.3); cam.lookAt(0, 0, -6); return true; }
  return false;
}

/* ---------------------------------------------------------------- loop */
function resize() {
  const s = $("#stage").getBoundingClientRect(); ov.width = s.width * devicePixelRatio; ov.height = s.height * devicePixelRatio;
  const w = sc3.clientWidth, h = sc3.clientHeight; R.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); lastI = -1;
}
addEventListener("resize", resize);
function tick(now) {
  if (N) {
    const i = fi(), d = video.duration || 1, t = video.currentTime;
    $("#fill").style.width = `${(t / d) * 100}%`; $("#knob").style.left = `${(t / d) * 100}%`; $("#tm").textContent = `${fmt(t)} / ${fmt(d)}`;
    if (i !== lastI) { draw(i); inspector(i); sparkDraw(i); spatial(i); lanePlayhead(i); lastI = i; riskVisuals(FR[i]); }
    spatialTick(Math.min(0.05, clock.getDelta()));
    if (now - ambT > 120 && video.readyState >= 2) { ag.drawImage(video, 0, 0, 64, 36); ambT = now; }
  }
  R.render(scene, cam); requestAnimationFrame(tick);
}
resize(); requestAnimationFrame(tick);
open(LIB[0].clip);
