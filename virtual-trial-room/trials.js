// Virtual Trial Room — four live trials sharing one interface.
// Simplified physiology for a portfolio concept, not validated clinical simulators.
import { simulate as simT1D, participant as ptT1D, rng, DEFAULTS as D1, phi } from './sim.js';
export { rng, phi };
const gauss = (r) => { const u = 1 - r(), v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const LN = (r, s) => Math.exp(gauss(r) * s);
const emax = (dose, ec50) => dose / (ec50 + dose);
const hm = (h, m = 0) => h * 60 + m;

/* ---------------- Type 1 diabetes (wraps sim.js) ---------------- */
const T1D = {
  id: 'T1D', code: 'T1D-201', short: 'Diabetes', name: 'Type 1 diabetes', drug: 'Adjunct drug with closed-loop insulin pump',
  ages: ['child', 'adult', 'older'], mix: [0.3, 0.45, 0.25],
  endpoint: { name: 'Time in range', unit: '%', better: 'higher', fmt: (v) => v.toFixed(0) + '%', diffUnit: 'points', diffText: 'points more time in range with the drug', domain: [30, 100], ticks: [40, 60, 80, 100], foot: 'Target range 3.9–10.0 mmol/L.' },
  safety: { name: 'Lows below 3.0 mmol/L' },
  defaults: { ...D1 },
  simulate(pt, cfg, o) { const s = simT1D(pt, cfg, o); return { ...s, value: s.tir, safety: s.hypos }; },
  participant: ptT1D,
};

/* ---------------- Hypertension: 24-h ambulatory blood pressure ---------------- */
const HTN_P = {
  adult: { sbp: 150, dip: 11, salt: 1.0, resp: 1.0, hr: 72 },
  older: { sbp: 158, dip: 6, salt: 1.35, resp: 0.85, hr: 68 },
  child: { sbp: 150, dip: 11, salt: 1.0, resp: 1.0, hr: 72 },
};
const HTN = {
  id: 'HTN', code: 'HTN-305', short: 'Hypertension', name: 'Hypertension', drug: 'Once-daily blood pressure tablet, smartwatch cuff',
  ages: ['adult', 'older'], mix: [0, 0.55, 0.45],
  endpoint: { name: 'Average systolic blood pressure', unit: 'mmHg', better: 'lower', fmt: (v) => v.toFixed(0), diffUnit: 'mmHg', diffText: 'mmHg lower blood pressure with the drug', domain: [105, 185], ticks: [120, 140, 160, 180], foot: 'Average of watch readings every 30 minutes, day and night.' },
  safety: { name: 'Low blood pressure below 100 mmHg' },
  defaults: { arm: 'drug', dose: 20, salt: 8, stress: 0.5, exercise: true, intensity: 0.6, exerciseAt: hm(17), missedDose: false, n: 100, days: 7, seed: 11 },
  participant(key, r, j = 0) {
    const p = HTN_P[key], J = (s) => j ? LN(r, s) : 1;
    return { key, sbp: p.sbp + (j ? gauss(r) * 11 : 0), dip: p.dip * J(0.3), salt: p.salt * J(0.35), resp: p.resp * J(0.45), hr: p.hr * J(0.08) };
  },
  simulate(pt, cfg, o = {}) {
    const days = o.days || 1, trace = !!o.trace, r = o.r || rng(cfg.seed), ev = o.events || [], T = days * 1440;
    const tr = trace ? { sbp: new Float32Array(T), dbp: new Float32Array(T), hr: new Float32Array(T), read: new Float32Array(T), conc: new Float32Array(T), stress: new Float32Array(T), ex: new Uint8Array(T), saltLoad: new Float32Array(T) } : null;
    let C = 0, noise = 0, salt = 0, post = 0, sum = 0, n = 0, lowEp = 0, lowRun = 0, stressBump = 0;
    const doses = [];
    for (let d = 0; d < days; d++) {
      const missed = days > 1 ? r() < 0.08 : cfg.missedDose;
      if (cfg.arm === 'drug' && !missed) doses.push(d * 1440 + hm(8) + (days > 1 ? gauss(r) * 30 : 0));
    }
    const meals = []; for (let d = 0; d < days; d++) for (const [h, f] of [[7.5, 0.2], [12.5, 0.35], [18.5, 0.45]]) meals.push({ t: d * 1440 + h * 60, g: cfg.salt * f * (days > 1 ? LN(r, 0.25) : 1) });
    const walks = []; if (cfg.exercise) for (let d = 0; d < days; d++) walks.push({ t: d * 1440 + cfg.exerciseAt + (days > 1 ? gauss(r) * 30 : 0), min: 45, k: cfg.intensity });
    for (const e of ev) { if (e.type === 'walk') walks.push({ t: e.t, min: e.min || 30, k: e.k || 0.6 }); }
    const stressEv = ev.filter(e => e.type === 'stress');
    let di = 0, mi = 0;
    const e50 = 10, Emax = 14 * pt.resp, ka = 1 / 60, ke = Math.log(2) / (24 * 60);
    let Agut = 0;
    if (cfg.arm === 'drug') for (let t = 0; t < 3 * 1440; t++) { if (t % 1440 === hm(8)) Agut += cfg.dose; const a = Agut * ka; Agut -= a; C += a - C * ke; }   // steady state from earlier days
    for (let t = 0; t < T; t++) {
      const tod = t % 1440;
      while (di < doses.length && doses[di] <= t) { Agut += cfg.dose; di++; }
      while (mi < meals.length && meals[mi].t <= t) { salt += meals[mi].g; mi++; }
      const abs = Agut * ka; Agut -= abs; C += abs - C * ke;
      salt *= Math.exp(-1 / 360);
      const sleep = tod < hm(6) || tod >= hm(23);
      const circ = sleep ? -pt.dip : (tod < hm(9) ? 7 * Math.exp(-(tod - hm(6)) / 90) : 0);
      const work = tod >= hm(9) && tod < hm(17) ? cfg.stress : 0;
      if (r() < 0.004 * (0.3 + work)) stressBump += 6 + r() * 8;
      for (const s of stressEv) if (t === s.t) stressBump += 18;
      stressBump *= Math.exp(-1 / 25);
      let ex = 0; for (const w of walks) { if (t >= w.t && t < w.t + w.min) ex = w.k; if (t === Math.floor(w.t + w.min)) post = Math.max(post, w.k); }
      post *= Math.exp(-1 / 120);
      noise = 0.97 * noise + gauss(r) * 0.7;
      const drug = Emax * emax(C, e50), plac = 2.5;
      const sbp = pt.sbp + circ + work * 9 + stressBump + ex * 22 - post * 7 + Math.max(0, salt - 1.5) * 1.3 * pt.salt - drug - plac + noise;
      const dbp = 0.58 * sbp + 6 + noise * 0.3;
      const hr = pt.hr + (sleep ? -8 : 0) + work * 7 + stressBump * 0.5 + ex * 45 + gauss(r) * 1.2;
      if (sbp < 100) { lowRun++; if (lowRun === 10) lowEp++; } else lowRun = 0;
      const reading = t % 30 === 0 ? sbp + gauss(r) * 4 : 0;
      if (reading) { sum += reading; n++; }
      if (trace) { tr.sbp[t] = sbp; tr.dbp[t] = dbp; tr.hr[t] = hr; tr.read[t] = reading; tr.conc[t] = C; tr.stress[t] = work + stressBump / 20; tr.ex[t] = ex > 0 ? 1 : 0; tr.saltLoad[t] = salt; }
    }
    return { value: sum / n, safety: lowEp, trace: tr };
  },
};

/* ---------------- Atrial fibrillation: rhythm burden from an ECG patch ---------------- */
const AF_P = {
  adult: { lam: 0.035, dur: 80, af: 118, hr: 66, brady: 0.9 },
  older: { lam: 0.055, dur: 140, af: 108, hr: 62, brady: 1.25 },
  child: { lam: 0.035, dur: 80, af: 118, hr: 66, brady: 0.9 },
};
const AFIB = {
  id: 'AFIB', code: 'AF-118', short: 'AFib', name: 'Atrial fibrillation', drug: 'Rhythm-control tablet, chest ECG patch',
  ages: ['adult', 'older'], mix: [0, 0.35, 0.65],
  endpoint: { name: 'Time in atrial fibrillation', unit: '%', better: 'lower', fmt: (v) => v.toFixed(1) + '%', diffUnit: 'points', diffText: 'points less time in AFib with the drug', domain: [0, 30], ticks: [0, 10, 20, 30], foot: 'AF burden: share of 7 days the ECG patch saw atrial fibrillation.' },
  safety: { name: 'Slow heart rate below 45 bpm' },
  defaults: { arm: 'drug', dose: 200, alcohol: 2, sleep: 7, caffeine: 2, exercise: true, intensity: 0.6, exerciseAt: hm(17), missedDose: false, n: 100, days: 7, seed: 5 },
  participant(key, r, j = 0) {
    const p = AF_P[key], J = (s) => j ? LN(r, s) : 1;
    return { key, lam: p.lam * J(0.55), dur: p.dur * J(0.4), af: p.af * J(0.1), hr: p.hr * J(0.06), brady: p.brady * J(0.3), resp: J(0.4) };
  },
  simulate(pt, cfg, o = {}) {
    const days = o.days || 1, trace = !!o.trace, r = o.r || rng(cfg.seed), ev = o.events || [], T = days * 1440;
    const tr = trace ? { af: new Uint8Array(T), hr: new Float32Array(T), conc: new Float32Array(T), trig: new Float32Array(T), ex: new Uint8Array(T) } : null;
    let cum = 0.4, endT = 0, inAF = 0, afMin = 0, C = 0, Agut = 0, brady = 0, bradyRun = 0, episodes = 0, alc = 0, caf = 0;
    const doses = []; if (cfg.arm === 'drug') for (let d = 0; d < days; d++) for (const h of [8, 20]) { const missed = days > 1 ? r() < 0.08 : (cfg.missedDose && h === 8); if (!missed) doses.push(d * 1440 + h * 60); }
    const walks = []; if (cfg.exercise) for (let d = 0; d < days; d++) walks.push({ t: d * 1440 + cfg.exerciseAt, min: 45, k: cfg.intensity });
    const coffees = []; for (let d = 0; d < days; d++) for (let i = 0; i < cfg.caffeine; i++) coffees.push(d * 1440 + hm(7.5 + i * 3));
    for (const e of ev) { if (e.type === 'walk') walks.push({ t: e.t, min: e.min || 30, k: e.k || 0.6 }); if (e.type === 'coffee') coffees.push(e.t); }
    const drinks = []; for (let d = 0; d < days; d++) { const k = days > 1 ? Math.max(0, Math.round(cfg.alcohol + gauss(r) * 1.2)) : cfg.alcohol; if (k) drinks.push({ t: d * 1440 + hm(19), k }); }
    let di = 0;
    const e = (c) => emax(c, 120);
    if (cfg.arm === 'drug') for (let t = 0; t < 3 * 1440; t++) { if (t % 1440 === hm(8) || t % 1440 === hm(20)) Agut += cfg.dose; const a = Agut / 45; Agut -= a; C += a - C * Math.log(2) / (14 * 60); }
    for (let t = 0; t < T; t++) {
      const tod = t % 1440;
      while (di < doses.length && doses[di] <= t) { Agut += cfg.dose; di++; }
      const a = Agut / 45; Agut -= a; C += a - C * Math.log(2) / (14 * 60);
      for (const d of drinks) if (t === d.t) alc += d.k;
      alc = Math.max(0, alc - 1 / 60);
      for (const c of coffees) if (t === c) caf += 1;
      caf *= Math.exp(-1 / 240);
      let ex = 0; for (const w of walks) if (t >= w.t && t < w.t + w.min) ex = w.k;
      const night = tod < hm(6) || tod >= hm(23);
      const sleepDebt = Math.max(0, 7 - cfg.sleep);
      const trig = (1 + 0.45 * alc) * (1 + 0.18 * sleepDebt) * (1 + 0.12 * caf) * (1 + 0.8 * ex) * (night ? 1.25 : 1);
      const eff = e(C) * pt.resp;
      // live participant: onset when accumulated risk reaches 1 (so each trigger visibly moves it); cohort: random
      if (!inAF) {
        const h = pt.lam / 60 * trig * Math.max(0.15, 1 - 0.6 * eff);
        if (trace ? (cum += h) >= 1 : r() < h) { inAF = 1; episodes++; cum = 0; endT = t + pt.dur / (1 + 1.2 * eff) / (alc > 0.5 ? 0.6 : 1); }
      } else if (trace ? t >= endT : r() < 1 / pt.dur * (1 + 1.2 * eff) * (alc > 0.5 ? 0.6 : 1)) inAF = 0;
      const sinus = pt.hr - 5 * e(C) * pt.brady + (night ? -5 : 0) + ex * 50 + caf * 2;
      const hr = inAF ? pt.af * (1 - 0.2 * e(C)) + ex * 25 + gauss(r) * 14 : sinus + gauss(r) * 1.5;
      if (inAF) afMin++;
      if (hr < 45) { bradyRun++; if (bradyRun === 10) brady++; } else bradyRun = 0;
      if (trace) { tr.af[t] = inAF; tr.hr[t] = hr; tr.conc[t] = C; tr.trig[t] = trig; tr.ex[t] = ex > 0 ? 1 : 0; }
    }
    return { value: afMin / T * 100, safety: brady, episodes, trace: tr };
  },
};

/* ---------------- Asthma: lung function and rescue-inhaler use ---------------- */
export let DRV = 1.8; export const setDRV = (v) => { DRV = v; };
const AS_P = {
  child: { fev: 90, react: 1.25, inf: 0.55, rr: 20 },
  adult: { fev: 84, react: 1.0, inf: 0.5, rr: 15 },
  older: { fev: 74, react: 0.85, inf: 0.6, rr: 16 },
};
const ASTHMA = {
  id: 'ASTHMA', code: 'AST-220', short: 'Asthma', name: 'Asthma', drug: 'Twice-daily controller inhaler, smart rescue inhaler',
  ages: ['child', 'adult', 'older'], mix: [0.35, 0.45, 0.2],
  endpoint: { name: 'Rescue inhaler puffs per week', unit: 'puffs', better: 'lower', fmt: (v) => v.toFixed(1), diffUnit: 'puffs', diffText: 'fewer rescue puffs a week with the drug', domain: [0, 30], ticks: [0, 10, 20, 30], foot: 'Counted automatically by the smart inhaler cap.' },
  safety: { name: 'Severe attacks' },
  defaults: { arm: 'drug', dose: 400, pollen: 0.5, exercise: true, intensity: 0.7, exerciseAt: hm(17), smoke: false, missedDose: false, n: 100, days: 7, seed: 3 },
  participant(key, r, j = 0) {
    const p = AS_P[key], J = (s) => j ? LN(r, s) : 1;
    return { key, fev: p.fev + (j ? gauss(r) * 5 : 0), react: p.react * J(0.2), inf: p.inf * J(0.3), rr: p.rr, resp: J(0.45) };
  },
  simulate(pt, cfg, o = {}) {
    const days = o.days || 1, trace = !!o.trace, r = o.r || rng(cfg.seed), ev = o.events || [], T = days * 1440;
    const tr = trace ? { fev: new Float32Array(T), B: new Float32Array(T), inf: new Float32Array(T), puff: new Uint8Array(T), rr: new Float32Array(T), pollen: new Float32Array(T), ex: new Uint8Array(T), ctrl: new Uint8Array(T), base: new Float32Array(T) } : null;
    const doses = []; for (let d = 0; d < days; d++) for (const h of [8, 20]) { const missed = days > 1 ? r() < 0.12 : (cfg.missedDose); if (!missed) doses.push(d * 1440 + h * 60); }
    const walks = []; if (cfg.exercise) for (let d = 0; d < days; d++) walks.push({ t: d * 1440 + cfg.exerciseAt, min: 30, k: cfg.intensity });
    for (const e of ev) if (e.type === 'walk') walks.push({ t: e.t, min: e.min || 30, k: e.k || 0.7 });
    const smokes = []; if (cfg.smoke) for (let d = 0; d < days; d++) smokes.push(d * 1440 + hm(20));
    for (const e of ev) if (e.type === 'trigger') smokes.push(e.t);
    const manual = ev.filter(e => e.type === 'puff').map(e => e.t);
    const pDay = []; for (let d = 0; d < days; d++) pDay.push(days > 1 ? Math.min(1, Math.max(0, cfg.pollen + gauss(r) * 0.2)) : cfg.pollen);
    const onDrug = cfg.arm === 'drug'; let ICS = onDrug ? cfg.dose / 400 * 1.2 : 0;
    let inf = pt.inf * (onDrug ? Math.max(0.15, 1 - 0.6 * emax(ICS * 400, 260) * pt.resp) : 0.95), B = 0.05;
    let puffs = 0, lastPuff = -999, severe = 0, sevRun = 0, post = 0, smokeLoad = 0, di = 0;
    for (let t = 0; t < T; t++) {
      const tod = t % 1440, d = Math.floor(t / 1440);
      while (di < doses.length && doses[di] <= t) { if (cfg.arm === 'drug') ICS += cfg.dose / 400; di++; }
      ICS *= Math.exp(-1 / (10 * 60));
      const e = emax(ICS * 400, 260) * pt.resp;
      const target = pt.inf * (cfg.arm === 'drug' ? Math.max(0.15, 1 - 0.6 * e) : 0.95);
      inf += (target - inf) / (36 * 60) + gauss(r) * 0.0006;
      const outdoors = tod >= hm(7) && tod < hm(21);
      const pol = outdoors ? pDay[d] : pDay[d] * 0.25;
      let ex = 0; for (const w of walks) { if (t >= w.t && t < w.t + w.min) ex = w.k; if (t === w.t + w.min) post = Math.max(post, w.k); }
      for (const s of smokes) if (t === s) smokeLoad += 1;
      smokeLoad *= Math.exp(-1 / 40);
      post *= Math.exp(-1 / 25);
      const react = pt.react * (1 + 1.4 * inf) * (cfg.arm === 'drug' ? 1 - 0.3 * e : 1);
      const drive = DRV * react * (pol * 0.0011 + ex * 0.0035 + post * 0.006 + smokeLoad * 0.006);
      B += drive - B / 75 + gauss(r) * 0.0012;
      B = Math.max(0, Math.min(1.2, B));
      const circ = -4 * Math.exp(-(((tod - hm(4)) / 120) ** 2));
      let fev = pt.fev * (1 - 0.14 * inf) - 38 * B + circ;
      let puff = 0;
      const base = pt.fev * (1 - 0.14 * inf), want = fev < base * 0.8 && t - lastPuff > 40 && tod >= hm(6) - 30;
      if (want || manual.includes(t)) { puff = 2; puffs += 2; lastPuff = t; B *= 0.35; fev = pt.fev * (1 - 0.14 * inf) - 38 * B + circ; }
      if (fev < 50) { sevRun++; if (sevRun === 30) severe++; } else sevRun = 0;
      if (trace) { tr.fev[t] = Math.max(20, fev); tr.B[t] = B; tr.inf[t] = inf; tr.puff[t] = puff; tr.rr[t] = pt.rr + 14 * B + ex * 10; tr.pollen[t] = pol; tr.ex[t] = ex > 0 ? 1 : 0; tr.ctrl[t] = doses.includes(t) && cfg.arm === 'drug' ? 1 : 0; tr.base[t] = base; }
    }
    return { value: puffs / days * 7, safety: severe, trace: tr };
  },
};

export const TRIALS = { T1D, HTN, AFIB };   // asthma model kept above but not offered
export const ORDER = ['T1D', 'HTN', 'AFIB'];

/* ---------------- Generic virtual cohort ---------------- */
export function runCohort(id, cfg) {
  const t0 = (typeof performance !== 'undefined' ? performance : Date).now();
  const TR = TRIALS[id], r = rng(cfg.seed * 7919 + 13), out = { drug: [], placebo: [] };
  const [c, a] = TR.mix;
  for (let i = 0; i < cfg.n; i++) {
    const u = r(), key = u < c ? 'child' : u < c + a ? 'adult' : 'older';
    const pt = TR.participant(key, r, 1), arm = i % 2 === 0 ? 'drug' : 'placebo';
    const res = TR.simulate(pt, { ...cfg, arm }, { days: cfg.days, r: rng(cfg.seed * 1000 + i) });
    out[arm].push({ key, v: res.value, s: res.safety });
  }
  const st = (x) => { const m = x.reduce((s, y) => s + y.v, 0) / x.length, v = x.reduce((s, y) => s + (y.v - m) ** 2, 0) / Math.max(1, x.length - 1); return { m, sd: Math.sqrt(v), n: x.length }; };
  const A = st(out.drug), B = st(out.placebo), sign = TR.endpoint.better === 'higher' ? 1 : -1;
  const diff = (A.m - B.m) * sign, se = Math.sqrt(A.sd ** 2 / A.n + B.sd ** 2 / B.n) || 1e-9, z = diff / se;
  const p = 2 * (1 - phi(Math.abs(z))), sdp = Math.sqrt((A.sd ** 2 + B.sd ** 2) / 2) || 1e-9, d = diff / sdp;
  const power = diff > 0 ? phi(Math.abs(d) * Math.sqrt(cfg.n / 4) - 1.96) : 0.025;
  const sub = {};
  for (const k of TR.ages) { const x = out.drug.filter(y => y.key === k), y = out.placebo.filter(z => z.key === k); if (x.length > 1 && y.length > 1) sub[k] = (st(x).m - st(y).m) * sign; }
  const saf = (x) => x.reduce((s, y) => s + y.s, 0);
  return { A, B, diff, lo: diff - 1.96 * se, hi: diff + 1.96 * se, p, power, sub, safA: saf(out.drug), safB: saf(out.placebo),
    drug: out.drug.map(x => [x.key, x.v]), placebo: out.placebo.map(x => [x.key, x.v]), ms: (typeof performance !== 'undefined' ? performance : Date).now() - t0 };
}
