import { CFG, DEG, RPM, R, RHUB, lut, makeSections, type Section } from './turbine.ts';
import { makeWind, type Wind, type WindParams } from './wind.ts';
import { newStall, sectionCoef, prandtl, inductionFromCt, type Coef } from './aero.ts';
import { makeModes, stepMode, type Mode } from './structure.ts';

export interface SimParams extends WindParams {
  rpm: number; pitch: number; autoPitch: boolean; ipc: [number, number, number];
  nSections: number; dt: number; revs: number; spinRevs: number;
  /** integration sub-steps per recorded step */
  substeps: number;
  unsteady: boolean; rot3d: boolean; aeroOn: boolean; gravity: boolean; structOn: boolean; dampingScale: number;
  /** initial flap-1 tip displacement [m] (free-decay tests) */
  q0?: number;
}

export const DEFAULTS: SimParams = {
  uinf: 12, windDir: 0, shear: 0.2, veer: 0, ti: 0.1, seed: 7, yaw: 0,
  wake: true, spacingD: 5, lateralD: 0.5, verticalD: 0, ct: 0.78, deficitScale: 1, widthScale: 1, meander: 0.03,
  rpm: CFG.ratedRotorRpm, pitch: 2, autoPitch: true, ipc: [0, 0, 0],
  nSections: CFG.nSections, dt: 0.02, substeps: 4, revs: 16, spinRevs: 5,
  unsteady: true, rot3d: true, aeroOn: true, gravity: true, structOn: true, dampingScale: 1,
};

/** per-section channels */
export const SC = ['U', 'Va', 'Vt', 'Vrel', 'phi', 'alpha', 'cl', 'cd', 'cm', 'f', 'cv', 'tau', 'fn', 'ft', 'm', 'tors'] as const;
/** per-blade channels */
export const BC = ['azimuth', 'pitch', 'wind', 'aeroFlap', 'aeroEdge', 'aeroTors', 'flap', 'edge', 'tipFlap', 'tipEdge', 'tipTors', 'tipAcc', 'q0', 'q1', 'q2', 'q3', 'q4'] as const;
/** rotor channels */
export const RC = ['torque', 'power', 'thrust', 'tilt', 'yawM', 'wakeZ', 'wakeY'] as const;

export const SI = Object.fromEntries(SC.map((n, i) => [n, i])) as Record<(typeof SC)[number], number>;
export const BI = Object.fromEntries(BC.map((n, i) => [n, i])) as Record<(typeof BC)[number], number>;
export const RI = Object.fromEntries(RC.map((n, i) => [n, i])) as Record<(typeof RC)[number], number>;

export interface SimData {
  params: SimParams; n: number; ns: number; dt: number; duration: number;
  r: Float32Array; pitch: number;
  sec: Float32Array; blade: Float32Array; rotor: Float32Array;
  induction: Float32Array; inductionT: Float32Array;
}

export const secIdx = (d: SimData, frame: number, b: number, i: number, ch: number) => ((frame * 3 + b) * d.ns + i) * SC.length + ch;
export const bladeIdx = (frame: number, b: number, ch: number) => (frame * 3 + b) * BC.length + ch;

