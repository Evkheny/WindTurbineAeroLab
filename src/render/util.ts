import * as THREE from 'three';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const lerp = (a: number, b: number, w: number) => a + (b - a) * w;
export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/** blue (low) -> cyan -> turquoise -> amber -> orange -> red (critical) */
const STOPS = [[0, 0x1b3a8a], [0.2, 0x1791d0], [0.4, 0x2ee6c8], [0.62, 0xf2d15a], [0.8, 0xff8a2a], [1, 0xff2d3d]] as const;
const cols = STOPS.map(([t, c]) => [t, new THREE.Color(c)] as const);
export function ramp(t: number, out = new THREE.Color()): THREE.Color {
  t = clamp(t);
  let i = 0;
  while (i < cols.length - 2 && t > cols[i + 1][0]) i++;
  return out.copy(cols[i][1]).lerp(cols[i + 1][1], (t - cols[i][0]) / (cols[i + 1][0] - cols[i][0]));
}

/** arrow with solid shaft and head, set by origin + vector */
export class Arrow extends THREE.Group {
  private shaft: THREE.Mesh;
  private head: THREE.Mesh;
  private radius: number;
  constructor(color: number, radius = 0.012, overlay = true) {
    super();
    this.radius = radius;
    const m = new THREE.MeshBasicMaterial({ color, depthTest: !overlay, transparent: true, toneMapped: false });
    const sg = new THREE.CylinderGeometry(1, 1, 1, 10).translate(0, 0.5, 0);
    const hg = new THREE.ConeGeometry(1, 1, 14).translate(0, 0.5, 0);
    this.shaft = new THREE.Mesh(sg, m);
    this.head = new THREE.Mesh(hg, m);
    this.shaft.renderOrder = this.head.renderOrder = overlay ? 20 : 0;
    this.add(this.shaft, this.head);
  }
  set(origin: THREE.Vector3, vec: THREE.Vector3) {
    const len = vec.length();
    this.visible = len > 1e-4;
    if (!this.visible) return;
    this.position.copy(origin);
    this.quaternion.setFromUnitVectors(V(0, 1, 0), vec.clone().divideScalar(len));
    const hl = Math.min(len * 0.45, this.radius * 9);
    this.shaft.scale.set(this.radius, len - hl, this.radius);
    this.head.position.y = len - hl;
    this.head.scale.set(this.radius * 3.2, hl, this.radius * 3.2);
  }
}

/** circular arrow (moment) in the local XY plane, sign>0 counter-clockwise */
export class ArcArrow extends THREE.Group {
  private mesh: THREE.Mesh;
  private head: THREE.Mesh;
  private key = '';
  private tube: number;
  constructor(color: number, tube = 0.012, overlay = true) {
    super();
    this.tube = tube;
    const m = new THREE.MeshBasicMaterial({ color, depthTest: !overlay, transparent: true, toneMapped: false });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), m);
    this.head = new THREE.Mesh(new THREE.ConeGeometry(tube * 3.2, tube * 9, 12), m);
    this.mesh.renderOrder = this.head.renderOrder = overlay ? 20 : 0;
    this.add(this.mesh, this.head);
  }
  set(radius: number, sweep: number) {
    this.visible = Math.abs(sweep) > 0.05;
    if (!this.visible) return;
    const key = `${radius.toFixed(3)}|${sweep.toFixed(2)}`;
    if (key === this.key) return;
    this.key = key;
    this.mesh.geometry.dispose();
    this.mesh.geometry = new THREE.TorusGeometry(radius, this.tube, 8, 48, Math.abs(sweep));
    this.mesh.rotation.z = sweep > 0 ? 0 : -Math.abs(sweep);
    const a = sweep;
    this.head.position.set(radius * Math.cos(a), radius * Math.sin(a), 0);
    this.head.rotation.z = sweep > 0 ? a : a + Math.PI;
  }
}
