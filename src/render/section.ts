/** Airfoil laboratory: real section geometry, panel-method flow field with a reduced-order
 *  separation model on top (illustrative, not Navier-Stokes), velocity triangle and forces.
 *  Local frame in chord units: x = LE->TE, y = suction side, z = towards the viewer (root side). */
import * as THREE from 'three';
import { DEG, X, interp, type Section } from '../physics/turbine.ts';
import { contour, panelSolve, type PanelSolution } from '../physics/panel.ts';
import { V, Arrow, ArcArrow, ramp, clamp, lerp } from './util.ts';
import { rng } from '../physics/wind.ts';

export interface SectionState {
  alpha: number; beta: number; phi: number; twist: number; pitch: number; tors: number;
  U: number; Va: number; Vt: number; Vrel: number; omr: number;
  cl: number; cd: number; cm: number; f: number; cv: number; tau: number;
  fn: number; ft: number; m: number;
}

export const VEL_SCALE = 1 / 40; // chord units per m/s
export const FORCE_SCALE = 1 / 10000; // chord units per N/m
const NX = 181, NY = 121, X0 = -1.7, X1 = 2.8, Y0 = -1.4, Y1 = 1.6;

export interface FlowAnchor { key: string; p: THREE.Vector3 }

export class SectionLab {
  group = new THREE.Group();
  flow = new THREE.Group();
  tri = new THREE.Group();
  forces = new THREE.Group();
  anchors: Record<string, THREE.Vector3> = {};
  body = new THREE.Group();
  solid!: THREE.Mesh;
  chordLine!: THREE.Line;
  outline!: THREE.LineLoop;
  private sec!: Section;
  private sol!: PanelSolution;
  private grid: Float32Array<ArrayBufferLike> = new Float32Array(NX * NY * 6);
  private cache = new Map<string, { sol: PanelSolution; grid: Float32Array }>();
  pressure!: THREE.Mesh;
  bl!: THREE.Mesh;
  sepDot: THREE.Mesh;
  stagDot: THREE.Mesh;
  vel: Record<string, Arrow> = {};
  frc: Record<string, Arrow> = {};
  arcs: Record<string, THREE.Line> = {};
  moment = new ArcArrow(0xff6adf, 0.009);
  private N: number;
  private px: Float32Array;
  private py: Float32Array;
  private trail: Float32Array;
  private kind: Float32Array;
  lines: THREE.LineSegments;
  private rand = rng(99);
  private st: SectionState | null = null;
  private clock = 0;
  private K = 9;
  private sepSmooth = 1;

