/**
 * Live aero-servo-elastic engine: advances in time with state, so any input can change while it runs.
 *
 * Aerodynamics: blade element momentum per blade and station, Oye dynamic inflow, Pitt-Peters skew, Prandtl losses,
 * dynamic stall, potential flow around the tower. Structure: 2 flap + 1 edge mode per blade, first tower modes,
 * two-mass drivetrain. Not modelled: blade torsion, coupling of blade inertia with the tower, wake of the nacelle.
 * World axes: x downwind, y up, z to the right when looking downwind. Azimuth 0 = blade up, clockwise from upwind.
 */
import { DEG, RPM } from '../physics/turbine.ts';
import { HYD, step as oilStep, filled, pressure, speedLimit, chambers, type Hydraulics } from './hydraulics.ts';
import { cylinder } from './machine.ts';
import tables from '../data/control170.json' with { type: 'json' };
import { rng, wakeShape, type WindParams } from '../physics/wind.ts';
import { newStall, sectionCoef, prandtl, inductionFromCt, type Coef, type Stall } from '../physics/aero.ts';
import {
  M170, CONE, RTIP, RROOT, RROT, AX, UP, APEX, HUBH, EFF, NS, SECS, dr, rOf, massOf, prebendOf, prebendSlope,
  NM, PHI, DPHI, MM, KE, KN, CD, TOWER, towerRadius,
} from './model.ts';

export const EFF_NOTE = `Constant efficiency of ${(100 * EFF).toFixed(1)} %.`;
export type Hold = 'controller' | 'speed' | 'tsr';
export interface LiveParams {
  wind: number; dir: number; shear: number; shearH: number; veer: number; ti: number;
  wake: boolean; wakeZ: number; wakeY: number;
  hold: Hold; rpm: number; tsr: number; pitch: number; ipc: [number, number, number];
  tower: boolean; gravity: boolean; stall: boolean; inflow: boolean; flexBlades: boolean; flexTower: boolean;
  /** blade position held while the flow still sees the rotor speed (teaching mode) */
  holdAzimuth: boolean;
  /** emergency stop: no generator torque, all blades to feather */
  stop: boolean;
  /** blade whose pitch does not move, or -1 */
  stuck: number;
  // ---- generic controller, every function can be switched
  /** gains of the pitch loop relative to the starting tuning */
  kp: number; ki: number;
  /** pitch gains reduced at high pitch, where the blade is more effective */
  sched: boolean;
  /** time constant of the filter on generator speed [s] */
  lag: number;
  /** speed signal without the first tower frequency */
  notch: boolean;
  /** above rated: constant power instead of constant torque */
  constPower: boolean;
  /** generator torque against the drivetrain oscillation; pitch against the fore-aft motion of the tower */
  dtDamper: boolean; twDamper: boolean;
  /** individual pitch against tilt and yaw */
  indiv: boolean;
  /** thrust limit, as a fraction of the highest steady thrust */
  thrustLimit: boolean; thrustMax: number;
  /** distance guard: collective pitch when the tip passes closer than gapMin [m] */
  guard: boolean; gapMin: number;
  /** power limit asked by the operator, fraction of rated */
  powerMax: number;
  /** grid connected; protection stops the machine on overspeed or grid loss */
  grid: boolean; protect: boolean;
  /** hydraulic pitch system: pump available, blade with a broken hose (-1 none) */
  pump: boolean; burst: number;
}
export const LIVE_DEFAULTS: LiveParams = {
  wind: 9, dir: 0, shear: 0.2, shearH: 0, veer: 0, ti: 0, wake: false, wakeZ: 0.5, wakeY: 0,
  hold: 'controller', rpm: M170.ratedRpm, tsr: M170.tsrOpt, pitch: 0, ipc: [0, 0, 0],
  tower: true, gravity: true, stall: true, inflow: true, flexBlades: true, flexTower: true, holdAzimuth: false, stop: false, stuck: -1,
  kp: 1, ki: 1, sched: true, lag: 0.3, notch: false, constPower: false, dtDamper: false, twDamper: false, indiv: false,
  thrustLimit: false, thrustMax: 0.85, guard: false, gapMin: 10, powerMax: 1, grid: true, protect: true, pump: true, burst: -1,
};

/** channels per blade station */
export const SCH = ['U', 'Wn', 'Wt', 'Vs', 'Vn', 'Vt', 'Vrel', 'phi', 'alpha', 'cl', 'cd', 'cm', 'f', 'cv', 'tau', 'lift', 'drag', 'fn', 'ft', 'm', 'a', 'ap', 'F', 'Vlat'] as const;
/** channels per blade */
export const BCH = ['azimuth', 'pitch', 'q0', 'q1', 'q2', 'flap', 'edge', 'aeroFlap', 'aeroEdge', 'mTors', 'mOop', 'mIp', 'tipOop', 'tipIp', 'clear', 'wind', 'fShear', 'gravEdge', 'mPitch', 'oil', 'pHead', 'pRod', 'oilUse', 'gasT', 'pitchRate'] as const;
/** rotor and tower channels. hFx, hFy, hFz: force of the rotor on the shaft at the hub centre along the shaft (downwind), up and right, weight included */
export const RCH = ['t', 'psi', 'rpm', 'torque', 'power', 'thrust', 'tilt', 'yaw', 'cp', 'ct', 'genTorque', 'genRpm', 'pel', 'ttFA', 'ttSS', 'pitch', 'tsr', 'twrFA', 'twrSS', 'windHub', 'aAvg', 'shaftTorque', 'hFx', 'hFy', 'hFz',
  'mode', 'speedErr', 'pitchP', 'pitchI', 'pitchMin', 'dampQ', 'dampPitch', 'ttVel', 'gust', 'ipcTilt', 'ipcYaw', 'gapPass', 'oilNac', 'pumpQ', 'trip', 'yawBar', 'yawRate', 'yawAcc', 'yawPhase', 'heading'] as const;
