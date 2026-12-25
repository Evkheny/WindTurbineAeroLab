import * as THREE from 'three';
import { CFG, DEG, R, RHUB, X, makeSection, interp, type Section } from '../physics/turbine.ts';
import { shape } from '../physics/structure.ts';
import { BI, SI, secIdx, bladeIdx, type SimData } from '../physics/sim.ts';
import { V, ramp, clamp } from './util.ts';

export type ColorMode = 'none' | 'alpha' | 'sep' | 'cl';
const WHITE = new THREE.Color(0.86, 0.87, 0.88);

export function bladeMaterial() {
  return new THREE.MeshPhysicalMaterial({
    color: 0xffffff, vertexColors: true, roughness: 0.38, metalness: 0.02, clearcoat: 0.45, clearcoatRoughness: 0.32,
    side: THREE.DoubleSide,
  });
}

/** radial ring data of the blade surface, shared by all blades */
function ringSections(nr: number): Section[] {
  const out: Section[] = [];
  for (let k = 0; k < nr; k++) {
    const s = k / (nr - 1);
    const w = 0.5 * s + 0.25 * (1 - Math.cos(Math.PI * s)); // denser at root and tip
    out.push(makeSection(RHUB + (R - RHUB) * w, 1));
  }
  return out;
}

export class Blade {
  mesh: THREE.Mesh;
  rings: Section[];
  private nc: number;
  private pts: number[][] = [];
  private pos: THREE.BufferAttribute;
  private col: THREE.BufferAttribute;
  /** tip pod for receptors */
  receptors: THREE.Mesh[] = [];

