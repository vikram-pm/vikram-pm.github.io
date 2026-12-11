// Virtual Trial Room — T1D closed-loop simulation engine.
// Simplified physiology for a portfolio concept (minimal-model style), not a validated clinical simulator.
// Units: glucose mmol/L, time minutes, insulin U, carbs g.

export const PROFILES = {
  child: { label: 'Child, 11', bw: 38, si: 4.2e-4, p1: 0.0045, icr: 13, meal: 0.65, basal: 0.55, tG: 38, resp: 0.6, var: 1.3 },
  adult: { label: 'Adult, 40', meal: 1, bw: 76, si: 3.0e-4, p1: 0.004, icr: 10, basal: 0.95, tG: 42, resp: 1.0, var: 1.0 },
  older: { label: 'Older adult, 70', meal: 0.85, bw: 68, si: 2.5e-4, p1: 0.0035, icr: 9, basal: 0.85, tG: 55, resp: 0.9, var: 0.9 },
};

export const DEFAULTS = {
  arm: 'drug', dose: 1.0, profile: 'adult',
  breakfast: 50, lunch: 70, dinner: 80, snack: 0,
  exercise: true, exerciseAt: 17 * 60, exerciseMin: 45, intensity: 0.6,
  missedBolus: false, target: 6.1, gain: 1.0,
  n: 100, days: 7, seed: 7,
};

