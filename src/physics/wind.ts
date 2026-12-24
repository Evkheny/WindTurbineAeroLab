import { CFG, DEG, R } from './turbine.ts';

export interface WindParams {
  uinf: number; windDir: number; shear: number; veer: number; ti: number; seed: number; yaw: number;
  wake: boolean; spacingD: number; lateralD: number; verticalD: number; ct: number;
  deficitScale: number; widthScale: number; meander: number;
  /** suppress turbulent fluctuations (wake expansion still follows ti) */
  turbOff?: boolean;
}

export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Bastankhah & Porté-Agel (2014) Gaussian wake at downstream distance x [m] */
export function wakeShape(p: WindParams, x: number) {
  const D = 2 * R;
  const ct = Math.min(0.96, Math.max(0, p.ct));
  // Niayifar & Porté-Agel (2016), fitted for 6.5-15 % TI: clamp to that range
  const k = 0.38 * Math.min(0.15, Math.max(0.065, p.ti)) + 0.004;
  const beta = 0.5 * (1 + Math.sqrt(1 - ct)) / Math.sqrt(1 - ct);
  const sigD = (k * x / D + 0.2 * Math.sqrt(beta)) * p.widthScale;
  const arg = Math.max(0, 1 - ct / (8 * sigD * sigD));
  const c = Math.min(0.9, Math.max(0, (1 - Math.sqrt(arg)) * p.deficitScale));
  return { sigma: sigD * D, c };
}

export interface Wind {
  /** wind vector [m/s] at (x downstream of rotor, y height, z lateral) and time t */
  at(t: number, x: number, y: number, z: number, out: Float64Array): void;
  centre(t: number): { y: number; z: number; sigma: number; c: number };
}

/** periodic in `period` so that the recorded window loops seamlessly */
export function makeWind(p: WindParams, period: number): Wind {
  const rand = rng(p.seed);
  const N = 28;
  const modes = new Float64Array(N * 5); // amp, omega, ky, kz, phase
  const L = 340, sigma = p.turbOff ? 0 : p.ti * p.uinf;
  let norm = 0;
  for (let i = 0; i < N; i++) {
    const fLo = 1 / period, fHi = 1.6;
    const f0 = fLo * Math.pow(fHi / fLo, (i + rand()) / N);
    const f = Math.max(1, Math.round(f0 * period)) / period;
    const S = (4 * L / p.uinf) / Math.pow(1 + 6 * f * L / p.uinf, 5 / 3); // Kaimal
    const amp = Math.sqrt(S * f);
    norm += amp * amp / 2;
    const k = 2 * Math.PI * f / p.uinf, th = rand() * 2 * Math.PI;
    modes.set([amp, 2 * Math.PI * f, 2.2 * k * Math.cos(th) + 0.004 * (rand() - 0.5), 2.2 * k * Math.sin(th) + 0.004 * (rand() - 0.5), rand() * 2 * Math.PI], i * 5);
  }
  const g = norm > 0 ? 1 / Math.sqrt(norm) : 0;
  for (let i = 0; i < N; i++) modes[i * 5] *= g;
  const x0 = p.spacingD * 2 * R;
  const w = wakeShape(p, x0);
  const ph = [rand(), rand(), rand(), rand()].map((v) => v * 2 * Math.PI);
  const m1 = Math.max(1, Math.round(0.018 * period)) * 2 * Math.PI / period;
  const m2 = Math.max(1, Math.round(0.041 * period)) * 2 * Math.PI / period;
  const zc = p.lateralD * 2 * R + x0 * Math.tan(p.windDir * DEG);
  const yc = CFG.hubHeight + p.verticalD * 2 * R;
  const amp = p.meander * 2 * R;
  const centre = (t: number) => ({
    y: yc + amp * 0.35 * (0.7 * Math.sin(m1 * t + ph[0]) + 0.3 * Math.sin(m2 * t + ph[1])),
    z: zc + amp * (0.7 * Math.sin(m1 * t + ph[2]) + 0.3 * Math.sin(m2 * t + ph[3])),
    sigma: w.sigma, c: p.wake ? w.c : 0,
  });
  let lastT = NaN, cy = yc, cz = zc;
  return {
    centre,
    at(t, x, y, z, out) {
      if (t !== lastT) { const c = centre(t); cy = c.y; cz = c.z; lastT = t; }
      const h = Math.max(5, y);
      let u = p.uinf * Math.pow(h / CFG.hubHeight, p.shear);
      let d = 0;
      if (p.wake) {
        const dy = y - cy, dz = z - cz;
        d = w.c * Math.exp(-(dy * dy + dz * dz) / (2 * w.sigma * w.sigma));
        u *= 1 - d;
      }
      let turb = 0;
      if (sigma > 0) {
        for (let i = 0; i < N * 5; i += 5)
          turb += modes[i] * Math.cos(modes[i + 1] * (t - x / p.uinf) - modes[i + 2] * y - modes[i + 3] * z + modes[i + 4]);
        turb *= sigma * (1 + 1.5 * d); // wake-added turbulence (illustrative)
      }
      u += turb;
      const dir = (p.yaw + p.veer * (y - CFG.hubHeight) / (2 * R)) * DEG;
      out[0] = u * Math.cos(dir);
      out[1] = 0;
      out[2] = u * Math.sin(dir);
    },
  };
}
