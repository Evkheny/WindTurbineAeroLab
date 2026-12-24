import { describe, it, expect, afterAll } from 'vitest';
import { writeFileSync } from 'node:fs';
import { CFG, R, DEG, makeSections } from '../src/physics/turbine.ts';
import { simulate, DEFAULTS, SI, BI, RI, secIdx, bladeIdx, type SimData, type SimParams } from '../src/physics/sim.ts';
import { spectrum } from '../src/physics/spectrum.ts';
import { wakeShape, makeWind } from '../src/physics/wind.ts';
import { sectionCoef, newStall, type Coef } from '../src/physics/aero.ts';

const results: string[] = [];
const report = (s: string) => results.push(s);
afterAll(() => writeFileSync('tests/results.txt', results.join('\n') + '\n'));

const UNIFORM: SimParams = { ...DEFAULTS, wake: false, shear: 0, ti: 0, meander: 0, gravity: false, autoPitch: false, pitch: 3, revs: 4, spinRevs: 4 };
const sec = (d: SimData, k: number, b: number, i: number, ch: keyof typeof SI) => d.sec[secIdx(d, k, b, i, SI[ch])];
const meanSec = (d: SimData, i: number, ch: keyof typeof SI) => { let s = 0; for (let k = 0; k < d.n; k++) s += sec(d, k, 0, i, ch); return s / d.n; };
const meanR = (d: SimData, ch: keyof typeof RI) => { let s = 0; for (let k = 0; k < d.n; k++) s += d.rotor[k * 7 + RI[ch]]; return s / d.n; };

describe('geometry', () => {
  it('dimensions and periods', () => {
    expect(CFG.rotorDiameter).toBe(170);
    expect(CFG.towerHeight).toBe(111);
    expect(CFG.hubHeight).toBe(115);
    expect(CFG.hubHeight - R).toBe(30);
    expect(CFG.hubHeight + R).toBe(200);
    expect(60 / CFG.ratedRotorRpm).toBeCloseTo(6.795, 3);
    const f1 = CFG.ratedRotorRpm / 60;
    expect([1, 2, 3, 6, 9].map((n) => +(n * f1).toFixed(4))).toEqual([0.1472, 0.2943, 0.4415, 0.883, 1.3245]);
    const s = makeSections();
    expect(s.length).toBe(40);
    expect(s.reduce((a, b) => a + b.dr, 0)).toBeCloseTo(R - CFG.hubRadius, 9);
    report(`Geometry: D=170 m, tower 111 m, hub 115 m, tip 30..200 m, period ${(60 / 8.83).toFixed(3)} s; 40 sections over ${R - CFG.hubRadius} m.`);
  });
});

