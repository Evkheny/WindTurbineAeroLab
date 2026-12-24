import cfg from '../../config/turbine.json' with { type: 'json' };
import db from '../data/airfoils.json' with { type: 'json' };

export const CFG = cfg;
export const R = cfg.rotorDiameter / 2;
export const RHUB = cfg.hubRadius;
export const DEG = Math.PI / 180;
export const RPM = Math.PI / 30;

export function interp(x: number, xs: ArrayLike<number>, ys: ArrayLike<number>): number {
  const n = xs.length;
  if (x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] > x) hi = m; else lo = m; }
  return ys[lo] + (ys[hi] - ys[lo]) * (x - xs[lo]) / (xs[hi] - xs[lo]);
}

export interface Section {
  r: number; mu: number; dr: number; chord: number; twist: number; tc: number; xpa: number;
  prebend: number; sweep: number;
  cyl: boolean; alpha0: number; cnAlpha: number; cn1: number; cn2: number; cd0: number;
  /** static tables on AF alpha grid */
  cl: Float64Array; cd: Float64Array; cm: Float64Array; fst: Float64Array; clfs: Float64Array;
  /** surface ordinates on chordwise grid X */
  yu: Float64Array; yl: Float64Array;
}

export const ALPHA: number[] = db.alpha;
export const X: number[] = db.airfoils[0].x;
const AF = [...db.airfoils].sort((a, b) => a.tc - b.tc);

export function stationAt(mu: number) {
  const s = cfg.stations;
  return {
    chord: interp(mu, s.mu, s.chord), twist: interp(mu, s.mu, s.twist),
    tc: interp(mu, s.mu, s.tc), xpa: interp(mu, s.mu, s.xpa),
  };
}

export function makeSection(r: number, dr: number): Section {
  const mu = r / R;
  const st = stationAt(mu);
  let i = 0;
  while (i < AF.length - 2 && AF[i + 1].tc < st.tc) i++;
  const a = AF[i], b = AF[i + 1];
  const w = Math.min(1, Math.max(0, (st.tc - a.tc) / (b.tc - a.tc)));
  const mix = (p: number[], q: number[]) => Float64Array.from(p, (v, k) => v + (q[k] - v) * w);
  const s = (p: number, q: number) => p + (q - p) * w;
  const cl = mix(a.cl, b.cl), cd = mix(a.cd, b.cd), cm = mix(a.cm, b.cm);
  const cyl = st.tc > 0.75;
  // the cylinder table carries no unsteady data: take the thickest real airfoil for constants
  const bu = b.id === 'AF00' ? a : b;
  const alpha0 = s(a.alpha0, bu.alpha0), cnAlpha = s(a.cnAlpha, bu.cnAlpha || a.cnAlpha);
  const cn1 = s(a.cn1, bu.cn1 || a.cn1), cn2 = s(a.cn2, bu.cn2 || a.cn2);
  const fst = new Float64Array(ALPHA.length), clfs = new Float64Array(ALPHA.length);
  for (let k = 0; k < ALPHA.length; k++) {
    const al = ALPHA[k], att = cnAlpha * (al - alpha0) * DEG;
    let f = 1;
    if (Math.abs(al - alpha0) > 1 && att !== 0) {
      const cn = cl[k] * Math.cos(al * DEG) + cd[k] * Math.sin(al * DEG);
      const q = Math.max(0, cn / att);
      f = Math.min(1, Math.max(0, (2 * Math.sqrt(q) - 1) ** 2));
      if (q < 0.25) f = 0;
    }
    if (Math.abs(al) > 50) f = 0;
    fst[k] = cyl ? 1 : f;
    clfs[k] = f < 0.995 ? (cl[k] - att * f) / (1 - f) : cl[k] / 2;
  }
  const yu = mix(a.yu, b.yu), yl = mix(a.yl, b.yl);
  // cylindrical root: blend to a true circle
  const wc = Math.min(1, Math.max(0, (st.tc - 0.55) / 0.43));
  for (let k = 0; k < X.length; k++) {
    const circ = Math.sqrt(Math.max(0, X[k] * (1 - X[k])));
    const nu = circ * st.tc / Math.max(st.tc, 1);
    yu[k] = yu[k] * (1 - wc) + nu * wc;
    yl[k] = yl[k] * (1 - wc) - nu * wc;
  }
  let cd0 = 1e9;
  for (let k = 0; k < ALPHA.length; k++) if (Math.abs(ALPHA[k] - alpha0) < 6) cd0 = Math.min(cd0, cd[k]);
  const xb = Math.max(0, (r - RHUB) / (R - RHUB));
  return {
    r, mu, dr, ...st, prebend: cfg.prebendTip * xb * xb, sweep: cfg.sweepTip * xb ** 3,
    cyl, alpha0, cnAlpha, cn1, cn2, cd0, cl, cd, cm, fst, clfs, yu, yl,
  };
}

export function makeSections(n = cfg.nSections): Section[] {
  const L = R - RHUB, dr = L / n;
  return Array.from({ length: n }, (_, i) => makeSection(RHUB + (i + 0.5) * dr, dr));
}

/** linear lookup on the alpha grid (deg) */
export function lut(t: Float64Array, alphaDeg: number): number {
  let a = alphaDeg;
  if (a > 180) a -= 360; else if (a < -180) a += 360;
  return interp(a, ALPHA, t);
}
