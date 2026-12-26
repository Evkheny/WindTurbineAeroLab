/**
 * Mechanics of the hub, drivetrain and yaw system: rigid kinematics and statics on top of the live engine.
 * The layout (src/data/machine.json) is illustrative; speeds and torques follow from it and from the engine exactly.
 * Shaft axes: x along the shaft downwind, y up in the rotor plane, z right looking downwind; origin at the rotor centre.
 */
import layout from '../data/machine.json' with { type: 'json' };
import { rAt, bAt } from './engine.ts';
import { AX, UP, APEX } from './model.ts';

export const LAYOUT = layout;
const { stage1: G1, stage2: G2, stage3: G3 } = layout.gear;
export const I1 = 1 + G1.ring / G1.sun, I2 = 1 + G2.ring / G2.sun, I3 = G3.wheel / G3.pinion;
/** total speed ratio; the generator turns against the rotor, because the last pair of gears reverses the motion */
export const RATIO = I1 * I2 * I3;
export const SYNC = 120 * layout.gridHz / layout.poles; // rpm
export const YAW_RATIO = layout.yaw.ring / layout.yaw.pinion;
const TAU = 2 * Math.PI, PI = Math.PI;

/** planet angle that meshes with a ring standing at angle zero, planet centre at angle b (gears have a tooth at their zero) */
const inRing = (Nr: number, Np: number, b: number) => b - (Nr * b - PI) / Np;
/** angle of an external gear with Nb teeth that meshes with a gear (Na teeth, turned th) lying in direction b from it */
const outer = (Na: number, th: number, Nb: number, b: number) => b + PI - (PI - Na * (b - th)) / Nb;

/** angles [rad] of every turning part for a rotor angle th (not wrapped) */
export function angles(th: number) {
  const planets1 = [0, 1, 2].map((k) => th + k * TAU / 3), spin1 = planets1.map((b) => inRing(G1.ring, G1.planet, b));
  const sun1 = th - (PI - G1.planet * (th + PI - spin1[0])) / G1.sun;
  const planets2 = [0, 1, 2].map((k) => sun1 + k * TAU / 3), spin2 = planets2.map((b) => inRing(G2.ring, G2.planet, b));
  const sun2 = sun1 - (PI - G2.planet * (sun1 + PI - spin2[0])) / G2.sun;
  return { carrier1: th, planets1, spin1, sun1, carrier2: sun1, planets2, spin2, sun2, high: outer(G3.wheel, sun2, G3.pinion, PI / 2), cage: layout.cageRatio * th };
}
/** pinion angle for a ring gear turned `ring` [rad] as seen from the nacelle, pinion centre at angle b */
export const yawPinion = (ring: number, b: number) => b - (layout.yaw.ring * (b - ring) - PI) / layout.yaw.pinion;

const P = layout.pitchCylinder, E0 = P.eyeDeg * PI / 180;
/** rod eye, length between pins and lever arm of the pitch cylinder, in blade root axes (x downwind, z in the direction of rotation) */
export function cylinder(pitchDeg: number) {
  const t = pitchDeg * PI / 180, x = P.crank * Math.cos(E0 + t), z = P.crank * Math.sin(E0 + t);
  const dx = x - P.trunnion[0], dz = z - P.trunnion[2], length = Math.hypot(dx, dz);
  return { x, z, dx, dz, length, arm: (dx * -z + dz * x) / length, stroke: length - Math.hypot(P.crank * Math.cos(E0) - P.trunnion[0], P.crank * Math.sin(E0) - P.trunnion[2]) };
}

export type V3 = [number, number, number];
/** loads on the shaft line at one instant */
export function mechanics(f: Float32Array) {
  const v = (c: Parameters<typeof rAt>[0]) => f[rAt(c)];
  const rpm = v('rpm'), slow = v('genRpm'), Qs = v('shaftTorque'), Qg = v('genTorque');
  const F: V3 = [v('hFx'), v('hFy'), v('hFz')], M: V3 = [v('torque'), v('yaw'), -v('tilt')];
  // two supports: the front one is free along the shaft, the rear one also takes the axial force
  const a = layout.bearing1X, b = layout.bearing2X;
  const y2 = (a * F[1] - M[2]) / (b - a), z2 = (M[1] + a * F[2]) / (b - a);
  const front: V3 = [0, -(-F[1] - y2), -(-F[2] - z2)], rear: V3 = [F[0], -y2, -z2]; // load of the shaft on each bearing
  const high = -slow * RATIO, slip = (SYNC - Math.abs(high)) / SYNC, casing = Qs * (1 + 1 / RATIO);
  const pel = v('pel'), stator = pel / (1 - slip);
  // vertical moment on the yaw system: rotor moments carried to the tower axis
  const Fw = [F[0] * AX[0] + F[1] * UP[0], F[0] * AX[1] + F[1] * UP[1], F[2]], My = M[0] * AX[1] + M[1] * UP[1], yawTop = My - APEX[0] * Fw[2];
  return {
    F, M, front, rear, Qs, Qg, rpm, yawTop,
    speed: { rotor: rpm, carrier1: slow, sun1: slow * I1, sun2: slow * I1 * I2, high, planet1: slow * (1 - G1.ring / G1.planet), planet2: slow * I1 * (1 - G2.ring / G2.planet) },
    torque: { carrier1: Qs, sun1: Qs / I1, ring1: Qs * (1 - 1 / I1), sun2: Qs / I1 / I2, ring2: Qs / I1 * (1 - 1 / I2), high: Qs / RATIO, gen: Qg / RATIO },
    casing, arm: casing / layout.torqueArmSpan, slip, stator, rotorSide: pel - stator, pinion: yawTop / layout.yaw.motors / YAW_RATIO,
  };
}
/** angle of the needle of a pressure gauge [rad]: 0 to 400 bar over 270 degrees, zero points up */
export const dialAngle = (bar: number) => (-135 + 270 * Math.min(400, Math.max(0, bar)) / 400) * PI / 180;
/** axial force of a pitch cylinder [N]; positive pushes the blade towards feather */
export const cylinderForce = (f: Float32Array, b: number) => -f[bAt(b, 'mPitch')] / cylinder(f[bAt(b, 'pitch')]).arm;
