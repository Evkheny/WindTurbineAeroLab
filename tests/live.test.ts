import { describe, expect, test } from 'vitest';
import { Engine, LIVE_DEFAULTS, FRAME_DT, bAt, rAt, sAt, type LiveParams } from '../src/live/engine.ts';
import { HUBH, towerFreq } from '../src/live/model.ts';
import { steady, azimuthal } from '../tools/live_check.ts';

const mean = (e: Engine, seconds: number, i: number) => { let v = 0; const n = Math.round(seconds / FRAME_DT); e.run(n, (f) => { v += f[i] / n; }); return v; };
const settled = (p: Partial<LiveParams>, s = 60) => { const e = new Engine({ ...LIVE_DEFAULTS, ...p }); e.run(s / FRAME_DT); return e; };

describe('live engine against OpenFAST (same model)', () => {
  test('geometry and tower frequency', () => {
    expect(HUBH).toBeCloseTo(115, 2);
    expect(towerFreq).toBeGreaterThan(0.26); expect(towerFreq).toBeLessThan(0.31);
  });
  test('steady operation from 6 to 15 m/s', () => {
    for (const c of steady([6, 9, 12, 15])) {
      expect(c.live.power / c.openfast.power).toBeCloseTo(1, 1);
      expect(Math.abs(c.live.power / c.openfast.power - 1)).toBeLessThan(0.05);
      expect(Math.abs(c.live.thrust / c.openfast.thrust - 1)).toBeLessThan(0.05);
      expect(Math.abs(c.live.flap / c.openfast.flap - 1)).toBeLessThan(0.08);
      expect(Math.abs(c.live.tip - c.openfast.tip)).toBeLessThan(0.5);
    }
  });
  test('load trends with shear and tower', () => {
    const [neg, pos, off] = azimuthal(['v9_s-0.2_t1_g1_m0_f0', 'v9_s+0.2_t1_g1_m0_f0', 'v9_s+0.0_t0_g0_m0_f0']);
    for (const c of [neg, pos]) {
      const f = c.signals.RootMyc1, e = c.signals.RootMxc1;
      expect(Math.abs(f.live[1] / f.openfast[1] - 1)).toBeLessThan(0.2);   // 1P out of plane
      expect(Math.abs(e.live[1] / e.openfast[1] - 1)).toBeLessThan(0.03);  // 1P in plane, gravity
      expect(Math.abs(c.signals.LSSTipMys.live[3] / c.signals.LSSTipMys.openfast[3] - 1)).toBeLessThan(0.2); // 3P tilt
    }
    expect(pos.signals.LSSTipMys.live[0]).toBeGreaterThan(neg.signals.LSSTipMys.live[0]);
    expect(off.signals.LSSTipMys.live[3]).toBeLessThan(0.1 * pos.signals.LSSTipMys.live[3]); // no tower, almost no 3P
  });
});

describe('live engine behaviour', () => {
  test('more wind at fixed speed and pitch raises the angle of attack; more pitch lowers it', () => {
    const at = (p: Partial<LiveParams>) => mean(settled({ hold: 'speed', shear: 0, ...p }, 40), 7, sAt(0, 20, 'alpha'));
    const base = at({ wind: 9 });
    expect(at({ wind: 11 })).toBeGreaterThan(base + 1);
    expect(at({ wind: 9, pitch: 3 })).toBeLessThan(base - 1);
  });
  test('with the controller the same gust ends in more pitch, rated power and rated speed', () => {
    const e = settled({ wind: 13 }), before = mean(e, 7, rAt('pitch'));
    e.p = { ...e.p, wind: 16 };
    e.run(60 / FRAME_DT);
    expect(mean(e, 7, rAt('pitch'))).toBeGreaterThan(before + 3);
    expect(mean(e, 7, rAt('pel')) / 7e6).toBeCloseTo(1, 1);
    expect(mean(e, 7, rAt('rpm'))).toBeCloseTo(8.83, 1);
  });
  test('three blades are identical in uniform wind without tilt effects', () => {
    const e = settled({ shear: 0, tower: false, gravity: false, hold: 'speed' });
    const m = [0, 1, 2].map((b) => { const c = new Engine(e.p); c.restore(e.snapshot()); return mean(c, 60 / 8.83, bAt(b, 'mOop')); });
    expect(Math.abs(m[1] / m[0] - 1)).toBeLessThan(0.002); expect(Math.abs(m[2] / m[0] - 1)).toBeLessThan(0.002);
  });
  test('lateral shear produces yaw moment with the opposite sign when reversed', () => {
    const yaw = (k: number) => mean(settled({ shear: 0, shearH: k, hold: 'speed' }), 60 / 8.83, rAt('yaw'));
    const zero = yaw(0);
    expect((yaw(0.3) - zero) * (yaw(-0.3) - zero)).toBeLessThan(0);
  });
  test('a restored snapshot repeats exactly the same future', () => {
    const a = settled({ ti: 0.1 }, 20), s = a.snapshot(), b = new Engine(a.p);
    b.restore(s); a.run(200); b.run(200);
    expect(Array.from(b.frame)).toEqual(Array.from(a.frame));
  });
  test('violent changes never give invalid numbers', () => {
    const e = settled({}, 5);
    const steps: Partial<LiveParams>[] = [{ wind: 25, shear: -0.4 }, { wind: 4 }, { hold: 'speed', rpm: 12, wind: 20 }, { dir: 40, wake: true, ti: 0.2 },
      { hold: 'tsr', tsr: 4, wind: 15 }, { hold: 'controller', dir: -30, shearH: 0.6 }, { ipc: [5, -5, 0] }, { hold: 'speed', rpm: 1, holdAzimuth: true }];
    for (const c of steps) {
      e.p = { ...e.p, ...c };
      e.run(10 / FRAME_DT, (f) => { for (let i = 0; i < f.length; i++) if (!Number.isFinite(f[i]) && ![0, 1, 2].some((b) => i === bAt(b, 'clear'))) throw new Error(`channel ${i} after ${JSON.stringify(c)}`); });
    }
  });
  test('the rotor starts from almost standstill', () => {
    const e = new Engine({ ...LIVE_DEFAULTS, wind: 11 });
    e.s.w = e.s.wg = 0.1; e.s.wFilt = 0.1;
    expect(mean(e, 150, rAt('t')) && mean(e, 7, rAt('rpm'))).toBeGreaterThan(8);
  });
});