/** Annulus-averaged BEM induction for the (possibly non-uniform) mean inflow, static polars */
export function solveInduction(secs: Section[], p: SimParams, pitch: number) {
  const om = p.rpm * RPM, NA = 24;
  const Wa = new Float32Array(secs.length), Wt = new Float32Array(secs.length);
  const still = makeWind({ ...p, meander: 0, turbOff: true }, 100);
  const u = new Float64Array(3);
  const meanInflow = (y: number, z: number) => still.at(0, 0, y, z, u);
  const Ux = new Float64Array(NA), Ut = new Float64Array(NA);
  secs.forEach((s, i) => {
    let Ub = 0;
    for (let j = 0; j < NA; j++) {
      const psi = (j + 0.5) / NA * 2 * Math.PI;
      meanInflow(CFG.hubHeight + s.r * Math.cos(psi), s.r * Math.sin(psi));
      Ux[j] = u[0]; Ut[j] = u[2] * Math.cos(psi); Ub += u[0];
    }
    Ub /= NA;
    let a = 0.25, ap = 0;
    for (let it = 0; it < 80; it++) {
      let ct = 0, cq = 0, phiM = 0;
      for (let j = 0; j < NA; j++) {
        const Va = Ux[j] - a * Ub, Vt = om * s.r * (1 + ap) - Ut[j];
        const phi = Math.atan2(Va, Vt), al = phi / DEG - s.twist - pitch;
        const cl = lut(s.cl, al), cd = lut(s.cd, al), W2 = Va * Va + Vt * Vt;
        ct += W2 * (cl * Math.cos(phi) + cd * Math.sin(phi));
        cq += W2 * (cl * Math.sin(phi) - cd * Math.cos(phi));
        phiM += phi;
      }
      ct *= 3 * s.chord / (NA * 2 * Math.PI * s.r * Ub * Ub);
      cq *= 3 * s.chord / NA;
      const F = prandtl(s.r, phiM / NA);
      const an = Math.min(0.6, Math.max(-0.2, inductionFromCt(ct, F)));
      const apn = Math.min(0.3, Math.max(-0.1, cq / (8 * Math.PI * s.r * s.r * Ub * (1 - a) * Math.max(om, 0.05) * F)));
      a += 0.25 * (an - a); ap += 0.25 * (apn - ap);
    }
    Wa[i] = a * Ub; Wt[i] = ap * om * s.r;
  });
  return { Wa, Wt };
}

export function steadyPower(secs: Section[], p: SimParams, pitch: number) {
  const { Wa, Wt } = solveInduction(secs, p, pitch);
  const wind = makeWind({ ...p, turbOff: true, meander: 0 }, 100);
  const u = new Float64Array(3), om = p.rpm * RPM;
  let Q = 0, T = 0;
  const NA = 24;
  secs.forEach((s, i) => {
    for (let j = 0; j < NA; j++) {
      const psi = (j + 0.5) / NA * 2 * Math.PI;
      wind.at(0, 0, CFG.hubHeight + s.r * Math.cos(psi), s.r * Math.sin(psi), u);
      const Va = u[0] - Wa[i], Vt = om * s.r + Wt[i] - u[2] * Math.cos(psi);
      const phi = Math.atan2(Va, Vt), al = phi / DEG - s.twist - pitch;
      const cl = lut(s.cl, al), cd = lut(s.cd, al), k = 0.5 * CFG.airDensity * (Va * Va + Vt * Vt) * s.chord * s.dr * 3 / NA;
      Q += k * (cl * Math.sin(phi) - cd * Math.cos(phi)) * s.r;
      T += k * (cl * Math.cos(phi) + cd * Math.sin(phi));
    }
  });
  return { power: Q * om, torque: Q, thrust: T };
}