export function rng(seed) {           // mulberry32
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const gauss = (r) => { const u = 1 - r(), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

// Drug effect: improves insulin sensitivity and slows meal absorption (Emax model on dose, mg).
export function drugEffect(arm, dose, resp) {
  if (arm !== 'drug') return { si: 1, tg: 1 };
  const e = dose / (0.6 + dose);                   // 0..1
  return { si: 1 + 0.3 * e * resp, tg: 1 + 0.22 * e * resp };
}

// Build one participant from a profile with optional jitter.
export function participant(profileKey, r, jitter = 0) {
  const p = PROFILES[profileKey];
  const j = (s) => jitter ? Math.exp(gauss(r) * s * jitter) : 1;
  return { key: profileKey, bw: p.bw * j(0.12), si: p.si * j(0.18), p1: p.p1 * j(0.15), icr: p.icr * j(0.12),
    basal: p.basal * j(0.15), tG: p.tG * j(0.15), resp: p.resp * j(0.35), var: p.var, meal: p.meal };
}

// Simulate `days` days for one participant. Returns per-minute traces when `trace` is true.
export function simulate(pt, cfg, opts = {}) {
  const days = opts.days || 1, trace = !!opts.trace, r = opts.r || rng(cfg.seed);
  const extra = opts.events || [];             // live events: {t, type:'snack'|'walk', g?, min?}
  const de = drugEffect(cfg.arm, cfg.dose, pt.resp);
  const VG = 0.16 * pt.bw, VI = 0.12 * pt.bw, ke = 0.138, tmaxI = 55, p2 = 0.025, Gss = 6.0;
  const ubasal = pt.basal / 60;                                   // U/min
  const Ib = ubasal * 1000 / (VI * ke);                           // mU/L at steady basal
  const T = days * 1440, dt = 1;
  // state
  let G = 7 + gauss(r) * 0.6, Gi = G, X = 0, S1 = ubasal * tmaxI, S2 = ubasal * tmaxI, I = Ib, D1 = 0, D2 = 0;
  let lastCorr = -999, siBoost = 0, cgm = G, lastCgm = G, slope = 0, rate = ubasal, noise = 0, drift = (r() - 0.5) * 0.3;
  const N = trace ? T : 0;
  const tr = trace ? { G: new Float32Array(N), cgm: new Float32Array(N), I: new Float32Array(N), iob: new Float32Array(N),
    rate: new Float32Array(N), ra: new Float32Array(N), gut: new Float32Array(N), ex: new Uint8Array(N), bolus: new Float32Array(N), Gi: new Float32Array(N) } : null;
  let inRange = 0, low = 0, high = 0, sumG = 0, cnt = 0, hypoEvents = 0, inHypo = false;
  const meals = [];
  for (let d = 0; d < days; d++) {
    const jm = () => pt.meal * (days > 1 ? 1 + gauss(r) * 0.18 * pt.var : 1), jt = () => (days > 1 ? gauss(r) * 25 : 0);
    const B = d * 1440;
    meals.push({ t: B + 7.5 * 60 + jt(), g: cfg.breakfast * jm(), bolus: true });
    meals.push({ t: B + 12.5 * 60 + jt(), g: cfg.lunch * jm(), bolus: !cfg.missedBolus });
    meals.push({ t: B + 18.5 * 60 + jt(), g: cfg.dinner * jm(), bolus: true });
    if (cfg.snack > 0) meals.push({ t: B + 15.5 * 60 + jt(), g: cfg.snack * jm(), bolus: false });
  }
  for (const e of extra) if (e.type === 'snack') meals.push({ t: e.t, g: e.g, bolus: false });
  meals.sort((a, b) => a.t - b.t);
  const walks = [];
  if (cfg.exercise) for (let d = 0; d < days; d++) walks.push({ t: d * 1440 + cfg.exerciseAt + (days > 1 ? gauss(r) * 20 : 0), min: cfg.exerciseMin, k: cfg.intensity });
  for (const e of extra) if (e.type === 'walk') walks.push({ t: e.t, min: e.min || 30, k: e.k || 0.6 });
  let mi = 0;
  const tGeff = pt.tG * de.tg;
  for (let t = 0; t < T; t += dt) {
    // meals + bolus
    let bolusU = 0;
    while (mi < meals.length && meals[mi].t <= t) {
      const m = meals[mi++]; D1 += m.g;
      if (m.bolus) bolusU += m.g / pt.icr;
    }
    // exercise
    let ex = 0;
    for (const w of walks) {
      if (t >= w.t && t < w.t + w.min) ex = w.k;
      if (t >= w.t + w.min && t < w.t + w.min + 1) siBoost = Math.max(siBoost, 0.7 * w.k);
    }
    siBoost *= Math.exp(-dt / 300);
    // controller every 5 min on CGM
    if (t % 5 === 0) {
      noise = 0.7 * noise + gauss(r) * 0.12; drift += gauss(r) * 0.002;
      lastCgm = cgm; cgm = Math.max(2.2, Gi + noise + drift);
      slope = (cgm - lastCgm) / 5;                       // mmol/L/min
      const iob = S1 + S2;
      const pred = cgm + slope * 30;
      let u = ubasal * (1 + cfg.gain * (0.7 * (cgm - cfg.target) + 18 * slope));
      u -= Math.max(0, iob - ubasal * tmaxI * 2) * 0.012;                // insulin-on-board brake
      if (pred < 5.0 || cgm < 4.4) u = 0;                               // suspend before low
      // auto-correction bolus when high and rising, limited by IOB
      const isf = 150 / pt.bw;                                          // mmol/L per U
      if (t - lastCorr >= 60 && cgm > 10 && slope > -0.01 && iob < ubasal * tmaxI * 2 + 1) {
        bolusU += Math.min(1.5 * pt.bw / 70, 0.3 * (cgm - cfg.target) / isf) * cfg.gain; lastCorr = t;
      }
      rate = Math.max(0, Math.min(u, ubasal * 7));
    }
    // insulin PK
    const uin = rate + bolusU / dt;
    S1 += dt * (uin - S1 / tmaxI);
    S2 += dt * ((S1 - S2) / tmaxI);
    I += dt * ((S2 / tmaxI) * 1000 / VI - ke * I);
    // insulin action, sensitivity raised by drug and recent exercise
    const SI = pt.si * de.si * (1 + siBoost + ex * 0.5);
    X += dt * (-p2 * (X - SI * (I - Ib)));
    // gut absorption (two compartments)
    D1 += dt * (-D1 / tGeff); D2 += dt * ((D1 - D2) / tGeff);
    const Ra = D2 / tGeff;                                  // g/min
    const RaMm = Ra * 5.551 * 0.8;                          // mmol/min
    // glucose
    G += dt * (-pt.p1 * (G - Gss) - X * G + RaMm / VG - ex * 0.0042 * G + gauss(r) * 0.006 * pt.var);
    G = Math.max(1.6, Math.min(28, G));
    Gi += dt * ((G - Gi) / 10);
    // metrics
    sumG += G; cnt++;
    if (G < 3.9) { low++; if (!inHypo && G < 3.0) { hypoEvents++; inHypo = true; } } else { if (G > 4.5) inHypo = false; if (G > 10) high++; else inRange++; }
    if (trace) { tr.G[t] = G; tr.cgm[t] = cgm; tr.I[t] = I; tr.iob[t] = S1 + S2; tr.rate[t] = rate * 60; tr.ra[t] = Ra; tr.gut[t] = D1 + D2; tr.ex[t] = ex > 0 ? 1 : 0; tr.bolus[t] = bolusU; tr.Gi[t] = Gi; }
  }
  return { tir: inRange / cnt * 100, tbr: low / cnt * 100, tar: high / cnt * 100, mean: sumG / cnt, hypos: hypoEvents, trace: tr, Ib };
}

// Virtual cohort: n participants randomized 1:1, mixed ages.
export function runCohort(cfg) {
  const t0 = (typeof performance !== 'undefined' ? performance : Date).now();
  const r = rng(cfg.seed * 7919 + 13);
  const out = { drug: [], placebo: [] };
  for (let i = 0; i < cfg.n; i++) {
    const u = r(), key = u < 0.3 ? 'child' : u < 0.75 ? 'adult' : 'older';
    const pt = participant(key, r, 1);
    const arm = i % 2 === 0 ? 'drug' : 'placebo';
    const res = simulate(pt, { ...cfg, arm }, { days: cfg.days, r: rng(cfg.seed * 1000 + i) });
    out[arm].push({ key, tir: res.tir, tbr: res.tbr, hypos: res.hypos, mean: res.mean });
  }
  const st = (a) => { const m = a.reduce((s, x) => s + x.tir, 0) / a.length; const v = a.reduce((s, x) => s + (x.tir - m) ** 2, 0) / (a.length - 1); return { m, sd: Math.sqrt(v), n: a.length }; };
  const A = st(out.drug), B = st(out.placebo);
  const diff = A.m - B.m, se = Math.sqrt(A.sd ** 2 / A.n + B.sd ** 2 / B.n), z = diff / se;
  const p = 2 * (1 - phi(Math.abs(z)));
  const sdp = Math.sqrt((A.sd ** 2 + B.sd ** 2) / 2), d = diff / sdp;
  const power = phi(Math.abs(d) * Math.sqrt(cfg.n / 4) - 1.96);
  const sub = {};
  for (const k of ['child', 'adult', 'older']) {
    const a = out.drug.filter(x => x.key === k), b = out.placebo.filter(x => x.key === k);
    if (a.length > 1 && b.length > 1) sub[k] = st(a).m - st(b).m;
  }
  const hyp = (a) => a.reduce((s, x) => s + x.hypos, 0);
  const ms = (typeof performance !== 'undefined' ? performance : Date).now() - t0;
  return { out, A, B, diff, lo: diff - 1.96 * se, hi: diff + 1.96 * se, p, power, d, sub, hyposA: hyp(out.drug), hyposB: hyp(out.placebo), ms };
}

export function phi(x) { // standard normal CDF
  const t = 1 / (1 + 0.2316419 * Math.abs(x)), dd = 0.3989423 * Math.exp(-x * x / 2);
  const q = dd * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return x > 0 ? 1 - q : q;
}
