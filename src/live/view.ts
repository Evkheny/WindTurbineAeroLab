/** 3-D drawing of the live laboratory. Everything drawn here is registered with a quantity, so it can be clicked. */
import * as THREE from 'three';
import { DEG, X, interp } from '../physics/turbine.ts';
import { V, Arrow, ArcArrow, ramp, clamp } from '../render/util.ts';
import { loft, bladeMaterial } from '../render/turbine.ts';
import { SectionLab, VEL_SCALE, type SectionState } from '../render/section.ts';
import { makeSky, makeTerrain, SUN } from '../render/environment.ts';
import { rAt, bAt, sAt, SX } from './engine.ts';
import { M170, SECS, NS, rOf, spanOf, prebendOf, PHI, AX, UP, APEX, CONE, TILT, RROT, RROOT, RTIP, HUBH, towerRadius } from './model.ts';
import { MachineView, type Interior } from './machineview.ts';
import { mechanics, cylinderForce, LAYOUT } from './machine.ts';
import { windPoint, type QID } from './registry.ts';
import type { Session } from './session.ts';

export type Place = 'rotor' | 'section' | Interior;
export type Paint = 'none' | 'U' | 'alpha' | 'cl' | 'cd' | 'cm' | 'f' | 'fn';
export interface Layers {
  wind: boolean; profiles: boolean; /** wind over the rotor area, and wind arrows along the blades */ map: boolean; seen: boolean; air: boolean; rotorLoads: boolean; rootLoads: boolean; fn: boolean; ft: boolean; before: boolean; sameScale: boolean;
  flow: boolean; triangle: boolean; forces: boolean; paint: Paint; amp: number; allBlades: boolean;
  /** inside the machine: loads on the shaft line, opening plane and distance between parts, both 0 to 1 */
  machineLoads: boolean; cut: number; apart: number;
}
export const LAYERS: Layers = { wind: true, profiles: true, map: false, seen: true, air: true, rotorLoads: false, rootLoads: false, fn: false, ft: false, before: true, sameScale: false, flow: true, triangle: true, forces: true, paint: 'none', amp: 1, allBlades: false, machineLoads: false, cut: 0.55, apart: 0 };

/** one clickable thing: world polyline (or filled mesh) and its quantity */
export interface Drawn { q: QID; obj: THREE.Object3D; pts?: () => THREE.Vector3[]; solid?: boolean; blade?: () => number; at?: () => THREE.Vector3; label?: boolean; color?: string; /** point of the free wind, or blade station, that it stands for */ pt?: () => { y: number; z: number }; sec?: () => number; /** its geometry does not change */ still?: boolean }

const ax = V(...(AX as [number, number, number])), up = V(...(UP as [number, number, number])), side = V(0, 0, 1), apex = V(...(APEX as [number, number, number]));
const WX = -100, WS = 2.5; // position of the wind drawings and metres of arrow per m/s
export const WIND = { x: WX, scale: WS };
const MACH = 1e-6, CYL = 1 / 2e5; // m per N for the arrows inside the machine
const LOAD = 1 / 500, THRUST = 1 / 25000; // m per N/m, m per N
/** full arc (270 deg) for each moment, in Nm */
const ARC_FULL: Partial<Record<QID, number>> = { torque: 1e7, tilt: 6e6, yaw: 6e6, yawTop: 6e6, mOop: 3e7, mIp: 1.5e7 };
export const arcFull = (q: QID, same: boolean) => (same ? 3e7 : ARC_FULL[q]!);
const FULL = 1.5 * Math.PI;

export interface Basis { er: THREE.Vector3; et: THREE.Vector3; sp: THREE.Vector3; nb: THREE.Vector3; hub: THREE.Vector3 }
export function basis(f: Float32Array, b: number): Basis {
  const psi = f[bAt(b, 'azimuth')] * DEG, c = Math.cos(psi), s = Math.sin(psi);
  const er = up.clone().multiplyScalar(c).addScaledVector(side, s), et = up.clone().multiplyScalar(-s).addScaledVector(side, c);
  const sp = er.clone().multiplyScalar(Math.cos(CONE)).addScaledVector(ax, -Math.sin(CONE)), nb = ax.clone().multiplyScalar(Math.cos(CONE)).addScaledVector(er, Math.sin(CONE));
  return { er, et, sp, nb, hub: apex.clone().add(V(f[rAt('ttFA')], 0, f[rAt('ttSS')])) };
}
const shape = (f: Float32Array, b: number, d: number, i: number) => {
  const o = bAt(b, 'q0');
  return f[o] * PHI[0][d][i] + f[o + 1] * PHI[1][d][i] + f[o + 2] * PHI[2][d][i];
};
/** axes of one blade section: c leading to trailing edge, n suction side, w towards the root */
export function sectionFrame(f: Float32Array, b: number, i: number, amp = 1) {
  const B = basis(f, b), th = f[bAt(b, 'pitch')] * DEG, ct = Math.cos(th), st = Math.sin(th);
  const flap = shape(f, b, 0, i) * amp - prebendOf[i], ed = shape(f, b, 1, i) * amp;
  const axis = B.hub.clone().addScaledVector(B.sp, rOf[i]).addScaledVector(B.nb, flap * ct - ed * st).addScaledVector(B.et, flap * st + ed * ct);
  const beta = th + SECS[i].twist * DEG, c = B.nb.clone().multiplyScalar(Math.sin(beta)).addScaledVector(B.et, -Math.cos(beta));
  const n = B.nb.clone().multiplyScalar(Math.cos(beta)).addScaledVector(B.et, Math.sin(beta)), w = V().crossVectors(c, n);
  return { ...B, axis, c, n, w, chord: SECS[i].chord, origin: axis.clone().addScaledVector(c, -SECS[i].xpa * SECS[i].chord) };
}
export function sectionState(f: Float32Array, b: number, i: number): SectionState {
  const s = (k: keyof typeof SX) => f[sAt(b, i, k)], tw = SECS[i].twist, pitch = f[bAt(b, 'pitch')];
  return { alpha: s('alpha'), beta: tw + pitch, phi: s('phi'), twist: tw, pitch, tors: 0, U: s('U'), Va: s('Vn'), Vt: s('Vt'), Vrel: s('Vrel'),
    omr: f[rAt('rpm')] * Math.PI / 30 * rOf[i] * Math.cos(CONE), cl: s('cl'), cd: s('cd'), cm: s('cm'), f: s('f'), cv: s('cv'), tau: s('tau'), fn: s('fn'), ft: s('ft'), m: s('m') };
}

