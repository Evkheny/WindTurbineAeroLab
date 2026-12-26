/** 3-D drawing of the inside of the hub and nacelle. Shapes come from tools/blender_src/machine.py; motion from machine.ts. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { DEG } from '../physics/turbine.ts';
import { V } from '../render/util.ts';
import { bAt } from './engine.ts';
import { TILT, CONE, APEX, M170 } from './model.ts';
import { LAYOUT, angles, cylinder, yawPinion } from './machine.ts';
import type { QID } from './registry.ts';
import type { Drawn } from './view.ts';

export type Interior = 'hub' | 'nacelle';
type P3 = [number, number, number];
/** frame: what the part is fixed to. move: displacement when the machine is fully taken apart [m]. cut: opened by the cutting plane */
interface Def { q: QID; frame: 'hub' | 'blade' | 'line' | 'nac'; move: P3; cut?: boolean; yaw?: boolean; label?: boolean; outside?: boolean }
const PARTS: Record<string, Def> = {
  H_casting: { q: 'mHubCast', frame: 'hub', move: [0, 0, 0], cut: true },
  H_frontFrame: { q: 'mFrontFrame', frame: 'hub', move: [-1.6, 0, 0] }, H_rotaryUnion: { q: 'mRotUnion', frame: 'hub', move: [-0.9, 0, 0] },
  H_accumulator: { q: 'mPitchAcc', frame: 'hub', move: [-2.6, 0, 0] }, H_valves: { q: 'mPitchValve', frame: 'hub', move: [-2.6, 0, 0] },
  H_bearingOuter: { q: 'mPitchBrg', frame: 'blade', move: [0, 1.3, 0], cut: true }, H_bearingInner: { q: 'mPitchBrg', frame: 'blade', move: [0, 2.3, 0] },
  H_trunnion: { q: 'mPitchCyl', frame: 'blade', move: [-1.1, 1.0, 0] }, H_cylinder: { q: 'mPitchCyl', frame: 'blade', move: [-1.1, 1.0, 0], label: true }, H_rod: { q: 'mPitchCyl', frame: 'blade', move: [-0.6, 1.4, 0] },
  S_shaft: { q: 'mShaft', frame: 'line', move: [-1.2, 1.2, 0], label: true }, S_lockDisc: { q: 'mLock', frame: 'line', move: [-1.9, 1.2, 0] }, S_lockPins: { q: 'mLock', frame: 'line', move: [-1.3, 1.2, 0] },
  S_bearing1: { q: 'mBrg1', frame: 'line', move: [-1.2, 2.6, 0], cut: true, label: true }, S_rollers1: { q: 'mBrg1', frame: 'line', move: [-1.2, 2.6, 0] }, S_housing1: { q: 'mBrg1', frame: 'line', move: [-1.2, 4.0, 0], cut: true },
  S_bearing2: { q: 'mBrg2', frame: 'line', move: [-1.2, 2.6, 0], cut: true, label: true }, S_rollers2: { q: 'mBrg2', frame: 'line', move: [-1.2, 2.6, 0] }, S_housing2: { q: 'mBrg2', frame: 'line', move: [-1.2, 4.0, 0], cut: true },
  S_carrier1: { q: 'mCarrier1', frame: 'line', move: [-0.4, 1.2, 0] }, S_planet1: { q: 'mPlanet1', frame: 'line', move: [0.75, 1.2, 0] }, S_ring1: { q: 'mRing1', frame: 'line', move: [1.65, 1.2, 0], cut: true }, S_sun1: { q: 'mSun1', frame: 'line', move: [2.55, 1.2, 0], label: true },
  S_carrier2: { q: 'mCarrier2', frame: 'line', move: [2.4, 1.2, 0] }, S_planet2: { q: 'mPlanet2', frame: 'line', move: [3.3, 1.2, 0] }, S_ring2: { q: 'mRing2', frame: 'line', move: [3.95, 1.2, 0], cut: true }, S_sun2: { q: 'mSun2', frame: 'line', move: [4.6, 1.2, 0], label: true },
  S_wheel: { q: 'mWheel', frame: 'line', move: [4.3, 1.2, 0] }, S_pinion: { q: 'mPinion', frame: 'line', move: [4.6, 1.2, 0.6], label: true },
  S_casing: { q: 'mCasing', frame: 'line', move: [1.2, 4.6, 0], cut: true }, S_torqueArms: { q: 'mArms', frame: 'line', move: [-0.4, 4.6, 0], cut: true }, S_armSupports: { q: 'mArms', frame: 'line', move: [-0.4, -0.2, 0] },
  S_brakeDisc: { q: 'mBrake', frame: 'line', move: [5.0, 1.2, 0] }, S_brakeCaliper: { q: 'mBrake', frame: 'line', move: [5.0, 1.9, 0] }, S_coupling: { q: 'mCoupling', frame: 'line', move: [5.5, 1.2, 0] },
  S_genRotor: { q: 'mGenRotor', frame: 'line', move: [6.2, 1.2, 0], label: true }, S_genStator: { q: 'mGenStator', frame: 'line', move: [8.6, 1.2, 0], cut: true }, S_genCase: { q: 'mGenCase', frame: 'line', move: [8.6, 3.6, 0], cut: true },
  S_slipRings: { q: 'mSlip', frame: 'line', move: [7.0, 1.2, 0] }, S_brushes: { q: 'mSlip', frame: 'line', move: [7.0, 2.2, 0] },
  N_bedplate: { q: 'mBed', frame: 'nac', move: [0, 0, 0], yaw: true }, N_yawRing: { q: 'mYawRing', frame: 'nac', move: [0, 0, 0] }, N_yawPinion: { q: 'mYawPinion', frame: 'nac', move: [0, 0, 0], label: true },
  N_yawMotor: { q: 'mYawMotor', frame: 'nac', move: [0, 0.5, 0], label: true }, N_yawBrakes: { q: 'mYawBrake', frame: 'nac', move: [0, 0, 0], yaw: true },
  N_cooler: { q: 'mCooler', frame: 'nac', move: [0, 1, 0], outside: true }, N_mast: { q: 'mSonic', frame: 'nac', move: [0, 1, 0], outside: true }, N_beacons: { q: 'mBeacon', frame: 'nac', move: [0, 1, 0], outside: true },
  N_sonic1: { q: 'mSonic', frame: 'nac', move: [0, 1, 0], outside: true, label: true }, N_sonic2: { q: 'mSonic', frame: 'nac', move: [0, 1, 0], outside: true },
};
const G = LAYOUT.gear, TAU = 2 * Math.PI, Y = LAYOUT.yaw;
const orbit = (g: { sun: number; planet: number; ring: number; ringRadius: number }) => g.ringRadius / g.ring * (g.sun + g.planet);
const yawR = Y.ringRadius * (1 - Y.pinion / Y.ring), yawAt = (k: number) => (Y.firstDeg + k * 360 / Y.motors) * DEG;

