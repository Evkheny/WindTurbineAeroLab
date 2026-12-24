/** Automatic search of a partial-wake case with contrasted blade states. Only inflow/operation
 *  parameters are varied (inside the documented limits); coefficients and loads are never touched. */
import { simulate, DEFAULTS, SI, secIdx, type SimParams } from '../src/physics/sim.ts';
import { rng } from '../src/physics/wind.ts';

export function score(p: SimParams) {
  const d = simulate(p);
  let best = { s: 0, frame: 0, sec: 0, f: [1, 1, 1], order: [0, 1, 2] };
  for (let i = 0; i < d.ns; i++) {
    const mu = d.r[i] / 85;
    if (mu < 0.28 || mu > 0.92) continue;
    for (let k = 0; k < d.n; k += 6) {
      const f = [0, 1, 2].map((b) => d.sec[secIdx(d, k, b, i, SI.f)]);
      const o = [0, 1, 2].sort((a, b) => f[a] - f[b]);
      const lo = f[o[0]], mid = f[o[1]], hi = f[o[2]];
      const s = (hi - lo) + 0.6 * Math.max(0, 0.25 - Math.abs(mid - (lo + hi) / 2)) + (lo < 0.5 ? 0.25 : 0) + (hi > 0.85 ? 0.15 : 0) + 0.15 * mu;
      if (s > best.s) best = { s, frame: k, sec: i, f, order: o };
    }
  }
  return { ...best, t: best.frame * d.dt, mu: d.r[best.sec] / 85, pitch: d.pitch };
}

const r = rng(3), pick = (a: number, b: number) => +(a + (b - a) * r()).toFixed(2);
const out: { s: number; p: Partial<SimParams>; info: unknown }[] = [];
for (let n = 0; n < 160; n++) {
  const o: Partial<SimParams> = {
    uinf: pick(11, 16), lateralD: pick(0.3, 0.7) * (r() < 0.5 ? 1 : -1), shear: pick(0.15, 0.35), autoPitch: false,
    pitch: pick(-1, 4), rpm: pick(7.5, 8.83), yaw: pick(-15, 15), ct: pick(0.75, 0.88), spacingD: pick(4, 6), revs: 8, spinRevs: 2,
  };
  const s = score({ ...DEFAULTS, ...o });
  out.push({ s: s.s, p: o, info: s });
}
out.sort((a, b) => b.s - a.s);
console.log(JSON.stringify(out.slice(0, 5), null, 0).replaceAll('},{"s"', '},\n{"s"'));
