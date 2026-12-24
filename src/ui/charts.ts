/** Minimal canvas plotting: static layer cached, moving cursor drawn on top. */
export interface Series { x: ArrayLike<number>; y: ArrayLike<number>; color: string; name?: string; dash?: number[]; width?: number }
export interface LineSpec {
  key: string; title: string; xlabel?: string; ylabel?: string; series: Series[];
  xlim?: [number, number]; ylim?: [number, number]; vlines?: { x: number; label: string; color: string }[];
  cursorX?: number; markers?: { x: number; y: number; color: string }[]; trail?: Series[];
}
export interface MapSpec {
  key: string; title: string; z: ArrayLike<number>; nx: number; ny: number; x: [number, number]; y: [number, number];
  xlabel: string; ylabel: string; zlim?: [number, number]; cursorX?: number; cursorY?: number;
}

const FONT = "11px Inter, system-ui, sans-serif";
const GRID = 'rgba(160,190,215,.14)', TXT = 'rgba(215,230,242,.85)';
const cache = new WeakMap<HTMLCanvasElement, { key: string; img: HTMLCanvasElement; map: (x: number, y: number) => [number, number]; box: number[] }>();

function setup(cv: HTMLCanvasElement) {
  const dpr = Math.min(2, devicePixelRatio || 1);
  const w = cv.clientWidth || cv.width, h = cv.clientHeight || cv.height;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  }
  return { w, h, dpr };
}

function layer(w: number, h: number, dpr: number) {
  const c = document.createElement('canvas');
  c.width = Math.round(w * dpr); c.height = Math.round(h * dpr);
  const g = c.getContext('2d')!;
  g.scale(dpr, dpr);
  g.font = FONT;
  return { c, g };
}

export function niceTicks(a: number, b: number, n: number): number[] {
  if (!(b > a)) return [a];
  const raw = (b - a) / n, p = 10 ** Math.floor(Math.log10(raw)), m = raw / p;
  const step = p * (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10);
  const out: number[] = [];
  for (let v = Math.ceil(a / step) * step; v <= b + step * 1e-6; v += step) out.push(+v.toFixed(10));
  return out;
}

function extent(list: ArrayLike<number>[], pad = 0.06): [number, number] {
  let lo = Infinity, hi = -Infinity;
  for (const a of list) for (let i = 0; i < a.length; i++) { const v = a[i]; if (Number.isFinite(v)) { if (v < lo) lo = v; if (v > hi) hi = v; } }
  if (!(hi > lo)) { lo = (Number.isFinite(lo) ? lo : 0) - 1; hi = lo + 2; }
  const d = (hi - lo) * pad;
  return [lo - d, hi + d];
}

function frame(g: CanvasRenderingContext2D, box: number[], xl: [number, number], yl: [number, number], title: string, xlabel?: string, ylabel?: string) {
  const [l, t, w, h] = box;
  g.fillStyle = TXT; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
  g.fillText(title, l, t - 6);
  g.strokeStyle = GRID; g.lineWidth = 1;
  g.textAlign = 'center'; g.textBaseline = 'top';
  for (const v of niceTicks(xl[0], xl[1], Math.max(3, w / 60))) {
    const x = l + (v - xl[0]) / (xl[1] - xl[0]) * w;
    g.beginPath(); g.moveTo(x, t); g.lineTo(x, t + h); g.stroke(); g.fillText(String(v), x, t + h + 3);
  }
  g.textAlign = 'right'; g.textBaseline = 'middle';
  for (const v of niceTicks(yl[0], yl[1], Math.max(2, h / 34))) {
    const y = t + h - (v - yl[0]) / (yl[1] - yl[0]) * h;
    g.beginPath(); g.moveTo(l, y); g.lineTo(l + w, y); g.stroke(); g.fillText(String(v), l - 4, y);
  }
  g.strokeStyle = 'rgba(160,190,215,.35)'; g.strokeRect(l, t, w, h);
  g.textBaseline = 'alphabetic';
  if (xlabel) { g.textAlign = 'right'; g.fillText(xlabel, l + w, t + h + 25); }
  if (ylabel) { g.textAlign = 'right'; g.fillText(ylabel, l + w, t - 6); }
}

