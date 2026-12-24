/** in-place radix-2 FFT */
export function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len;
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < len / 2; k++) {
        const c = Math.cos(a * k), s = Math.sin(a * k), p = i + k, q = p + len / 2;
        const tr = re[q] * c - im[q] * s, ti = re[q] * s + im[q] * c;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
      }
  }
}

export function resample(x: ArrayLike<number>, n: number): Float64Array {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const s = i / n * x.length, k = Math.floor(s), w = s - k;
    out[i] = x[k % x.length] * (1 - w) + x[(k + 1) % x.length] * w;
  }
  return out;
}

/** one-sided amplitude and PSD of a periodic record of `duration` seconds (Hann window) */
export function spectrum(x: ArrayLike<number>, duration: number, n = 4096) {
  const d = resample(x, n);
  const mean = d.reduce((a, b) => a + b, 0) / n;
  const re = new Float64Array(n), im = new Float64Array(n);
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n);
    re[i] = (d[i] - mean) * w; s2 += w * w;
  }
  fft(re, im);
  const fs = n / duration, m = n / 2;
  const f = new Float64Array(m), amp = new Float64Array(m), psd = new Float64Array(m);
  for (let k = 0; k < m; k++) {
    const p = re[k] * re[k] + im[k] * im[k];
    f[k] = k * fs / n;
    amp[k] = Math.sqrt(p) * 4 / n;
    psd[k] = (k ? 2 : 1) * p / (fs * s2);
  }
  return { f, amp, psd };
}

export function spectrogram(x: ArrayLike<number>, duration: number, fmax: number, win = 512, cols = 120) {
  const n = 2048;
  const d = resample(x, n), fs = n / duration;
  const rows = Math.min(win / 2, Math.ceil(fmax * win / fs));
  const z = new Float32Array(cols * rows);
  const mean = d.reduce((a, b) => a + b, 0) / n;
  for (let c = 0; c < cols; c++) {
    const start = Math.floor(c / cols * n) - win / 2;
    const re = new Float64Array(win), im = new Float64Array(win);
    for (let i = 0; i < win; i++) re[i] = (d[((start + i) % n + n) % n] - mean) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / win));
    fft(re, im);
    for (let r = 0; r < rows; r++) z[c * rows + r] = 10 * Math.log10((re[r] ** 2 + im[r] ** 2) / win + 1e-12);
  }
  return { z, rows, cols, fmax: rows * fs / win };
}
