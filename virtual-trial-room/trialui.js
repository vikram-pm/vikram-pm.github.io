// Per-trial interface: controls, presets, live events, readouts, chart, monitor and 3D callouts.
export const hhmm = (m) => String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(Math.floor(m % 60)).padStart(2, '0');
const lvl = (v, names) => names[Math.min(names.length - 1, Math.floor(v * names.length - 1e-9))];
const avg = (a, from, to, f = (x) => x) => { let s = 0, n = 0; for (let i = from; i <= to; i++) { const v = f(a[i], i); if (v !== null) { s += v; n++; } } return n ? s / n : 0; };
const C = { green: '--green', orange: '--orange', red: '--red', blue: '--blue' };
const MON = { green: '#30d158', orange: '#ff9f0a', red: '#ff453a', blue: '#64d2ff', white: '#f2f2f7' };
const walk = (at) => [{ k: 'exercise', type: 'switch', label: `45-minute walk at ${at}` }, { k: 'intensity', type: 'range', label: 'Pace', min: 0.2, max: 1, step: 0.1, fmt: (v) => v < 0.45 ? 'Easy' : v < 0.75 ? 'Moderate' : 'Brisk', dependsOn: 'exercise' }];

export const UI = {
  T1D: {
    gain: (a) => `adds ${a} of time in range`,
    profileLabel: { child: 'Child, 11', adult: 'Adult, 40', older: 'Older, 70' },
    sections: [
      { title: 'Study drug', items: [{ k: 'dose', type: 'range', label: 'Daily dose', min: 0, max: 2, step: 0.1, fmt: (v) => v.toFixed(1) + ' mg' }] },
      { title: 'Meals', items: [
        { k: 'breakfast', type: 'range', label: 'Breakfast at 07:30', min: 0, max: 120, step: 5, fmt: (v) => v ? v + ' g carbs' : 'Skipped' },
        { k: 'lunch', type: 'range', label: 'Lunch at 12:30', min: 0, max: 120, step: 5, fmt: (v) => v ? v + ' g carbs' : 'Skipped' },
        { k: 'dinner', type: 'range', label: 'Dinner at 18:30', min: 0, max: 120, step: 5, fmt: (v) => v ? v + ' g carbs' : 'Skipped' },
        { k: 'missedBolus', type: 'switch', label: 'Forgets the lunch dose' }] },
      { title: 'Activity', items: walk('17:00') },
    ],
    advanced: [
      { k: 'target', type: 'range', label: 'Pump glucose target', min: 5, max: 8, step: 0.1, fmt: (v) => v.toFixed(1) + ' mmol/L' },
      { k: 'gain', type: 'range', label: 'Pump correction strength', min: 0.4, max: 1.8, step: 0.1, fmt: (v) => v < 0.8 ? 'Gentle' : v < 1.3 ? 'Standard' : 'Aggressive' }],
    presets: [
      { id: 'typical', label: 'Typical day', note: 'Three meals and an afternoon walk.', set: {} },
      { id: 'dinner', label: 'Big dinner', note: 'A heavy 115 g dinner tests the evening response.', set: { dinner: 115 } },
      { id: 'forgot', label: 'Forgot a dose', note: 'No insulin dose at lunch. The pump has to catch up alone.', set: { missedBolus: true } },
      { id: 'active', label: 'Active day', note: 'A brisk walk raises the risk of a low afterwards.', set: { intensity: 1 } },
      { id: 'skip', label: 'Skipped breakfast', note: 'No breakfast, so the morning stays low and flat.', set: { breakfast: 0 } }],
    events: [
      { id: 'snack', label: 'Snack now', icon: 'snack', make: (t) => ({ t, type: 'snack', g: 25 }), toast: (t) => `${hhmm(t)} · 25 g snack, no insulin dose` },
      { id: 'walk', label: 'Walk now', icon: 'walk', make: (t) => ({ t, type: 'walk', min: 30, k: 0.7 }), toast: (t) => `${hhmm(t)} · 30-minute walk started` }],
    strip: null, readEvery: 5, devices: ['CGM', 'Pump'],
    legend: [['--blue', 'Sensor glucose'], ['--ter', 'Blood glucose', true], ['#32ade6', 'Insulin']],
    chart: (tr) => ({ lo: 2, hi: 20, band: [3.9, 10], ticks: [3.9, 10], main: tr.cgm, step: 5, ghost: tr.G, bars: tr.rate, barMax: 4, barColor: 'rgba(50,173,230,.45)', marks: tr.bolus, markColor: '#1a8fc4', shade: tr.ex, shadeColor: 'rgba(255,159,10,.10)' }),
    hud(tr, T, css) {
      const i5 = T - (T % 5), g = tr.cgm[i5], s = (g - tr.cgm[Math.max(0, i5 - 15)]) / 15;
      const [st, col] = g < 3.9 ? ['Low · pump paused', 'red'] : g > 10 ? ['Above range', 'orange'] : ['In range', 'green'];
      let inr = 0; for (let m = 0; m <= T; m++) if (tr.G[m] >= 3.9 && tr.G[m] <= 10) inr++;
      return { label: 'Sensor glucose', value: g.toFixed(1), unit: 'mmol/L', arrow: s > 0.06 ? '↑' : s > 0.025 ? '↗' : s < -0.06 ? '↓' : s < -0.025 ? '↘' : '→', status: st, color: css(C[col]), mon: MON[col],
        minis: [[tr.iob[T].toFixed(1) + ' U', 'Insulin on board'], [tr.rate[T] < 0.01 ? 'Paused' : tr.rate[T].toFixed(2) + ' U/h', 'Pump rate'], [Math.round(inr / (T + 1) * 100) + '%', 'In range today']],
        monTitle: 'CGM  mmol/L', monRows: [['HR', String(70 + Math.round(6 * Math.sin(T / 37)) + (tr.ex[T] ? 28 : 0)), MON.green], ['PUMP U/h', tr.rate[T] < 0.01 ? 'PAUSE' : tr.rate[T].toFixed(2), MON.blue], ['IOB U', tr.iob[T].toFixed(1), MON.blue], ['TIME', hhmm(T), MON.white]] };
    },
    hr: (tr, T) => 70 + 6 * Math.sin(T / 37) + (tr.ex[T] ? 28 : 0), af: () => false,
  },

  HTN: {
    gain: (a) => `lowers average blood pressure by ${a}`,
    profileLabel: { child: 'Child, 11', adult: 'Adult, 52', older: 'Older, 70' },
    sections: [
      { title: 'Study drug', items: [{ k: 'dose', type: 'range', label: 'Tablet at 08:00', min: 0, max: 40, step: 5, fmt: (v) => v + ' mg' }, { k: 'missedDose', type: 'switch', label: "Forgets today's tablet" }] },
      { title: 'Daily life', items: [
        { k: 'salt', type: 'range', label: 'Salt eaten today', min: 2, max: 15, step: 1, fmt: (v) => `${v} g · ${v <= 5 ? 'low' : v <= 9 ? 'typical' : 'high'}` },
        { k: 'stress', type: 'range', label: 'Work stress, 09:00–17:00', min: 0, max: 1, step: 0.1, fmt: (v) => v < 0.25 ? 'Calm' : v < 0.65 ? 'Moderate' : 'High' }] },
      { title: 'Activity', items: walk('17:00') },
    ],
    advanced: [],
    presets: [
      { id: 'typical', label: 'Typical day', note: 'Usual salt, a moderate workday and an evening walk.', set: {} },
      { id: 'salty', label: 'Salty food', note: '13 g of salt pushes pressure up through the afternoon and evening.', set: { salt: 13 } },
      { id: 'stress', label: 'Stressful workday', note: 'High stress adds spikes during working hours.', set: { stress: 1 } },
      { id: 'missed', label: 'Missed tablet', note: "No tablet today. Yesterday's dose slowly wears off.", set: { missedDose: true } },
      { id: 'active', label: 'Active day', note: 'Pressure rises during a brisk walk, then dips below normal for hours.', set: { intensity: 1 } }],
    events: [
      { id: 'stress', label: 'Stress spike', icon: 'bolt', make: (t) => ({ t, type: 'stress' }), toast: (t) => `${hhmm(t)} · Sudden stress, adrenaline rises` },
      { id: 'walk', label: 'Walk now', icon: 'walk', make: (t) => ({ t, type: 'walk', min: 30, k: 0.7 }), toast: (t) => `${hhmm(t)} · 30-minute walk started` }],
    strip: 'pressure', readEvery: 30, devices: ['Watch'],
    legend: [['--blue', 'Systolic'], ['--ter', 'Diastolic', true], ['#ff6482', 'Heart rate']],
    chart: (tr) => ({ lo: 50, hi: 190, band: [90, 130], ticks: [90, 130, 160], main: tr.sbp, step: 3, ghost: tr.dbp, dots: tr.read, bars: tr.hr, barBase: 40, barMax: 160, barColor: 'rgba(255,100,130,.4)', shade: tr.ex, shadeColor: 'rgba(255,159,10,.10)' }),
    hud(tr, T, css) {
      let k = T - (T % 30); const s = Math.round(tr.read[k] || tr.sbp[k]), d = Math.round(tr.dbp[k]);
      const prev = tr.read[Math.max(0, k - 30)] || s;
      const [st, col] = s < 100 ? ['Low', 'orange'] : s < 130 ? ['Normal', 'green'] : s < 140 ? ['Elevated', 'orange'] : ['High', 'red'];
      const mean = avg(tr.read, 0, T, (v) => v ? v : null);
      return { label: 'Blood pressure', value: `${s}/${d}`, unit: 'mmHg', arrow: s - prev > 5 ? '↗' : prev - s > 5 ? '↘' : '→', status: st, color: css(C[col]), mon: MON[col],
        minis: [[Math.round(tr.hr[T]) + ' bpm', 'Heart rate'], [Math.round(mean || s) + '', "Today's average"], [(30 - (T % 30)) + ' min', 'Next reading']],
        monTitle: 'NIBP  mmHg', monRows: [['HR', String(Math.round(tr.hr[T])), MON.green], ['MAP', String(Math.round((s + 2 * d) / 3)), MON.blue], ['AVG SYS', String(Math.round(mean || s)), MON.white], ['TIME', hhmm(T), MON.white]] };
    },
    hr: (tr, T) => tr.hr[T], af: () => false,
  },

  AFIB: {
    gain: (a) => `cuts time in AFib by ${a}`,
    profileLabel: { child: 'Child, 11', adult: 'Adult, 52', older: 'Older, 70' },
    sections: [
      { title: 'Study drug', items: [{ k: 'dose', type: 'range', label: 'Tablet at 08:00 and 20:00', min: 0, max: 600, step: 50, fmt: (v) => v + ' mg' }, { k: 'missedDose', type: 'switch', label: 'Forgets the morning tablet' }] },
      { title: 'Triggers', items: [
        { k: 'alcohol', type: 'range', label: 'Drinks with dinner', min: 0, max: 6, step: 1, fmt: (v) => v ? `${v} drink${v > 1 ? 's' : ''}` : 'None' },
        { k: 'sleep', type: 'range', label: 'Sleep last night', min: 4, max: 9, step: 0.5, fmt: (v) => v + ' h' },
        { k: 'caffeine', type: 'range', label: 'Coffees', min: 0, max: 5, step: 1, fmt: (v) => v ? String(v) : 'None' }] },
      { title: 'Activity', items: walk('17:00') },
    ],
    advanced: [],
    presets: [
      { id: 'typical', label: 'Typical day', note: 'Two drinks with dinner, normal sleep, an evening walk.', set: {} },
      { id: 'night', label: 'Night out', note: 'Five drinks make an episode much more likely after 20:00.', set: { alcohol: 5 } },
      { id: 'sleep', label: 'Poor sleep', note: 'Only 4.5 hours of sleep raises the risk all day.', set: { sleep: 4.5 } },
      { id: 'missed', label: 'Missed tablet', note: 'The morning tablet is skipped, so drug levels dip by afternoon.', set: { missedDose: true } },
      { id: 'quiet', label: 'Quiet day', note: 'No alcohol, one coffee and no exercise.', set: { alcohol: 0, caffeine: 1, exercise: false } }],
    events: [
      { id: 'coffee', label: 'Coffee now', icon: 'cup', make: (t) => ({ t, type: 'coffee' }), toast: (t) => `${hhmm(t)} · Strong coffee` },
      { id: 'walk', label: 'Walk now', icon: 'walk', make: (t) => ({ t, type: 'walk', min: 30, k: 0.7 }), toast: (t) => `${hhmm(t)} · 30-minute walk started` }],
    strip: 'ecg', readEvery: 5, devices: ['ECG'],
    legend: [['--blue', 'Heart rate'], ['#ff453a', 'AFib episode'], ['#bf5af2', 'Trigger load']],
    chart: (tr) => ({ lo: 30, hi: 180, band: [50, 100], ticks: [50, 100, 150], main: tr.hr, step: 3, bars: tr.trig, barBase: 1, barMax: 4, barColor: 'rgba(191,90,242,.35)', shade: tr.af, shadeColor: 'rgba(255,69,58,.14)', shade2: tr.ex, shade2Color: 'rgba(255,159,10,.10)' }),
    hud(tr, T, css) {
      const hr = Math.round(avg(tr.hr, Math.max(0, T - 2), T)), af = tr.af[T];
      const [st, col] = af ? ['Atrial fibrillation', 'red'] : hr < 45 ? ['Slow heart rate', 'orange'] : ['Normal rhythm', 'green'];
      let afm = 0, ep = 0; for (let m = 0; m <= T; m++) { afm += tr.af[m]; if (tr.af[m] && (m === 0 || !tr.af[m - 1])) ep++; }
      const lvl = Math.min(100, Math.round(tr.conc[T] / 4.2));
      return { label: 'Heart rhythm', value: String(hr), unit: 'bpm', arrow: af ? '⚡︎' : '♥︎', status: st, color: css(C[col]), mon: MON[col],
        minis: [[(afm / (T + 1) * 100).toFixed(1) + '%', 'AFib today'], [String(ep), 'Episodes today'], [lvl + '%', 'Drug level']],
        monTitle: af ? 'ECG  AFIB' : 'ECG  SINUS', monRows: [['HR', String(hr), MON[col]], ['RHYTHM', af ? 'AF' : 'SR', MON[col]], ['AF TODAY', (afm / (T + 1) * 100).toFixed(1) + '%', MON.white], ['TIME', hhmm(T), MON.white]] };
    },
    hr: (tr, T) => tr.hr[T], af: (tr, T) => !!tr.af[T],
  },

  ASTHMA: {
    gain: (a) => `cuts rescue-inhaler use by ${a} a week`,
    profileLabel: { child: 'Child, 11', adult: 'Adult, 40', older: 'Older, 70' },
    sections: [
      { title: 'Study drug', items: [{ k: 'dose', type: 'range', label: 'Controller inhaler, twice daily', min: 0, max: 800, step: 100, fmt: (v) => v + ' µg' }, { k: 'missedDose', type: 'switch', label: 'Skips the controller today' }] },
      { title: 'Environment', items: [
        { k: 'pollen', type: 'range', label: 'Pollen outdoors', min: 0, max: 1, step: 0.1, fmt: (v) => lvl(Math.max(0.01, v), ['Low', 'Moderate', 'High', 'Very high']) },
        { k: 'smoke', type: 'switch', label: 'Smoky room at 20:00' }] },
      { title: 'Activity', items: [{ k: 'exercise', type: 'switch', label: '30-minute run at 17:00' }, { k: 'intensity', type: 'range', label: 'Effort', min: 0.2, max: 1, step: 0.1, fmt: (v) => v < 0.45 ? 'Easy' : v < 0.75 ? 'Moderate' : 'Hard, cold air', dependsOn: 'exercise' }] },
    ],
    advanced: [],
    presets: [
      { id: 'typical', label: 'Typical day', note: 'Moderate pollen and an evening run.', set: {} },
      { id: 'pollen', label: 'High pollen', note: 'Very high pollen keeps airways irritated all day.', set: { pollen: 0.9 } },
      { id: 'run', label: 'Cold-air run', note: 'Hard exercise in cold air narrows airways just after the run.', set: { intensity: 1 } },
      { id: 'smoke', label: 'Smoky evening', note: 'Smoke at 20:00 is a sudden, strong trigger.', set: { smoke: true } },
      { id: 'missed', label: 'Missed controller', note: 'No controller doses today. Inflammation builds back slowly.', set: { missedDose: true } }],
    events: [
      { id: 'trigger', label: 'Trigger now', icon: 'wind', make: (t) => ({ t, type: 'trigger' }), toast: (t) => `${hhmm(t)} · Smoke and dust exposure` },
      { id: 'puff', label: 'Use inhaler', icon: 'puff', make: (t) => ({ t, type: 'puff' }), toast: (t) => `${hhmm(t)} · 2 rescue puffs logged` }],
    strip: 'breath', readEvery: 5, devices: ['Inhaler'],
    legend: [['--blue', 'Lung function'], ['#5ac8fa', 'Rescue puffs'], ['#ffd60a', 'Pollen']],
    chart: (tr) => ({ lo: 30, hi: 105, band: [tr.base[0] * 0.8, 100], ticks: [50, Math.round(tr.base[0] * 0.8), 100], main: tr.fev, step: 3, bars: tr.pollen, barMax: 1, barColor: 'rgba(255,214,10,.35)', marks: tr.puff, markColor: '#0a84ff', shade: tr.ex, shadeColor: 'rgba(255,159,10,.10)' }),
    hud(tr, T, css) {
      const f = tr.fev[T], b = tr.base[T], drop = 1 - f / b;
      const [st, col] = f < 50 ? ['Severe attack', 'red'] : drop > 0.2 ? ['Airways narrowed', 'red'] : drop > 0.1 ? ['Tightening', 'orange'] : ['Well controlled', 'green'];
      let p = 0; for (let m = 0; m <= T; m++) p += tr.puff[m];
      const inf = tr.inf[T];
      return { label: 'Lung function, FEV1', value: Math.round(f) + '', unit: '% predicted', arrow: tr.fev[T] - tr.fev[Math.max(0, T - 20)] > 2 ? '↗' : tr.fev[Math.max(0, T - 20)] - tr.fev[T] > 2 ? '↘' : '→', status: st, color: css(C[col]), mon: MON[col],
        minis: [[String(p), 'Rescue puffs today'], [Math.round(tr.rr[T]) + '/min', 'Breathing rate'], [inf < 0.3 ? 'Low' : inf < 0.55 ? 'Moderate' : 'High', 'Inflammation']],
        monTitle: 'FEV1  % pred', monRows: [['RESP', String(Math.round(tr.rr[T])), MON.green], ['SpO2', String(Math.round(98 - 9 * Math.max(0, tr.B[T] - 0.3))), MON.blue], ['PUFFS', String(p), MON.white], ['TIME', hhmm(T), MON.white]] };
    },
    hr: (tr, T) => 72 + 20 * tr.B[T] + (tr.ex[T] ? 40 : 0), af: () => false,
  },
};