describe('aerodynamics', () => {
  const u = simulate(UNIFORM);
  it('TEST 1 symmetry in uniform inflow', () => {
    const i = 28, step = Math.round(u.n / (u.params.revs * 3)); // one third of a revolution
    let worst = 0;
    for (let b = 0; b < 3; b++) for (let k = 0; k < u.n; k += 37) worst = Math.max(worst, Math.abs(sec(u, k, b, i, 'alpha') - sec(u, k, 0, i, 'alpha')));
    expect(worst).toBeLessThan(0.05);
    for (let b = 0; b < 3; b++) expect(u.blade[bladeIdx(100, b, BI.aeroFlap)] / u.blade[bladeIdx(100, 0, BI.aeroFlap)]).toBeCloseTo(1, 3);
    report(`TEST 1 uniform inflow: max blade-to-blade AoA difference ${worst.toExponential(2)} deg (${step} frames per 120 deg).`);
  });
  it('velocity triangle, force directions and angle of attack', () => {
    for (let k = 0; k < u.n; k += 111) for (const i of [8, 20, 35]) {
      const Va = sec(u, k, 0, i, 'Va'), Vt = sec(u, k, 0, i, 'Vt'), phi = sec(u, k, 0, i, 'phi');
      expect(sec(u, k, 0, i, 'Vrel')).toBeCloseTo(Math.hypot(Va, Vt), 3);
      expect(phi).toBeCloseTo(Math.atan2(Va, Vt) / DEG, 3);
      const s = makeSections()[i];
      expect(sec(u, k, 0, i, 'alpha')).toBeCloseTo(phi - (s.twist + u.pitch + sec(u, k, 0, i, 'tors')), 3);
      // lift ⟂ Vrel, drag ∥ Vrel: rotate (fn, ft) back to wind axes
      const fn = sec(u, k, 0, i, 'fn'), ft = sec(u, k, 0, i, 'ft'), p = phi * DEG;
      const L = fn * Math.cos(p) + ft * Math.sin(p), D = fn * Math.sin(p) - ft * Math.cos(p);
      expect(D / L).toBeCloseTo(sec(u, k, 0, i, 'cd') / sec(u, k, 0, i, 'cl'), 3);
    }
    report('Velocity triangle, AoA definition and lift/drag directions consistent at sampled sections/instants.');
  });
  it('TEST 3 more axial wind -> larger AoA; TEST 4 more pitch -> smaller AoA', () => {
    const hi = simulate({ ...UNIFORM, uinf: 14 }), pit = simulate({ ...UNIFORM, pitch: 7 });
    for (const i of [10, 20, 30]) {
      expect(meanSec(hi, i, 'alpha')).toBeGreaterThan(meanSec(u, i, 'alpha'));
      expect(meanSec(pit, i, 'alpha')).toBeLessThan(meanSec(u, i, 'alpha'));
    }
    report(`TEST 3: AoA(mu~0.7) ${meanSec(u, 28, 'alpha').toFixed(2)} deg at 12 m/s -> ${meanSec(hi, 28, 'alpha').toFixed(2)} deg at 14 m/s.`);
    report(`TEST 4: AoA(mu~0.7) ${meanSec(u, 28, 'alpha').toFixed(2)} deg at pitch 3 -> ${meanSec(pit, 28, 'alpha').toFixed(2)} deg at pitch 7.`);
  });
  it('TEST 2 partial wake produces azimuthal differences', () => {
    const w = simulate({ ...UNIFORM, wake: true });
    let lo = 99, hi = -99;
    for (let k = 0; k < w.n; k++) { const a = sec(w, k, 0, 28, 'alpha'); lo = Math.min(lo, a); hi = Math.max(hi, a); }
    expect(hi - lo).toBeGreaterThan(1.5);
    report(`TEST 2 partial wake: AoA(mu~0.7) varies ${lo.toFixed(2)}..${hi.toFixed(2)} deg over a revolution.`);
  });
  it('TEST 6 steady vs unsteady: hysteresis', () => {
    const s = makeSections()[20], st = newStall(), c: Coef = { cl: 0, cd: 0, cm: 0, f: 1, cv: 0, tau: -1, aE: 0 };
    const up: number[] = [], down: number[] = [];
    const dt = 0.01, f = 0.147, V = 55;
    for (let k = 0; k < 6 / f / dt; k++) {
      const a = 12 + 8 * Math.sin(2 * Math.PI * f * k * dt);
      sectionCoef(s, st, a, V, dt, true, false, c);
      if (k > 5 / f / dt && Math.abs(a - 14) < 0.15) (Math.cos(2 * Math.PI * f * k * dt) > 0 ? up : down).push(c.cl);
    }
    const mu = up.reduce((a, b) => a + b) / up.length, md = down.reduce((a, b) => a + b) / down.length;
    expect(mu).toBeGreaterThan(md + 0.03);
    report(`TEST 6 pitching section 12±8 deg at 1P: Cl at 14 deg upstroke ${mu.toFixed(3)} vs downstroke ${md.toFixed(3)} (static gives one value).`);
  });
  it('TEST 7 time-step and section convergence', () => {
    const base: SimParams = { ...DEFAULTS, revs: 4, spinRevs: 4 };
    const a = simulate(base), b = simulate({ ...base, substeps: 8 }), c = simulate({ ...base, nSections: 80 });
    const e1 = Math.abs(meanR(b, 'power') / meanR(a, 'power') - 1), e2 = Math.abs(meanR(c, 'thrust') / meanR(a, 'thrust') - 1);
    const tip = (d: SimData) => { let m = -99; for (let k = 0; k < d.n; k++) m = Math.max(m, d.blade[bladeIdx(k, 0, BI.tipFlap)]); return m; };
    const e3 = Math.abs(tip(b) / tip(a) - 1);
    expect(e1).toBeLessThan(0.005); expect(e2).toBeLessThan(0.01); expect(e3).toBeLessThan(0.02);
    report(`TEST 7: integration step 0.005→0.0025 s changes mean power ${(100 * e1).toFixed(3)} % and max tip flap ${(100 * e3).toFixed(3)} %; 40→80 sections changes mean thrust ${(100 * e2).toFixed(3)} %.`);
  });
  it('TEST 8 power = torque × omega and unit sanity', () => {
    const om = u.params.rpm * Math.PI / 30;
    expect(meanR(u, 'power') / (meanR(u, 'torque') * om)).toBeCloseTo(1, 5);
    const cp = meanR(u, 'power') / (0.5 * CFG.airDensity * Math.PI * R * R * u.params.uinf ** 3);
    expect(cp).toBeGreaterThan(0.2); expect(cp).toBeLessThan(0.593);
    report(`TEST 8: P = Q·Ω; uniform 12 m/s pitch 3: P=${(meanR(u, 'power') / 1e6).toFixed(2)} MW, Cp=${cp.toFixed(3)} (< Betz).`);
  });
  it('radial integration reproduces rotor torque', () => {
    const dr = (R - CFG.hubRadius) / u.ns;
    let Q = 0;
    for (let b = 0; b < 3; b++) for (let i = 0; i < u.ns; i++) Q += sec(u, 50, b, i, 'ft') * u.r[i] * dr;
    expect(Q / u.rotor[50 * 7 + RI.torque]).toBeCloseTo(1, 4);
    report('Radial integration of tangential force reproduces rotor torque.');
  });
});

