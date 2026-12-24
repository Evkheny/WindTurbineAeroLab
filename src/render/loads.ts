/** Span-wise aerodynamic load arrows, bending-moment diagrams and root moment arrows. */
import * as THREE from 'three';
import { CFG, DEG, R, RHUB, makeSections } from '../physics/turbine.ts';
import { shape } from '../physics/structure.ts';
import { SI, BI, secIdx, bladeIdx, type SimData } from '../physics/sim.ts';
import { axisPoint } from './turbine.ts';
import { ArcArrow, V } from './util.ts';

const NA = 20;
export const LOAD_SCALE = 1 / 500; // metres per N/m
export const MOMENT_SCALE = 1 / 9e5; // metres per N·m

function instanced(color: number) {
  const shaft = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.16, 0.16, 1, 6).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color, toneMapped: false }), 3 * NA);
  const head = new THREE.InstancedMesh(new THREE.ConeGeometry(0.55, 1.6, 8).translate(0, 0.8, 0), new THREE.MeshBasicMaterial({ color, toneMapped: false }), 3 * NA);
  shaft.frustumCulled = head.frustumCulled = false;
  return { shaft, head };
}

export class Loads {
  group = new THREE.Group();
  arrows = new THREE.Group();
  diagrams = new THREE.Group();
  moments = new THREE.Group();
  private fn = instanced(0x35dfff);
  private ft = instanced(0x52e07a);
  private ribbons: Record<'flap' | 'edge' | 'tors', THREE.Mesh[]> = { flap: [], edge: [], tors: [] };
  private arcs: ArcArrow[][] = [];
  private secs = makeSections();
  anchors: Record<string, THREE.Vector3> = {};