/** collective pitch towards feather that limits mean aerodynamic power to rated */
export function ratedPitch(secs: Section[], p: SimParams): number {
  if (steadyPower(secs, p, 0).power <= CFG.ratedPower) return 0;
  let lo = 0, hi = 30;
  for (let i = 0; i < 14; i++) {
    const m = (lo + hi) / 2;
    if (steadyPower(secs, p, m).power > CFG.ratedPower) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

export function simulate(p: SimParams, progress?: (f: number) => void): SimData {
  const secs = makeSections(p.nSections), ns = secs.length;
  const om = p.rpm * RPM;
  const period = p.rpm > 0.5 ? p.revs * 60 / p.rpm : 90;
  const n = Math.max(2, Math.round(period / p.dt));
  const dtRec = period / n, nsub = Math.max(1, Math.round(p.substeps)), dt = dtRec / nsub;
  const spin = p.rpm > 0.5 ? Math.round(p.spinRevs * 60 / p.rpm / dt) : Math.round(20 / dt);
  const wind: Wind = makeWind(p, period);
  const pitch = p.autoPitch ? ratedPitch(secs, p) : p.pitch;
  const { Wa, Wt } = solveInduction(secs, p, pitch);
  const data: SimData = {
    params: p, n, ns, dt: dtRec, duration: period, pitch,
    r: Float32Array.from(secs, (s) => s.r),
    sec: new Float32Array(n * 3 * ns * SC.length), blade: new Float32Array(n * 3 * BC.length),
    rotor: new Float32Array(n * RC.length), induction: Wa, inductionT: Wt,
  };
  const modes: Mode[] = makeModes(secs);
  const nm = modes.length;
  const q = [0, 1, 2].map(() => new Float64Array(nm)), qd = [0, 1, 2].map(() => new Float64Array(nm)), qdd = [0, 1, 2].map(() => new Float64Array(nm));
  if (p.q0) for (let b = 0; b < 3; b++) q[b][0] = p.q0;
  const stall = [0, 1, 2].map(() => secs.map(() => newStall()));
  const u = new Float64Array(3);
  const coef: Coef = { cl: 0, cd: 0, cm: 0, f: 1, cv: 0, tau: -1, aE: 0 };
  const Q = new Float64Array(nm);
  const flapF = new Float64Array(ns), edgeF = new Float64Array(ns), torsM = new Float64Array(ns);

  for (let sstep = -spin; sstep < n * nsub; sstep++) {
    const t = sstep * dt;
    const step = sstep >= 0 && sstep % nsub === 0 ? sstep / nsub : -1;
    let torque = 0, thrust = 0, My = 0, Mz = 0;
    for (let b = 0; b < 3; b++) {
      const psi = om * t + b * 2 * Math.PI / 3;
      const cp = Math.cos(psi), sp = Math.sin(psi);
      const beta0 = pitch + p.ipc[b];
      const cb = Math.cos(beta0 * DEG), sb = Math.sin(beta0 * DEG);
      let aFlap = 0, aEdge = 0, aTors = 0, sFlap = 0, sEdge = 0, windMean = 0;
      Q.fill(0);
      for (let i = 0; i < ns; i++) {
        const s = secs[i];
        let uf = 0, ue = 0, tq = 0;
        for (let m = 0; m < nm; m++) {
          const md = modes[m];
          if (md.dir === 'flap') uf += qd[b][m] * md.phi[i];
          else if (md.dir === 'edge') ue += qd[b][m] * md.phi[i];
          else tq += q[b][m] * md.phi[i];
        }
        const y = CFG.hubHeight + s.r * cp, z = s.r * sp;
        wind.at(t, -s.prebend, y, z, u);
        const Ux = u[0], Uet = u[2] * cp; // e_t = (0, -sin psi, cos psi)
        const vx = uf * cb - ue * sb, vt = uf * sb + ue * cb;
        const Va = Ux - Wa[i] - vx;
        const Vt = om * s.r + Wt[i] - Uet + vt;
        const V = Math.hypot(Va, Vt);
        const phi = Math.atan2(Va, Vt);
        const tors = tq / DEG;
        const alpha = phi / DEG - (s.twist + beta0 + tors);
        sectionCoef(s, stall[b][i], alpha, V, dt, p.unsteady, p.rot3d, coef);
        const F = prandtl(s.r, phi);
        const tl = 0.5 + 0.5 * F; // smooth tip/root load relief (engineering approximation)
        const k = p.aeroOn ? 0.5 * CFG.airDensity * V * V * s.chord * tl : 0;
        const L = k * coef.cl, D = k * coef.cd;
        const fn = L * Math.cos(phi) + D * Math.sin(phi);
        const ft = L * Math.sin(phi) - D * Math.cos(phi);
        const al = alpha * DEG;
        const mom = k * s.chord * coef.cm + (L * Math.cos(al) + D * Math.sin(al)) * (s.xpa - 0.25) * s.chord; // nose-up +
        flapF[i] = fn * cb + ft * sb;
        edgeF[i] = ft * cb - fn * sb;
        torsM[i] = mom;
        const lever = s.r - RHUB;
        aFlap += flapF[i] * lever * s.dr; aEdge += edgeF[i] * lever * s.dr; aTors += mom * s.dr;
        torque += ft * s.r * s.dr; thrust += fn * s.dr;
        // aerodynamic moments about hub from thrust distribution (rotor frame)
        My += fn * s.r * sp * s.dr;  // yaw moment (about vertical)
        Mz += fn * s.r * cp * s.dr;  // tilt moment (about lateral)
        if (p.gravity) {
          const mass = modes[0].mass[i];
          const g = 9.81 * mass;
          flapF[i] += g * sp * sb;  // -Y·n_p
          edgeF[i] += g * sp * cb;  // -Y·e_p
        }
        sFlap += flapF[i] * lever * s.dr; sEdge += edgeF[i] * lever * s.dr;
        windMean += Ux * s.dr;
        if (step >= 0) {
          const o = ((step * 3 + b) * ns + i) * SC.length, a = data.sec;
          a[o] = Ux; a[o + 1] = Va; a[o + 2] = Vt; a[o + 3] = V; a[o + 4] = phi / DEG; a[o + 5] = alpha;
          a[o + 6] = coef.cl; a[o + 7] = coef.cd; a[o + 8] = coef.cm; a[o + 9] = coef.f; a[o + 10] = coef.cv;
          a[o + 11] = coef.tau; a[o + 12] = fn; a[o + 13] = ft; a[o + 14] = mom; a[o + 15] = tors;
        }
      }
      // modal response
      for (let m = 0; m < nm; m++) {
        const md = modes[m];
        let f = 0;
        const load = md.dir === 'flap' ? flapF : md.dir === 'edge' ? edgeF : torsM;
        const sign = md.dir === 'tors' ? -1 : 1; // twist+ is nose towards feather
        for (let i = 0; i < ns; i++) f += load[i] * md.phi[i] * secs[i].dr;
        Q[m] = sign * f;
        if (p.structOn) stepMode(md, p.dampingScale, Q[m], dt, q[b], qd[b], qdd[b], m);
      }
      if (step >= 0) {
        let tipF = 0, tipE = 0, tipT = 0, tipAcc = 0, inF = 0, inE = 0;
        for (let m = 0; m < nm; m++) {
          const md = modes[m];
          if (md.dir === 'flap') { tipF += q[b][m]; tipAcc += qdd[b][m]; inF += qdd[b][m] * md.firstMoment; }
          else if (md.dir === 'edge') { tipE += q[b][m]; inE += qdd[b][m] * md.firstMoment; }
          else tipT += q[b][m];
        }
        const o = (step * 3 + b) * BC.length, a = data.blade;
        a[o] = ((psi / DEG) % 360 + 360) % 360; a[o + 1] = beta0; a[o + 2] = windMean / (R - RHUB);
        a[o + 3] = aFlap; a[o + 4] = aEdge; a[o + 5] = aTors;
        a[o + 6] = sFlap - inF; a[o + 7] = sEdge - inE;
        a[o + 8] = tipF; a[o + 9] = tipE; a[o + 10] = tipT / DEG; a[o + 11] = tipAcc;
        for (let m = 0; m < 5; m++) a[o + 12 + m] = q[b][m] ?? 0;
      }
    }
    if (step >= 0) {
      const c = wind.centre(t), o = step * RC.length;
      data.rotor.set([torque, torque * om, thrust, Mz, My, c.z, c.y], o);
      if (progress && step % 500 === 0) progress(step / n);
    }
  }
  return data;
}