describe('structure, wake, spectrum', () => {
  it('TEST 5 free decay without aerodynamic or gravity forcing', () => {
    const d = simulate({ ...UNIFORM, aeroOn: false, q0: 2, revs: 6, spinRevs: 0, dampingScale: 4 });
    const amp = (a: number, b: number) => { let m = 0; for (let k = a; k < b; k++) m = Math.max(m, Math.abs(d.blade[bladeIdx(k, 0, BI.q0)])); return m; };
    const a = amp(0, Math.floor(d.n / 6)), b = amp(Math.floor((d.n * 5) / 6), d.n);
    expect(b).toBeLessThan(a * 0.2);
    const f = spectrum(Array.from({ length: d.n }, (_, k) => d.blade[bladeIdx(k, 0, BI.q0)]), d.duration);
    const peak = f.f[f.amp.indexOf(Math.max(...f.amp))];
    expect(peak).toBeCloseTo(0.62, 1);
    report(`TEST 5 free decay (damping x4): flap-1 amplitude ${a.toFixed(2)} → ${b.toFixed(3)} m, spectral peak ${peak.toFixed(3)} Hz (input 0.62 Hz).`);
  });
  it('wake: Gaussian deficit, recovery and lateral position', () => {
    const near = wakeShape(DEFAULTS, 3 * 170), far = wakeShape(DEFAULTS, 8 * 170);
    expect(far.c).toBeLessThan(near.c); expect(far.sigma).toBeGreaterThan(near.sigma);
    const w = makeWind({ ...DEFAULTS, ti: 0, meander: 0, shear: 0 }, 100), o = new Float64Array(3);
    w.at(0, 0, 115, 85, o); const inWake = o[0]; w.at(0, 0, 115, -85, o);
    expect(inWake).toBeLessThan(o[0]);
    report(`Wake: centre deficit ${(100 * near.c).toFixed(1)} % at 3D, ${(100 * far.c).toFixed(1)} % at 8D; wind at +/-0.5D lateral ${inWake.toFixed(2)} / ${o[0].toFixed(2)} m/s.`);
  });
  it('induced velocity and stall scenario', () => {
    const d = simulate({ ...DEFAULTS, uinf: 15.96, lateralD: 0.46, shear: 0.23, autoPitch: false, pitch: -0.07, rpm: 7.55, yaw: 2.56, ct: 0.76, spacingD: 5.28 });
    const i = 19;
    let found = 0;
    for (let k = 0; k < d.n; k++) {
      const f = [0, 1, 2].map((b) => sec(d, k, b, i, 'f')).sort((a, b) => a - b);
      if (f[0] < 0.4 && f[1] < 0.8 && f[2] > 0.85) found++;
    }
    expect(found).toBeGreaterThan(5);
    expect(Array.from(d.sec).every((v) => Number.isFinite(v))).toBe(true);
    report(`Didactic stall case: ${found} frames with three distinct blade states at mu=${(d.r[i] / R).toFixed(2)}.`);
  });
});