/** state of the controller: channel 'mode' */
export const MODES = ['Speed held by hand', 'Start-up', 'Optimum torque', 'Speed held with torque', 'Full load: pitch', 'Stop'] as const;
export type SC = (typeof SCH)[number]; export type BC = (typeof BCH)[number]; export type RC = (typeof RCH)[number];
const idx = <T extends string>(a: readonly T[]) => Object.fromEntries(a.map((n, i) => [n, i])) as Record<T, number>;
export const SX = idx(SCH), BX = idx(BCH), RX = idx(RCH);
const NSC = SCH.length, NBC = BCH.length;
export const FRAME = RCH.length + 3 * (NBC + NS * NSC);
export const rAt = (c: RC) => RX[c];
export const bAt = (b: number, c: BC) => RCH.length + b * (NBC + NS * NSC) + BX[c];
export const sAt = (b: number, i: number, c: SC) => RCH.length + b * (NBC + NS * NSC) + NBC + i * NSC + SX[c];

export const DT = 0.01, REC = 2; // integration step [s], steps per recorded frame
export const FRAME_DT = DT * REC;
const G = 9.80665, RHO = M170.airDensity, SWEPT = Math.PI * RROT * RROT;
export const RATED_TORQUE = M170.ratedPower / EFF / (M170.ratedRpm * RPM);
const CP_OPT = 0.48;
export const K_OPT = 0.5 * RHO * SWEPT * CP_OPT * (RROT / M170.tsrOpt) ** 3; // torque = K w^2 at optimum tip-speed ratio
const JR = 3 * SECS.reduce((s, _, i) => s + massOf[i] * (rOf[i] * Math.cos(CONE)) ** 2 * dr[i], 0) + M170.hubIner, JG = M170.genIner;

export let GUST = 1;
export const setGust = (v: number) => { GUST = v; };
export const GAINS = { kp: 2.5, ki: 0.35, gs: 11 };
/** overspeed that stops the machine, relative to rated */
export const TRIP = 1.2;
/** the machine rides through a grid loss shorter than this [s] */
export const RIDE = 1;
export const DT_FREQ = Math.sqrt(M170.dtSpring * (1 / JR + 1 / JG)), TW_FREQ = Math.sqrt(TOWER.K / TOWER.M); // [rad/s]
export const NOTCH = [0.05, 0.4]; // damping of numerator and denominator
const DTD = 0.6 * Math.sqrt(M170.dtSpring * JG), TWD = 3.5, IPC_KI = 1.1e-7, IPC_MAX = 4;
export const TUNE = { twd: 3.5, lead: 0.8 };
/** normalised extreme operating gust of IEC 61400-1, 10.5 s long */
export const GUST_TIME = 10.5;
export const gustShape = (t: number) => (t < 0 || t > GUST_TIME ? 0 : -0.37 * Math.sin(3 * Math.PI * t / GUST_TIME) * (1 - Math.cos(2 * Math.PI * t / GUST_TIME)));
const NTB = 20;
/** frozen unit-variance turbulence, the same for every engine with the same seed */
function turbulence(seed: number) {
  const rand = rng(seed), m = new Float64Array(NTB * 5);
  let norm = 0;
  for (let i = 0; i < NTB; i++) {
    const f = 0.006 * Math.pow(1.2 / 0.006, (i + rand()) / NTB), L = 340, u = 11;
    const amp = Math.sqrt((4 * L / u) / Math.pow(1 + 6 * f * L / u, 5 / 3) * f), k = 2 * Math.PI * f / u, th = rand() * 2 * Math.PI;
    norm += amp * amp / 2;
    m.set([amp, 2 * Math.PI * f, 2.2 * k * Math.cos(th), 2.2 * k * Math.sin(th), rand() * 2 * Math.PI], i * 5);
  }
  for (let i = 0; i < NTB; i++) m[i * 5] /= Math.sqrt(norm);
  return m;
}
const TURB = turbulence(7);

interface State {
  t: number; tt: number; psi: number; w: number; wg: number; twist: number; wdot: number;
  q: Float64Array; qd: Float64Array; qdd: Float64Array;
  wn: Float64Array; wt: Float64Array; zn: Float64Array; zt: Float64Array;
  stall: Stall[]; pitch: number[]; pitchI: number; torqueI: number; wFilt: number; wa: number;
  /** torque in the main shaft */
  shaftQ: number;
  tx: number[]; tv: number[]; ta: number[]; aAvg: number;
  /** wind reaching the rotor: follows the input at up to GUST m/s per second, because no real gust is a step */
  uw: number;
  /** running gust: start and size [m/s], and its present value */
  g0: number; gA: number; ug: number;
  /** protection has stopped the machine */
  trip: boolean; held: boolean; lost: number; dip: number;
  /** filters of the controller, wind averaged over the rotor, measured root moments, distance guard */
  nx: number[]; bx: number[]; hv: number; hx: number; pmin: number; uAvg: number; rm: number[]; it: number; iy: number; guard: number; gap: number[]; lastGap: number;
  /** pitch hydraulics; pitching moment of each blade [Nm] and speed of its pitch [deg/s] */
  oil: Hydraulics; mp: number[]; pd: number[];
}

export class Engine {
  p: LiveParams;
  s: State;
  /** state of the yaw manoeuvre, kept by the session: brake pressure [bar], rate [deg/s], acceleration, phase, heading [deg] */
  ext = [175, 0, 0, 0, 0];
  /** last recorded frame */
  frame = new Float32Array(FRAME);
  private wv = new Float64Array(3);
  private turb = new Float64Array(6);
  private coef: Coef = { cl: 0, cd: 0, cm: 0, f: 1, cv: 0, tau: -1, aE: 0 };
  private fn = new Float64Array(3 * NS);
  private ft = new Float64Array(3 * NS);
  private fs = new Float64Array(3 * NS);
  private wake = { sigma: 1, c: 0 };
  private wakeKey = '-';

