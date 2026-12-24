/** Hess-Smith source + constant-vortex panel method (2-D, inviscid, incompressible).
 *  Coordinates: x = chordwise LE->TE (chord = 1), y = towards suction side. */
export interface Panels { n: number; x: Float64Array; y: Float64Array }

export function contour(X: number[], yu: ArrayLike<number>, yl: ArrayLike<number>, step = 1): Panels {
  const x: number[] = [], y: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i < X.length - 1; i += step) idx.push(i);
  idx.push(X.length - 1);
  const te = 0.5 * (yu[X.length - 1] + yl[X.length - 1]);
  // clockwise: TE -> lower -> LE -> upper -> TE
  for (let k = idx.length - 1; k >= 0; k--) { const i = idx[k]; x.push(X[i]); y.push(k === idx.length - 1 ? te : yl[i]); }
  for (let k = 1; k < idx.length; k++) { const i = idx[k]; x.push(X[i]); y.push(k === idx.length - 1 ? te : yu[i]); }
  return { n: x.length - 1, x: Float64Array.from(x), y: Float64Array.from(y) };
}

/** velocity induced at (px,py) by unit source and unit vortex density on panel j */
function unit(p: Panels, j: number, px: number, py: number, self: boolean, out: number[]) {
  const x1 = p.x[j], y1 = p.y[j], dx = p.x[j + 1] - x1, dy = p.y[j + 1] - y1;
  const L = Math.hypot(dx, dy) || 1e-9, c = dx / L, s = dy / L;
  const xp = (px - x1) * c + (py - y1) * s, yp = -(px - x1) * s + (py - y1) * c;
  const r1 = xp * xp + yp * yp + 1e-12, r2 = (xp - L) * (xp - L) + yp * yp + 1e-12;
  const ln = 0.5 * Math.log(r1 / r2) / (2 * Math.PI);
  const th = self ? 0.5 : (Math.atan2(yp, xp - L) - Math.atan2(yp, xp)) / (2 * Math.PI);
  let t = th;
  if (!self) { if (t > 0.5) t -= 1; else if (t < -0.5) t += 1; }
  // source: (ln, t)  vortex: (t, -ln)
  out[0] = ln * c - t * s; out[1] = ln * s + t * c;
  out[2] = t * c + ln * s; out[3] = t * s - ln * c;
}

function solve(A: Float64Array[], rhs: Float64Array[]) {
  const n = A.length;
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(A[i][k]) > Math.abs(A[p][k])) p = i;
    [A[k], A[p]] = [A[p], A[k]];
    for (const b of rhs) [b[k], b[p]] = [b[p], b[k]];
    for (let i = k + 1; i < n; i++) {
      const f = A[i][k] / A[k][k];
      for (let j = k; j < n; j++) A[i][j] -= f * A[k][j];
      for (const b of rhs) b[i] -= f * b[k];
    }
  }
  for (const b of rhs)
    for (let i = n - 1; i >= 0; i--) {
      let v = b[i];
      for (let j = i + 1; j < n; j++) v -= A[i][j] * b[j];
      b[i] = v / A[i][i];
    }
}

export function panelSolve(p: Panels) {
  const n = p.n, o = [0, 0, 0, 0];
  const xc = new Float64Array(n), yc = new Float64Array(n), tx = new Float64Array(n), ty = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const dx = p.x[i + 1] - p.x[i], dy = p.y[i + 1] - p.y[i], L = Math.hypot(dx, dy) || 1e-9;
    tx[i] = dx / L; ty[i] = dy / L; xc[i] = p.x[i] + dx / 2; yc[i] = p.y[i] + dy / 2;
  }
  const A = Array.from({ length: n }, () => new Float64Array(n));
  const bx = new Float64Array(n), by = new Float64Array(n), bg = new Float64Array(n);
  const tanS = Array.from({ length: n }, () => new Float64Array(n)), tanV = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const nx = -ty[i], ny = tx[i];
    bx[i] = -nx; by[i] = -ny;
    for (let j = 0; j < n; j++) {
      unit(p, j, xc[i], yc[i], i === j, o);
      A[i][j] = o[0] * nx + o[1] * ny;
      tanS[i][j] = o[0] * tx[i] + o[1] * ty[i];
      bg[i] -= o[2] * nx + o[3] * ny;
      tanV[i] += o[2] * tx[i] + o[3] * ty[i];
    }
  }
  solve(A, [bx, by, bg]);
  // tangential speed on panel i for the three base cases
  const vt = [0, 1, 2].map((k) => {
    const sig = [bx, by, bg][k];
    return Float64Array.from({ length: n }, (_, i) => {
      let v = k === 0 ? tx[i] : k === 1 ? ty[i] : tanV[i];
      for (let j = 0; j < n; j++) v += tanS[i][j] * sig[j];
      return v;
    });
  });
  const kutta = (ca: number, sa: number) => -((vt[0][0] + vt[0][n - 1]) * ca + (vt[1][0] + vt[1][n - 1]) * sa) / (vt[2][0] + vt[2][n - 1]);
  let per = 0;
  for (let i = 0; i < n; i++) per += Math.hypot(p.x[i + 1] - p.x[i], p.y[i + 1] - p.y[i]);
  return {
    p, xc, yc, tx, ty, sig: [bx, by, bg], vt, per,
    kutta,
    /** vortex density giving a lift coefficient cl */
    gammaFor: (cl: number) => cl / (2 * per),
    cp(ca: number, sa: number, g: number) {
      return Float64Array.from({ length: n }, (_, i) => 1 - (vt[0][i] * ca + vt[1][i] * sa + vt[2][i] * g) ** 2);
    },
    /** velocity at a field point for the three base cases: [ux,uy, vx,vy, gx,gy] */
    field(px: number, py: number, out: Float64Array, off: number) {
      let ux = 1, uy = 0, vx = 0, vy = 1, gx = 0, gy = 0;
      for (let j = 0; j < n; j++) {
        unit(p, j, px, py, false, o);
        ux += o[0] * bx[j]; uy += o[1] * bx[j];
        vx += o[0] * by[j]; vy += o[1] * by[j];
        gx += o[0] * bg[j] + o[2]; gy += o[1] * bg[j] + o[3];
      }
      out[off] = ux; out[off + 1] = uy; out[off + 2] = vx; out[off + 3] = vy; out[off + 4] = gx; out[off + 5] = gy;
    },
  };
}
export type PanelSolution = ReturnType<typeof panelSolve>;