export class MachineView {
  /** axes of the main shaft at the rotor centre (tilted, does not turn), hub (turns), three blade roots, and tower top */
  line = new THREE.Group(); hub = new THREE.Group(); roots = [0, 1, 2].map(() => new THREE.Group()); nac = new THREE.Group();
  /** planes that open the housings: points with a negative distance are not drawn */
  hubPlane = new THREE.Plane(V(0, 0, -1), 1e6); nacPlane = new THREE.Plane(V(0, 0, -1), 1e6);
  /** opens the front of the bedplate to show the ring gear and its pinions */
  yawPlane = new THREE.Plane(V(0, 0, -1), 1e6); yawOpen = false;
  ready = false;
  private items: { obj: THREE.Object3D; home: THREE.Vector3; def: Def }[] = [];
  private by: Record<string, THREE.Object3D[]> = {};
  private th = 0; private az = NaN;
  private push: (d: Drawn) => void;

  constructor(scene: THREE.Scene, push: (d: Drawn) => void) {
    this.push = push;
    scene.add(this.line, this.nac);
    this.line.add(this.hub); this.line.rotation.z = -TILT;
    this.roots.forEach((g, b) => { const turn = new THREE.Group(); turn.rotation.x = b * TAU / 3; g.rotation.z = CONE; turn.add(g); this.hub.add(turn); });
  }