/** blade surface that bends with the calculated modes */
class LiveBlade {
  mesh: THREE.Mesh;
  private pos: THREE.BufferAttribute; private col: THREE.BufferAttribute;
  private pts: number[][] = []; private nc: number;
  rings: { r: number; chord: number; twist: number; xpa: number; pre: number; u: number; phi: number[][] }[] = [];
  constructor(nr: number, stride: number, mat: THREE.Material) {
    const at = (g: (i: number) => number, x: number) => interp(x, spanOf, Array.from({ length: NS }, (_, i) => g(i)));
    const idx = X.map((_, i) => i).filter((i) => i % stride === 0 || i === X.length - 1);
    for (let k = 0; k < nr; k++) {
      const s = k / (nr - 1), x = (0.6 * s + 0.2 * (1 - Math.cos(Math.PI * s))) * spanOf[NS - 1];
      let u = 0; while (u < NS - 2 && spanOf[u + 1] < x) u++;
      u += clamp((x - spanOf[u]) / (spanOf[u + 1] - spanOf[u]));
      const yl = (j: number) => at((i) => SECS[i].yl[j], x), yu = (j: number) => at((i) => SECS[i].yu[j], x), p: number[] = [];
      for (let j = idx.length - 1; j >= 0; j--) p.push(X[idx[j]], yl(idx[j]));
      for (let j = 1; j < idx.length; j++) p.push(X[idx[j]], yu(idx[j]));
      this.pts.push(p);
      this.rings.push({ r: RROOT + x, chord: at((i) => SECS[i].chord, x), twist: at((i) => SECS[i].twist, x), xpa: at((i) => SECS[i].xpa, x), pre: at((i) => prebendOf[i], x), u,
        phi: PHI.map((m) => [at((i) => m[0][i], x), at((i) => m[1][i], x)]) });
    }
    this.nc = this.pts[0].length / 2;
    const g = new THREE.BufferGeometry(), n = nr * this.nc, tri: number[] = [];
    this.pos = new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.col = new THREE.BufferAttribute(new Float32Array(n * 3).fill(0.87), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos); g.setAttribute('color', this.col);
    for (let k = 0; k < nr - 1; k++) for (let j = 0; j < this.nc - 1; j++) { const a = k * this.nc + j, c = a + this.nc; tri.push(a, c, a + 1, a + 1, c, c + 1); }
    g.setIndex(tri);
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
  }
  update(f: Float32Array, b: number, amp: number) {
    const B = basis(f, b), th = f[bAt(b, 'pitch')] * DEG, ct = Math.cos(th), st = Math.sin(th), q = [0, 1, 2].map((m) => f[bAt(b, 'q0') + m] * amp), a = this.pos.array;
    let o = 0;
    this.rings.forEach((s, k) => {
      const fl = q[0] * s.phi[0][0] + q[1] * s.phi[1][0] + q[2] * s.phi[2][0] - s.pre, ed = q[0] * s.phi[0][1] + q[1] * s.phi[1][1] + q[2] * s.phi[2][1];
      const on = fl * ct - ed * st, oe = fl * st + ed * ct, be = th + s.twist * DEG, cb = Math.cos(be), sb = Math.sin(be), p = this.pts[k];
      for (let j = 0; j < this.nc; j++) {
        const xc = (p[2 * j] - s.xpa) * s.chord, yn = p[2 * j + 1] * s.chord, n = on + xc * sb + yn * cb, t = oe - xc * cb + yn * sb;
        a[o++] = B.hub.x + s.r * B.sp.x + n * B.nb.x + t * B.et.x;
        a[o++] = B.hub.y + s.r * B.sp.y + n * B.nb.y + t * B.et.y;
        a[o++] = B.hub.z + s.r * B.sp.z + n * B.nb.z + t * B.et.z;
      }
    });
    this.pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
  paint(f: Float32Array, b: number, mode: Paint, mark: number) {
    const c = new THREE.Color(), a = this.col.array;
    let o = 0;
    for (const s of this.rings) {
      const i = Math.floor(s.u), w = s.u - i, mu = s.r / RTIP;
      c.setRGB(0.86, 0.87, 0.88);
      if (mu > 0.93 && mu < 0.965) c.setRGB(0.55, 0.09, 0.08);
      if (mode !== 'none') {
        const v = (k: keyof typeof SX) => f[sAt(b, i, k)] * (1 - w) + f[sAt(b, Math.min(NS - 1, i + 1), k)] * w;
        ramp(mu < 0.17 && mode !== 'fn' && mode !== 'U' ? 0 : paintLevel(mode, mode === 'f' ? v('f') : v(mode)), c);
      }
      if (mark >= 0 && Math.abs(s.u - mark) < 0.35) c.setRGB(1, 0.76, 0.24);
      for (let j = 0; j < this.nc; j++) { a[o++] = c.r; a[o++] = c.g; a[o++] = c.b; }
    }
    this.col.needsUpdate = true;
  }
}
export const PAINT: Record<Exclude<Paint, 'none'>, { q: QID; lo: number; hi: number; unit: string }> = {
  U: { q: 'U', lo: 6, hi: 13, unit: 'm/s' }, // follows the wind at the hub
  alpha: { q: 'alpha', lo: -2, hi: 18, unit: '°' }, cl: { q: 'cl', lo: 0, hi: 2, unit: '' }, cd: { q: 'cd', lo: 0, hi: 0.2, unit: '' }, cm: { q: 'cm', lo: 0, hi: -0.2, unit: '' },
  f: { q: 'f', lo: 1, hi: 0, unit: '' }, fn: { q: 'fn', lo: 0, hi: 10000, unit: 'N/m' },
};
const paintLevel = (m: Exclude<Paint, 'none'>, v: number) => (v - PAINT[m].lo) / (PAINT[m].hi - PAINT[m].lo);

/** ribbon from the blade axis to the end of the load vectors, with ribs */
class LoadCurtain extends THREE.Group {
  private fill: THREE.Mesh; private ribs: THREE.LineSegments;
  tips: THREE.Vector3[] = [];
  constructor(color: number) {
    super();
    const g = new THREE.BufferGeometry(), idx: number[] = [];
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NS * 6), 3));
    for (let i = 0; i < NS - 1; i++) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
    g.setIndex(idx);
    this.fill = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    const l = new THREE.BufferGeometry();
    l.setAttribute('position', new THREE.BufferAttribute(new Float32Array(NS * 6 + (NS - 1) * 6), 3));
    this.ribs = new THREE.LineSegments(l, new THREE.LineBasicMaterial({ color, transparent: true, toneMapped: false }));
    this.fill.frustumCulled = this.ribs.frustumCulled = false;
    this.add(this.fill, this.ribs);
  }
  set(from: THREE.Vector3[], to: THREE.Vector3[]) {
    this.tips = to;
    const a = this.fill.geometry.getAttribute('position') as THREE.BufferAttribute, l = this.ribs.geometry.getAttribute('position') as THREE.BufferAttribute;
    from.forEach((p, i) => {
      a.setXYZ(2 * i, p.x, p.y, p.z); a.setXYZ(2 * i + 1, to[i].x, to[i].y, to[i].z);
      l.setXYZ(2 * i, p.x, p.y, p.z); l.setXYZ(2 * i + 1, to[i].x, to[i].y, to[i].z);
      if (i) { const k = 2 * NS + 2 * (i - 1), t = to[i - 1]; l.setXYZ(k, t.x, t.y, t.z); l.setXYZ(k + 1, to[i].x, to[i].y, to[i].z); }
    });
    a.needsUpdate = l.needsUpdate = true;
  }
}
/** wind over the rotor area as a coloured disc just behind the blades */
const RINGS = 14, RAYS = 48, MAP_X = APEX[0] + 1.2;
class WindMap extends THREE.Mesh {
  constructor() {
    const g = new THREE.BufferGeometry(), p: number[] = [], t: number[] = [];
    for (let k = 0; k <= RINGS; k++) for (let j = 0; j <= RAYS; j++) { const r = 4 + (RROT - 4) * k / RINGS, a = 2 * Math.PI * j / RAYS; p.push(MAP_X, HUBH + r * Math.cos(a), r * Math.sin(a)); }
    for (let k = 0; k < RINGS; k++) for (let j = 0; j < RAYS; j++) { const a = k * (RAYS + 1) + j, b = a + RAYS + 1; t.push(a, b, a + 1, a + 1, b, b + 1); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(p.length), 3)); g.setIndex(t);
    super(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
    this.renderOrder = 4;
  }
  paint(level: (y: number, z: number) => number) {
    const p = this.geometry.getAttribute('position'), c = this.geometry.getAttribute('color') as THREE.BufferAttribute, o = new THREE.Color();
    for (let k = 0; k < p.count; k++) { ramp(level(p.getY(k), p.getZ(k)), o); c.setXYZ(k, o.r, o.g, o.b); }
    c.needsUpdate = true;
  }
}
/** stations with a wind arrow, and those that also show the number */
export const SEEN = [7, 10, 13, 16, 19, 22, 25, NS - 1], NUMBERED = SEEN.filter((_, k) => k % 2 === 1);

