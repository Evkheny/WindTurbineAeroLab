import { describe, expect, test } from 'vitest';
import { Engine, LIVE_DEFAULTS, rAt, bAt, EFF_NOTE } from '../src/live/engine.ts';
import { angles, mechanics, cylinder, cylinderForce, yawPinion, LAYOUT, I1, I2, I3, RATIO, YAW_RATIO, SYNC } from '../src/live/machine.ts';
import { AX, EFF, M170 } from '../src/live/model.ts';
import { Session } from '../src/live/session.ts';

const G = LAYOUT.gear, TAU = 2 * Math.PI, wrap = (x: number) => Math.abs(Math.atan2(Math.sin(x), Math.cos(x)));
const run = (p: object, s = 60) => { const e = new Engine({ ...LIVE_DEFAULTS, ...p }); e.run(s * 50); return e; };

describe('gears', () => {
  test('ratio, and planets that can be assembled', () => {
    expect(RATIO).toBeCloseTo(1120 / 8.83, 2);
    for (const g of [G.stage1, G.stage2]) { expect(g.ring).toBe(g.sun + 2 * g.planet); expect((g.sun + g.ring) % LAYOUT.planets).toBe(0); }
  });
  test('teeth stay in mesh at any angle, for all three planets', () => {
    for (const th of [0, 0.37, 2.1, 55.3]) {
      const a = angles(th);
      for (const [g, pl, spin, sun] of [[G.stage1, a.planets1, a.spin1, a.sun1], [G.stage2, a.planets2, a.spin2, a.sun2]] as const) for (let k = 0; k < 3; k++) {
        expect(wrap(g.ring * pl[k] - g.planet * (pl[k] - spin[k]) - Math.PI)).toBeLessThan(1e-6);
        expect(wrap(g.sun * (pl[k] - sun) + g.planet * (pl[k] + Math.PI - spin[k]) - Math.PI)).toBeLessThan(1e-6);
      }
      expect(wrap(G.stage3.wheel * (Math.PI / 2 - a.sun2) + G.stage3.pinion * (1.5 * Math.PI - a.high) - Math.PI)).toBeLessThan(1e-6);
      const b = 0.7; expect(wrap(LAYOUT.yaw.ring * (b - th) - LAYOUT.yaw.pinion * (b - yawPinion(th, b)) - Math.PI)).toBeLessThan(1e-6);
    }
  });
  test('drawn angles turn at the speeds on the cards', () => {
    const a = angles(1), b = angles(1.001), d = (k: 'sun1' | 'sun2' | 'high') => (b[k] - a[k]) / 0.001;
    expect(d('sun1')).toBeCloseTo(I1, 5); expect(d('sun2')).toBeCloseTo(I1 * I2, 4); expect(d('high')).toBeCloseTo(-RATIO, 3);
    expect(I1 * I2 * I3).toBeCloseTo(RATIO, 9);
    expect((yawPinion(0.01, 1) - yawPinion(0, 1)) / 0.01).toBeCloseTo(YAW_RATIO, 6);
  });
});
describe('drivetrain on the live engine', () => {
  const e = run({ wind: 14, shear: 0.2, shearH: 0.2 }, 90), f = e.frame, m = mechanics(f);
  test('power is the same on every shaft, and the casing holds the difference of torque', () => {
    const w = (rpm: number) => rpm * Math.PI / 30, p = m.torque.carrier1 * w(m.speed.carrier1);
    expect(m.torque.sun1 * w(m.speed.sun1) / p).toBeCloseTo(1, 6); expect(m.torque.sun2 * w(m.speed.sun2) / p).toBeCloseTo(1, 6);
    expect(Math.abs(m.torque.high * w(m.speed.high)) / p).toBeCloseTo(1, 6);
    expect(m.torque.gen * Math.abs(w(m.speed.high)) * EFF / f[rAt('pel')]).toBeCloseTo(1, 5);
    // the rings and the reversing pair together load the casing: input plus output
    expect(m.casing).toBeCloseTo(m.torque.ring1 + m.torque.ring2 + m.torque.sun2 + m.torque.high, 0);
    expect(m.stator + m.rotorSide).toBeCloseTo(f[rAt('pel')], 0);
    expect(EFF_NOTE).toContain('94.4');
  });
  test('generator speed and slip at rated speed', () => {
    const r = mechanics(run({ hold: 'speed', rpm: 8.83 }, 5).frame);
    expect(Math.abs(r.speed.high)).toBeCloseTo(1120, 0);
    expect(r.slip).toBeCloseTo((SYNC - 1120) / SYNC, 3);
  });
  test('bearings hold the shaft in equilibrium', () => {
    const c = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const A = c([LAYOUT.bearing1X, 0, 0], m.front), B = c([LAYOUT.bearing2X, 0, 0], m.rear);
    for (let k = 0; k < 3; k++) expect(m.F[k] - m.front[k] - m.rear[k]).toBeCloseTo(0, 1);
    for (const k of [1, 2]) expect(Math.abs(m.M[k] - A[k] - B[k])).toBeLessThan(2);
  });
  test('hub force: thrust along the shaft plus the weight of the rotor', () => {
    const calm = run({ wind: 9, shear: 0, tower: false, hold: 'speed', flexTower: false }, 40).frame, no = run({ wind: 9, shear: 0, tower: false, hold: 'speed', flexTower: false, gravity: false }, 40).frame;
    const W = Math.hypot(calm[rAt('hFx')] - no[rAt('hFx')], calm[rAt('hFy')] - no[rAt('hFy')]), blades = (W / 9.80665 - M170.hubMass) / 3;
    expect(blades).toBeGreaterThan(20000); expect(blades).toBeLessThan(45000);
    expect((calm[rAt('hFx')] - no[rAt('hFx')]) / W).toBeCloseTo(-AX[1], 1);
    expect(no[rAt('hFx')] / no[rAt('thrust')]).toBeCloseTo(1, 1);
  });
  test('shaft torque follows the generator when steady', () => expect(m.Qs / m.Qg).toBeCloseTo(1, 1));
});
describe('pitch', () => {
  test('stroke, lever arm and force', () => {
    expect(cylinder(0).stroke).toBeCloseTo(0, 9); expect(cylinder(90).stroke).toBeGreaterThan(1.1); expect(cylinder(90).stroke).toBeLessThan(1.27);
    for (let t = -3; t <= 90; t += 3) { const n = (cylinder(t + 0.01).length - cylinder(t - 0.01).length) / (0.02 * Math.PI / 180); expect(cylinder(t).arm).toBeCloseTo(n, 4); expect(n).toBeGreaterThan(0.3); }
    const f = run({ wind: 14 }).frame;
    expect(cylinderForce(f, 0) * cylinder(f[bAt(0, 'pitch')]).arm).toBeCloseTo(-f[bAt(0, 'mPitch')], 0);
  });
  test('emergency stop brings the rotor almost to rest, and one stuck blade does not prevent it', () => {
    for (const stuck of [-1, 1]) {
      const e = run({ wind: 12 }); e.p = { ...e.p, stop: true, stuck };
      const at = e.frame[bAt(1, 'pitch')];
      let top = 0; e.run(70 * 50, (f) => { top = Math.max(top, f[rAt('rpm')]); });
      expect(e.frame[bAt(0, 'pitch')]).toBeGreaterThan(87);
      if (stuck === 1) expect(e.frame[bAt(1, 'pitch')]).toBeCloseTo(at, 2);
      expect(top).toBeLessThan(12); expect(e.frame[rAt('rpm')], `stuck ${stuck}`).toBeLessThan(stuck < 0 ? 2 : 5);
      e.p = { ...e.p, stop: false, stuck: -1 }; e.run(150 * 50); // and it starts again
      expect(e.frame[rAt('rpm')]).toBeGreaterThan(8);
    }
  });
});
test('yaw: the nacelle turns to the wind and the error disappears', () => {
  const s = new Session(20); s.set({ dir: 6 }); s.aligning = true;
  for (let k = 0; k < 40 * 10; k++) s.tick(0.1);
  expect(s.p.dir).toBeCloseTo(0, 3); expect(s.heading).toBeCloseTo(6, 3); expect(s.aligning).toBe(false);
  expect(TAU).toBeGreaterThan(6);
});

test('a tour can start from the settled machine even after an emergency stop', () => {
  const s = new Session(), rpm = s.frame[rAt('rpm')];
  s.set({ stop: true }); for (let k = 0; k < 40; k++) s.tick(0.2);
  expect(s.frame[rAt('rpm')]).toBeLessThan(0.7 * rpm);
  s.fresh();
  expect(s.frame[rAt('rpm')]).toBeCloseTo(rpm, 1); expect(s.p.stop).toBe(false); expect(s.changed).toBe(false);
});
