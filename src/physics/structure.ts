import { CFG, R, RHUB, type Section } from './turbine.ts';

export interface Mode {
  name: string; dir: 'flap' | 'edge' | 'tors'; freq: number; zeta: number;
  phi: Float64Array; mass: Float64Array; M: number; firstMoment: number;
}

export function shape(poly: number[] | null, x: number): number {
  if (!poly) return Math.sin(Math.PI * x / 2);
  let v = 0, p = x * x, tip = 0;
  for (const c of poly) { v += c * p; p *= x; tip += c; }
  return v / tip;
}

export function makeModes(secs: Section[]): Mode[] {
  const S = CFG.structure;
  return S.modes.map((m) => {
    const x = secs.map((s) => (s.r - RHUB) / (R - RHUB));
    const mass = Float64Array.from(x, (v) => S.massTip + S.massRoot * Math.pow(1 - v, S.massExponent));
    const phi = Float64Array.from(x, (v) => shape(m.poly, v));
    let M = 0, first = 0;
    secs.forEach((s, i) => {
      const inert = m.dir === 'tors' ? mass[i] * (0.25 * s.chord) ** 2 : mass[i];
      M += inert * phi[i] * phi[i] * s.dr;
      first += mass[i] * phi[i] * (s.r - RHUB) * s.dr;
    });
    return { name: m.name, dir: m.dir as Mode['dir'], freq: m.freq, zeta: m.zeta, phi, mass, M, firstMoment: first };
  });
}

/** exact propagator of q'' + 2 z w q' + w² q = Q/M with Q held over dt (unconditionally stable) */
export function stepMode(md: Mode, dscale: number, Q: number, dt: number, q: Float64Array, qd: Float64Array, qdd: Float64Array, i: number) {
  const w = 2 * Math.PI * md.freq, z = Math.min(0.99, md.zeta * dscale), wd = w * Math.sqrt(1 - z * z);
  const xs = Q / md.M / (w * w);
  const x0 = q[i] - xs, v0 = qd[i];
  const e = Math.exp(-z * w * dt), c = Math.cos(wd * dt), s = Math.sin(wd * dt);
  const B = (v0 + z * w * x0) / wd;
  const x = e * (x0 * c + B * s);
  const v = e * ((B * wd - z * w * x0) * c - (x0 * wd + z * w * B) * s);
  q[i] = x + xs; qd[i] = v;
  qdd[i] = Q / md.M - 2 * z * w * v - w * w * q[i];
}
