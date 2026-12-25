/** Public 170 m model for the live engine: same blade, tower and masses as the OpenFAST model in models/aerolab170. */
import raw from '../data/live170.json' with { type: 'json' };
import { ALPHA, DEG, X, interp, type Section } from '../physics/turbine.ts';

export const M170 = raw;
export const TILT = raw.tiltDeg * DEG, CONE = raw.coneDeg * DEG;
export const RTIP = raw.tipRad, RROOT = raw.hubRad, RROT = raw.tipRad * Math.cos(CONE), SPAN = RTIP - RROOT;
/** shaft axis pointing downwind, and "up" in the rotor plane (x downwind, y up, z right when looking downwind) */
export const AX = [Math.cos(TILT), -Math.sin(TILT), 0], UP = [Math.sin(TILT), Math.cos(TILT), 0];
export const APEX = [-raw.overhang * Math.cos(TILT), raw.towerHeight + raw.twr2shft + raw.overhang * Math.sin(TILT), 0];
export const HUBH = APEX[1];
/** electrical power / aerodynamic power, from the F2 power curve */
export const EFF = 0.944;

const S = raw.stations;
export const NS = S.length;
export const spanOf = Float64Array.from(S, (s) => s.span);
export const rOf = Float64Array.from(S, (s) => s.span + RROOT);
/** trapezoidal weights along the span [m] */
export const dr = spanOf.map((_, i) => ((spanOf[Math.min(NS - 1, i + 1)] - spanOf[Math.max(0, i - 1)]) / 2));
export const massOf = Float64Array.from(raw.blade.mass);
export const prebendOf = Float64Array.from(S, (s) => s.prebend);
export const prebendSlope = prebendOf.map((_, i) => {
  const a = Math.max(0, i - 1), b = Math.min(NS - 1, i + 1);
  return (prebendOf[b] - prebendOf[a]) / (spanOf[b] - spanOf[a]);
});

function section(k: number): Section {
  const s = S[k], r = s.span + RROOT;
  const on = (t: number[]) => Float64Array.from(ALPHA, (a) => interp(a, raw.alpha, t));
  const cl = on(s.cl), cd = on(s.cd), cm = on(s.cm);
  const cyl = r < 0.15 * RTIP || s.cnAlpha < 3; // no unsteady model inboard, as in the OpenFAST input
  const alpha0 = cyl ? 0 : s.alpha0, cnAlpha = s.cnAlpha;
  const fst = new Float64Array(ALPHA.length), clfs = new Float64Array(ALPHA.length);
  let cd0 = 1e9;
  for (let j = 0; j < ALPHA.length; j++) {
    const al = ALPHA[j], att = cnAlpha * (al - alpha0) * DEG;
    let f = 1;
    if (Math.abs(al - alpha0) > 1 && att !== 0) {
      const q = Math.max(0, (cl[j] * Math.cos(al * DEG) + cd[j] * Math.sin(al * DEG)) / att);
      f = q < 0.25 ? 0 : Math.min(1, (2 * Math.sqrt(q) - 1) ** 2);
    }
    if (Math.abs(al) > 50) f = 0;
    fst[j] = cyl ? 1 : f;
    clfs[j] = f < 0.995 ? (cl[j] - att * f) / (1 - f) : cl[j] / 2;
    if (Math.abs(al - alpha0) < 6) cd0 = Math.min(cd0, cd[j]);
  }
  return {
    r, mu: r / RTIP, dr: dr[k], chord: s.chord, twist: s.twist, tc: s.tc, xpa: s.pitchAxis, prebend: s.prebend, sweep: 0,
    cyl, alpha0, cnAlpha, cn1: s.cn1, cn2: s.cn2, cd0, cl, cd, cm, fst, clfs,
    yu: Float64Array.from(s.yu), yl: Float64Array.from(s.yl),
  };
}
export const SECS: Section[] = S.map((_, k) => section(k));
export { X };