  constructor() {
    this.arrows.add(this.fn.shaft, this.fn.head, this.ft.shaft, this.ft.head);
    for (const [k, c] of [['flap', 0x2f9bff], ['edge', 0x2ee6a0], ['tors', 0xff5fd2]] as const)
      for (let b = 0; b < 3; b++) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(41 * 6), 3));
        const idx: number[] = [];
        for (let i = 0; i < 40; i++) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
        g.setIndex(idx);
        const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.34, side: THREE.DoubleSide, depthWrite: false, toneMapped: false }));
        m.frustumCulled = false;
        const edge = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 41 }, () => V())), new THREE.LineBasicMaterial({ color: c, toneMapped: false }));
        edge.frustumCulled = false;
        m.userData.edge = edge;
        this.ribbons[k].push(m);
        this.diagrams.add(m, edge);
      }
    for (let b = 0; b < 3; b++) {
      this.arcs.push([new ArcArrow(0x2f9bff, 0.28), new ArcArrow(0x2ee6a0, 0.28), new ArcArrow(0xff5fd2, 0.28)]);
      this.moments.add(...this.arcs[b]);
    }
    this.group.add(this.arrows, this.diagrams, this.moments);
  }

  update(d: SimData, frame: number, time: number, amp: number, focusBlade: number | null) {
    const om = d.params.rpm * Math.PI / 30;
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = V(), S = V(), up = V(0, 1, 0);
    const modes = CFG.structure.modes;
    for (let b = 0; b < 3; b++) {
      const psi = om * time + b * 2 * Math.PI / 3;
      const pitch = d.blade[bladeIdx(frame, b, BI.pitch)] || 0;
      const q = [0, 1, 2, 3].map((m) => (d.blade[bladeIdx(frame, b, BI.q0) + m] || 0) * amp);
      const at = (r: number) => {
        const x = (r - RHUB) / (R - RHUB);
        const flap = q[0] * shape(modes[0].poly, x) + q[1] * shape(modes[1].poly, x);
        const edge = q[2] * shape(modes[2].poly, x) + q[3] * shape(modes[3].poly, x);
        return axisPoint(psi, r, pitch, flap, edge, CFG.prebendTip * x * x);
      };
      const et = V(0, -Math.sin(psi), Math.cos(psi)), ex = V(1, 0, 0);
      const show = focusBlade === null || focusBlade === b;
      const val = (i: number, ch: keyof typeof SI) => {
        const di = Math.min(d.ns - 1, Math.round(i / (this.secs.length - 1) * (d.ns - 1)));
        const v = d.sec[secIdx(d, frame, b, di, SI[ch])];
        return Number.isFinite(v) ? v : 0;
      };
      for (let j = 0; j < NA; j++) {
        const i = Math.round((j + 0.5) / NA * (this.secs.length - 1));
        const p = at(this.secs[i].r), k = b * NA + j;
        for (const [set, dir, v] of [[this.fn, ex, val(i, 'fn')], [this.ft, et, val(i, 'ft')]] as const) {
          const len = show ? Math.abs(v) * LOAD_SCALE : 0;
          const dd = dir.clone().multiplyScalar(Math.sign(v) || 1);
          Q.setFromUnitVectors(up, dd);
          const hl = Math.min(1.6, len * 0.5);
          M.compose(p, Q, S.set(1, Math.max(0, len - hl), 1));
          set.shaft.setMatrixAt(k, M);
          P.copy(p).addScaledVector(dd, len - hl);
          M.compose(P, Q, len > 0.05 ? S.set(1, hl / 1.6, 1) : S.set(0, 0, 0));
          set.head.setMatrixAt(k, M);
        }
      }
      // internal moment diagrams from outboard integration of the aerodynamic loads
      const n = this.secs.length, cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG);
      const flap = new Float64Array(n + 1), edge = new Float64Array(n + 1), tors = new Float64Array(n + 1);
      let Ff = 0, Fe = 0, Mf = 0, Me = 0, Mt = 0;
      for (let i = n - 1; i >= 0; i--) {
        const s = this.secs[i], f = val(i, 'fn') * cp + val(i, 'ft') * sp, e = val(i, 'ft') * cp - val(i, 'fn') * sp;
        Mf += Ff * s.dr + f * s.dr * s.dr / 2; Me += Fe * s.dr + e * s.dr * s.dr / 2;
        Ff += f * s.dr; Fe += e * s.dr; Mt += val(i, 'm') * s.dr;
        flap[i] = Mf; edge[i] = Me; tors[i] = Mt;
      }
      for (const [k, arr, dir, sc] of [['flap', flap, ex, MOMENT_SCALE], ['edge', edge, et, MOMENT_SCALE * 0.4], ['tors', tors, ex, MOMENT_SCALE * 0.06]] as const) {
        const mesh = this.ribbons[k][b], edgeLine = mesh.userData.edge as THREE.Line;
        const pa = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        const la = edgeLine.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i <= 40; i++) {
          const j = Math.round(i / 40 * n);
          const r = RHUB + (R - RHUB) * i / 40;
          const p = at(r);
          const sign = k === 'flap' ? -1 : k === 'tors' ? 1 : 1;
          const o = p.clone().addScaledVector(dir, sign * arr[j] * sc);
          pa.setXYZ(2 * i, p.x, p.y, p.z);
          pa.setXYZ(2 * i + 1, o.x, o.y, o.z);
          la.setXYZ(i, o.x, o.y, o.z);
        }
        pa.needsUpdate = la.needsUpdate = true;
        mesh.visible = edgeLine.visible = show;
        if (focusBlade === b) this.anchors[k] = at(RHUB + 0.22 * (R - RHUB)).addScaledVector(dir, (k === 'flap' ? -1 : 1) * arr[Math.round(n * 0.22)] * sc);
      }
      const er = V(0, Math.cos(psi), Math.sin(psi));
      const root = V(0, CFG.hubHeight, 0).addScaledVector(er, RHUB + 3);
      const vals = [d.blade[bladeIdx(frame, b, BI.aeroFlap)], d.blade[bladeIdx(frame, b, BI.aeroEdge)], d.blade[bladeIdx(frame, b, BI.aeroTors)] * 25];
      const axes = [et, ex, er];
      for (let m = 0; m < 3; m++) {
        const a = this.arcs[b][m];
        a.position.copy(root).addScaledVector(er, m * 2.2);
        a.quaternion.setFromUnitVectors(V(0, 0, 1), axes[m]);
        a.set(4.2, show && Number.isFinite(vals[m]) ? Math.max(-5.2, Math.min(5.2, vals[m] / 4.5e6)) : 0);
      }
      if (focusBlade === b) this.anchors.root = root.clone();
    }
    for (const s of [this.fn, this.ft]) s.shaft.instanceMatrix.needsUpdate = s.head.instanceMatrix.needsUpdate = true;
  }
}