  constructor(p: LiveParams) {
    this.p = p;
    const w = this.targetSpeed();
    this.s = {
      t: 0, tt: 0, psi: 0, w, wg: w, twist: 0, wdot: 0,
      q: new Float64Array(3 * NM), qd: new Float64Array(3 * NM), qdd: new Float64Array(3 * NM),
      wn: new Float64Array(3 * NS), wt: new Float64Array(3 * NS), zn: new Float64Array(3 * NS), zt: new Float64Array(3 * NS),
      stall: Array.from({ length: 3 * NS }, newStall), pitch: p.ipc.map((v) => v + p.pitch),
      pitchI: p.hold === 'controller' ? Math.max(0, (p.wind - 10.8) * 2.2) * DEG : 0, torqueI: 0, wFilt: w, wa: 0,
      shaftQ: 0, tx: [0, 0], tv: [0, 0], ta: [0, 0], aAvg: 0.3, uw: p.wind,
      g0: -1e9, gA: 0, ug: 0, trip: false, held: false, lost: 0, dip: -1, nx: [0, 0], bx: [0, 0], hv: 0, hx: 0, pmin: 0, uAvg: p.wind, rm: [0, 0, 0], it: 0, iy: 0, guard: 0, gap: [99, 99, 99], lastGap: NaN, oil: filled(), mp: [0, 0, 0], pd: [0, 0, 0],
    };
  }
  private targetSpeed() {
    const p = this.p, rated = M170.ratedRpm * RPM, opt = p.tsr * (this.s?.uw ?? p.wind) / RROT;
    if (p.hold === 'speed') return p.rpm * RPM;
    if (p.hold === 'tsr') return opt;
    return Math.min(rated, Math.max(0.3, M170.tsrOpt * p.wind / RROT));
  }
  /** pressures in both sides of a pitch cylinder [Pa] and oil that it takes [m3/s] */
  chamber(b: number) {
    const s = this.s, c = cylinder(s.pitch[b]);
    return chambers(pressure(s.oil, b), -s.mp[b] / c.arm, s.pd[b] * DEG * c.arm);
  }
  snapshot(): State { return structuredClone(this.s); }
  restore(s: State) { this.s = structuredClone(s); }

  /** undisturbed wind at a world point, without the tower */
  windAt(y: number, z: number, out: Float64Array, turb = 0) {
    const p = this.p;
    let u = (this.s.uw + this.s.ug) * Math.pow(Math.max(5, y) / HUBH, p.shear) * (1 + p.shearH * z / (2 * RROT));
    if (p.wake) {
      const dy = y - HUBH - p.wakeY * 2 * RROT, dz = z - p.wakeZ * 2 * RROT;
      u *= 1 - this.wake.c * Math.exp(-(dy * dy + dz * dz) / (2 * this.wake.sigma ** 2));
    }
    u += turb * p.ti * this.s.uw;
    const d = (p.dir + p.veer * (y - HUBH) / (2 * RROT)) * DEG;
    out[0] = u * Math.cos(d); out[1] = 0; out[2] = u * Math.sin(d);
  }
  private turbAt(t: number, y: number, z: number) {
    let v = 0;
    for (let i = 0; i < NTB * 5; i += 5) v += TURB[i] * Math.cos(TURB[i + 1] * t - TURB[i + 2] * y - TURB[i + 3] * z + TURB[i + 4]);
    return v;
  }

