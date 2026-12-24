/** Deterministic nine-scene script (240 s). Everything is a pure function of the film time. */
import * as THREE from 'three';
import { CFG, R } from '../physics/turbine.ts';
import { V, lerp, smooth, clamp } from '../render/util.ts';
import type { ColorMode } from '../render/turbine.ts';

export interface View {
  env: number; particles: number; wake: number; disk: number; upstream: boolean;
  color: ColorMode; colorMix: number; airfoil: number; flow: boolean; triangle: boolean; forces: boolean;
  vectors: boolean; diagrams: boolean; moments: boolean; ghost: boolean; amp: number; bladeFade: number;
}
export const baseView = (): View => ({
  env: 0, particles: 0, wake: 0, disk: 0, upstream: true, color: 'none', colorMix: 0, airfoil: 0, flow: true,
  triangle: false, forces: false, vectors: false, diagrams: false, moments: false, ghost: false, amp: 1, bladeFade: 0,
});

export interface Pose { pos: THREE.Vector3; quat: THREE.Quaternion; fov: number }
export function lookPose(pos: THREE.Vector3, target: THREE.Vector3, fov: number, up = V(0, 1, 0)): Pose {
  const m = new THREE.Matrix4().lookAt(pos, target, up);
  return { pos: pos.clone(), quat: new THREE.Quaternion().setFromRotationMatrix(m), fov };
}
export const mixPose = (a: Pose, b: Pose, w: number): Pose => ({
  pos: a.pos.clone().lerp(b.pos, w), quat: a.quat.clone().slerp(b.quat, w), fov: lerp(a.fov, b.fov, w),
});

export interface Ctx {
  /** camera pose facing the section of blade b, section i, at sim time t */
  sectionPose(t: number, b: number, i: number, dist: number, dx: number, dy: number): Pose;
  event: { t: number; blade: number; sec: number; calmBlade: number };
  secMid: number;
}

export interface Shot {
  scene: number; simT: number; dataset: 'nominal' | 'stall'; pose: Pose; view: View;
  blade: number; sec: number; title: string; text: string; labels: string; charts: '' | 'hysteresis' | 'spectrum' | 'summary' | 'history';
  compare: boolean;
}

export const DUR = [20, 25, 30, 25, 30, 45, 30, 25, 10];
export const START = DUR.map((_, i) => DUR.slice(0, i).reduce((a, b) => a + b, 0));
export const TOTAL = DUR.reduce((a, b) => a + b, 0);
export const TITLES = ['The wind farm', 'The invisible wake', 'Three blades, three conditions', 'Journey to the blade',
  'Why the angle of attack changes', 'The moment of stall', 'From local forces to global loads', 'Structural response', 'The complete phenomenon'];

export function sceneOf(t: number) {
  let k = 0;
  while (k < 8 && t >= START[k + 1]) k++;
  return k;
}

/** continuous sim time of the stall dataset for scenes 4..9 */
function simTime(k: number, local: number, tEvent: number) {
  const t6 = tEvent - 0.42 * 45 * 0.12;
  const t5 = t6 - 30 * 0.06, t4 = t5 - 25 * 0.3;
  const starts = [0, 20, 45, t4, t5, t6, t6 + 45 * 0.12, t6 + 45 * 0.12 + 30 * 0.2, t6 + 45 * 0.12 + 30 * 0.2 + 25];
  const rate = [1, 1, 0.45, 0.3, 0.06, 0.12, 0.2, 1, 0.6];
  return starts[k] + rate[k] * local;
}

const hub = () => V(0, CFG.hubHeight, 0);