  constructor(particles = 2600) {
    this.N = particles;
    this.px = new Float32Array(particles);
    this.py = new Float32Array(particles);
    this.trail = new Float32Array(particles * this.K * 2);
    this.kind = new Float32Array(particles);
    const g = new THREE.BufferGeometry();
    const n = particles * (this.K - 1) * 2;
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.lines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 8;
    const dot = (c: number) => {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.018, 16, 10), new THREE.MeshBasicMaterial({ color: c, toneMapped: false, depthTest: false, transparent: true }));
      m.renderOrder = 15;
      return m;
    };
    this.sepDot = dot(0xff3b30);
    this.stagDot = dot(0xffffff);
    const mk = (map: Record<string, Arrow>, name: string, color: number, parent: THREE.Group, rad = 0.0075) => {
      map[name] = new Arrow(color, rad);
      parent.add(map[name]);
    };
    mk(this.vel, 'wind', 0x8fe9ff, this.tri);
    mk(this.vel, 'induced', 0xd06bff, this.tri);
    mk(this.vel, 'struct', 0xffffff, this.tri, 0.005);
    mk(this.vel, 'rot', 0x39e59b, this.tri);
    mk(this.vel, 'rel', 0xffc23d, this.tri, 0.011);
    mk(this.frc, 'lift', 0x33e1ff, this.forces, 0.01);
    mk(this.frc, 'drag', 0xff7a2f, this.forces, 0.01);
    mk(this.frc, 'res', 0xffffff, this.forces, 0.008);
    mk(this.frc, 'fn', 0x7d8cff, this.forces, 0.006);
    mk(this.frc, 'ft', 0x52e07a, this.forces, 0.006);
    this.forces.add(this.moment);
    const line = (color: number) => {
      const l = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color, transparent: true, depthTest: false, toneMapped: false }));
      l.renderOrder = 18;
      l.frustumCulled = false;
      return l;
    };
    for (const [k, c] of [['phi', 0xffc23d], ['beta', 0xb8c4d0], ['alpha', 0xff5a5f], ['chord', 0x8a99a8], ['plane', 0x39e59b]] as const) {
      this.arcs[k] = line(c);
      this.tri.add(this.arcs[k]);
    }
    this.flow.add(this.lines, this.sepDot, this.stagDot);
    this.group.add(this.body, this.flow, this.tri, this.forces);
    this.group.matrixAutoUpdate = false;
    this.group.visible = false;
  }

  setSection(sec: Section, key: string) {
    if (this.sec === sec) return;
    this.sec = sec;
    let c = this.cache.get(key);
    if (!c) {
      const sol = panelSolve(contour(X, sec.yu, sec.yl, 2));
      const grid = new Float32Array(NX * NY * 6), tmp = new Float64Array(6);
      for (let j = 0; j < NY; j++)
        for (let i = 0; i < NX; i++) {
          const x = X0 + (X1 - X0) * i / (NX - 1), y = Y0 + (Y1 - Y0) * j / (NY - 1);
          sol.field(x, y, tmp, 0);
          grid.set(tmp, (j * NX + i) * 6);
        }
      c = { sol, grid };
      this.cache.set(key, c);
    }
    this.sol = c.sol;
    this.grid = c.grid;
    this.buildBody();
    for (let i = 0; i < this.N; i++) this.spawn(i, true);
  }

  private buildBody() {
    for (const o of [...this.body.children]) {
      this.body.remove(o);
      (o as THREE.Mesh).geometry?.dispose();
    }
    const p = this.sol.p;
    const shape = new THREE.Shape();
    shape.moveTo(p.x[0], p.y[0]);
    for (let i = 1; i <= p.n; i++) shape.lineTo(p.x[i], p.y[i]);
    const ex = new THREE.ExtrudeGeometry(shape, { depth: 0.32, bevelEnabled: false });
    ex.translate(0, 0, -0.34);
    const solid = new THREE.Mesh(ex, new THREE.MeshPhysicalMaterial({ color: 0x1b2633, roughness: 0.35, metalness: 0.4, clearcoat: 0.6, transparent: true, opacity: 0.94 }));
    this.body.add(solid);
    const edge = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(Array.from({ length: p.n }, (_, i) => V(p.x[i], p.y[i], 0))),
      new THREE.LineBasicMaterial({ color: 0xdfe9f2, toneMapped: false }));
    this.body.add(edge);
    // chord line
    const ch = new THREE.Line(new THREE.BufferGeometry().setFromPoints([V(-0.35, 0, 0.005), V(1.3, 0, 0.005)]),
      new THREE.LineDashedMaterial({ color: 0x9fb3c8, dashSize: 0.035, gapSize: 0.025, transparent: true, opacity: 0.7 }));
    ch.computeLineDistances();
    this.body.add(ch);
    this.solid = solid; this.chordLine = ch; this.outline = edge;
    const ribbon = (n: number, opacity: number) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 6), 3));
      g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 6), 3));
      const idx: number[] = [];
      for (let i = 0; i < n - 1; i++) idx.push(2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 1, 2 * i + 3, 2 * i + 2);
      g.setIndex(idx);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity, depthWrite: false, toneMapped: false }));
      m.frustumCulled = false;
      m.renderOrder = 7;
      return m;
    };
    this.pressure = ribbon(p.n + 1, 0.82);
    this.bl = ribbon(40, 0.42);
    this.body.add(this.pressure, this.bl);
  }

  private upper(x: number) { return interp(x, X, this.sec.yu); }
  private lower(x: number) { return interp(x, X, this.sec.yl); }

  /** separated-region upper boundary (shear layer) */
  private shear(x: number, xs: number, a: number) {
    const y0 = this.upper(xs);
    const d = x - xs;
    return y0 + d * Math.tan(clamp(a * 0.62, -5, 22) * DEG) + 0.05 * Math.sqrt(Math.max(0, d)) * (1 - xs);
  }

  private velocity(x: number, y: number, ca: number, sa: number, g: number, out: number[]) {
    const fx = (x - X0) / (X1 - X0) * (NX - 1), fy = (y - Y0) / (Y1 - Y0) * (NY - 1);
    const i = Math.max(0, Math.min(NX - 2, fx | 0)), j = Math.max(0, Math.min(NY - 2, fy | 0));
    const u = clamp(fx - i), v = clamp(fy - j), G = this.grid;
    const k00 = (j * NX + i) * 6, k10 = k00 + 6, k01 = k00 + NX * 6, k11 = k01 + 6;
    const w00 = (1 - u) * (1 - v), w10 = u * (1 - v), w01 = (1 - u) * v, w11 = u * v;
    const at = (c: number) => G[k00 + c] * w00 + G[k10 + c] * w10 + G[k01 + c] * w01 + G[k11 + c] * w11;
    out[0] = ca * at(0) + sa * at(2) + g * at(4);
    out[1] = ca * at(1) + sa * at(3) + g * at(5);
    out[2] = 0; // separated fraction
    const st = this.st!, xs = this.sepSmooth, a = st.alpha;
    if (xs < 0.97 && x > xs && x < 2.6) {
      const top = this.shear(x, xs, a);
      const bot = x <= 1 ? this.upper(x) : this.upper(1) - 0.06 - (x - 1) * 0.02;
      if (top > bot + 0.004 && y > bot - 0.05 && y < top + 0.09) {
        const eta = clamp((y - bot) / (top - bot));
        const w = clamp((top + 0.09 - y) / 0.12) * clamp((x - xs) / 0.08) * (1 - clamp((x - 1.6) / 1.0)) * clamp((1 - xs) * 3);
        let ur = -0.34 + 1.05 * eta * eta + 0.12 * eta, vr = 0.0;
        // vortex street shed from the shear layer (Strouhal ~0.19 on the separated height)
        const spacing = 0.22 + 0.5 * (1 - xs);
        const phase = (this.clock * 0.55) % spacing;
        for (let k = 0; k < 7; k++) {
          const vx = xs + 0.1 + phase + k * spacing;
          if (vx > 2.6) break;
          const rc = 0.05 + 0.07 * (vx - xs);
          const vy = bot + 0.55 * (this.shear(vx, xs, a) - bot);
          const dx = x - vx, dy = y - vy, r2 = dx * dx + dy * dy + 1e-5;
          const gam = 0.055 * clamp((vx - xs) * 2.5) * (1 - clamp((vx - 1.3) / 1.3)) * (1 - xs) * 2;
          const q = gam * (1 - Math.exp(-r2 / (rc * rc))) / r2;
          ur += q * dy; vr -= q * dx; // clockwise
        }
        out[0] = lerp(out[0], ur, w);
        out[1] = lerp(out[1], vr + 0.25 * out[1], w);
        out[2] = w;
      }
    }
    if (st.tau >= 0 && st.cv > 0.02) { // travelling leading-edge (dynamic stall) vortex
      const vx = 0.06 + st.tau * 1.05, vy = this.upper(clamp(vx, 0, 1)) + 0.13 + 0.1 * st.tau;
      const dx = x - vx, dy = y - vy, r2 = dx * dx + dy * dy + 1e-5, rc = 0.07 + 0.1 * st.tau;
      const q = clamp(st.cv * 0.5, 0, 0.14) * (1 - Math.exp(-r2 / (rc * rc))) / r2;
      out[0] += q * dy; out[1] -= q * dx;
      out[2] = Math.max(out[2], Math.exp(-r2 / (rc * rc * 4)));
    }
    return out;
  }

  private spawn(i: number, anywhere: boolean) {
    const r = this.rand;
    const a = (this.st?.alpha ?? 6) * DEG;
    let x: number, y: number;
    if (anywhere) { x = X0 + r() * (X1 - X0); y = Y0 + r() * (Y1 - Y0); }
    else if (r() < 0.13 && this.sepSmooth < 0.9) { // keep the recirculation region seeded
      x = this.sepSmooth + r() * (1.15 - this.sepSmooth);
      const top = this.shear(x, this.sepSmooth, this.st!.alpha);
      y = this.upper(Math.min(1, x)) + r() * Math.max(0.02, top - this.upper(Math.min(1, x)));
    } else { // inlet line normal to the relative wind, denser near the section
      const s = r() < 0.6 ? (r() - 0.5) * 0.9 : (r() - 0.5) * 2.8;
      x = X0 + 0.02 + r() * 0.12 - Math.sin(a) * s;
      y = -Math.tan(a) * 1.55 + Math.cos(a) * s;
    }
    if (x > -0.05 && x < 1.05 && y < this.upper(clamp(x)) + 0.01 && y > this.lower(clamp(x)) - 0.01) { x = X0 + 0.05; }
    this.px[i] = x; this.py[i] = y;
    for (let k = 0; k < this.K; k++) { this.trail[(i * this.K + k) * 2] = x; this.trail[(i * this.K + k) * 2 + 1] = y; }
  }

  /** dt = visual advection time step (chord/relative speed units) */
  update(st: SectionState, dt: number, show: { flow: boolean; triangle: boolean; forces: boolean }) {
    this.st = st;
    this.clock += dt;
    const a = st.alpha * DEG, ca = Math.cos(a), sa = Math.sin(a);
    this.sepSmooth = clamp(st.f, 0.015, 1);
    const g = this.sol.gammaFor(st.cl);
    this.flow.visible = show.flow;
    this.tri.visible = show.triangle;
    this.forces.visible = show.forces;
    if (show.flow) this.advect(dt, ca, sa, g);
    this.paintSurface(ca, sa, g);
    this.drawTriangle(st);
    this.drawForces(st);
  }

  private advect(dt: number, ca: number, sa: number, g: number) {
    const v = [0, 0, 0];
    const pos = this.lines.geometry.getAttribute('position') as THREE.BufferAttribute;
    const col = this.lines.geometry.getAttribute('color') as THREE.BufferAttribute;
    const P = pos.array as Float32Array, C = col.array as Float32Array;
    const K = this.K, step = Math.min(0.05, dt);
    let o = 0;
    for (let i = 0; i < this.N; i++) {
      let x = this.px[i], y = this.py[i];
      if (step > 0) {
        this.velocity(x, y, ca, sa, g, v);
        this.velocity(x + v[0] * step * 0.5, y + v[1] * step * 0.5, ca, sa, g, v);
        const sp = Math.hypot(v[0], v[1]), cap = sp > 2.6 ? 2.6 / sp : 1;
        x += v[0] * cap * step; y += v[1] * cap * step;
        if (x > 0 && x < 1) { // particles cannot enter the solid section
          const yu = this.upper(x), yl = this.lower(x);
          if (y < yu + 0.004 && y > yl - 0.004) y = y > 0.5 * (yu + yl) ? yu + 0.006 : yl - 0.006;
        }
        this.px[i] = x; this.py[i] = y;
        const t = this.trail, base = i * K * 2;
        t.copyWithin(base + 2, base, base + (K - 1) * 2);
        t[base] = x; t[base + 1] = y;
        const sep = v[2], rev = v[0] < -0.02;
        this.kind[i] = sep > 0.35 ? (rev ? 3 : 2) : y > this.upper(clamp(x)) * 0.5 ? 0 : 1;
        if (x > X1 || x < X0 || y > Y1 || y < Y0 || this.rand() < 0.004) this.spawn(i, false);
      }
      const k = this.kind[i];
      const rgb = k === 3 ? [1.0, 0.22, 0.16] : k === 2 ? [1.0, 0.62, 0.15] : k === 0 ? [0.18, 0.82, 1.0] : [0.5, 0.56, 1.0];
      const bright = k >= 2 ? 0.8 : 0.5;
      for (let s = 0; s < K - 1; s++) {
        for (let e = 0; e < 2; e++) {
          const q = (i * K + s + e) * 2;
          P[o] = this.trail[q]; P[o + 1] = this.trail[q + 1]; P[o + 2] = 0.012;
          const fade = bright * (1 - (s + e) / K);
          C[o] = rgb[0] * fade; C[o + 1] = rgb[1] * fade; C[o + 2] = rgb[2] * fade;
          o += 3;
        }
      }
    }
    pos.needsUpdate = col.needsUpdate = true;
  }

  private paintSurface(ca: number, sa: number, g: number) {
    const p = this.sol.p, cp = this.sol.cp(ca, sa, g);
    const pp = this.pressure.geometry.getAttribute('position') as THREE.BufferAttribute;
    const pc = this.pressure.geometry.getAttribute('color') as THREE.BufferAttribute;
    const c = new THREE.Color();
    let stag = 0;
    // in separated flow the suction pressure flattens (illustrative correction of the inviscid Cp)
    const xs = this.sepSmooth;
    const cpAt = cp.map((v, i) => (this.sol.yc[i] > 0 && this.sol.xc[i] > xs ? lerp(v, Math.min(v, -0.6), 0.6) : v));
    for (let i = 0; i <= p.n; i++) {
      const k = Math.min(p.n - 1, i % p.n);
      const nx = -this.sol.ty[k], ny = this.sol.tx[k];
      const v = cpAt[k];
      if (cp[k] > cp[stag]) stag = k;
      const w = 0.012 + 0.055 * Math.min(1, Math.abs(v) / 4);
      pp.setXYZ(2 * i, p.x[i], p.y[i], 0.008);
      pp.setXYZ(2 * i + 1, p.x[i] + nx * w, p.y[i] + ny * w, 0.008);
      if (v > 0) c.setRGB(1, 0.35 + 0.45 * (1 - v), 0.2); else c.setRGB(0.1, 0.75 - 0.4 * clamp(-v / 4), 1);
      pc.setXYZ(2 * i, c.r, c.g, c.b);
      pc.setXYZ(2 * i + 1, c.r * 0.35, c.g * 0.35, c.b * 0.35);
    }
    pp.needsUpdate = pc.needsUpdate = true;
    this.stagDot.position.set(this.sol.xc[stag], this.sol.yc[stag], 0.02);
    // boundary layer band up to the separation point
    const bp = this.bl.geometry.getAttribute('position') as THREE.BufferAttribute;
    const bc = this.bl.geometry.getAttribute('color') as THREE.BufferAttribute;
    const end = Math.min(1, xs);
    for (let i = 0; i < 40; i++) {
      const x = i / 39 * end, y = this.upper(x);
      const th = 0.006 + 0.03 * Math.pow(x, 0.8) * (1 + Math.max(0, this.st!.alpha) / 12);
      bp.setXYZ(2 * i, x, y, 0.01);
      bp.setXYZ(2 * i + 1, x, y + th, 0.01);
      const adverse = clamp(x / Math.max(0.05, xs)) * (xs < 0.97 ? 1 : 0.4);
      ramp(0.35 + 0.45 * adverse * adverse, c);
      bc.setXYZ(2 * i, c.r, c.g, c.b);
      bc.setXYZ(2 * i + 1, c.r * 0.3, c.g * 0.3, c.b * 0.3);
    }
    bp.needsUpdate = bc.needsUpdate = true;
    this.sepDot.visible = xs < 0.95;
    this.sepDot.position.set(xs, this.upper(xs), 0.03);
    this.anchors.sep = this.sepDot.position.clone();
    this.anchors.stag = this.stagDot.position.clone();
    this.anchors.suction = V(0.3, this.upper(0.3) + 0.3, 0);
    this.anchors.pressure = V(0.55, this.lower(0.55) - 0.2, 0);
    this.anchors.recirc = V((1 + xs) / 2, this.upper((1 + xs) / 2) + 0.07, 0);
  }

  private drawTriangle(st: SectionState) {
    const b = st.beta * DEG;
    const ex = V(Math.sin(b), Math.cos(b)), mt = V(Math.cos(b), -Math.sin(b)); // axial, and -e_t
    const E = V(-0.12, 0, 0.05);
    const rel = V(Math.cos(st.alpha * DEG), Math.sin(st.alpha * DEG)).multiplyScalar(st.Vrel * VEL_SCALE);
    const S = E.clone().sub(rel);
    const U = st.U, ind = st.Va - U; // induced + structural (negative = reduces axial)
    const p1 = S.clone().addScaledVector(ex, U * VEL_SCALE);
    const p2 = p1.clone().addScaledVector(ex, ind * VEL_SCALE);
    const p3 = p2.clone().addScaledVector(mt, st.omr * VEL_SCALE);
    this.vel.wind.set(S, p1.clone().sub(S));
    // induced arrow drawn slightly offset so it does not hide the wind vector
    const off = mt.clone().multiplyScalar(0.035);
    this.vel.induced.set(p1.clone().add(off), p2.clone().sub(p1));
    this.vel.rot.set(p2, p3.clone().sub(p2));
    this.vel.struct.set(p3, E.clone().sub(p3));
    this.vel.rel.set(S, rel);
    this.anchors.wind = S.clone().addScaledVector(ex, U * VEL_SCALE * 0.5);
    this.anchors.induced = p1.clone().add(off).lerp(p2.clone().add(off), 0.5);
    this.anchors.rot = p2.clone().lerp(p3, 0.5);
    this.anchors.rel = S.clone().addScaledVector(rel, 0.42);
    const set = (k: string, pts: THREE.Vector3[]) => this.arcs[k].geometry.setFromPoints(pts);
    const et = mt.clone().negate();
    set('plane', [E, E.clone().addScaledVector(mt, -0.95)]);
    set('chord', [E, V(Math.cos(0) * -0.75 + E.x, E.y, E.z)]);
    // arcs measured at the triangle apex E, looking upstream (directions reversed from the flow)
    const arc = (from: number, to: number, r: number) =>
      Array.from({ length: 33 }, (_, i) => { const t = from + (to - from) * i / 32; return V(E.x + r * Math.cos(t), E.y + r * Math.sin(t), E.z); });
    const aPlane = Math.atan2(et.y, et.x), aChord = Math.PI, aRel = Math.PI + st.alpha * DEG;
    const wrap = (x: number, ref: number) => { while (x - ref > Math.PI) x -= 2 * Math.PI; while (x - ref < -Math.PI) x += 2 * Math.PI; return x; };
    const pl = wrap(aPlane, aChord);
    set('alpha', arc(aChord, aRel, 0.62));
    set('beta', arc(pl, aChord, 0.47));
    set('phi', arc(pl, aRel, 0.8));
    const mid = (a0: number, a1: number, r: number) => V(E.x + r * Math.cos((a0 + a1) / 2), E.y + r * Math.sin((a0 + a1) / 2), E.z);
    this.anchors.alpha = mid(aChord, aRel, 0.64);
    this.anchors.beta = mid(pl, aChord, 0.43);
    this.anchors.phi = mid(pl, aRel, 0.86);
    this.anchors.plane = E.clone().addScaledVector(mt, -0.95);
  }

  private drawForces(st: SectionState) {
    const O = V(0.25, 0, 0.09);
    const w = V(Math.cos(st.alpha * DEG), Math.sin(st.alpha * DEG));
    const nl = V(-w.y, w.x); // lift: perpendicular to the relative wind
    const q = 0.5 * 1.225 * st.Vrel ** 2 * this.sec.chord;
    const L = nl.clone().multiplyScalar(q * st.cl * FORCE_SCALE), D = w.clone().multiplyScalar(q * st.cd * FORCE_SCALE);
    const res = L.clone().add(D);
    const b = st.beta * DEG;
    const ex = V(Math.sin(b), Math.cos(b)), et = V(-Math.cos(b), Math.sin(b));
    const Fn = ex.clone().multiplyScalar(res.dot(ex)), Ft = et.clone().multiplyScalar(res.dot(et));
    this.frc.lift.set(O, L); this.frc.drag.set(O, D); this.frc.res.set(O, res);
    this.frc.fn.set(O, Fn); this.frc.ft.set(O, Ft);
    this.moment.position.set(0.25, 0, 0.1);
    const mm = st.m / 6000;
    this.moment.set(0.17, clamp(mm, -1, 1) * 4.6);
    this.anchors.lift = O.clone().add(L);
    this.anchors.drag = O.clone().add(D);
    this.anchors.res = O.clone().add(res);
    this.anchors.fn = O.clone().add(Fn);
    this.anchors.ft = O.clone().add(Ft);
    this.anchors.moment = V(0.25, -0.21, 0.1);
  }
}
