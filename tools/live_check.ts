/** Live engine against the OpenFAST results of the same 170 m model. Usage: node tools/live_check.ts  -> src/data/live_check.json */
import { readFileSync, writeFileSync } from 'node:fs';
import { Engine, LIVE_DEFAULTS, bAt, rAt, FRAME_DT } from '../src/live/engine.ts';

const json = (f: string) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));
const harm = (a: number[], n: number) => {
  let c = 0, s = 0;
  a.forEach((v, i) => { c += v * Math.cos(2 * Math.PI * n * i / a.length); s += v * Math.sin(2 * Math.PI * n * i / a.length); });
  return n ? 2 * Math.hypot(c, s) / a.length : c / a.length;
};

export function steady(winds: number[]) {
  const pc = json('results/f2/power_curve.json').curve as Record<string, number>[];
  return winds.map((wind) => {
    const o = pc.find((c) => c.wind === wind)!;
    const e = new Engine({ ...LIVE_DEFAULTS, wind, hold: 'speed', rpm: o.rpm, pitch: o.pitch_deg });
    e.run(60 / FRAME_DT);
    const n = Math.round(60 / o.rpm / FRAME_DT), m = { power: 0, thrust: 0, flap: 0, tip: 0 };
    e.run(n, (f) => { m.power += f[rAt('power')] / n; m.thrust += f[rAt('thrust')] / n; m.flap += f[bAt(0, 'mOop')] / n; m.tip += f[bAt(0, 'tipOop')] / n; });
    return { wind, live: m, openfast: { power: o.P_aero_W, thrust: o.thrust_N, flap: o.root_flap_Nm, tip: o.tip_defl_m } };
  });
}

export const NAMES = { RootMyc1: 'Out-of-plane root moment', RootMxc1: 'In-plane root moment', OoPDefl1: 'Tip deflection', LSSTipMys: 'Tilt moment', LSSTipMzs: 'Yaw moment' };
export function azimuthal(keys: string[]) {
  const X = json('src/data/experiments.json').cases;
  return keys.map((key) => {
    const m = key.match(/v(\d+)_s([+-][\d.]+)_t(\d)_g(\d)_m0_f(\d)/)!;
    const e = new Engine({ ...LIVE_DEFAULTS, wind: +m[1], shear: +m[2], tower: m[3] === '1', gravity: m[4] === '1', flexTower: m[5] === '1', hold: 'speed', pitch: m[1] === '15' ? 13.27 : 0 });
    e.run(70 / FRAME_DT);
    const N = 128, cnt = new Array(N).fill(0), acc: Record<string, number[]> = Object.fromEntries(Object.keys(NAMES).map((n) => [n, new Array(N).fill(0)]));
    e.run(Math.round(4 * 60 / 8.83 / FRAME_DT), (f) => {
      const i = Math.round(f[bAt(0, 'azimuth')] / 360 * N) % N;
      cnt[i]++;
      acc.RootMyc1[i] += f[bAt(0, 'mOop')] / 1e3; acc.RootMxc1[i] += f[bAt(0, 'mIp')] / 1e3; acc.OoPDefl1[i] += f[bAt(0, 'tipOop')];
      acc.LSSTipMys[i] += f[rAt('tilt')] / 1e3; acc.LSSTipMzs[i] += f[rAt('yaw')] / 1e3;
    });
    const out: Record<string, { live: number[]; openfast: number[] }> = {};
    for (const n of Object.keys(NAMES)) {
      const a = acc[n].map((v, i) => v / Math.max(1, cnt[i]));
      out[n] = { live: [0, 1, 2, 3, 6].map((h) => harm(a, h)), openfast: [0, 1, 2, 3, 6].map((h) => harm(X[key].series[n], h)) };
    }
    return { key, wind: +m[1], shear: +m[2], tower: m[3] === '1', gravity: m[4] === '1', signals: out };
  });
}

if (process.argv[1]?.endsWith('live_check.ts')) {
  const r = (v: unknown): unknown => (typeof v === 'number' ? Number(v.toPrecision(4)) : Array.isArray(v) ? v.map(r) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, r(x)])) : v);
  const keys = Object.keys(json('src/data/experiments.json').cases).filter((k) => k.includes('_m0_'));
  const out = { steady: steady([5, 7, 8, 9, 10, 12, 15, 20, 24]), azimuthal: azimuthal(keys), harmonics: [0, 1, 2, 3, 6], names: NAMES };
  writeFileSync(new URL('../src/data/live_check.json', import.meta.url), JSON.stringify(r(out)));
  const pct = (a: number, b: number) => `${(100 * (a / b - 1)).toFixed(1)} %`.padStart(8);
  for (const s of out.steady) console.log(String(s.wind).padStart(3), 'power', pct(s.live.power, s.openfast.power), 'thrust', pct(s.live.thrust, s.openfast.thrust), 'root moment', pct(s.live.flap, s.openfast.flap), 'tip', (s.live.tip - s.openfast.tip).toFixed(2), 'm');
  for (const c of out.azimuthal) {
    console.log(c.key);
    for (const [n, v] of Object.entries(c.signals)) console.log('  ', n.padEnd(10), 'live', v.live.map((x) => x.toFixed(1)).join(' '), '| OpenFAST', v.openfast.map((x) => x.toFixed(1)).join(' '));
  }
}