  /** advance one integration step; record = fill this.frame */
  step(record: boolean) {
    const p = this.p, s = this.s, out = this.frame;
    s.uw += Math.max(-GUST * DT, Math.min(GUST * DT, p.wind - s.uw));
    s.ug = s.gA * gustShape(s.t - s.g0);
    const wk = `${p.ti}`;
    if (wk !== this.wakeKey) {
      this.wakeKey = wk;
      this.wake = wakeShape({ ct: 0.78, ti: Math.max(0.06, p.ti), widthScale: 1, deficitScale: 1 } as WindParams, 5 * 2 * RROT);
    }
    const w = s.w, w2 = w * w;
    const cG = Math.cos(CONE), sG = Math.sin(CONE);
    let Q = 0, thrust = 0, Fz = 0, My = 0, Mz = 0, aSum = 0, aN = 0, windSum = 0;
    const tau1 = 1.1 / (1 - 1.3 * Math.min(0.5, s.aAvg)) * RROT / Math.max(2, s.uw);
    // in-plane wind direction at the hub, for the skewed-wake redistribution
    this.windAt(HUBH, 0, this.wv);
    const [hx, , hz] = this.wv, Vax = hx * AX[0];
    let ku = hx * UP[0], kz = hz;
    const inplane = Math.hypot(ku, kz);
    if (inplane > 1e-6) { ku /= inplane; kz /= inplane; }
    const chi = Math.atan2(inplane, Math.max(0.1, Vax)) * (1 + 0.6 * s.aAvg), skew = 1.4726 * Math.tan(Math.min(1.2, chi) / 2);

    for (let b = 0; b < 3; b++) {
      const psi = s.psi + b * 2 * Math.PI / 3, c = Math.cos(psi), sn = Math.sin(psi);
      const er = [c * UP[0], c * UP[1], sn], et = [-sn * UP[0], -sn * UP[1], c];
      const sp = [cG * er[0] - sG * AX[0], cG * er[1] - sG * AX[1], cG * er[2]];
      const nb = [cG * AX[0] + sG * er[0], cG * AX[1] + sG * er[1], sG * er[2]];
      const th = s.pitch[b] * DEG, ct = Math.cos(th), st = Math.sin(th);
      const q0 = s.q[b * NM], q1 = s.q[b * NM + 1], q2 = s.q[b * NM + 2], v0 = s.qd[b * NM], v1 = s.qd[b * NM + 1], v2 = s.qd[b * NM + 2];
      const psiSkew = c * ku + sn * kz;
      if (p.ti > 0) for (let k = 0; k < 6; k++) {
        const r = RTIP * k / 5;
        this.turb[k] = this.turbAt(s.tt, APEX[1] + r * er[1], r * er[2]);
      }
      const tvn = s.tv[0] * nb[0] + s.tv[1] * nb[2], tvt = s.tv[0] * et[0] + s.tv[1] * et[2];
      let wm = 0, wl = 0;
      for (let i = 0; i < NS; i++) {
        const j = b * NS + i, sec = SECS[i], r = rOf[i];
        const dn = q0 * PHI[0][0][i] + q1 * PHI[1][0][i] + q2 * PHI[2][0][i], de = q0 * PHI[0][1][i] + q1 * PHI[1][1][i] + q2 * PHI[2][1][i];
        const un = v0 * PHI[0][0][i] + v1 * PHI[1][0][i] + v2 * PHI[2][0][i], ue = v0 * PHI[0][1][i] + v1 * PHI[1][1][i] + v2 * PHI[2][1][i];
        const f = dn - prebendOf[i], on = f * ct - de * st, oe = f * st + de * ct; // offsets along nb and et
        const px = APEX[0] + s.tx[0] + r * sp[0] + on * nb[0] + oe * et[0];
        const py = APEX[1] + r * sp[1] + on * nb[1] + oe * et[1];
        const pz = s.tx[1] + r * sp[2] + on * nb[2] + oe * et[2];
        const rk = r / RTIP * 5, k0 = Math.min(4, rk | 0);
        const V = this.wv;
        this.windAt(py, pz, V, p.ti > 0 ? this.turb[k0] + (this.turb[k0 + 1] - this.turb[k0]) * (rk - k0) : 0);
        const free = Math.hypot(V[0], V[2]);
        if (p.tower && py < M170.towerHeight) { // potential flow around the tower
          const R = towerRadius(py), dx = V[0] / Math.max(0.1, free), dz = V[2] / Math.max(0.1, free);
          const tx = (px - s.tx[0]) / R, tz = (pz - s.tx[1]) / R, a = tx * dx + tz * dz, l = -tx * dz + tz * dx, d2 = Math.max(1, a * a + l * l);
          const u = free * (1 - (a * a - l * l) / (d2 * d2)), v = -free * 2 * a * l / (d2 * d2);
          V[0] = u * dx - v * dz; V[2] = u * dz + v * dx;
        }
        // local normal follows prebend and bending
        const kap = prebendSlope[i] - (q0 * DPHI[0][0][i] + q1 * DPHI[1][0][i] + q2 * DPHI[2][0][i]);
        const ck = 1 / Math.sqrt(1 + kap * kap), sk = kap * ck;
        const Vnb = V[0] * nb[0] + V[1] * nb[1] + V[2] * nb[2], Vsp = V[0] * sp[0] + V[1] * sp[1] + V[2] * sp[2];
        const V0n = Vnb * ck + Vsp * sk, Vlat = V[0] * et[0] + V[1] * et[1] + V[2] * et[2];
        const rho = r * cG + on * sG; // distance to the shaft
        const vs = (un * ct - ue * st + tvn) * ck, vte = un * st + ue * ct + tvt;
        const fac = 1 + skew * r / RTIP * psiSkew;
        const Wn = s.wn[j] * fac, Wt = s.wt[j];
        const Vn = V0n - Wn - vs, Vt = w * rho + Wt - Vlat + vte;
        const Vr = Math.sqrt(Vn * Vn + Vt * Vt), phi = Math.atan2(Vn, Vt);
        const alpha = phi / DEG - sec.twist - s.pitch[b];
        sectionCoef(sec, s.stall[j], alpha, Vr, DT, p.stall, false, this.coef);
        const { cl, cd, cm } = this.coef;
        const cph = Math.cos(phi), sph = Math.sin(phi), kq = 0.5 * RHO * Vr * Vr * sec.chord;
        const L = kq * cl, D = kq * cd, fn = L * cph + D * sph, ft = L * sph - D * cph;
        const F = Math.max(0.05, prandtl(r, phi, 3, RTIP + 0.02, RROOT - 0.02));
        const Vf = Math.max(0.5, V0n), solid = 3 * sec.chord / (2 * Math.PI * Math.max(1, rho));
        const CT = solid * (Vr / Vf) ** 2 * (cl * cph + cd * sph);
        const a = Math.min(0.95, Math.max(-0.4, inductionFromCt(Math.max(-2, CT), F)));
        const wq = a * Vf;
        const wtq = Math.max(-0.5 * w * rho - 1, Math.min(0.5 * w * rho + 1, solid * Vr * Vr * (cl * sph - cd * cph) / (4 * F * Vf * Math.max(0.1, 1 - a))));
        // Oye dynamic inflow: two first-order filters
        const t2 = p.inflow ? (0.39 - 0.26 * (r / RTIP) ** 2) * tau1 : 0.15, t1 = p.inflow ? tau1 : 0.15;
        s.zn[j] += (0.4 * wq - s.zn[j]) * DT / t1; s.zt[j] += (0.4 * wtq - s.zt[j]) * DT / t1;
        s.wn[j] += (s.zn[j] + 0.6 * wq - s.wn[j]) * DT / t2; s.wt[j] += (s.zt[j] + 0.6 * wtq - s.wt[j]) * DT / t2;
        if (r > 0.3 * RTIP) { aSum += s.wn[j] / Vf * r * dr[i]; aN += r * dr[i]; }
        this.fn[j] = fn * ck; this.fs[j] = fn * sk; this.ft[j] = ft;
        const dF = fn * ck * dr[i], dT = ft * dr[i], dS = fn * sk * dr[i];
        Q += dT * rho;
        // rotor force and moments about the hub centre in fixed (tilted) axes
        const fx = dF * nb[0] + dT * et[0] + dS * sp[0], fy = dF * nb[1] + dT * et[1] + dS * sp[1], fz = dF * nb[2] + dT * et[2] + dS * sp[2];
        thrust += fx * AX[0] + fy * AX[1]; Fz += fz;
        const ax = fx * AX[0] + fy * AX[1], au = fx * UP[0] + fy * UP[1];
        const rn = r * -sG + on * cG, ru = c * (r * cG + on * sG) - sn * oe, rz = sn * (r * cG + on * sG) + c * oe;
        My -= rn * au - ru * ax; Mz += rz * ax - rn * fz;
        wm += free * dr[i]; wl += dr[i];
        if (record) {
          const o = sAt(b, i, 'U');
          out[o] = V0n; out[o + 1] = Wn; out[o + 2] = Wt; out[o + 3] = vs; out[o + 4] = Vn; out[o + 5] = Vt; out[o + 6] = Vr;
          out[o + 7] = phi / DEG; out[o + 8] = alpha; out[o + 9] = cl; out[o + 10] = cd; out[o + 11] = cm; out[o + 12] = this.coef.f;
          out[o + 13] = this.coef.cv; out[o + 14] = this.coef.tau; out[o + 15] = L; out[o + 16] = D; out[o + 17] = fn; out[o + 18] = ft;
          out[o + 19] = kq * sec.chord * cm; out[o + 20] = Wn / Vf; out[o + 21] = Wt / Math.max(1, w * rho); out[o + 22] = F; out[o + 23] = Vlat;
        }
      }
      windSum += wm / wl / 3;
      if (b === 2) s.uAvg += (windSum - s.uAvg) * DT / 1;
      if (record) out[bAt(b, 'wind')] = wm / wl;
      if (p.flexBlades) this.bend(b, nb, et, ct, st, w2);
      else for (let m = 0; m < NM; m++) s.q[b * NM + m] = s.qd[b * NM + m] = s.qdd[b * NM + m] = 0;
      if (record) this.rootLoads(b, psi, nb, et, sp, er, ct, st, w2);
    }
    if (aN) s.aAvg += (Math.min(0.5, Math.max(0, aSum / aN)) - s.aAvg) * DT / 0.5;

    // tower
    const FA = thrust * AX[0], tilt = My;
    if (p.flexTower) {
      for (const [k, force] of [[0, FA + tilt * TOWER.slope], [1, Fz + Q * TOWER.slope]] as const) {
        s.ta[k] = (force - TOWER.C * s.tv[k] - TOWER.K * s.tx[k]) / TOWER.M;
        s.tv[k] += s.ta[k] * DT; s.tx[k] += s.tv[k] * DT;
      }
    } else { s.tx.fill(0); s.tv.fill(0); s.ta.fill(0); }

    const Qg = this.control(Q);
    if (record) {
      const v = Math.max(1, s.uw), qd = 0.5 * RHO * SWEPT;
      const r = [s.t, s.psi, w / RPM, Q, Q * w, thrust, 0, 0, Q * w / (qd * v ** 3), thrust / (qd * v * v), Qg, s.wg / RPM,
        (p.grid && s.t >= s.dip && !s.trip ? Qg * s.wg * EFF : 0), s.tx[0], s.tx[1], (s.pitch[0] + s.pitch[1] + s.pitch[2]) / 3, w * RROT / v,
        FA * HUBH + tilt, Fz * HUBH + Q, windSum, s.aAvg, s.shaftQ, 0, 0, 0,
        this.o.mode, (s.wg - M170.ratedRpm * RPM) / RPM, this.o.P / DEG, s.pitchI / DEG, s.pmin, this.o.dq, this.o.dp, s.tv[0], s.ug, s.it, s.iy, s.lastGap, s.oil.nac / 1e5, s.oil.q * 6e4, +s.trip, ...this.ext];
      // hub moments including weight and inertia of the blades: from the root loads
      let t = 0, y = 0;
      const h = [0, p.gravity ? -M170.hubMass * G : 0, 0];
      for (let b = 0; b < 3; b++) { t += this.hubM[b][0]; y += this.hubM[b][1]; for (let k = 0; k < 3; k++) h[k] += this.hubF[b][k]; }
      r[RX.hFx] = h[0] * AX[0] + h[1] * AX[1]; r[RX.hFy] = h[0] * UP[0] + h[1] * UP[1]; r[RX.hFz] = h[2];
      r[RX.tilt] = t; r[RX.yaw] = y;
      out.set(r, 0);
    }
    s.t += DT;
    if (!p.holdAzimuth) { s.psi = (s.psi + s.w * DT) % (2 * Math.PI); s.tt += DT; }
  }
  private hubM = [[0, 0], [0, 0], [0, 0]];
  private hubF = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];

  /** implicit (trapezoidal) step of the three coupled blade modes */
  private bend(b: number, nb: number[], et: number[], ct: number, st: number, w2: number) {
    const s = this.s, o = b * NM, grav = this.p.gravity ? G : 0, cG = Math.cos(CONE), sG = Math.sin(CONE);
    const npe = [nb[1] * ct + et[1] * st, -nb[1] * st + et[1] * ct]; // vertical component of the flap and edge directions
    const an = -(s.ta[0] * nb[0] + s.ta[1] * nb[2]), at = -(s.ta[0] * et[0] + s.ta[1] * et[2]);
    const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], R = [0, 0, 0], h = DT;
    for (let m = 0; m < NM; m++) {
      const P = PHI[m][0], E = PHI[m][1];
      let f = 0;
      for (let i = 0; i < NS; i++) {
        const j = b * NS + i, ms = massOf[i], r = rOf[i], pre = -prebendOf[i] * ct;
        // aerodynamic + weight + centrifugal + base acceleration, in nb and et, then in the pitched frame
        const Fn = this.fn[j] + ms * (w2 * (r * cG + pre * sG) * sG + an);
        const Fe = this.ft[j] + ms * (w2 * (-prebendOf[i] * st) - s.wdot * r + at);
        f += ((Fn * ct + Fe * st - ms * grav * npe[0]) * P[i] + (-Fn * st + Fe * ct - ms * grav * npe[1]) * E[i]) * dr[i];
      }
      R[m] = f;
    }
    for (let a = 0; a < NM; a++) for (let c = 0; c < NM; c++) {
      let soft = 0;
      for (let i = 0; i < NS; i += 1) soft += massOf[i] * (PHI[a][0][i] * st + PHI[a][1][i] * ct) * (PHI[c][0][i] * st + PHI[c][1][i] * ct) * dr[i];
      const K = KE[a][c] + w2 * (KN[a][c] - soft), C = a === c ? CD[a] : 0;
      A[a][c] = MM[a][c] + h / 2 * C + h * h / 4 * K;
      const v = s.qd[o + c], acc = s.qdd[o + c];
      R[a] -= C * (v + h / 2 * acc) + K * (s.q[o + c] + h * v + h * h / 4 * acc);
    }
    const x = solve3(A, R);
    for (let m = 0; m < NM; m++) {
      const a0 = s.qdd[o + m], v = s.qd[o + m];
      s.q[o + m] += h * v + h * h / 4 * (a0 + x[m]);
      s.qd[o + m] = v + h / 2 * (a0 + x[m]);
      s.qdd[o + m] = x[m];
    }
  }

  /** total root moments (aerodynamic, weight, inertia) of one blade and its contribution to the hub */
  private rootLoads(b: number, psi: number, nb: number[], et: number[], sp: number[], er: number[], ct: number, st: number, w2: number) {
    const s = this.s, out = this.frame, o = b * NM, grav = this.p.gravity ? G : 0;
    const q = s.q, a = s.qdd, M = [0, 0, 0], H = [0, 0, 0];
    let aF = 0, aE = 0, tors = 0, gE = 0, shear = 0, ac = 0, sx = 0, sy = 0, sz = 0, tip = [0, 0], tipP = [0, 0, 0];
    for (let i = 0; i < NS; i++) {
      const j = b * NS + i, r = rOf[i], m = massOf[i] * dr[i];
      const sum = (v: Float64Array, d: number) => v[o] * PHI[0][d][i] + v[o + 1] * PHI[1][d][i] + v[o + 2] * PHI[2][d][i];
      const f = sum(q, 0) - prebendOf[i], de = sum(q, 1), on = f * ct - de * st, oe = f * st + de * ct;
      const fa = sum(a, 0), ea = sum(a, 1), an = fa * ct - ea * st, ae = fa * st + ea * ct;
      const P = [0, 1, 2].map((k) => r * sp[k] + on * nb[k] + oe * et[k]);
      const rho = P[0] * er[0] + P[1] * er[1] + P[2] * er[2], lat = P[0] * et[0] + P[1] * et[1] + P[2] * et[2];
      const acc = [0, 1, 2].map((k) => an * nb[k] + ae * et[k] - w2 * (rho * er[k] + lat * et[k]) + s.wdot * rho * et[k] + (k === 0 ? s.ta[0] : k === 2 ? s.ta[1] : 0));
      const F = [0, 1, 2].map((k) => (this.fn[j] * nb[k] + this.ft[j] * et[k] + this.fs[j] * sp[k]) * dr[i] - m * acc[k] - (k === 1 ? m * grav : 0));
      const L = [P[0] - RROOT * sp[0], P[1] - RROOT * sp[1], P[2] - RROOT * sp[2]];
      cross(L, F, M); cross(P, F, H);
      aF += this.fn[j] * dr[i] * (r - RROOT); aE += this.ft[j] * dr[i] * (r - RROOT);
      gE -= m * grav * et[1] * (r - RROOT);
      shear += F[0] * nb[0] + F[1] * nb[1] + F[2] * nb[2];
      sx += F[0]; sy += F[1]; sz += F[2];
      tors += out[sAt(b, i, 'm')] * dr[i];
      const al = out[sAt(b, i, 'alpha')] * DEG; // the air acts at a quarter of the chord, the blade turns about its pitch axis
      ac += (0.25 - SECS[i].xpa) * SECS[i].chord * (out[sAt(b, i, 'lift')] * Math.cos(al) + out[sAt(b, i, 'drag')] * Math.sin(al)) * dr[i];
      if (i === NS - 1) { tip = [on, oe]; tipP = P; }
    }
    const oop = -(M[0] * et[0] + M[1] * et[1] + M[2] * et[2]), ip = M[0] * nb[0] + M[1] * nb[1] + M[2] * nb[2];
    this.hubM[b][0] = -H[2]; this.hubM[b][1] = H[0] * UP[0] + H[1] * UP[1];
    this.hubF[b] = [sx, sy, sz];
    const x = APEX[0] + s.tx[0] + tipP[0], y = APEX[1] + tipP[1], z = s.tx[1] + tipP[2];
    const clear = y < M170.towerHeight ? Math.hypot(x - s.tx[0] * TOWER.shape(y / M170.towerHeight), z - s.tx[1] * TOWER.shape(y / M170.towerHeight)) - towerRadius(y) : NaN;
    const v: Record<BC, number> = {
      azimuth: ((psi / DEG) % 360 + 360) % 360, pitch: s.pitch[b], q0: q[o], q1: q[o + 1], q2: q[o + 2],
      flap: oop * ct + ip * st, edge: ip * ct - oop * st, aeroFlap: aF, aeroEdge: aE, mTors: tors, mOop: oop, mIp: ip,
      tipOop: tip[0] + prebendOf[NS - 1] * ct, tipIp: tip[1] + prebendOf[NS - 1] * st, clear, wind: out[bAt(b, 'wind')], fShear: shear, gravEdge: gE,
      mPitch: 0, oil: pressure(s.oil, b) / 1e5, pHead: 0, pRod: 0, oilUse: 0, gasT: s.oil.T[b] - 273.15, pitchRate: s.pd[b],
    };
    v.mPitch = s.mp[b] = ac - tors - (M[0] * sp[0] + M[1] * sp[1] + M[2] * sp[2]);
    const oil = this.chamber(b); v.pHead = oil.head / 1e5; v.pRod = oil.rod / 1e5; v.oilUse = oil.q * 6e4;
    for (const k of BCH) out[bAt(b, k)] = v[k];
    // what sensors would give to the controller: root moment, and the smallest gap of each pass in front of the tower
    s.rm[b] = oop;
    if (Number.isFinite(clear)) s.gap[b] = Math.min(s.gap[b], clear);
    else if (s.gap[b] < 99) { s.lastGap = s.gap[b]; s.guard = Math.min(12, Math.max(0, s.guard + 0.35 * (this.p.gapMin + 0.3 - s.gap[b]))); s.gap[b] = 99; }
  }

  /** controller outputs kept for the cards */
  private o = { mode: 0, P: 0, dq: 0, dp: 0, demand: 0 };
  /** test signal added to the pitch demand [deg], only used to identify the speed loop */
  probe = 0;
  /** generic public controller, or held speed. Returns the generator torque on the low-speed side */
  private control(Q: number) {
    const p = this.p, s = this.s, o = this.o, rated = M170.ratedRpm * RPM;
    let Qg = Q, demand = p.pitch;
    const add = [0, 0, 0];
    o.P = o.dq = o.dp = 0; o.mode = 0;
    const auto = p.hold === 'controller';
    // protection: overspeed, or grid lost for longer than RIDE
    const grid = p.grid && s.t >= s.dip;
    s.lost = grid ? 0 : s.lost + DT;
    if (auto && p.protect && s.t > 30 && (s.wg > TRIP * rated || s.lost > RIDE || [0, 1, 2].some((b) => pressure(s.oil, b) < HYD.low))) s.trip = true;
    if (s.held && !p.stop) s.trip = false; // the operator starts the machine again
    s.held = p.stop;
    const stop = p.stop || s.trip;
    if (stop) { demand = 88; Qg = 0; s.torqueI = 0; s.pitchI = Math.max(...s.pitch) * DEG; s.wFilt = s.wg; o.mode = 5; s.it = s.iy = 0; s.nx = [0, 0]; }
    else if (auto) {
      s.wFilt += (s.wg - s.wFilt) * DT / p.lag;
      let e = s.wFilt - rated;
      if (p.notch) { // second-order notch, semi-implicit
        const W = TW_FREQ, [zn, zd] = NOTCH, x = s.nx;
        const y = e - 2 * (zd - zn) * W * x[1];
        x[1] += (e - 2 * zd * W * x[1] - W * W * x[0]) * DT; x[0] += x[1] * DT;
        e = y;
      } else s.nx[0] = s.nx[1] = 0;
      const QR = RATED_TORQUE * p.powerMax, low = Math.min(K_OPT * s.wFilt * s.wFilt, QR);
      // lowest pitch allowed by the thrust limit and by the distance guard
      if (!p.guard) s.guard = 0;
      s.pmin = Math.max(p.thrustLimit ? pitchForThrust(s.uAvg, p.thrustMax) : 0, s.guard);
      const pm = s.pmin * DEG;
      s.pitchI = Math.max(s.pitchI, pm);
      const pitchNow = s.pitchI / DEG, gs = p.sched ? 1 / (1 + pitchNow / GAINS.gs) : 1; // gain scheduling: pitch acts more strongly at high pitch
      // torque: optimum law below rated speed, speed regulation up to rated torque
      const fine = pitchNow < s.pmin + 0.05;
      s.torqueI = Math.min(QR, Math.max(low, s.torqueI + (fine ? 3.5e6 * e : 2e6 * Math.max(0, e) + 0.2 * RATED_TORQUE) * DT));
      Qg = Math.min(QR, Math.max(low, s.torqueI + (fine ? 2.5e7 * e : 0)));
      if (!fine) Qg = QR;
      const full = Qg >= 0.97 * QR, rush = Math.max(e, e + 3 * s.wa - 0.02 * rated), on = full || !fine || rush > 0.02 * rated; // a rotor that gains speed very fast is pitched before it reaches rated speed
      if (on && p.constPower) Qg = QR * rated / Math.max(0.7 * rated, s.wFilt);
      const kp = GAINS.kp * p.kp * gs, ki = GAINS.ki * p.ki * gs;
      if (on) s.pitchI = Math.min(88 * DEG, Math.max(pm, s.pitchI + ki * rush * DT));
      o.P = on ? kp * rush : 0;
      demand = Math.max(s.pmin, (s.pitchI + o.P) / DEG);
      o.mode = on ? 4 : Qg > low * 1.001 ? 3 : 2;
      // tower damper: velocity from the high-passed acceleration; blades to feather while the top moves downwind
      s.hx += (s.ta[0] - s.hx) * DT / 8; s.hv += (s.ta[0] - s.hx - s.hv / 8) * DT;
      if (p.twDamper && on) { o.dp = Math.max(-1.5, Math.min(1.5, TUNE.twd * (s.hv + TUNE.lead * (s.ta[0] - s.hx)))); demand = Math.max(s.pmin, demand + o.dp); }
      // individual pitch: tilt and yaw parts of the three root moments, integrated and turned back to the blades
      if (p.indiv) {
        let c = 0, d = 0;
        for (let b = 0; b < 3; b++) { const a = s.psi + b * 2 * Math.PI / 3; c += s.rm[b] * Math.cos(a) * 2 / 3; d += s.rm[b] * Math.sin(a) * 2 / 3; }
        const r = Math.min(1, Math.max(0, s.wFilt / rated / 0.15 - 5)); // only near rated speed
        s.it = r * Math.max(-IPC_MAX, Math.min(IPC_MAX, s.it + IPC_KI * c * DT)); s.iy = r * Math.max(-IPC_MAX, Math.min(IPC_MAX, s.iy + IPC_KI * d * DT));
        const lead = s.w * 0.25; // the actuator answers 0.25 s late
        for (let b = 0; b < 3; b++) { const a = s.psi + b * 2 * Math.PI / 3 + lead; add[b] = s.it * Math.cos(a) + s.iy * Math.sin(a); }
      } else s.it = s.iy = 0;
      demand += this.probe; o.demand = demand;
      const slow = s.wFilt / (0.4 * rated);
      if (slow < 1) { demand = Math.max(demand, 30 * (1 - slow)); Qg = 0; s.torqueI = 0; add.fill(0); o.mode = 1; } // start-up: pitched to accelerate, no torque
      // drivetrain damper: band-passed generator speed
      const bx = s.bx, W = DT_FREQ, u = s.wg - s.wFilt;
      bx[1] += (u - 2 * 0.4 * W * bx[1] - W * W * bx[0]) * DT; bx[0] += bx[1] * DT;
      if (p.dtDamper && Qg > 0) { o.dq = Math.max(-0.1 * RATED_TORQUE, Math.min(0.1 * RATED_TORQUE, DTD * 2 * 0.4 * W * bx[1])); Qg = Math.max(0, Qg + o.dq); }
      if (!grid) Qg = 0;
    }
    if (!auto || stop) { s.pmin = 0; s.guard = 0; }
    for (let b = 0; b < 3; b++) {
      // start-up: the blades leave feather slowly, so that the pump can follow
      // actuator: 0.25 s lag, 6 deg/s limit, and no faster than the oil pressure allows
      const c = cylinder(s.pitch[b]), lim = speedLimit(pressure(s.oil, b), -s.mp[b] / c.arm);
      const v = b === p.stuck ? 0 : Math.max(o.mode === 1 || (o.mode !== 5 && auto && s.wFilt < 0.85 * rated && s.pitch[b] > 3) ? -1.3 : -6, -lim.back / c.arm / DEG, Math.min(6, lim.out / c.arm / DEG, (demand + p.ipc[b] + (stop ? 0 : add[b]) - s.pitch[b]) / 0.25));
      s.pitch[b] += v * DT; s.pd[b] = v;
    }
    oilStep(s.oil, DT, [0, 1, 2].map((b) => this.chamber(b).q), p.pump && (grid || s.lost < 0.05), p.burst);
    const before = s.w;
    if (auto || stop) {
      const Qs = s.shaftQ = M170.dtSpring * s.twist + M170.dtDamp * (s.w - s.wg);
      s.w = Math.max(0, s.w + (Q - Qs) / JR * DT);
      s.wg = Math.max(0, s.wg + (Qs - Qg) / JG * DT);
      s.twist += (s.w - s.wg) * DT;
    } else {
      const v = Math.max(-0.12, Math.min(0.12, (this.targetSpeed() - s.w) / 0.5));
      s.w += v * DT; s.wg = s.w; s.twist = Q / M170.dtSpring; s.shaftQ = Q - JR * v; s.torqueI = Math.min(RATED_TORQUE, Q); s.wFilt = s.w; s.pitchI = Math.max(0, p.pitch) * DEG;
    }
    s.wdot = (s.w - before) / DT; s.wa += (s.wdot - s.wa) * DT / 0.4;
    return Qg;
  }

  /** advance n recorded frames, calling back with each */
  run(frames: number, on?: (f: Float32Array) => void) {
    for (let k = 0; k < frames; k++) {
      for (let i = 0; i < REC; i++) this.step(i === REC - 1);
      on?.(this.frame);
    }
  }
}