  async load(data: ArrayBuffer) {
    const file = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(data, '');
    const mats = new Map<string, THREE.Material>();
    const surface = (m: THREE.MeshStandardMaterial, def: Def) => {
      const key = m.name + (def.cut ? (def.frame === 'hub' || def.frame === 'blade' ? 'H' : 'N') : def.yaw ? 'Y' : '');
      if (!mats.has(key)) { const c = m.clone(); c.envMapIntensity = 1; if (def.cut) { c.side = THREE.DoubleSide; c.clippingPlanes = [def.frame === 'hub' || def.frame === 'blade' ? this.hubPlane : this.nacPlane]; } if (def.yaw) { c.side = THREE.DoubleSide; c.clippingPlanes = [this.yawPlane]; } mats.set(key, c); }
      return mats.get(key)!;
    };
    for (const node of [...file.scene.children]) {
      const def = PARTS[node.name];
      if (!def) throw new Error(`Unknown part ${node.name}`);
      node.traverse((o) => { if (o instanceof THREE.Mesh) o.material = surface(o.material as THREE.MeshStandardMaterial, def); });
      this.place(node, def);
    }
    this.ready = true;
  }
  /** one instance per blade, planet or motor; each gets a position at rest in the frame it belongs to */
  private place(node: THREE.Object3D, def: Def) {
    const n = node.name, put = (parent: THREE.Object3D, at: THREE.Vector3, k = 0, blade?: () => number) => {
      const holder = new THREE.Group(); // the holder moves (exploded view), its child turns or slides
      const o = k ? node.clone() : node;
      holder.position.copy(at); o.position.set(0, 0, 0); holder.add(o); parent.add(holder);
      this.items.push({ obj: holder, home: at.clone(), def }); (this.by[n] ??= []).push(o);
      this.push({ q: def.q, obj: holder, solid: true, still: true, blade, label: def.label && (!k || !!blade), at: () => o.getWorldPosition(V()).add(V(0, 0, 0)), color: '#cfe3f2' });
      return holder;
    };
    const at = node.position.clone(), base = def.frame === 'line' ? this.line : def.frame === 'nac' ? this.nac : this.hub;
    if (def.frame === 'blade') { for (let b = 0; b < 3; b++) put(this.roots[b], at, b, () => b); return; }
    if (n === 'H_accumulator' || n === 'H_valves') { // between the blades, on the front frame
      const acc = n === 'H_accumulator';
      let c = 0;
      for (let b = 0; b < 3; b++) for (const s of acc ? [-1, 1] : [0]) { const a = (b + 0.5) * TAU / 3 + s * 0.19, r = acc ? 1.0 : 0.72; put(this.hub, V(acc ? -2.62 : -2.33, r * Math.cos(a), r * Math.sin(a)), c++).rotation.x = (b + 0.5) * TAU / 3; }
      return;
    }
    if (n === 'S_planet1' || n === 'S_planet2') { const g = n === 'S_planet1' ? G.stage1 : G.stage2; for (let k = 0; k < 3; k++) put(this.line, V(g.x, 0, 0), k); return; }
    if (n === 'N_yawMotor' || n === 'N_yawPinion') { for (let k = 0; k < Y.motors; k++) { const a = yawAt(k); put(this.nac, V(yawR * Math.cos(a), n === 'N_yawMotor' ? 0.52 : 0.02, -yawR * Math.sin(a)), k); } return; }
    put(base, at);
  }
  /** `top`: displacement of the tower top. apart, cut: 0 to 1 */
  update(f: Float32Array, top: THREE.Vector3, inside: Interior | null, b: number, apart: number, cut: number, heading: number, shown: boolean) {
    const az = f[bAt(0, 'azimuth')] * DEG;
    if (Number.isFinite(this.az)) this.th += Math.atan2(Math.sin(az - this.az), Math.cos(az - this.az)); else this.th = az;
    this.az = az;
    this.line.position.set(APEX[0], APEX[1], APEX[2]).add(top); this.nac.position.set(0, M170.towerHeight, 0).add(top);
    this.hub.rotation.x = az;
    this.line.visible = !!inside; this.nac.visible = shown;
    if (!this.ready) return;
    const spin = (n: string, a: number) => { for (const o of this.by[n]) o.rotation.x = a; };
    if (inside) {
      const A = angles(this.th);
      for (const n of ['S_shaft', 'S_lockDisc', 'S_carrier1']) spin(n, A.carrier1);
      spin('S_rollers1', A.cage); spin('S_rollers2', A.cage); spin('S_sun1', A.sun1); spin('S_carrier2', A.carrier2); spin('S_sun2', A.sun2); spin('S_wheel', A.sun2);
      for (const n of ['S_pinion', 'S_brakeDisc', 'S_coupling', 'S_genRotor', 'S_slipRings']) spin(n, A.high);
      for (const [n, c, s, g] of [['S_planet1', A.planets1, A.spin1, G.stage1], ['S_planet2', A.planets2, A.spin2, G.stage2]] as const) this.by[n].forEach((o, k) => { o.position.set(0, orbit(g) * Math.cos(c[k]), orbit(g) * Math.sin(c[k])); o.rotation.x = s[k]; });
      for (let k = 0; k < 3; k++) {
        const t = f[bAt(k, 'pitch')], c = cylinder(t), [tx, ty, tz] = LAYOUT.pitchCylinder.trunnion, a = Math.atan2(-c.dz, c.dx);
        this.by.H_bearingInner[k].rotation.y = -t * DEG;
        this.by.H_cylinder[k].position.set(tx, ty, tz); this.by.H_cylinder[k].rotation.y = a;
        this.by.H_rod[k].position.set(c.x, ty, c.z); this.by.H_rod[k].rotation.y = a;
      }
      const ring = heading * DEG;
      this.by.N_yawRing[0].rotation.y = ring;
      this.by.N_yawPinion.forEach((o, k) => { o.rotation.y = yawPinion(ring, yawAt(k)); });
    }
    for (const { obj, home, def } of this.items) {
      obj.visible = !!inside || !!def.outside;
      obj.position.copy(home).add(V(...def.move).multiplyScalar(inside === 'nacelle' || def.frame === 'hub' || def.frame === 'blade' ? (inside ? apart : 0) : 0));
    }
    const c = inside ? 3.7 - 7.4 * cut : 1e6;
    this.line.updateWorldMatrix(true, true);
    this.hubPlane.set(V(0, 0, -1), inside === 'nacelle' ? 1e6 : c).applyMatrix4(new THREE.Matrix4().multiplyMatrices(this.line.matrixWorld, new THREE.Matrix4().makeRotationX(az + b * TAU / 3)));
    this.yawPlane.set(V(0, 0, -1), inside === 'nacelle' && this.yawOpen ? 1 + top.z : 1e6);
    this.nacPlane.set(V(0, 0, -1), inside === 'hub' ? 1e6 : c + top.z);
  }
  /** world position of a point given in shaft axes */
  shaft(x: number, y = 0, z = 0) { return V(x, y, z).applyMatrix4(this.line.matrixWorld); }
  /** the pitch cylinder of blade b: pin in the hub and rod eye, world */
  rod(b: number, f: Float32Array) {
    const c = cylinder(f[bAt(b, 'pitch')]), T = LAYOUT.pitchCylinder.trunnion, m = this.roots[b].matrixWorld;
    return [V(T[0], T[1], T[2]).applyMatrix4(m), V(c.x, T[1], c.z).applyMatrix4(m)];
  }
}
