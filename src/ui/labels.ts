/** HTML labels anchored to 3-D points, with greedy de-overlap and leader lines. */
import * as THREE from 'three';

export interface Label { id: string; text: string; pos: THREE.Vector3; color?: string; dx?: number; dy?: number }

export class Labels {
  private els = new Map<string, { div: HTMLDivElement; line: SVGLineElement; dot: SVGCircleElement }>();
  private root: HTMLElement;
  private svg: SVGSVGElement;
  constructor(root: HTMLElement) {
    this.root = root;
    this.svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    root.appendChild(this.svg);
  }
  private make(id: string) {
    const div = document.createElement('div');
    div.className = 'label';
    div.dataset.id = id;
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('r', '2.5');
    this.svg.append(line, dot);
    this.root.appendChild(div);
    const e = { div, line, dot };
    this.els.set(id, e);
    return e;
  }
  /** `avoid` are screen rectangles [l,t,r,b] that labels must not cover (panels) */
  update(labels: Label[], camera: THREE.Camera, w: number, h: number, avoid: number[][]) {
    const used = new Set<string>();
    const placed: number[][] = avoid.map((r) => [...r]);
    const v = new THREE.Vector3();
    for (const l of labels) {
      v.copy(l.pos).project(camera);
      if (v.z > 1 || v.z < -1 || Math.abs(v.x) > 1.02 || Math.abs(v.y) > 1.02) continue;
      const ax = (v.x + 1) / 2 * w, ay = (1 - v.y) / 2 * h;
      const e = this.els.get(l.id) ?? this.make(l.id);
      if (e.div.dataset.t !== l.text) { e.div.innerHTML = l.text; e.div.dataset.t = l.text; }
      const bw = e.div.offsetWidth || 80, bh = e.div.offsetHeight || 20;
      const dx = l.dx ?? 36, dy = l.dy ?? -28;
      const hits = (x: number, y: number) => x < 4 || y < 4 || x + bw > w - 4 || y + bh > h - 4 ||
        placed.some((r) => x < r[2] + 3 && x + bw > r[0] - 3 && y < r[3] + 3 && y + bh > r[1] - 3);
      let bx = ax + (dx >= 0 ? dx : dx - bw), by = ay + dy - bh / 2;
      // search alternative slots around the anchor
      for (let k = 0; k < 40 && hits(bx, by); k++) {
        const ring = Math.floor(k / 4) + 1, side = k % 4;
        const sx = side < 2 ? dx : -dx;
        bx = ax + (sx >= 0 ? Math.abs(sx) : -Math.abs(sx) - bw);
        by = ay + dy - bh / 2 + (side % 2 ? 1 : -1) * ring * (bh + 5);
      }
      if (hits(bx, by)) continue;
      used.add(l.id);
      placed.push([bx, by, bx + bw, by + bh]);
      const col = l.color ?? '#9fd8ff';
      e.div.style.transform = `translate(${bx.toFixed(1)}px,${by.toFixed(1)}px)`;
      e.div.style.borderColor = col;
      e.div.style.display = 'block';
      e.line.setAttribute('x1', String(ax)); e.line.setAttribute('y1', String(ay));
      e.line.setAttribute('x2', String(Math.min(Math.max(ax, bx), bx + bw))); e.line.setAttribute('y2', String(Math.min(Math.max(ay, by), by + bh)));
      e.line.setAttribute('stroke', col);
      e.dot.setAttribute('cx', String(ax)); e.dot.setAttribute('cy', String(ay)); e.dot.setAttribute('fill', col);
      e.line.style.display = e.dot.style.display = '';
    }
    for (const [id, e] of this.els) if (!used.has(id)) e.div.style.display = e.line.style.display = e.dot.style.display = 'none';
  }
}
