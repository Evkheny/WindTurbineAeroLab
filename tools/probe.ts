import { simulate, DEFAULTS, SI, BI, secIdx, bladeIdx } from '../src/physics/sim.ts';
const over = process.argv[2] ? JSON.parse(process.argv[2]) : {};
const t0 = Date.now();
const d = simulate({ ...DEFAULTS, ...over });
console.log('ms', Date.now() - t0, 'frames', d.n, 'pitch', d.pitch.toFixed(2));
let P = 0, T = 0; for (let k = 0; k < d.n; k++) { P += d.rotor[k * 7 + 1]; T += d.rotor[k * 7 + 2]; }
console.log('P MW', (P / d.n / 1e6).toFixed(2), 'T kN', (T / d.n / 1e3).toFixed(0));
for (const mu of [0.25, 0.4, 0.55, 0.7, 0.85, 0.95]) {
  const i = d.r.findIndex((r) => r >= mu * 85);
  let a0 = 99, a1 = -99, f0 = 1, v = 0;
  for (let k = 0; k < d.n; k++) for (let b = 0; b < 3; b++) {
    const al = d.sec[secIdx(d, k, b, i, SI.alpha)], f = d.sec[secIdx(d, k, b, i, SI.f)];
    a0 = Math.min(a0, al); a1 = Math.max(a1, al); f0 = Math.min(f0, f); if (d.sec[secIdx(d, k, b, i, SI.tau)] >= 0) v++;
  }
  console.log('mu', mu, 'alpha', a0.toFixed(1), a1.toFixed(1), 'fmin', f0.toFixed(2), 'vortexSamples', v);
}
let tip = 0, m = 0; for (let k = 0; k < d.n; k++) { tip = Math.max(tip, Math.abs(d.blade[bladeIdx(k, 0, BI.tipFlap)])); m = Math.max(m, d.blade[bladeIdx(k, 0, BI.aeroFlap)]); }
console.log('tip flap max', tip.toFixed(2), 'Mflap max MNm', (m / 1e6).toFixed(1));