export function linePlot(cv: HTMLCanvasElement, s: LineSpec) {
  const { w, h, dpr } = setup(cv);
  if (w < 40 || h < 40) return;
  const key = `${s.key}|${w}x${h}`;
  let c = cache.get(cv);
  if (!c || c.key !== key) {
    const { c: img, g } = layer(w, h, dpr);
    const box = [40, 20, w - 50, h - 50];
    const xl = s.xlim ?? extent(s.series.map((q) => q.x), 0);
    const yl = s.ylim ?? extent(s.series.map((q) => q.y));
    const map = (x: number, y: number): [number, number] => [box[0] + (x - xl[0]) / (xl[1] - xl[0]) * box[2], box[1] + box[3] - (y - yl[0]) / (yl[1] - yl[0]) * box[3]];
    frame(g, box, xl, yl, s.title, s.xlabel, s.ylabel);
    g.save(); g.beginPath(); g.rect(box[0], box[1], box[2], box[3]); g.clip();
    for (const v of s.vlines ?? []) {
      const [x] = map(v.x, 0);
      g.strokeStyle = v.color; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, box[1]); g.lineTo(x, box[1] + box[3]); g.stroke(); g.setLineDash([]);
      g.fillStyle = v.color; g.textAlign = 'left'; g.fillText(v.label, x + 2, box[1] + 11);
    }
    for (const q of s.series) {
      g.strokeStyle = q.color; g.lineWidth = q.width ?? 1.4; g.setLineDash(q.dash ?? []);
      g.beginPath();
      let pen = false;
      for (let i = 0; i < q.x.length; i++) {
        if (!Number.isFinite(q.y[i])) { pen = false; continue; }
        const [x, y] = map(q.x[i], q.y[i]);
        if (pen) g.lineTo(x, y); else g.moveTo(x, y);
        pen = true;
      }
      g.stroke();
    }
    g.restore(); g.setLineDash([]);
    let lx = box[0] + 6;
    for (const q of s.series) if (q.name) {
      g.fillStyle = q.color; g.fillRect(lx, box[1] + box[3] - 11, 10, 3); g.textAlign = 'left'; g.fillText(q.name, lx + 14, box[1] + box[3] - 6);
      lx += 24 + g.measureText(q.name).width;
    }
    c = { key, img, map, box };
    cache.set(cv, c);
  }
  const g = cv.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, cv.width, cv.height);
  g.drawImage(c.img, 0, 0);
  g.scale(dpr, dpr);
  const [l, t, bw, bh] = c.box;
  g.save(); g.beginPath(); g.rect(l, t, bw, bh); g.clip();
  for (const q of s.trail ?? []) {
    g.strokeStyle = q.color; g.lineWidth = q.width ?? 2.2; g.beginPath();
    for (let i = 0; i < q.x.length; i++) { const [x, y] = c.map(q.x[i], q.y[i]); if (i) g.lineTo(x, y); else g.moveTo(x, y); }
    g.stroke();
  }
  if (s.cursorX !== undefined) {
    const [x] = c.map(s.cursorX, 0);
    g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, t); g.lineTo(x, t + bh); g.stroke();
  }
  for (const m of s.markers ?? []) {
    const [x, y] = c.map(m.x, m.y);
    g.shadowColor = m.color; g.shadowBlur = 12; g.fillStyle = m.color; g.beginPath(); g.arc(x, y, 4.5, 0, 7); g.fill();
    g.shadowBlur = 0; g.strokeStyle = '#fff'; g.lineWidth = 1.2; g.stroke();
  }
  g.restore();
}

function heat(v: number): [number, number, number] {
  const s = [[0, 12, 22, 52], [0.25, 25, 98, 180], [0.45, 40, 200, 196], [0.65, 238, 210, 96], [0.82, 255, 138, 42], [1, 255, 45, 61]];
  v = Math.min(1, Math.max(0, v));
  let i = 0;
  while (i < s.length - 2 && v > s[i + 1][0]) i++;
  const w = (v - s[i][0]) / (s[i + 1][0] - s[i][0]);
  return [1, 2, 3].map((k) => s[i][k] + (s[i + 1][k] - s[i][k]) * w) as [number, number, number];
}

/** z[ix*ny + iy] */
export function heatmap(cv: HTMLCanvasElement, s: MapSpec) {
  const { w, h, dpr } = setup(cv);
  if (w < 40 || h < 40) return;
  const key = `${s.key}|${w}x${h}`;
  let c = cache.get(cv);
  if (!c || c.key !== key) {
    const { c: img, g } = layer(w, h, dpr);
    const box = [40, 20, w - 92, h - 50];
    const zl = s.zlim ?? extent([s.z], 0);
    const tmp = document.createElement('canvas');
    tmp.width = s.nx; tmp.height = s.ny;
    const tg = tmp.getContext('2d')!, id = tg.createImageData(s.nx, s.ny);
    for (let i = 0; i < s.nx; i++) for (let j = 0; j < s.ny; j++) {
      const v = s.z[i * s.ny + j], o = ((s.ny - 1 - j) * s.nx + i) * 4;
      const rgb = Number.isFinite(v) ? heat((v - zl[0]) / (zl[1] - zl[0] || 1)) : [60, 60, 66];
      id.data.set([rgb[0], rgb[1], rgb[2], 255], o);
    }
    tg.putImageData(id, 0, 0);
    frame(g, box, s.x, s.y, s.title, s.xlabel, s.ylabel);
    g.imageSmoothingEnabled = true;
    g.drawImage(tmp, box[0], box[1], box[2], box[3]);
    for (let k = 0; k < box[3]; k++) { const rgb = heat(1 - k / box[3]); g.fillStyle = `rgb(${rgb.join(',')})`; g.fillRect(box[0] + box[2] + 8, box[1] + k, 9, 1.5); }
    g.fillStyle = TXT; g.textAlign = 'left';
    const f = (v: number) => Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2);
    g.fillText(f(zl[1]), box[0] + box[2] + 20, box[1] + 9); g.fillText(f(zl[0]), box[0] + box[2] + 20, box[1] + box[3]);
    const map = (x: number, y: number): [number, number] => [box[0] + (x - s.x[0]) / (s.x[1] - s.x[0]) * box[2], box[1] + box[3] - (y - s.y[0]) / (s.y[1] - s.y[0]) * box[3]];
    c = { key, img, map, box };
    cache.set(cv, c);
  }
  const g = cv.getContext('2d')!;
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.clearRect(0, 0, cv.width, cv.height);
  g.drawImage(c.img, 0, 0);
  g.scale(dpr, dpr);
  const [l, t, bw, bh] = c.box;
  g.strokeStyle = '#fff'; g.lineWidth = 1;
  if (s.cursorX !== undefined) { const [x] = c.map(s.cursorX, s.y[0]); g.beginPath(); g.moveTo(x, t); g.lineTo(x, t + bh); g.stroke(); }
  if (s.cursorY !== undefined) { const [, y] = c.map(s.x[0], s.cursorY); g.setLineDash([4, 4]); g.beginPath(); g.moveTo(l, y); g.lineTo(l + bw, y); g.stroke(); g.setLineDash([]); }
}