function curve(color: number) {
  const l = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, transparent: true, toneMapped: false, depthTest: false }));
  l.frustumCulled = false; l.renderOrder = 18;
  return l;
}

export class LiveView {
  scene = new THREE.Scene();
  /** every annotation or part, in drawing order */
  drawn: Drawn[] = [];
  lab: SectionLab;
  blades: LiveBlade[] = [];
  private ghosts: LiveBlade[] = [];
  private mats: THREE.MeshPhysicalMaterial[] = [];
  private terrain = makeTerrain();
  private hub = new THREE.Group();
  private nac = new THREE.Group();
  private tower: THREE.Mesh;
  private arms: THREE.Object3D[] = [];
  machine: MachineView;
  private sun = new THREE.DirectionalLight(0xfff0d8, 3.0);
  private rim = new THREE.DirectionalLight(0x3fbfff, 0.4);
  private A: Record<string, Arrow> = {};
  private M: Record<string, ArcArrow> = {};
  private L: Record<string, THREE.Line> = {};
  private prof: Arrow[][] = [[], []];
  private cur: { fn: LoadCurtain[]; ft: LoadCurtain[] } = { fn: [], ft: [] };
  private air: THREE.LineSegments; private airP: Float32Array; private airN = 420;
  private ring = new ArcArrow(0x39e59b, 0.45); private ringBase: THREE.Mesh;
  private pts: Record<string, THREE.Vector3[]> = {};
  layers: Layers = { ...LAYERS };
  place: Place = 'rotor';
  b = 0; i = 19;
  /** point of the free wind being asked about */
  probe = { y: HUBH + 60, z: 0 };
  private map = new WindMap(); private mark = new THREE.Mesh(new THREE.TorusGeometry(2.4, 0.35, 10, 40).rotateY(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true, toneMapped: false }));
  private seen: Arrow[][] = [[], [], []];

  constructor(particles = 2000, high = true) {
    const s = this.scene, white = new THREE.MeshStandardMaterial({ color: 0xdfe3e6, roughness: 0.48, metalness: 0.08 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x23282d, roughness: 0.6, metalness: 0.3 }), metal = new THREE.MeshStandardMaterial({ color: 0x8b939a, roughness: 0.35, metalness: 0.75 });
    s.fog = new THREE.FogExp2(0xaebfd0, 0.000105);
    this.sun.position.copy(SUN).multiplyScalar(600).add(V(0, 100, 0)); this.sun.target.position.set(0, 90, 0);
    this.rim.position.set(0.4, 0.3, -1);
    s.add(makeSky(), this.terrain, this.sun, this.sun.target, this.rim, new THREE.HemisphereLight(0xbcd4ee, 0x45402f, 0.9));

    const H = M170.towerHeight, prof = Array.from({ length: 31 }, (_, k) => new THREE.Vector2(towerRadius(H * k / 30), H * k / 30));
    this.tower = new THREE.Mesh(new THREE.LatheGeometry(prof, 64), white);
    for (const y of [0.3, H / 4, H / 2, 3 * H / 4, H - 0.3]) this.tower.add(Object.assign(new THREE.Mesh(new THREE.CylinderGeometry(towerRadius(y) + 0.08, towerRadius(y) + 0.08, 0.3, 64), white), {}).translateY(y));
    this.part('partTower', this.tower);
    this.machine = new MachineView(s, (d) => this.drawn.push(d));
    const M = this.machine, shell = white.clone(), nose = white.clone();
    Object.assign(shell, { side: THREE.DoubleSide, clippingPlanes: [M.nacPlane] }); Object.assign(nose, { side: THREE.DoubleSide, clippingPlanes: [M.hubPlane] });
    const hh = HUBH, x0 = APEX[0];
    const add = (p: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); p.add(o); return o; };
    add(this.nac, new THREE.LatheGeometry([[1.95, -0.25], [2.22, -0.25], [2.22, 0.2], [1.95, 0.2], [1.95, -0.25]].map(([x, y]) => new THREE.Vector2(x, y)), 64), dark, 0, H - 0.35); // collar: hollow, the yaw ring is inside
    add(this.nac, loft([{ x: x0 + 2.9, w: 4.4, h: 4.6, y: hh - 0.35 }, { x: x0 + 3.6, w: 6.0, h: 6.6, y: hh - 0.35 }, { x: x0 + 5.5, w: 6.7, h: 7.1, y: hh - 0.2 }, { x: 4, w: 6.9, h: 7.2, y: hh - 0.15 }, { x: 8.5, w: 6.4, h: 6.6, y: hh }, { x: 9.8, w: 4.9, h: 5, y: hh + 0.3 }], 56, 4.5), shell);
    this.part('partNacelle', this.nac);
    const spin = Array.from({ length: 25 }, (_, k) => new THREE.Vector2(2.55 * Math.sqrt(Math.max(0, 1 - (1 - k / 24) ** 2.2)), -4.3 + 4.6 * k / 24));
    spin.push(new THREE.Vector2(2.5, 2.3), new THREE.Vector2(2.2, 2.9));
    add(this.hub, new THREE.LatheGeometry(spin, 64).rotateZ(-Math.PI / 2), nose);
    for (let b = 0; b < 3; b++) {
      const arm = new THREE.Group();
      arm.rotation.x = b * 2 * Math.PI / 3;
      add(arm, new THREE.CylinderGeometry(2.0, 2.1, 1.6, 48), white, 0, RROOT - 0.7);
      add(arm, new THREE.TorusGeometry(2.0, 0.1, 10, 48).rotateX(Math.PI / 2), metal, 0, RROOT + 0.05);
      this.hub.add(arm); this.arms.push(arm);
    }
    this.part('partHub', this.hub);
    for (let b = 0; b < 3; b++) {
      const m = bladeMaterial(), bl = new LiveBlade(high ? 84 : 48, high ? 3 : 6, m);
      m.transparent = true;
      this.mats.push(m); this.blades.push(bl);
      this.part('partBlade', bl.mesh, () => b);
      const g = new LiveBlade(40, 8, new THREE.MeshBasicMaterial({ color: 0xffb84d, transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide, toneMapped: false }));
      this.ghosts.push(g);
      this.part('shadow', g.mesh, () => b);
    }
    // wind drawings
    this.arrow('wind', 'wind', 0x8fe9ff, 1.0, true);
    this.line('dir', 'dir', 0x8fe9ff);
    for (const [k, q] of [[0, 'shear'], [1, 'shearH']] as const) {
      this.line(q, q, k ? 0xc9a2ff : 0x35dfff, true);
      this.line(`${q}Old`, q, 0xffb84d);
      for (let j = 0; j < 9; j++) {
        const a = new Arrow(k ? 0xc9a2ff : 0x35dfff, 0.4), y = k ? HUBH : 25 + 175 * j / 8, z = k ? RROT * (j / 4 - 1) : 0;
        this.prof[k].push(a); this.pts[`${q}${j}`] = [V(), V()];
        this.reg({ q: 'windPt', obj: a, pts: () => this.pts[`${q}${j}`], pt: () => ({ y, z }) });
      }
    }
    this.reg({ q: 'windPt', obj: this.map, solid: true, still: true });
    this.mark.renderOrder = 22;
    this.reg({ q: 'windPt', obj: this.mark, pts: () => this.pts.mark, pt: () => this.probe });
    for (let b = 0; b < 3; b++) for (const i of SEEN) {
      const a = new Arrow(0xffffff, 0.3), key = `seen${b}_${i}`;
      this.seen[b].push(a); this.pts[key] = [V(), V()];
      this.reg({ q: 'U', obj: a, blade: () => b, sec: () => i, pts: () => this.pts[key] });
    }
    const ag = new THREE.BufferGeometry();
    this.airP = new Float32Array(this.airN * 3);
    ag.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.airN * 6), 3).setUsage(THREE.DynamicDrawUsage));
    ag.setAttribute('color', new THREE.BufferAttribute(new Float32Array(this.airN * 6), 3).setUsage(THREE.DynamicDrawUsage));
    this.air = new THREE.LineSegments(ag, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.75, toneMapped: false }));
    this.air.frustumCulled = false;
    this.reg({ q: 'air', obj: this.air });
    for (let k = 0; k < this.airN; k++) this.airP.set([WX + Math.random() * 180, 25 + Math.random() * 180, (Math.random() - 0.5) * 190], k * 3);
    // rotor speed ring in the rotor plane, in front of the hub
    this.ringBase = new THREE.Mesh(new THREE.TorusGeometry(17, 0.12, 8, 96), new THREE.MeshBasicMaterial({ color: 0x39e59b, transparent: true, opacity: 0.35, toneMapped: false }));
    const rg = new THREE.Group(); rg.add(this.ringBase, this.ring);
    this.reg({ q: 'rpm', obj: rg, pts: () => this.pts.ring, label: true, color: '#39e59b', at: () => this.ringPoint(Math.PI * 0.12) });
    // rotor and root loads
    this.arrow('thrust', 'thrust', 0x7d8cff, 0.8);
    // loads inside the machine
    this.arrow('hubForce', 'hubForce', 0x7d8cff, 0.07); this.arrow('brg1', 'mBrg1', 0xff8a2a, 0.06); this.arrow('brg2', 'mBrg2', 0xff8a2a, 0.06); this.arrow('cyl', 'cylForce', 0xffc23d, 0.03);
    this.arrow('arm1', 'mArms', 0x52e07a, 0.05); this.arrow('arm2', 'mArms', 0x52e07a, 0.05, false);
    this.M.yawTop = new ArcArrow(0xd06bff, 0.05);
    this.reg({ q: 'yawTop', obj: this.M.yawTop, pts: () => this.pts.yawTop, label: true, color: '#d06bff', at: () => this.pts.yawTop[14] });
    for (const [q, c] of [['torque', 0x52e07a], ['tilt', 0xff8a2a], ['yaw', 0xd06bff], ['mOop', 0x7d8cff], ['mIp', 0x52e07a]] as const) {
      this.M[q] = new ArcArrow(c, 0.5);
      this.reg({ q, obj: this.M[q], pts: () => this.pts[q], label: true, color: '#' + c.toString(16), at: () => this.pts[q][Math.floor(this.pts[q].length * 0.6)] });
    }
    for (let b = 0; b < 3; b++) for (const [q, c] of [['fn', 0x7d8cff], ['ft', 0x52e07a]] as const) {
      const g = new LoadCurtain(c);
      this.cur[q].push(g);
      this.reg({ q, obj: g, blade: () => b, pts: () => g.tips, label: b === 0, color: '#' + c.toString(16), at: () => this.cur[q][this.b].tips[Math.round(NS * 0.62)] });
    }
    for (const [q, c] of [['clear', 0xff5a5f], ['tipOop', 0xffc23d]] as const) this.line(q, q, c, true);
    this.line('pitch', 'pitch', 0xffc23d, true);
    // section laboratory
    this.lab = new SectionLab(particles);
    s.add(this.lab.group);
    const L = this.lab, map = (q: QID, obj: THREE.Object3D, key: string, color: string) => this.drawn.push({ q, obj, label: true, color, at: () => this.toWorld(L.anchors[key]), pts: () => this.labPts(obj, key) });
    map('U', L.vel.wind, 'wind', '#8fe9ff'); map('indStr', L.vel.induced, 'induced', '#d06bff'); map('omr', L.vel.rot, 'rot', '#39e59b'); map('Vrel', L.vel.rel, 'rel', '#ffc23d');
    this.drawn.push({ q: 'otherT', obj: L.vel.struct, pts: () => this.labPts(L.vel.struct, '') });
    map('lift', L.frc.lift, 'lift', '#33e1ff'); map('drag', L.frc.drag, 'drag', '#ff7a2f'); map('res', L.frc.res, 'res', '#ffffff'); map('fn', L.frc.fn, 'fn', '#7d8cff'); map('ft', L.frc.ft, 'ft', '#52e07a');
    map('mSec', L.moment, 'moment', '#ff6adf');
    map('phi', L.arcs.phi, 'phi', '#ffc23d'); map('beta', L.arcs.beta, 'beta', '#b8c4d0'); map('alpha', L.arcs.alpha, 'alpha', '#ff5a5f'); map('plane', L.arcs.plane, 'plane', '#39e59b');
    this.drawn.push({ q: 'chordLine', obj: L.arcs.chord, pts: () => this.labPts(L.arcs.chord, '') });
    map('sepPoint', L.sepDot, 'sep', '#ff3b30'); map('stagPoint', L.stagDot, 'stag', '#ffffff');
    this.drawn.push({ q: 'stream', obj: L.lines });
  }

  // ---- registration: the only ways to put something on screen
  private reg(d: Drawn) { this.drawn.push(d); this.scene.add(d.obj); }
  private part(q: QID, obj: THREE.Object3D, blade?: () => number) { this.reg({ q, obj, solid: true, blade }); }
  private arrow(key: string, q: QID, color: number, rad: number, label = true) {
    const a = (this.A[key] = new Arrow(color, rad));
    this.reg({ q, obj: a, pts: () => this.pts[key], label, color: '#' + color.toString(16).padStart(6, '0'), at: () => this.pts[key][1] });
  }
  private line(key: string, q: QID, color: number, label = false) {
    const l = (this.L[key] = curve(color));
    this.reg({ q, obj: l, pts: () => this.pts[key], label, color: '#' + color.toString(16).padStart(6, '0'), at: () => this.pts[key][key.startsWith('shear') ? this.pts[key].length - 1 : this.pts[key].length >> 1] });
  }
  private toWorld(p?: THREE.Vector3) { return (p ? p.clone() : V()).applyMatrix4(this.lab.group.matrixWorld); }
  /** polyline of an item of the section laboratory in world coordinates */
  private labPts(obj: THREE.Object3D, key: string): THREE.Vector3[] {
    if (obj instanceof Arrow) {
      const h = obj.children[1], end = V(0, h.position.y + h.scale.y, 0);
      return [V(), end].map((p) => p.applyMatrix4(obj.matrixWorld));
    }
    if (obj instanceof ArcArrow) return Array.from({ length: 25 }, (_, k) => V(0.17 * Math.cos(k / 24 * 2 * Math.PI), 0.17 * Math.sin(k / 24 * 2 * Math.PI)).applyMatrix4(obj.matrixWorld));
    if (obj instanceof THREE.Line) {
      const a = obj.geometry.getAttribute('position'), out: THREE.Vector3[] = [];
      for (let k = 0; a && k < a.count; k += a.count > 8 && k < a.count - 2 ? 2 : 1) out.push(V(a.getX(k), a.getY(k), a.getZ(k)).applyMatrix4(obj.matrixWorld));
      return out;
    }
    const p = this.toWorld(this.lab.anchors[key]);
    return [p, p];
  }
  private ringPoint(a: number, r = 17) { return this.ringC.clone().addScaledVector(up, r * Math.cos(a)).addScaledVector(side, r * Math.sin(a)); }
  private get ringC() { return apex.clone().addScaledVector(ax, -6); }

  visible(d: Drawn) { let o: THREE.Object3D | null = d.obj; while (o) { if (!o.visible) return false; o = o.parent; } return true; }

  /** place everything for one frame */
  update(ses: Session, dtFlow: number, real: number) {
    const f = ses.frame, p = ses.p, Y = this.layers, sec = this.place === 'section', b = this.b, ro = this.place === 'rotor', inside = this.place === 'hub' || this.place === 'nacelle' ? this.place : null, apart = Y.apart > 0.02;
    // machine
    this.nac.position.set(f[rAt('ttFA')], 0, f[rAt('ttSS')]);
    this.hub.position.copy(apex).add(this.nac.position);
    this.hub.quaternion.setFromAxisAngle(side, -TILT).multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), f[bAt(0, 'azimuth')] * DEG));
    this.machine.update(f, this.nac.position, inside, b, Y.apart, Y.cut, ses.heading, !sec);
    this.terrain.visible = ro || inside === 'nacelle'; this.terrain.rotation.y = ses.heading * DEG;
    this.tower.visible = !sec; this.nac.visible = this.hub.visible = !sec && !(inside && apart);
    for (const a of this.arms) a.visible = !inside || !this.machine.ready;
    for (let k = 0; k < 3; k++) {
      const on = ro || (inside ? !apart : k === b);
      this.blades[k].mesh.visible = on;
      this.mats[k].opacity = sec ? 0.05 : inside === 'hub' ? 0.16 : 1; this.mats[k].depthWrite = this.mats[k].opacity === 1;
      if (on) { this.blades[k].update(f, k, Y.amp); this.blades[k].paint(f, k, Y.paint, ro && k === b ? this.i : -1); }
      const g = this.ghosts[k];
      g.mesh.visible = ro && Y.before && ses.changed;
      if (g.mesh.visible) {
        const o = ses.past, a = new Float32Array(o); // same azimuth as the live rotor, load and shape from before
        for (let j = 0; j < 3; j++) a[bAt(j, 'azimuth')] = f[bAt(j, 'azimuth')];
        g.update(a, k, Y.amp);
      }
    }
    // wind arrow, profiles, air
    const U = p.wind, d = p.dir * DEG, wd = V(Math.cos(d), 0, Math.sin(d)), O = V(WX - 75, HUBH, 0);
    const at = (y: number, z: number) => U * Math.pow(y / HUBH, p.shear) * (1 + p.shearH * z / (2 * RROT));
    this.pts.wind = [O, O.clone().addScaledVector(wd, U * WS)];
    this.A.wind.set(O, wd.clone().multiplyScalar(U * WS));
    this.show(this.A.wind, ro && Y.wind);
    this.pts.dir = Array.from({ length: 17 }, (_, k) => O.clone().add(V(Math.cos(d * k / 16), 0, Math.sin(d * k / 16)).multiplyScalar(U * WS * 0.6)));
    this.setLine('dir', ro && Y.wind && Math.abs(p.dir) > 0.4);
    const v = [25, 200], h = [-RROT, RROT];
    for (const k of [0, 1] as const) {
      const pt = (s: number) => (k ? V(WX, HUBH, h[0] + (h[1] - h[0]) * s) : V(WX, v[0] + (v[1] - v[0]) * s, 0)), key = k ? 'shearH' : 'shear';
      const veer = (y: number) => (p.dir + p.veer * (y - HUBH) / (2 * RROT)) * DEG;
      const vec = (q: THREE.Vector3) => V(Math.cos(veer(q.y)), 0, Math.sin(veer(q.y))).multiplyScalar(at(q.y, q.z) * WS);
      this.pts[key] = Array.from({ length: 33 }, (_, j) => { const q = pt(j / 32); return q.add(vec(q)); });
      this.setLine(key, ro && Y.profiles);
      this.prof[k].forEach((a, j) => { const q = pt(j / 8), w = vec(q); a.set(q, w); this.pts[`${key}${j}`] = [q, q.clone().add(w)]; this.show(a, ro && Y.profiles); });
      const o = ses.before.p; // the profile before the change
      this.pts[`${key}Old`] = Array.from({ length: 33 }, (_, j) => { const q = pt(j / 32), w = windPoint(o, q.y, q.z); return q.add(V(Math.cos(w.dir * DEG), 0, Math.sin(w.dir * DEG)).multiplyScalar(w.u * WS)); });
      this.setLine(`${key}Old`, ro && Y.profiles && Y.before && ses.changed);
    }
    // wind over the disc, probe, and wind that reaches each station of the blade
    PAINT.U.lo = 0.6 * U; PAINT.U.hi = 1.4 * U;
    this.map.visible = ro && Y.map; this.mark.visible = ro && Y.map;
    if (this.map.visible) {
      this.map.paint((y, z) => paintLevel('U', at(y, z)));
      this.mark.position.set(MAP_X, this.probe.y, this.probe.z);
    }
    this.pts.mark = Array.from({ length: 13 }, (_, k) => V(MAP_X, this.probe.y + 2.4 * Math.cos(k * Math.PI / 6), this.probe.z + 2.4 * Math.sin(k * Math.PI / 6)));
    for (let k = 0; k < 3; k++) SEEN.forEach((i, j) => {
      const a = this.seen[k][j], on = ro && Y.seen && (k === b || Y.allBlades);
      if (!on) { a.visible = false; return; }
      const F = sectionFrame(f, k, i, Y.amp), u = f[sAt(k, i, 'U')], w = F.nb.clone().multiplyScalar(u * WS), from = F.axis.clone().sub(w);
      a.set(from, w); this.pts[`seen${k}_${i}`] = [from, F.axis];
      ramp(paintLevel('U', u), ((a.children[0] as THREE.Mesh).material as THREE.MeshBasicMaterial).color);
    });
    this.air.visible = ro && Y.air;
    if (this.air.visible) this.moveAir(ses, real, at);
    // rotor ring
    const rg = this.ringBase.parent!;
    rg.visible = ro;
    rg.position.copy(this.ringC);
    rg.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(up, side, V().crossVectors(up, side)));
    const sw = f[rAt('rpm')] / 12 * FULL;
    this.ring.set(17, Math.min(FULL, sw));
    this.pts.ring = Array.from({ length: 33 }, (_, k) => this.ringPoint(sw * k / 32));
    // rotor loads
    const hub = apex.clone().add(this.nac.position);
    this.pts.thrust = [hub.clone().addScaledVector(ax, -10 - f[rAt('thrust')] * THRUST), hub.clone().addScaledVector(ax, -10)];
    this.A.thrust.set(this.pts.thrust[0], this.pts.thrust[1].clone().sub(this.pts.thrust[0]));
    this.show(this.A.thrust, ro && Y.rotorLoads);
    this.arc('torque', hub.clone().addScaledVector(ax, -8), ax, up, 11, f[rAt('torque')], ro && Y.rotorLoads);
    this.arc('tilt', hub.clone().addScaledVector(side, -20), side.clone().negate(), up, 11, f[rAt('tilt')], ro && Y.rotorLoads);
    this.arc('yaw', hub.clone().addScaledVector(up, 20), up, ax.clone().negate(), 11, f[rAt('yaw')], ro && Y.rotorLoads);
    const B = basis(f, b), root = B.hub.clone().addScaledVector(B.sp, 24);
    this.arc('mOop', root, B.et.clone().negate(), B.sp, 12, f[bAt(b, 'mOop')], ro && Y.rootLoads);
    this.arc('mIp', root, B.nb, B.sp, 9, f[bAt(b, 'mIp')], ro && Y.rootLoads);
    for (const q of ['fn', 'ft'] as const) for (let k = 0; k < 3; k++) {
      const c = this.cur[q][k], on = ro && Y[q] && (k === b || Y.allBlades);
      c.visible = on;
      if (!on && !(k === b)) continue;
      const S = Array.from({ length: NS }, (_, i) => sectionFrame(f, k, i, Y.amp));
      c.set(S.map((s) => s.axis), S.map((s, i) => s.axis.clone().addScaledVector(q === 'fn' ? s.nb : s.et, f[sAt(k, i, q)] * LOAD)));
    }
    // tip: distance to the tower and deflection from the unloaded shape
    const T = sectionFrame(f, b, NS - 1, Y.amp).axis, free = sectionFrame(f, b, NS - 1, 0).axis;
    this.pts.tipOop = [free, T]; this.setLine('tipOop', ro && Y.rootLoads);
    const w = V(-T.x, 0, -T.z), dist = w.length();
    this.pts.clear = [T, T.clone().addScaledVector(w.normalize(), Math.max(0, dist - towerRadius(T.y)))];
    this.setLine('clear', ro && Y.amp === 1 && T.y < M170.towerHeight && Math.abs(f[bAt(b, 'azimuth')] - 180) < 24);
    // pitch arc near the root of the selected blade
    const R = sectionFrame(f, b, 8), pt = f[bAt(b, 'pitch')] * DEG;
    this.pts.pitch = Array.from({ length: 21 }, (_, k) => { const a = pt * k / 20; return R.axis.clone().addScaledVector(R.et, 7 * Math.cos(a)).addScaledVector(R.nb, -7 * Math.sin(a)); });
    this.pts.pitch.unshift(R.axis);
    this.setLine('pitch', ro && Y.rootLoads);
    this.insideLoads(ses, inside && Y.machineLoads && !apart ? inside : null);
    // section
    const G = this.lab.group;
    G.visible = sec;
    if (sec) {
      this.lab.setSection(SECS[this.i], `L${this.i}`);
      const F = sectionFrame(f, b, this.i);
      G.matrix.makeBasis(F.c.clone().multiplyScalar(F.chord), F.n.clone().multiplyScalar(F.chord), F.w.clone().multiplyScalar(F.chord)).setPosition(F.origin);
      this.lab.update(sectionState(f, b, this.i), dtFlow, { flow: Y.flow, triangle: Y.triangle, forces: Y.forces });
      this.sectionParts();
    }
    this.scene.updateMatrixWorld();
  }
  private insideLoads(ses: Session, on: Interior | null) {
    const f = ses.frame, M = this.machine, m = mechanics(f), nac = on === 'nacelle', X = V(1, 0, 0).transformDirection(M.line.matrixWorld), U = V(0, 1, 0).transformDirection(M.line.matrixWorld);
    const world = (v: readonly number[]) => X.clone().multiplyScalar(v[0]).addScaledVector(U, v[1]).addScaledVector(side, v[2]).multiplyScalar(MACH);
    const put = (k: string, tip: THREE.Vector3, v: THREE.Vector3, show: boolean) => { this.pts[k] = [tip.clone().sub(v), tip]; this.A[k].set(this.pts[k][0], v); this.show(this.A[k], show); };
    put('hubForce', M.shaft(0), world(m.F), nac);
    put('brg1', M.shaft(LAYOUT.bearing1X), world(m.front), nac); put('brg2', M.shaft(LAYOUT.bearing2X), world(m.rear), nac);
    const s = LAYOUT.torqueArmSpan / 2, F = U.clone().multiplyScalar(m.arm * MACH);
    put('arm1', M.shaft(LAYOUT.armX, 0, s), F.clone().negate(), nac); put('arm2', M.shaft(LAYOUT.armX, 0, -s), F, nac);
    this.arc('yawTop', V(M.nac.position.x, M170.towerHeight + 0.2, M.nac.position.z), V(0, 1, 0), V(1, 0, 0), 2.7, m.yawTop, nac);
    const [p, e] = M.rod(this.b, f), d = e.clone().sub(p).normalize().multiplyScalar(cylinderForce(f, this.b) * CYL);
    this.pts.cyl = [e, e.clone().add(d)]; this.A.cyl.set(e, d); this.show(this.A.cyl, on === 'hub');
  }
  private bodyDone: THREE.Object3D | null = null;
  /** the section body is rebuilt for each radius: register its new pieces */
  private sectionParts() {
    const L = this.lab;
    if (this.bodyDone === L.solid) return;
    this.bodyDone = L.solid;
    this.drawn = this.drawn.filter((d) => !['profile', 'pressure', 'boundary'].includes(d.q) && !(d.q === 'chordLine' && d.obj !== L.arcs.chord));
    this.drawn.push({ q: 'chordLine', obj: L.chordLine }, { q: 'profile', obj: L.solid, solid: true }, { q: 'profile', obj: L.outline }, { q: 'pressure', obj: L.pressure, solid: true }, { q: 'boundary', obj: L.bl, solid: true });
  }
  private show(o: THREE.Object3D, on: boolean) { if (!on) o.visible = false; }
  private setLine(k: string, on: boolean) { this.L[k].visible = on; if (on) this.L[k].geometry.setFromPoints(this.pts[k]); }
  /** moment arc around `axis`, starting at direction `from`; right-hand rule */
  private arc(q: QID, c: THREE.Vector3, axis: THREE.Vector3, from: THREE.Vector3, r: number, value: number, on: boolean) {
    const e2 = V().crossVectors(axis, from).normalize(), sw = clamp(value / arcFull(q, this.layers.sameScale), -1, 1) * FULL, m = this.M[q];
    m.position.copy(c);
    m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(from, e2, axis));
    m.set(r, sw);
    if (!on) m.visible = false;
    this.pts[q] = Array.from({ length: 25 }, (_, k) => c.clone().addScaledVector(from, r * Math.cos(sw * k / 24)).addScaledVector(e2, r * Math.sin(sw * k / 24)));
  }
  private moveAir(ses: Session, real: number, at: (y: number, z: number) => number) {
    const P = this.airP, pos = this.air.geometry.getAttribute('position') as THREE.BufferAttribute, col = this.air.geometry.getAttribute('color') as THREE.BufferAttribute, c = new THREE.Color(), p = ses.p, d = p.dir * DEG;
    const dt = ses.playing || ses.settle > 0 ? real * Math.max(0.3, ses.rate) : 0;
    for (let k = 0; k < this.airN; k++) {
      const o = 3 * k, u = at(P[o + 1], P[o + 2]);
      P[o] += u * Math.cos(d) * dt; P[o + 2] += u * Math.sin(d) * dt;
      if (P[o] > 85 || Math.abs(P[o + 2]) > 130) { P[o] = WX - Math.random() * 10; P[o + 1] = 25 + Math.random() * 180; P[o + 2] = (Math.random() - 0.5) * 190; }
      pos.setXYZ(2 * k, P[o], P[o + 1], P[o + 2]); pos.setXYZ(2 * k + 1, P[o] - u * 0.45 * Math.cos(d), P[o + 1], P[o + 2] - u * 0.45 * Math.sin(d));
      ramp(clamp((u - 4) / 18, 0, 0.75), c);
      col.setXYZ(2 * k, c.r, c.g, c.b); col.setXYZ(2 * k + 1, c.r * 0.15, c.g * 0.15, c.b * 0.15);
    }
    pos.needsUpdate = col.needsUpdate = true;
  }

  /** numbers written next to the wind drawings: [identifier, position, colour, text] */
  notes(ses: Session): { id: string; pos: THREE.Vector3; color: string; text: string }[] {
    const out: { id: string; pos: THREE.Vector3; color: string; text: string }[] = [], Y = this.layers, p = ses.p, f = ses.frame;
    if (this.place !== 'rotor') return out;
    const at = (y: number, z: number, pos: THREE.Vector3, color: string, name: string) => out.push({ id: `windPt|${y}|${z}`, pos, color, text: `<b>${name}</b><em>${windPoint(p, y, z).u.toFixed(1)} m/s</em>` });
    if (Y.profiles) {
      for (const [j, name] of [[0, '25 m'], [4, '113 m'], [8, '200 m']] as const) at(25 + 175 * j / 8, 0, this.pts[`shear${j}`][1], '#35dfff', name);
      for (const [j, name] of [[0, 'Left'], [8, 'Right']] as const) at(HUBH, RROT * (j / 4 - 1), this.pts[`shearH${j}`][1], '#c9a2ff', name);
    }
    if (Y.map) at(this.probe.y, this.probe.z, V(MAP_X, this.probe.y, this.probe.z), '#ffffff', 'Probe');
    if (Y.seen) for (const i of NUMBERED) out.push({ id: `U|${this.b}|${i}`, pos: this.pts[`seen${this.b}_${i}`][0], color: '#8fe9ff', text: `<b>${rOf[i].toFixed(0)} m</b><em>${f[sAt(this.b, i, 'U')].toFixed(1)} m/s</em>` });
    return out;
  }
  /** plane where the probe moves */
  static readonly PROBE_X = MAP_X;

  /** points where the hand can grab, with the world direction of +1 unit of the quantity */
  handles(ses: Session): Handle[] {
    const f = ses.frame, p = ses.p;
    const back = (x: number, y: number, z = 0): Handle => ({ q: 'heading', key: 'yaw', pos: V(x, y, z).add(this.nac.position), dir: V(-z * DEG, 0, x * DEG) }); // seen from the ground, which stays still
    if (this.place === 'rotor') {
      const d = p.dir * DEG, tip = this.pts.wind[1], out: Handle[] = [];
      if (this.layers.wind) {
        out.push({ q: 'wind', key: 'wind', pos: tip, dir: V(Math.cos(d), 0, Math.sin(d)).multiplyScalar(WS) });
        out.push({ q: 'dir', key: 'dir', pos: tip.clone().lerp(this.pts.wind[0], 0.35), dir: V(-Math.sin(d), 0, Math.cos(d)).multiplyScalar(p.wind * WS * 0.65 * DEG) });
      }
      if (this.layers.profiles) {
        const top = this.pts.shear[32], y = 200, right = this.pts.shearH[32];
        out.push({ q: 'shear', key: 'shear', pos: top, dir: V(p.wind * Math.pow(y / HUBH, p.shear) * Math.log(y / HUBH) * WS, 0, 0) });
        out.push({ q: 'shearH', key: 'shearH', pos: right, dir: V(p.wind * 0.5 * WS, 0, 0) });
      }
      out.push(back(12.5, HUBH + 2));
      if (this.layers.map) out.push({ q: 'windPt', key: 'probe', pos: V(MAP_X, this.probe.y, this.probe.z), dir: V(0, 1, 0) });
      const a = f[rAt('rpm')] / 12 * FULL;
      out.push({ q: 'rpm', key: 'rpm', pos: this.ringPoint(a), dir: up.clone().multiplyScalar(-Math.sin(a)).addScaledVector(side, Math.cos(a)).multiplyScalar(17 * FULL / 12) });
      if (this.layers.rootLoads) {
        const e = this.pts.pitch[this.pts.pitch.length - 1], F = sectionFrame(f, this.b, 8), t = f[bAt(this.b, 'pitch')] * DEG;
        out.push({ q: 'pitch', key: 'pitch', pos: e, dir: F.et.clone().multiplyScalar(-Math.sin(t)).addScaledVector(F.nb, -Math.cos(t)).multiplyScalar(7 * DEG) });
      }
      return out;
    }
    if (this.place === 'nacelle') return this.layers.apart > 0.02 ? [] : [back(2.6, HUBH - 3.4, 2.6 * this.machine.open)];
    if (this.place === 'hub') return this.layers.apart > 0.02 ? [] : [0, 1, 2].map((b) => { // +1 degree moves the rod eye along its circle
      const g = Float32Array.from(f); g[bAt(b, 'pitch')] += 1;
      const pos = this.machine.rod(b, f)[1];
      return { q: 'mPitchCyl', key: `cyl${b}` as Handle['key'], pos, dir: this.machine.rod(b, g)[1].sub(pos), blade: b };
    });
    if (this.place !== 'section') return [];
    if (!this.layers.triangle) return [];
    const F = sectionFrame(f, this.b, this.i), L = this.lab, s = sectionState(f, this.b, this.i), be = s.beta * DEG;
    const w = (x: number, y: number) => F.c.clone().multiplyScalar(x * F.chord).addScaledVector(F.n, y * F.chord);
    // the triangle closes on the leading edge, so the end that moves is the tail
    const tail = (a: Arrow) => this.labPts(a, '')[0], sway = s.U / Math.max(1, p.wind);
    const chordEnd = this.labPts(L.arcs.chord, '');
    return [
      { q: 'U', key: 'wind', pos: tail(L.vel.wind), dir: w(Math.sin(be), Math.cos(be)).multiplyScalar(-VEL_SCALE * sway) },
      { q: 'omr', key: 'rpm', pos: tail(L.vel.rot), dir: w(Math.cos(be), -Math.sin(be)).multiplyScalar(-VEL_SCALE * rOf[this.i] * Math.PI / 30) },
      { q: 'chordLine', key: 'pitch', pos: chordEnd[chordEnd.length - 1] ?? F.origin, dir: w(0, -0.75 * DEG) },
    ];
  }
}
export interface Handle { q: QID; key: 'wind' | 'dir' | 'shear' | 'shearH' | 'rpm' | 'pitch' | 'yaw' | 'probe' | 'cyl0' | 'cyl1' | 'cyl2'; blade?: number; pos: THREE.Vector3; dir: THREE.Vector3 }