// ---- blade modes: flap 1, flap 2, edge 1, bending about the locally twisted principal axes (as ElastoDyn does)
export const NM = 3;
const curv = (p: number[], x: number) => p.reduce((v, c, i) => v + c * (i + 2) * (i + 1) * Math.pow(x, i), 0) / (SPAN * SPAN);
const FINE = 400;
/** mode displacement in the pitched blade frame: [mode][0 = flapwise (downwind), 1 = edgewise (rotation direction)][station] */
export const PHI: Float64Array[][] = [], DPHI: Float64Array[][] = [];
const kRaw: number[] = [];
for (const [m, poly] of [raw.blade.flap1, raw.blade.flap2, raw.blade.edge1].entries()) {
  const h = SPAN / FINE, slope = [0, 0], disp = [0, 0];
  const d = [[0], [0]], v = [[0], [0]], xs = [0];
  let k = 0;
  for (let i = 0; i < FINE; i++) {
    const x = (i + 0.5) / FINE, c = curv(poly, x), b = interp(x, raw.blade.fract, raw.blade.twist) * DEG;
    const dir = m < 2 ? [Math.cos(b), Math.sin(b)] : [-Math.sin(b), Math.cos(b)];
    k += interp(x, raw.blade.fract, m < 2 ? raw.blade.eiFlap : raw.blade.eiEdge) * c * c * h;
    for (const j of [0, 1]) {
      const s0 = slope[j];
      slope[j] += c * dir[j] * h;
      disp[j] += (s0 + slope[j]) / 2 * h;
      d[j].push(disp[j]); v[j].push(slope[j]);
    }
    xs.push((i + 1) * h);
  }
  kRaw.push(k);
  PHI.push(d.map((a) => spanOf.map((s) => interp(s, xs, a))));
  DPHI.push(v.map((a) => spanOf.map((s) => interp(s, xs, a))));
}
/** cross stiffness of the two flap modes */
let k12 = 0;
for (let i = 0; i < FINE; i++) {
  const x = (i + 0.5) / FINE;
  k12 += interp(x, raw.blade.fract, raw.blade.eiFlap) * curv(raw.blade.flap1, x) * curv(raw.blade.flap2, x) * SPAN / FINE;
}
export const MM: number[][] = [], KE: number[][] = [], KN: number[][] = [];
/** centrifugal tension per unit speed squared */
const tension = new Float64Array(NS);
for (let i = NS - 2; i >= 0; i--) tension[i] = tension[i + 1] + (massOf[i] * rOf[i] + massOf[i + 1] * rOf[i + 1]) / 2 * (spanOf[i + 1] - spanOf[i]);
for (let a = 0; a < NM; a++) {
  MM.push([]); KE.push([]); KN.push([]);
  for (let b = 0; b < NM; b++) {
    let m = 0, n = 0;
    for (let i = 0; i < NS; i++) {
      m += massOf[i] * (PHI[a][0][i] * PHI[b][0][i] + PHI[a][1][i] * PHI[b][1][i]) * dr[i];
      n += tension[i] * (DPHI[a][0][i] * DPHI[b][0][i] + DPHI[a][1][i] * DPHI[b][1][i]) * dr[i];
    }
    MM[a].push(m); KN[a].push(n);
    KE[a].push(a === b ? kRaw[a] : a + b === 1 ? k12 : 0);
  }
}
export const CD = raw.blade.damping.map((z, i) => 2 * z * Math.sqrt(kRaw[i] * MM[i][i]));

// ---- tower: first fore-aft and side-side modes with the tower-top mass on top
const T = raw.tower, H = raw.towerHeight;
export const bladeMass = massOf.reduce((s, m, i) => s + m * dr[i], 0);
export const topMass = raw.hubMass + raw.nacMass + raw.yawBrMass + 3 * bladeMass;
const shapeT = (x: number) => T.fa1.reduce((v, c, i) => v + c * Math.pow(x, i + 2), 0);
const slopeT = (x: number) => T.fa1.reduce((v, c, i) => v + c * (i + 2) * Math.pow(x, i + 1), 0) / H;
const curvT = (x: number) => T.fa1.reduce((v, c, i) => v + c * (i + 2) * (i + 1) * Math.pow(x, i), 0) / (H * H);
let mt = 0, kt = 0, above = topMass;
for (let i = 199; i >= 0; i--) {
  const x = (i + 0.5) / 200, h = H / 200, m = interp(x, T.fract, T.mass);
  mt += m * shapeT(x) ** 2 * h;
  kt += (interp(x, T.fract, T.ei) * curvT(x) ** 2 - 9.80665 * above * slopeT(x) ** 2) * h;
  above += m * h;
}
export const TOWER = { M: mt + topMass, K: kt, C: 2 * T.damping * Math.sqrt(kt * (mt + topMass)), slope: slopeT(1), shape: shapeT };
export const towerRadius = (y: number) => interp(y, T.elev, T.diam) / 2;
export const towerFreq = Math.sqrt(TOWER.K / TOWER.M) / (2 * Math.PI);
