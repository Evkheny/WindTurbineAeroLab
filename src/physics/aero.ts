import { CFG, DEG, lut, type Section } from './turbine.ts';

/** Dynamic stall state of one section (Hansen-Gaunaa-Madsen / Beddoes-Leishman family) */
export interface Stall { x1: number; x2: number; clp: number; f: number; cv: number; tau: number; cvPrev: number; aPrev: number; init: boolean }
export const newStall = (): Stall => ({ x1: 0, x2: 0, clp: 0, f: 1, cv: 0, tau: -1, cvPrev: 0, aPrev: 0, init: false });

export const DS = { A1: 0.165, A2: 0.335, b1: 0.0455, b2: 0.3, Tp: 1.7, Tf: 3.0, Tv: 6.0, Tvl: 11.0 };

export interface Coef { cl: number; cd: number; cm: number; f: number; cv: number; tau: number; aE: number }

/** alpha in degrees. dt<=0 or unsteady=false returns the static polar. */
export function sectionCoef(s: Section, st: Stall, alpha: number, V: number, dt: number, unsteady: boolean, rot3d: boolean, out: Coef): Coef {
  const cyl = s.cyl;
  const snel = rot3d ? Math.min(1, 3 * (s.chord / s.r) ** 2) : 0;
  if (!unsteady || cyl || dt <= 0 || Math.abs(alpha) > 45) {
    out.cl = lut(s.cl, alpha); out.cd = lut(s.cd, alpha); out.cm = lut(s.cm, alpha);
    out.f = lut(s.fst, alpha); out.cv = 0; out.tau = -1; out.aE = alpha;
    st.init = false; st.f = out.f;
  } else {
    const cna = s.cnAlpha * DEG; // per degree
    const ts = s.chord / (2 * Math.max(V, 1)); // seconds per semichord
    if (!st.init) {
      st.x1 = DS.A1 * alpha; st.x2 = DS.A2 * alpha; st.clp = cna * (alpha - s.alpha0);
      st.f = lut(s.fst, alpha); st.cv = 0; st.tau = -1; st.aPrev = alpha; st.cvPrev = 0; st.init = true;
    }
    const e1 = Math.exp(-DS.b1 * dt / ts), e2 = Math.exp(-DS.b2 * dt / ts);
    st.x1 = st.x1 * e1 + DS.A1 * alpha * (1 - e1);
    st.x2 = st.x2 * e2 + DS.A2 * alpha * (1 - e2);
    const aE = alpha * (1 - DS.A1 - DS.A2) + st.x1 + st.x2;
    const adot = (alpha - st.aPrev) / dt; // deg/s
    st.aPrev = alpha;
    const clAtt = cna * (aE - s.alpha0);
    st.clp += (clAtt - st.clp) * (1 - Math.exp(-dt / (DS.Tp * ts)));
    const af = s.alpha0 + st.clp / cna;
    const fTarget = lut(s.fst, af);
    st.f += (fTarget - st.f) * (1 - Math.exp(-dt / (DS.Tf * ts)));
    const f = st.f;
    // leading-edge vortex module (Beddoes-Leishman)
    const kn = ((1 + Math.sqrt(f)) / 2) ** 2;
    const cvIn = clAtt * (1 - kn);
    const over = st.clp > s.cn1 || st.clp < s.cn2;
    if (over && st.tau < 0) st.tau = 0;
    else if (st.tau >= 0) {
      st.tau += dt / ts;
      if (!over && st.tau > DS.Tvl) st.tau = -1;
    }
    const feeding = st.tau >= 0 && st.tau <= DS.Tvl;
    const ev = Math.exp(-dt / (DS.Tv * ts));
    st.cv = st.cv * ev + (feeding ? (cvIn - st.cvPrev) * Math.sqrt(ev) : 0);
    st.cvPrev = cvIn;
    if (st.cv * clAtt < 0) st.cv = 0;
    const circ = cna * (aE - s.alpha0) * f + lut(s.clfs, aE) * (1 - f);
    out.cl = circ + Math.PI * ts * adot * DEG + st.cv * Math.cos(alpha * DEG);
    const cdE = lut(s.cd, aE);
    const fE = lut(s.fst, aE);
    out.cd = cdE + (alpha - aE) * DEG * out.cl
      + (cdE - s.cd0) * (((1 - Math.sqrt(f)) / 2) ** 2 - ((1 - Math.sqrt(fE)) / 2) ** 2)
      + st.cv * Math.sin(alpha * DEG);
    out.cd = Math.max(out.cd, s.cd0 * 0.5);
    const xcp = feeding ? 0.2 * (1 - Math.cos(Math.PI * st.tau / DS.Tvl)) : 0;
    out.cm = lut(s.cm, af) - 0.5 * Math.PI * ts * adot * DEG - xcp * st.cv;
    out.f = f; out.cv = st.cv; out.tau = feeding ? st.tau / DS.Tvl : -1; out.aE = aE;
  }
  // Snel 3-D rotational stall delay on lift
  if (snel > 0 && !cyl && alpha > s.alpha0 && alpha < 30) {
    const att = s.cnAlpha * DEG * (alpha - s.alpha0);
    if (att > out.cl) out.cl += snel * (att - out.cl);
  }
  return out;
}

export function prandtl(r: number, phi: number, B = 3, R = CFG.rotorDiameter / 2, Rh = CFG.hubRadius): number {
  const s = Math.max(0.03, Math.abs(Math.sin(phi)));
  const tip = (2 / Math.PI) * Math.acos(Math.min(1, Math.exp(-B / 2 * (R - r) / (r * s))));
  const root = (2 / Math.PI) * Math.acos(Math.min(1, Math.exp(-B / 2 * (r - Rh) / (Rh * s))));
  return Math.max(0.05, tip * root);
}

/** axial induction from local thrust coefficient with Buhl (2005) high-load correction */
export function inductionFromCt(ct: number, F: number): number {
  if (ct <= 0.96 * F) return (1 - Math.sqrt(1 - ct / F)) / 2;
  const d = 36 * F - 50;
  return (18 * F - 20 - 3 * Math.sqrt(Math.max(0, ct * (50 - 36 * F) + 12 * F * (3 * F - 4)))) / d;
}