/** pitch that keeps the steady thrust under a fraction of its highest value, from the table of tools/control_tables.ts */
function pitchForThrust(wind: number, frac: number) {
  const T = tables.thrust, lim = frac * T.peak, x = Math.min(T.winds.length - 1.001, Math.max(0, (wind - T.winds[0]) / (T.winds[1] - T.winds[0]))), k = x | 0;
  const at = (j: number) => { const row = T.kN[j]; if (row[0] <= lim) return 0; for (let i = 1; i < row.length; i++) if (row[i] <= lim) return T.pitch[i - 1] + (row[i - 1] - lim) / (row[i - 1] - row[i]) * (T.pitch[i] - T.pitch[i - 1]); return T.pitch[T.pitch.length - 1]; };
  return at(k) + (at(k + 1) - at(k)) * (x - k);
}
function cross(a: number[], b: number[], acc: number[]) {
  acc[0] += a[1] * b[2] - a[2] * b[1]; acc[1] += a[2] * b[0] - a[0] * b[2]; acc[2] += a[0] * b[1] - a[1] * b[0];
}
function solve3(A: number[][], b: number[]) {
  const [[a, c, d], [e, f, g], [h, i, j]] = A;
  const D = a * (f * j - g * i) - c * (e * j - g * h) + d * (e * i - f * h);
  return [
    (b[0] * (f * j - g * i) - c * (b[1] * j - g * b[2]) + d * (b[1] * i - f * b[2])) / D,
    (a * (b[1] * j - g * b[2]) - b[0] * (e * j - g * h) + d * (e * b[2] - b[1] * h)) / D,
    (a * (f * b[2] - b[1] * i) - c * (e * b[2] - b[1] * h) + b[0] * (e * i - f * h)) / D,
  ];
}
