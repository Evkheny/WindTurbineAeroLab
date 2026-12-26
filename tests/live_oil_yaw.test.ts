import { describe, expect, test } from 'vitest';
import { Engine, LIVE_DEFAULTS, FRAME_DT, bAt, rAt, sAt, type LiveParams } from '../src/live/engine.ts';
import { HYD, AP, AR, chambers, speedLimit, filled, step, pressure } from '../src/live/hydraulics.ts';
import { YAW, brakeMoment, yawLoads } from '../src/live/yaw.ts';
import { windPoint } from '../src/live/registry.ts';
import { NS } from '../src/live/model.ts';
import { Session } from '../src/live/session.ts';

const oil = (f: Float32Array) => [0, 1, 2].map((b) => f[bAt(b, 'oil')]);
/** run, with one change after 50 s; pressures from 40 s on */
function run(p: Partial<LiveParams>, T: number, then?: Partial<LiveParams>) {
  const e = new Engine({ ...LIVE_DEFAULTS, hold: 'controller', ...p });
  let lo = 1e9, hi = 0, on = 0, n = 0, trip = false;
  for (let k = 0; k < T / FRAME_DT; k++) {
    if (then && k === Math.round(50 / FRAME_DT)) e.p = { ...e.p, ...then };
    e.run(1);
    if (k * FRAME_DT < 40) continue;
    lo = Math.min(lo, ...oil(e.frame)); hi = Math.max(hi, ...oil(e.frame)); on += +(e.frame[rAt('pumpQ')] > 0); n++; trip ||= !!e.frame[rAt('trip')];
  }
  return { lo, hi, on: on / n, trip, f: e.frame };
}
describe('pitch hydraulics', () => {
  test('the piston is in balance in every phase, and oil is conserved', () => {
    for (const v of [-0.05, 0, 0.05]) for (const F of [-1e5, 0, 1e5]) { const c = chambers(230e5, F, v); expect(Math.abs(c.head * AP - c.rod * AR - F)).toBeLessThan(1); expect(Math.min(c.head, c.rod)).toBeGreaterThanOrEqual(HYD.tank); }
    expect(chambers(230e5, 0, 0.1).q).toBeCloseTo((AP - AR) * 0.1, 9); // only the volume of the rod
    expect(speedLimit(230e5, 0).out).toBeGreaterThan(speedLimit(190e5, 0).out);
    expect(speedLimit(230e5, 0).out).toBeGreaterThan(speedLimit(230e5, 1e5).out);
    expect(speedLimit(230e5, 5e5).out).toBeGreaterThan(0.05); // full force: the load of an overspeed is still moved
    expect(chambers(230e5, 5e5, 0.05).q).toBeCloseTo(AP * 0.05, 9);
  });
  test('a quick discharge follows the adiabatic law, and the gas recovers later', () => {
    const h = filled(250e5), p0 = pressure(h, 0), v0 = h.gas[0];
    for (let k = 0; k < 100; k++) step(h, 0.01, [0.01, 0, 0], false, -1);
    const p1 = pressure(h, 0); expect(p1 / p0).toBeCloseTo((v0 / h.gas[0]) ** HYD.gamma, 1);
    expect(h.T[0]).toBeLessThan(HYD.room);
  });
  test('24 m/s: the pump keeps every blade in the band', () => { const r = run({ wind: 24, ti: 0.15 }, 200); expect(r.trip).toBe(false); expect(r.lo).toBeGreaterThan(195); expect(r.hi).toBeLessThan(262); expect(r.on).toBeGreaterThan(0.05); expect(r.on).toBeLessThan(0.9); });
  test('individual pitch uses much more oil but holds', () => { const r = run({ wind: 24, ti: 0.15, indiv: true }, 200); expect(r.trip).toBe(false); expect(r.lo).toBeGreaterThan(195); });
  test('emergency stop feathers on the accumulators', () => { const r = run({ wind: 14, pump: false }, 75, { stop: true }); expect(r.f[bAt(0, 'pitch')]).toBeGreaterThan(80); expect(r.lo).toBeGreaterThan(150); });
  test('without grid there is no pump, and the blades still feather', () => { const r = run({ wind: 20 }, 80, { grid: false }); expect(r.f[rAt('pumpQ')]).toBe(0); for (const b of [0, 1, 2]) expect(r.f[bAt(b, 'pitch')]).toBeGreaterThan(80); });
  test('a leaking hose without pump ends in a protective stop', () => { const r = run({ wind: 16 }, 110, { burst: 0, pump: false }); expect(r.trip).toBe(true); expect(r.f[bAt(1, 'pitch')]).toBeGreaterThan(80); });
});
test('a wind step from 9 to 16 m/s is held by the pitch, without runaway', () => {
  const s = new Session(48); s.set({ wind: 16 }); let top = 0;
  for (let k = 0; k < 400; k++) { s.tick(0.1); top = Math.max(top, s.frame[rAt('rpm')]); }
  expect(top).toBeLessThan(8.83 * 1.15); expect(s.frame[bAt(0, 'pitch')]).toBeGreaterThan(5);
});
describe('yaw', () => {
  test('brakes hold, release, turn at the nominal speed, and close again', () => {
    const s = new Session(20); s.set({ dir: 6 }); s.aligning = true;
    const seen = new Set<number>(); let fast = 0, free = 1e9;
    for (let k = 0; k < 400; k++) { s.tick(0.1); const f = s.frame; seen.add(f[rAt('yawPhase')]); fast = Math.max(fast, f[rAt('yawRate')]); if (f[rAt('yawRate')] > 0) free = Math.min(free, f[rAt('yawBar')]); }
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4]); expect(fast).toBeCloseTo(YAW.rate, 3); expect(free).toBeCloseTo(YAW.turn, 3); expect(s.frame[rAt('yawBar')]).toBeCloseTo(YAW.hold, 3);
  });
  test('closed brakes hold more than the largest yaw moment, and the motors do not work', () => { expect(brakeMoment(YAW.hold)).toBeGreaterThan(16e6); expect(yawLoads(YAW.hold, 0, 0, 3e6).pinion).toBe(0); expect(yawLoads(YAW.turn, 0.4, 0, 1e6).pinion).toBeGreaterThan(yawLoads(YAW.turn, 0.4, 0, -1e6).pinion); });
  test('by hand: the wind stays over the ground and undo brings the nacelle back', () => {
    const s = new Session(20); s.set({ dir: 5 }); s.turnTo(12, 'drag'); s.turnTo(15, 'drag');
    expect(s.p.dir).toBeCloseTo(-10, 6); expect(s.heading).toBe(15);
    s.undo(); expect(s.heading).toBe(0); expect(s.p.dir).toBeCloseTo(5, 6);
  });
});
test('wind at a point equals the wind the blade meets there', () => {
  const p: LiveParams = { ...LIVE_DEFAULTS, hold: 'speed', wind: 10, shear: 0.3, shearH: 0.2, tower: false }, e = new Engine(p), o = new Float64Array(3);
  e.run(60 / FRAME_DT);
  for (const [y, z] of [[40, 0], [115, -60], [190, 30]]) { e.windAt(y, z, o); expect(Math.hypot(o[0], o[2])).toBeCloseTo(windPoint(p, y, z).u, 6); }
  expect(windPoint(p, 115, 0).u).toBeCloseTo(10, 6);
  const b = [0, 1, 2].map((k) => ({ c: Math.cos(e.frame[bAt(k, 'azimuth')] * Math.PI / 180), u: e.frame[sAt(k, NS - 3, 'U')] })).sort((x, y) => x.c - y.c);
  expect(b[2].u).toBeGreaterThan(b[0].u); // the blade that is higher meets more wind
});