  constructor(nr: number, stride: number, material: THREE.Material, rings?: Section[]) {
    this.rings = rings ?? ringSections(nr);
    const idx: number[] = [];
    for (let i = 0; i < X.length - 1; i += stride) idx.push(i);
    idx.push(X.length - 1);
    for (const s of this.rings) {
      const p: number[] = [];
      for (let k = idx.length - 1; k >= 0; k--) p.push(X[idx[k]], s.yl[idx[k]]);
      for (let k = 1; k < idx.length; k++) p.push(X[idx[k]], s.yu[idx[k]]);
      this.pts.push(p);
    }
    this.nc = this.pts[0].length / 2;
    const n = this.rings.length, nc = this.nc;
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(n * nc * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.col = new THREE.BufferAttribute(new Float32Array(n * nc * 3).fill(0.87), 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.pos);
    g.setAttribute('color', this.col);
    const tri: number[] = [];
    for (let k = 0; k < n - 1; k++)
      for (let j = 0; j < nc - 1; j++) {
        const a = k * nc + j, b = a + 1, c = a + nc, d = c + 1;
        tri.push(a, c, b, b, c, d);
      }
    g.setIndex(tri);
    this.mesh = new THREE.Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = false;
  }

  /**
   * psi: azimuth [rad] (0 = up, clockwise seen from upwind). pitch [deg]. q: modal amplitudes
   * [flap1, flap2, edge1, edge2, torsion1] already multiplied by the visual amplification.
   */
  update(psi: number, pitch: number, q: number[] | null) {
    const modes = CFG.structure.modes;
    const er = [Math.cos(psi), Math.sin(psi)], et = [-Math.sin(psi), Math.cos(psi)]; // (y,z)
    const arr = this.pos.array as Float32Array;
    let o = 0;
    for (let k = 0; k < this.rings.length; k++) {
      const s = this.rings[k], xb = (s.r - RHUB) / (R - RHUB);
      let flap = 0, edge = 0, tors = 0;
      if (q) {
        flap = q[0] * shape(modes[0].poly, xb) + q[1] * shape(modes[1].poly, xb);
        edge = q[2] * shape(modes[2].poly, xb) + q[3] * shape(modes[3].poly, xb);
        tors = q[4] * shape(null, xb);
      }
      const pr = pitch * DEG, cp = Math.cos(pr), sp = Math.sin(pr);
      const beta = (s.twist + pitch) * DEG + tors, cb = Math.cos(beta), sb = Math.sin(beta);
      const f = flap - s.prebend; // along n_p = (x cos p, e_t sin p)
      const tang = f * sp + edge * cp + s.sweep;
      const ax = f * cp - edge * sp;
      const p = this.pts[k];
      for (let j = 0; j < this.nc; j++) {
        const xc = (p[2 * j] - s.xpa) * s.chord, yn = p[2 * j + 1] * s.chord;
        const x = ax + xc * sb + yn * cb;          // c = (sin b x, -cos b e_t), n = (cos b x, sin b e_t)
        const t = tang - xc * cb + yn * sb;
        arr[o++] = x;
        arr[o++] = s.r * er[0] + t * et[0];
        arr[o++] = s.r * er[1] + t * et[1];
      }
    }
    this.pos.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }

  /** value per aerodynamic section mapped along the span */
  paint(data: SimData | null, frame: number, b: number, mode: ColorMode, mix: number) {
    const arr = this.col.array as Float32Array;
    const c = new THREE.Color(), base = new THREE.Color();
    let o = 0;
    for (let k = 0; k < this.rings.length; k++) {
      const s = this.rings[k];
      base.copy(WHITE);
      if (s.mu > 0.93 && s.mu < 0.965) base.setRGB(0.55, 0.09, 0.08); // aviation marking
      if (data && mode !== 'none' && mix > 0) {
        const i = clamp((s.r - data.r[0]) / (data.r[data.ns - 1] - data.r[0])) * (data.ns - 1);
        const i0 = Math.floor(i), i1 = Math.min(data.ns - 1, i0 + 1), w = i - i0;
        const at = (ch: keyof typeof SI) => data.sec[secIdx(data, frame, b, i0, SI[ch])] * (1 - w) + data.sec[secIdx(data, frame, b, i1, SI[ch])] * w;
        let v = mode === 'alpha' ? (at('alpha') + 2) / 20 : mode === 'cl' ? at('cl') / 2 : 1 - at('f');
        if (s.mu < 0.17) v = 0;
        if (Number.isFinite(v)) { ramp(v, c); base.lerp(c, mix); } else base.lerp(c.setRGB(0.25, 0.25, 0.28), mix);
      }
      for (let j = 0; j < this.nc; j++) { arr[o++] = base.r; arr[o++] = base.g; arr[o++] = base.b; }
    }
    this.col.needsUpdate = true;
  }
}

/** loft of superellipse cross-sections along x */
export function loft(st: { x: number; w: number; h: number; y: number }[], n = 48, e = 4): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  for (const s of st)
    for (let j = 0; j < n; j++) {
      const a = j / n * 2 * Math.PI, c = Math.cos(a), sn = Math.sin(a);
      pos.push(s.x, s.y + s.h / 2 * Math.sign(sn) * Math.abs(sn) ** (2 / e), s.w / 2 * Math.sign(c) * Math.abs(c) ** (2 / e));
    }
  for (let k = 0; k < st.length - 1; k++)
    for (let j = 0; j < n; j++) {
      const a = k * n + j, b = k * n + (j + 1) % n, c = a + n, d = b + n;
      idx.push(a, b, c, b, d, c);
    }
  for (const [k, flip] of [[0, true], [st.length - 1, false]] as const) {
    const s = st[k], c = pos.length / 3;
    pos.push(s.x, s.y, 0);
    for (let j = 0; j < n; j++) {
      const a = k * n + j, b = k * n + (j + 1) % n;
      idx.push(c, ...(flip ? [b, a] : [a, b]));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();
  // keep smooth shading on the shell
  g.computeVertexNormals();
  return g;
}

export function towerRadius(y: number) {
  return interp(y, [0, CFG.towerHeight], [CFG.towerBaseDiameter / 2, CFG.towerTopDiameter / 2]);
}

export class Turbine {
  group = new THREE.Group();
  rotor = new THREE.Group();
  hubParts = new THREE.Group();
  body = new THREE.Group();
  blades: Blade[] = [];
  ghosts: Blade[] = [];
  bladeMats: THREE.MeshPhysicalMaterial[] = [];
  paintMat: THREE.MeshStandardMaterial;

  constructor(detail: 'high' | 'low', shared?: Section[]) {
    const high = detail === 'high';
    const white = new THREE.MeshStandardMaterial({ color: 0xdfe3e6, roughness: 0.48, metalness: 0.08 });
    const metal = new THREE.MeshStandardMaterial({ color: 0x8b939a, roughness: 0.35, metalness: 0.75 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x23282d, roughness: 0.6, metalness: 0.3 });
    const concrete = new THREE.MeshStandardMaterial({ color: 0x9a978f, roughness: 0.92 });
    this.paintMat = white;
    const add = (parent: THREE.Object3D, g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
      const mesh = new THREE.Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };
    const tx = CFG.overhang, H = CFG.towerHeight, seg = high ? 64 : 16;
    // tower: tapered shell with section flanges, ends exactly at towerHeight
    const prof: THREE.Vector2[] = [];
    for (let k = 0; k <= 30; k++) prof.push(new THREE.Vector2(towerRadius(H * k / 30), H * k / 30));
    add(this.body, new THREE.LatheGeometry(prof, seg), white, tx);
    for (const y of [0.3, H * 0.25, H * 0.5, H * 0.75, H - 0.3])
      add(this.body, new THREE.CylinderGeometry(towerRadius(y) + 0.09, towerRadius(y) + 0.09, y < 1 || y > H - 1 ? 0.6 : 0.28, seg), white, tx, y);
    add(this.body, new THREE.CylinderGeometry(7.5, 8.2, 1.2, seg), concrete, tx, 0.4);
    if (high) {
      // maintenance door facing upwind, with frame, step and ladder rail
      const rd = towerRadius(2.5);
      add(this.body, new THREE.BoxGeometry(0.18, 2.9, 1.45), metal, tx - rd + 0.02, 2.7);
      add(this.body, new THREE.BoxGeometry(0.2, 2.6, 1.15), dark, tx - rd - 0.04, 2.65);
      add(this.body, new THREE.BoxGeometry(1.3, 0.18, 1.8), metal, tx - rd - 0.6, 1.15);
      for (let s = 0; s < 5; s++) add(this.body, new THREE.BoxGeometry(0.28, 0.08, 1.2), metal, tx - rd - 1.35 - s * 0.28, 1.0 - s * 0.2);
    }
    // yaw bearing and nacelle: bottom at tower top, shaft axis at hub height (115 m)
    add(this.body, new THREE.CylinderGeometry(2.45, 2.45, 0.45, seg), dark, tx, H + 0.22);
    const hh = CFG.hubHeight;
    add(this.body, loft([
      { x: 2.75, w: 4.6, h: 5.0, y: hh }, { x: 3.3, w: 6.1, h: 6.6, y: hh }, { x: 5.0, w: 6.9, h: 7.3, y: hh + 0.05 },
      { x: 10.5, w: 7.1, h: 7.5, y: hh + 0.1 }, { x: 15.0, w: 6.5, h: 6.8, y: hh + 0.35 }, { x: 16.4, w: 5.0, h: 5.2, y: hh + 0.55 },
    ], high ? 56 : 20, 4.5), white);
    if (high) {
      // cooler, anemometry mast, aviation light, roof hatch
      add(this.body, new THREE.BoxGeometry(0.5, 2.0, 5.6), dark, 14.6, hh + 4.6);
      for (const z of [-2.4, 2.4]) add(this.body, new THREE.BoxGeometry(0.3, 1.0, 0.2), metal, 14.6, hh + 3.5, z);
      add(this.body, new THREE.CylinderGeometry(0.07, 0.07, 2.6, 8), metal, 12.4, hh + 5.0, 1.6);
      add(this.body, new THREE.BoxGeometry(0.06, 0.06, 1.6), metal, 12.4, hh + 6.1, 1.6);
      add(this.body, new THREE.SphereGeometry(0.22, 12, 8), new THREE.MeshBasicMaterial({ color: 0xff3020 }), 8, hh + 3.95, -1.8);
      add(this.body, new THREE.BoxGeometry(2.2, 0.18, 1.8), metal, 8.6, hh + 3.86, 0.6);
      for (const z of [-3.58, 3.58]) add(this.body, new THREE.BoxGeometry(6.5, 0.1, 0.06), dark, 9.6, hh - 1.2, z);
    }
    // rotor: hub body, spinner, pitch bearings
    this.rotor.position.set(0, hh, 0);
    const spin: THREE.Vector2[] = [];
    for (let k = 0; k <= 24; k++) {
      const s = k / 24; // nose (x=-4.3) to back
      spin.push(new THREE.Vector2(2.55 * Math.sqrt(Math.max(0, 1 - Math.pow(1 - s, 2.2))), -4.3 + 4.6 * s));
    }
    spin.push(new THREE.Vector2(2.5, 2.3), new THREE.Vector2(2.2, 2.7));
    add(this.hubParts, new THREE.LatheGeometry(spin, seg).rotateZ(-Math.PI / 2), white);
    add(this.hubParts, new THREE.CylinderGeometry(2.1, 2.1, 0.35, seg).rotateZ(Math.PI / 2), dark, 2.72);
    for (let b = 0; b < 3; b++) {
      const arm = new THREE.Group();
      arm.rotation.x = b * 2 * Math.PI / 3;
      add(arm, new THREE.CylinderGeometry(2.06, 2.18, 1.5, seg), white, 0, RHUB - 0.75);
      add(arm, new THREE.TorusGeometry(2.04, 0.1, 10, seg).rotateX(Math.PI / 2), metal, 0, RHUB - 0.02);
      if (high) for (let k = 0; k < 36; k++) {
        const a = k / 36 * Math.PI * 2;
        add(arm, new THREE.SphereGeometry(0.055, 6, 4), dark, Math.cos(a) * 2.13, RHUB - 0.1, Math.sin(a) * 2.13);
      }
      this.hubParts.add(arm);
    }
    this.rotor.add(this.hubParts);
    let rings = shared;
    for (let b = 0; b < 3; b++) {
      const mat = bladeMaterial();
      const blade = new Blade(high ? 110 : 26, high ? 2 : 8, mat, rings);
      rings = blade.rings;
      this.bladeMats.push(mat);
      this.blades.push(blade);
      this.rotor.add(blade.mesh);
      if (high) {
        const gm = new THREE.MeshBasicMaterial({ color: 0x6fd8ff, wireframe: true, transparent: true, opacity: 0.1, depthWrite: false });
        const ghost = new Blade(40, 8, gm);
        ghost.mesh.castShadow = false;
        ghost.mesh.visible = false;
        this.ghosts.push(ghost);
        this.rotor.add(ghost.mesh);
      }
      blade.update(b * 2 * Math.PI / 3, 0, null);
    }
    this.group.add(this.body, this.rotor);
  }

  /** hub spin only (blades are positioned by their azimuth) */
  setAzimuth(psi0: number) { this.hubParts.rotation.x = psi0; }

  /** drive the three blades from a simulation frame */
  apply(data: SimData, frame: number, time: number, amp: number, ghost: boolean) {
    const om = data.params.rpm * Math.PI / 30;
    this.setAzimuth(om * time);
    for (let b = 0; b < 3; b++) {
      const psi = om * time + b * 2 * Math.PI / 3;
      const o = bladeIdx(frame, b, BI.q0);
      const q = [0, 1, 2, 3, 4].map((m) => (data.blade[o + m] || 0) * amp);
      const pitch = data.blade[bladeIdx(frame, b, BI.pitch)] || 0;
      this.blades[b].update(psi, pitch, q);
      const g = this.ghosts[b];
      if (g) { g.mesh.visible = ghost; if (ghost) g.update(psi, pitch, null); }
    }
  }
}

/** world position of the pitch axis of section radius r, for blade azimuth psi */
export function axisPoint(psi: number, r: number, pitch: number, flap: number, edge: number, prebend: number, out = V()) {
  const cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG);
  const f = flap - prebend, tang = f * sp + edge * cp, ax = f * cp - edge * sp;
  return out.set(ax, CFG.hubHeight + r * Math.cos(psi) - tang * Math.sin(psi), r * Math.sin(psi) + tang * Math.cos(psi));
}
export const radialDir = (psi: number, out = V()) => out.set(0, Math.cos(psi), Math.sin(psi));
export const tangDir = (psi: number, out = V()) => out.set(0, -Math.sin(psi), Math.cos(psi));
