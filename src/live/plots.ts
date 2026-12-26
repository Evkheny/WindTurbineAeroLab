/** Small canvas plots: cyan = now, orange = before the change. */
import { ALPHA } from '../physics/turbine.ts';
import { SECS, NS, rOf, RTIP } from './model.ts';
import { bAt, sAt } from './engine.ts';
import { quantity, type Ctx, type QID } from './registry.ts';
import type { Session } from './session.ts';

const NOW = '#35dfff', OLD = '#ffb84d', GRID = 'rgba(140,190,230,.14)', TXT = '#93aac0';
function frame(cv: HTMLCanvasElement) {
  const w = cv.clientWidth, h = cv.clientHeight, r = devicePixelRatio || 1;
  if (cv.width !== Math.round(w * r) || cv.height !== Math.round(h * r)) { cv.width = Math.round(w * r); cv.height = Math.round(h * r); }
  const g = cv.getContext('2d')!;
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h); g.font = '10px "JetBrains Mono",monospace';
  return { g, w, h };
}
function axes(g: CanvasRenderingContext2D, w: number, h: number, x: [number, number], y: [number, number], xt: number[], digits: number) {
  const L = 44, R = 8, T = 6, B = 16, X = (v: number) => L + (v - x[0]) / (x[1] - x[0]) * (w - L - R), Y = (v: number) => T + (y[1] - v) / (y[1] - y[0]) * (h - T - B);
  g.strokeStyle = GRID; g.fillStyle = TXT; g.lineWidth = 1;
  g.textAlign = 'right';
  for (let k = 0; k <= 2; k++) { const v = y[0] + (y[1] - y[0]) * k / 2; g.beginPath(); g.moveTo(L, Y(v)); g.lineTo(w - R, Y(v)); g.stroke(); g.fillText(v.toFixed(digits), L - 4, Math.min(h - B, Math.max(T + 6, Y(v) + 3))); }
  g.textAlign = 'center';
  for (const v of xt) { g.beginPath(); g.moveTo(X(v), T); g.lineTo(X(v), h - B); g.stroke(); g.fillText(String(v), Math.min(w - 12, X(v)), h - 4); }
  return { X, Y };
}
const range = (v: number[]): [number, number] => {
  const f = v.filter(Number.isFinite);
  if (!f.length) return [0, 1];
  let lo = Math.min(...f), hi = Math.max(...f);
  const pad = Math.max((hi - lo) * 0.08, Math.abs(hi) * 0.01, 1e-3); lo -= pad; hi += pad;
  return [lo, hi];
};
export type XAxis = 'time' | 'azimuth' | 'radius';
const BLADES = ['#35dfff', '#52e07a', '#d06bff'];
/** the quantity along the three blades at this instant; dashed orange: chosen blade before the change, at the same position */
export function plotRadius(cv: HTMLCanvasElement, ses: Session, id: QID, c: Ctx) {
  const { g, w, h } = frame(cv), q = quantity(id), idx = Array.from({ length: NS - 4 }, (_, k) => k + 4);
  const row = (f: Float32Array, b: number, p = c.p) => idx.map((i) => [rOf[i], q.get!({ ...c, f, p, b, i })]);
  const now = [0, 1, 2].map((b) => row(ses.frame, b)), old = ses.changed && q.source !== 'Input' ? row(ses.past, c.b, ses.before.p) : [];
  const { X, Y } = axes(g, w, h, [0, RTIP], range([...now.flat(), ...old].map((p) => p[1])), [0, 20, 40, 60, 80], q.digits);
  const line = (p: number[][], col: string, lw: number, dash: number[] = []) => { g.setLineDash(dash); g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); p.forEach(([a, b], j) => (j ? g.lineTo(X(a), Y(b)) : g.moveTo(X(a), Y(b)))); g.stroke(); g.setLineDash([]); };
  line(old, OLD, 1.4, [4, 3]); now.forEach((p, b) => line(p, BLADES[b], b === c.b ? 2.4 : 1.1));
  g.textAlign = 'left'; BLADES.forEach((col, b) => { g.fillStyle = col; g.fillText(`B${b + 1}`, 50 + 22 * b, 14); });
  const v = q.get!({ ...c, f: ses.frame }); g.fillStyle = '#fff'; g.beginPath(); g.arc(X(rOf[c.i]), Y(v), 4, 0, 7); g.fill();
}
/** station under the mouse on a plot along the radius */
export function stationAt(cv: HTMLCanvasElement, clientX: number) {
  const b = cv.getBoundingClientRect(), r = (clientX - b.left - 44) / (b.width - 52) * RTIP;
  let i = 4; for (let k = 4; k < NS; k++) if (Math.abs(rOf[k] - r) < Math.abs(rOf[i] - r)) i = k;
  return i;
}
export function plotQuantity(cv: HTMLCanvasElement, ses: Session, id: QID, c: Ctx, mode: XAxis) {
  const { g, w, h } = frame(cv), q = quantity(id);
  if (!q.get) return;
  const val = (f: Float32Array) => q.get!({ ...c, f }), span = mode === 'time' ? 20 : 60 / Math.max(2, ses.frame[2]);
  const pts = (tr = ses.now) => {
    if (mode === 'time') return ses.series(val, span, tr);
    const az = ses.series((f) => f[bAt(c.b, 'azimuth')], span, tr, 2), v = ses.series(val, span, tr, 2);
    return az.map((a, k) => [a[1], v[k][1]] as [number, number]).sort((a, b) => a[0] - b[0]);
  };
  // the previous turbine did not receive changes of the inputs, so inputs have no second line
  const now = pts(), old = ses.changed && q.source !== 'Input' ? pts(ses.old) : [];
  const y = range([...now, ...old].map((p) => p[1]));
  const { X, Y } = axes(g, w, h, mode === 'time' ? [-span, 0] : [0, 360], y, mode === 'time' ? [-20, -15, -10, -5, 0] : [0, 90, 180, 270, 360], q.digits);
  const draw = (p: [number, number][], col: string) => {
    g.strokeStyle = col; g.lineWidth = 1.6; g.beginPath();
    let pen = false;
    for (const [a, b] of p) { if (!Number.isFinite(b)) { pen = false; continue; } if (pen) g.lineTo(X(a), Y(b)); else g.moveTo(X(a), Y(b)); pen = true; }
    g.stroke();
  };
  draw(old, OLD); draw(now, NOW);
  if (mode === 'azimuth') { g.strokeStyle = 'rgba(255,255,255,.55)'; const a = X(ses.frame[bAt(c.b, 'azimuth')]); g.beginPath(); g.moveTo(a, 6); g.lineTo(a, h - 16); g.stroke(); }
}
/** aerofoil curve with the path of the last revolution */
export function plotPolar(cv: HTMLCanvasElement, ses: Session, k: 'cl' | 'cd' | 'cm', c: Ctx) {
  const { g, w, h } = frame(cv), t = SECS[c.i][k], span = 60 / Math.max(2, ses.frame[2]);
  const path = (tr = ses.now) => { const a = ses.series((f) => f[sAt(c.b, c.i, 'alpha')], span, tr, 2), v = ses.series((f) => f[sAt(c.b, c.i, k)], span, tr, 2); return a.map((p, j) => [p[1], v[j][1]]); };
  const now = path(), old = ses.changed ? path(ses.old) : [], hi = Math.min(60, Math.max(22, ...now.map((p) => p[0] + 3))), x: [number, number] = [-6, hi], st: number[][] = [];
  for (let j = 0; j < ALPHA.length; j++) if (ALPHA[j] >= x[0] && ALPHA[j] <= x[1]) st.push([ALPHA[j], t[j]]);
  const y = range([...st, ...now].map((p) => p[1])), ticks = [0, 5, 10, 15, 20, 30, 40, 50].filter((v) => v <= hi);
  const { X, Y } = axes(g, w, h, x, y, ticks, 2);
  const line = (p: number[][], col: string, lw: number, dash: number[] = []) => { g.setLineDash(dash); g.strokeStyle = col; g.lineWidth = lw; g.beginPath(); p.forEach(([a, b], j) => (j ? g.lineTo(X(a), Y(b)) : g.moveTo(X(a), Y(b)))); g.stroke(); g.setLineDash([]); };
  line(st, '#c8d6e2', 1.1, [4, 3]); line(old, OLD, 1.5); line(now, NOW, 2);
  const f = ses.frame;
  g.fillStyle = '#fff'; g.beginPath(); g.arc(X(f[sAt(c.b, c.i, 'alpha')]), Y(f[sAt(c.b, c.i, k)]), 4, 0, 7); g.fill();
}