function rawShot(k: number, u: number, filmT: number, c: Ctx, simOverride?: number): Shot {
  const local = u * DUR[k];
  const simT = simOverride ?? simTime(k, local, c.event.t);
  const e = smooth(0, 1, u);
  const v = baseView();
  let pose: Pose;
  let title = TITLES[k], text = '', labels = '', charts: Shot['charts'] = '', compare = false;
  let blade = c.event.blade, sec = c.event.sec, dataset: Shot['dataset'] = k < 3 ? 'nominal' : 'stall';
  if (k === 0) {
    const a = new THREE.CatmullRomCurve3([V(-1750, 560, -850), V(-1050, 320, -420), V(-520, 170, 120), V(-265, 95, 165)]);
    const tg = new THREE.CatmullRomCurve3([V(-450, 40, 50), V(-280, 80, 40), V(-80, 105, 10), V(0, 108, 0)]);
    pose = lookPose(a.getPoint(e), tg.getPoint(e), lerp(42, 38, e));
    labels = u > 0.55 ? 'dims' : '';
    text = '7 MW · rotor Ø170 m · hub height 115 m · two turbines, 5 diameters apart.';
  } else if (k === 1) {
    v.env = smooth(0.04, 0.4, u);
    v.particles = smooth(0.18, 0.5, u);
    v.wake = smooth(0.3, 0.65, u);
    const a = new THREE.CatmullRomCurve3([V(-265, 95, 165), V(-1180, 330, 380), V(-720, 260, 430), V(-290, 165, 250)]);
    const tg = new THREE.CatmullRomCurve3([V(0, 108, 0), V(-760, 100, 80), V(-300, 105, 60), V(0, 112, 10)]);
    pose = lookPose(a.getPoint(e), tg.getPoint(e), 38);
    labels = u > 0.5 ? 'wake' : '';
    text = 'The upstream rotor extracts momentum. Its Gaussian wake expands, recovers, meanders — and covers only part of the next rotor.';
  } else if (k === 2) {
    v.env = 1; v.particles = lerp(1, 0.25, smooth(0, 0.3, u)); v.wake = lerp(1, 0.12, smooth(0, 0.3, u));
    v.disk = smooth(0.1, 0.35, u); v.color = 'alpha'; v.colorMix = smooth(0.25, 0.45, u); v.upstream = u < 0.3;
    const front = lookPose(V(-380 + 30 * e, 118, 0), hub(), 34);
    pose = mixPose(lookPose(V(-290, 165, 250), V(0, 112, 10), 38), front, smooth(0, 0.3, u));
    labels = u > 0.3 ? 'blades' : '';
    text = 'Each blade crosses slow and fast air once per revolution. Colour = angle of attack; the disc shows the incident wind speed.';
  } else if (k === 3) {
    v.env = 1; v.disk = 1 - smooth(0, 0.3, u); v.color = 'sep'; v.colorMix = 1; v.upstream = false;
    v.bladeFade = smooth(0.6, 0.92, u); v.airfoil = smooth(0.7, 0.93, u); v.flow = true;
    const front = lookPose(V(-350, 118, 0), hub(), 34);
    const near = c.sectionPose(simT, blade, sec, 24, 0, 0);
    const mid = c.sectionPose(simT, blade, sec, 10, 0, 0);
    const approach = mixPose(front, near, smooth(0, 0.62, u));
    pose = mixPose(approach, mid, smooth(0.55, 0.78, u));
    pose = mixPose(pose, c.sectionPose(simT, blade, sec, 3.7, -0.05, 0.05), smooth(0.74, 1, u));
    labels = u > 0.9 ? 'airfoil' : '';
    title = 'Journey to the blade';
    text = 'DIDACTIC STALL CASE: 16 m/s with the pitch held near 0° (controller not responding). The camera locks onto one blade and enters a section.';
  } else if (k === 4) {
    v.env = 1; v.airfoil = 1; v.bladeFade = 1; v.triangle = true; v.upstream = false; v.color = 'sep'; v.colorMix = 1;
    v.forces = u > 0.55;
    pose = c.sectionPose(simT, blade, sec, lerp(3.7, 4.1, e), lerp(-0.05, -0.28, smooth(0, 0.25, u)), 0.02);
    labels = u > 0.55 ? 'forces' : 'triangle';
    charts = 'history';
    text = u < 0.55
      ? 'Relative wind = axial wind − induced velocity + blade motion. The angle of attack is the inflow angle minus twist, pitch and elastic torsion.'
      : 'Lift is perpendicular to the relative wind, drag is parallel to it. Their projection gives the normal and tangential blade forces.';
  } else if (k === 5) {
    v.env = 1; v.airfoil = 1; v.bladeFade = 1; v.upstream = false; v.forces = u > 0.3; v.color = 'sep'; v.colorMix = 1;
    pose = c.sectionPose(simT, blade, sec, lerp(4.1, 3.5, smooth(0, 0.2, u)), lerp(-0.28, 0.42, smooth(0, 0.2, u)), 0.06);
    labels = 'stall'; charts = 'hysteresis'; compare = u > 0.45;
    text = 'As the blade leaves the wake the angle of attack rises faster than the boundary layer can react: separation is delayed, lift overshoots, then collapses and recovers along a different path.';
  } else if (k === 6) {
    v.env = 1; v.upstream = false; v.color = 'sep'; v.colorMix = 1;
    v.airfoil = 1 - smooth(0, 0.18, u); v.bladeFade = 1 - smooth(0.05, 0.3, u);
    v.vectors = u > 0.18; v.diagrams = u > 0.4; v.moments = u > 0.62; v.flow = u < 0.12;
    const start = c.sectionPose(simT, blade, sec, 3.5, 0.42, 0.06);
    const wide = lookPose(V(-250 + 30 * e, 150, -150 + 60 * e), V(0, 122, 0), 36);
    pose = mixPose(start, wide, smooth(0, 0.34, u));
    labels = u > 0.45 ? 'loads' : '';
    charts = u > 0.3 ? 'summary' : '';
    text = 'Integrating the section forces from tip to root gives the flapwise, edgewise and torsional moments carried by each blade root (aerodynamic part shown).';
  } else if (k === 7) {
    v.env = 1; v.upstream = false; v.color = 'sep'; v.colorMix = 0.75; v.ghost = true; v.amp = lerp(1, 5, smooth(0, 0.2, u));
    pose = mixPose(lookPose(V(-220, 150, -90), V(0, 122, 0), 36), lookPose(V(-95, 128, -300 + 40 * e), V(0, 120, 0), 34), smooth(0, 0.5, u));
    labels = u > 0.25 ? 'deflection' : '';
    charts = 'spectrum';
    text = 'Three blades, three responses: periodic forcing at 1P, 2P, 3P… excites the blade modes. Deformation shown ×5, undeformed blade as wireframe.';
  } else {
    v.env = 1; v.particles = 0.8; v.wake = 0.7; v.color = 'sep'; v.colorMix = 1; v.vectors = true; v.moments = true; v.ghost = true; v.amp = 5;
    // constant-radius orbit from the front quarter to the downwind quarter: whole rotor framed, upstream turbine behind it
    const th = lerp(-160, -35, e) * Math.PI / 180;
    pose = lookPose(V(420 * Math.cos(th), lerp(150, 190, e), 420 * Math.sin(th)), V(-30, 92, 0), 38);
    labels = 'blades';
    text = 'Wake → local wind → relative velocity → angle of attack → separation → forces → root moments → vibration.';
  }
  return { scene: k, simT, dataset, pose, view: v, blade, sec, title, text, labels, charts, compare };
}

export function shotAt(filmT: number, c: Ctx): Shot {
  const t = clamp(filmT, 0, TOTAL - 1e-3);
  const k = sceneOf(t);
  const u = (t - START[k]) / DUR[k];
  const s = rawShot(k, u, t, c);
  // continuous hand-over between scenes (position lerp + quaternion slerp)
  const blend = 2.8, local = t - START[k];
  if (k > 0 && local < blend && k !== 4 && k !== 5 && k !== 6) {
    const prev = rawShot(k - 1, 1, t, c, k === 3 ? s.simT : undefined);
    s.pose = mixPose(prev.pose, s.pose, smooth(0, blend, local));
  }
  return s;
}

export const ROTOR_RADIUS = R;
