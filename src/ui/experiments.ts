/**
 * "Experiments" screen: plays precalculated OpenFAST results of the 170 m model (sim/experiments.py, verified by
 * sim/verify_f3.py). Nothing here is computed by the live reduced model of the 3-D view.
 */
import raw from '../data/experiments.json';

interface Case { wind: number; series: Record<string, number[]>; harm: Record<string, number[]> }
const DATA = raw as unknown as { rpm: number; samples: number; towerRadius: number; hubRadius: number; cases: Record<string, Case> };

interface Settings { point: string; shear: number; tower: boolean; gravity: boolean; imbalance: boolean; flex: boolean }
const BASE: Settings = { point: '9', shear: 0.2, tower: true, gravity: true, imbalance: false, flex: false };
const keyOf = (s: Settings) => `v${s.point}_s${s.shear < 0 ? '-' : '+'}${Math.abs(s.shear).toFixed(1)}_t${+s.tower}_g${+s.gravity}_m${+s.imbalance}_f${+s.flex}`;

const BLADE = ['#38e1ff', '#f5b942', '#9be27a'];
const REF = '#8aa0b8';

type Control = 'point' | 'shear4' | 'shear2' | 'tower' | 'flex' | 'gravity' | 'imbalance';
interface Tab {
  title: string; topic: string; controls: Control[]; start: Partial<Settings>; ref?: (s: Settings) => Settings; refName?: string;
  plots: { title: string; unit: string; lines: [string, string, string][]; spectrum?: boolean }[]; ask: string; limits: string;
}
const TABS: Tab[] = [
  {
    title: 'Shear and tip clearance', topic: 'E02_shear', controls: ['point', 'shear4'], start: { shear: -0.2 },
    ref: (s) => ({ ...s, shear: 0.2 }), refName: 'normal shear +0.2',
    plots: [
      { title: 'Blade 1 root flapwise moment', unit: 'MNm', lines: [['RootMyc1', 'Blade 1', BLADE[0]]] },
      { title: 'Blade 1 out-of-plane tip deflection', unit: 'm', lines: [['OoPDefl1', 'Blade 1', BLADE[0]]] },
    ],
    ask: 'Predict first: with faster wind below than above, does the tip pass closer to the tower or further away?',
    limits: 'Steady sheared wind, no turbulence, no controller, pitch and speed held. Power-law profile with a negative exponent stands for a low-level jet only qualitatively.',
  },
  {
    title: 'Tower shadow and blade passing', topic: 'E03_tower', controls: ['tower', 'flex'], start: { shear: 0 },
    ref: (s) => ({ ...s, tower: !s.tower }), refName: 'tower influence switched the other way',
    plots: [
      { title: 'Blade 1 root flapwise moment', unit: 'MNm', lines: [['RootMyc1', 'Blade 1', BLADE[0]]] },
      { title: 'Rotor thrust', unit: 'kN', lines: [['RotThrust', 'Thrust', BLADE[0]]], spectrum: true },
      { title: 'Tower base fore-aft moment (switch the flexible tower on to add its own motion)', unit: 'MNm', lines: [['TwrBsMyt', 'Tower base', BLADE[0]]], spectrum: true },
    ],
    ask: 'Predict: which frequency will the tower influence add to the thrust?',
    limits: 'AeroDyn potential-flow plus wake tower model for an upwind rotor. No shear in this experiment.',
  },
  {
    title: '1P, 3P and 6P', topic: 'E04_harmonics', controls: ['shear2', 'tower', 'gravity', 'imbalance'], start: {},
    ref: () => ({ ...BASE }), refName: 'all on, identical blades',
    plots: [
      { title: 'Rotating: blade 1 root flapwise moment', unit: 'MNm', lines: [['RootMyc1', 'Blade 1', BLADE[0]]], spectrum: true },
      { title: 'Rotating: blade 1 root edgewise moment', unit: 'MNm', lines: [['RootMxc1', 'Blade 1', BLADE[0]]], spectrum: true },
      { title: 'Fixed: shaft tilt moment', unit: 'MNm', lines: [['LSSTipMys', 'Tilt', BLADE[0]]], spectrum: true },
    ],
    ask: 'Switch gravity off, then add a 2 % heavier blade 1. Which line appears or disappears, and where?',
    limits: 'Rigid tower, constant speed, flexible blades. "Heavier blade" is 2 % more mass on blade 1.',
  },
  {
    title: 'From rotating blades to tilt and yaw', topic: 'E05_coleman', controls: ['shear2', 'imbalance'], start: {},
    plots: [
      { title: 'Three blade root flapwise moments (rotating)', unit: 'MNm', lines: [['RootMyc1', 'B1', BLADE[0]], ['RootMyc2', 'B2', BLADE[1]], ['RootMyc3', 'B3', BLADE[2]]], spectrum: true },
      { title: 'Tilt: rebuilt from the blades (line) and computed by OpenFAST on the shaft (grey)', unit: 'MNm', lines: [['tiltFromBlades', 'From blades', BLADE[0]], ['LSSTipMys', 'OpenFAST shaft', REF]], spectrum: true },
      { title: 'Yaw: rebuilt from the blades (line) and computed by OpenFAST on the shaft (grey)', unit: 'MNm', lines: [['yawFromBlades', 'From blades', BLADE[1]], ['LSSTipMzs', 'OpenFAST shaft', REF]], spectrum: true },
    ],
    ask: 'The blades show a large 1P. What is left at 1P in tilt and yaw? Now make one blade heavier.',
    limits: 'Main term: M_tilt = sum of (flapwise root moment + root shear x hub radius) x cos(azimuth), yaw with sine; the 4 deg cone also brings in the in-plane and torsion moments, included here. The multiblade (Coleman) coordinate is 2/3 of the cosine or sine sum.',
  },
];

const SCALE: Record<string, number> = { kN: 1, MNm: 1e-3, m: 1 };

export function mountExperiments(openGuide: (topic: string) => void): void {
  const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
    const e = document.createElement(tag);
    e.className = cls; e.textContent = text;
    return e;
  };
  const open = el('button', '', 'Experiments');
  open.id = 'expBtn';
  document.getElementById('hideBtn')!.before(open);

  const screen = el('div', 'exp');
  screen.hidden = true;
  const head = el('div', 'exp-head');
  const tabs = el('div', 'exp-tabs'), controls = el('div', 'exp-controls'), body = el('div', 'exp-body');
  const left = el('div', 'exp-left'), right = el('div', 'exp-right');
  const rotor = el('canvas'), side = el('canvas'), readout = el('div', 'exp-readout'), ask = el('p', 'exp-ask'), limits = el('p', 'exp-limits');
  const close = el('button', '', '✕ Back to the 3-D view'), explain = el('button', '', '▶ Explain');
  head.append(el('span', 'exp-badge', 'SIMULATED · OpenFAST 4.2.1 · public 170 m model · not validated'), tabs, explain, close);
  left.append(ask, rotor, side, readout, limits);
  body.append(left, right);
  screen.append(head, controls, body);
  document.body.append(screen);

  let tab = 0, psi = 0, speed = 0.5, last = 0, running = false;
  let s: Settings = { ...BASE };
  let canvases: { c: HTMLCanvasElement; p: Tab['plots'][number]; spec: HTMLCanvasElement | null }[] = [];

  const size = (c: HTMLCanvasElement, h: number) => {
    const w = c.clientWidth || 300, r = window.devicePixelRatio || 1;
    c.style.height = `${h}px`;
    if (c.width !== Math.round(w * r) || c.height !== Math.round(h * r)) { c.width = Math.round(w * r); c.height = Math.round(h * r); }
    const g = c.getContext('2d')!;
    g.setTransform(r, 0, 0, r, 0, 0);
    g.clearRect(0, 0, w, h);
    g.font = '11px Inter, sans-serif';
    return { g, w, h };
  };

  const at = (x: number[], azimuth: number) => {
    const p = (((azimuth % 360) + 360) % 360) / 360 * DATA.samples, i = Math.floor(p);
    return x[i % DATA.samples] + (x[(i + 1) % DATA.samples] - x[i % DATA.samples]) * (p - i);
  };

  const current = () => DATA.cases[keyOf(s)];
  const reference = () => {
    const t = TABS[tab];
    return t.ref ? DATA.cases[keyOf(t.ref(s))] : undefined;
  };

  function timePlot(c: HTMLCanvasElement, p: Tab['plots'][number]) {
    const { g, w, h } = size(c, 150);
    const a = current(), b = reference(), k = SCALE[p.unit];
    const all = p.lines.flatMap(([n]) => [...a.series[n], ...(b ? b.series[n] : [])]).map((v) => v * k);
    let lo = Math.min(...all), hi = Math.max(...all);
    const pad = Math.max((hi - lo) * 0.08, Math.abs(hi) * 0.01, 0.05);
    lo -= pad; hi += pad;
    const X = (az: number) => 46 + (w - 54) * az / 360, Y = (v: number) => 8 + (h - 30) * (1 - (v - lo) / (hi - lo));
    g.strokeStyle = 'rgba(140,180,220,0.18)'; g.fillStyle = '#8aa0b8'; g.textAlign = 'center';
    for (let az = 0; az <= 360; az += 60) { g.beginPath(); g.moveTo(X(az), 8); g.lineTo(X(az), h - 22); g.stroke(); g.fillText(`${az}°`, X(az), h - 8); }
    g.textAlign = 'right';
    for (let i = 0; i <= 3; i++) { const v = lo + (hi - lo) * i / 3; g.fillText(v.toFixed(hi - lo > 20 ? 0 : hi - lo > 2 ? 1 : 2), 42, Y(v) + 4); }
    const line = (x: number[], colour: string, dash: number[], width: number) => {
      g.strokeStyle = colour; g.lineWidth = width; g.setLineDash(dash); g.beginPath();
      for (let i = 0; i <= DATA.samples; i++) { const v = x[i % DATA.samples] * k; if (i) g.lineTo(X(i * 360 / DATA.samples), Y(v)); else g.moveTo(X(0), Y(v)); }
      g.stroke(); g.setLineDash([]); g.lineWidth = 1;
    };
    if (b) p.lines.forEach(([n]) => line(b.series[n], REF, [5, 4], 1.2));
    // the OpenFAST reference curve goes first and wider, so the rebuilt one stays visible on top of it
    p.lines.filter((l) => l[2] === REF).forEach(([n]) => line(a.series[n], REF, [], 6));
    p.lines.filter((l) => l[2] !== REF).forEach(([n, , colour]) => line(a.series[n], colour, [], 2));
    g.strokeStyle = '#ffffff'; g.beginPath(); g.moveTo(X(psi % 360), 8); g.lineTo(X(psi % 360), h - 22); g.stroke();
  }

  function spectrum(c: HTMLCanvasElement, p: Tab['plots'][number]) {
    const { g, w, h } = size(c, 150);
    const a = current(), b = reference(), k = SCALE[p.unit];
    const [n, , colour] = p.lines[0];
    const top = Math.max(1e-9, ...a.harm[n].slice(1).map((v) => v * k), ...(b ? b.harm[n].slice(1).map((v) => v * k) : []));
    const bw = (w - 46) / 12;
    g.fillStyle = '#8aa0b8'; g.textAlign = 'right'; g.fillText(top.toFixed(top > 20 ? 0 : 2), 36, 16); g.fillText('0', 36, h - 24);
    for (let i = 1; i <= 12; i++) {
      const x = 42 + (i - 1) * bw;
      const bar = (v: number, dx: number, width: number, fill: string) => { g.fillStyle = fill; const y = (h - 34) * v * k / top; g.fillRect(x + dx, h - 22 - y, width, y); };
      if (b) { bar(a.harm[n][i], 3, bw * 0.38, colour); bar(b.harm[n][i], 4 + bw * 0.38, bw * 0.38, REF); } else bar(a.harm[n][i], bw * 0.2, bw * 0.6, colour);
      g.fillStyle = i % 3 === 0 ? '#e8f1f8' : '#8aa0b8'; g.textAlign = 'center'; g.fillText(`${i}P`, x + bw / 2, h - 8);
    }
    g.fillStyle = '#8aa0b8'; g.textAlign = 'right'; g.fillText(`amplitude, ${p.unit}`, w - 4, 16);
  }

  function drawRotor() {
    const { g, w, h } = size(rotor, 256);
    const a = current(), cx = w * 0.6, cy = h * 0.5, R = h * 0.33;
    // wind profile (power law about hub height), drawn as arrows
    g.strokeStyle = '#6fb6e8'; g.fillStyle = '#6fb6e8';
    for (let i = -3; i <= 3; i++) {
      const z = 115 + i * 28, len = 60 * Math.pow(z / 115, s.shear), y = cy - i * R / 3;
      g.beginPath(); g.moveTo(14, y); g.lineTo(14 + len, y); g.stroke();
      g.beginPath(); g.moveTo(14 + len, y); g.lineTo(8 + len, y - 3); g.lineTo(8 + len, y + 3); g.fill();
    }
    g.textAlign = 'left'; g.fillText(`wind ${a.wind} m/s at hub · shear ${s.shear > 0 ? '+' : ''}${s.shear}`, 10, h - 6);
    g.fillStyle = 'rgba(150,170,195,0.55)';
    g.beginPath(); g.moveTo(cx - 3, cy); g.lineTo(cx + 3, cy); g.lineTo(cx + 7, h - 22); g.lineTo(cx - 7, h - 22); g.fill();
    const all = [1, 2, 3].flatMap((i) => a.series[`RootMyc${i}`]), lo = Math.min(...all), hi = Math.max(...all);
    for (let i = 0; i < 3; i++) {
      const q = (psi + i * 120) * Math.PI / 180, x = cx + R * Math.sin(q), y = cy - R * Math.cos(q);
      const m = at(a.series.RootMyc1, psi + i * 120), f = hi > lo ? (m - lo) / (hi - lo) : 0.5;
      g.strokeStyle = BLADE[i]; g.lineWidth = 3 + 7 * f; g.beginPath(); g.moveTo(cx, cy); g.lineTo(x, y); g.stroke(); g.lineWidth = 1;
      g.fillStyle = BLADE[i]; g.textAlign = 'center'; g.fillText(`B${i + 1}`, cx + (R + 11) * Math.sin(q), cy - (R + 11) * Math.cos(q) + 4);
    }
    g.fillStyle = '#e8f1f8'; g.textAlign = 'right';
    g.fillText(`seen from upwind · ψ₁ = ${Math.round(psi % 360)}°`, w - 6, 14);
    g.fillText('line width = root flapwise moment', w - 6, h - 6);
  }

  const clearance = (c: Case) => Math.min(...c.series.TipClrnc1.slice(DATA.samples / 3, (2 * DATA.samples) / 3)) - DATA.towerRadius;

  function drawSide() {
    const { g, w, h } = size(side, 240);
    const a = current(), b = reference();
    const scale = (h - 24) / 125, tx = w * 0.72, Y = (z: number) => h - 14 - z * scale, X = (x: number) => tx + x * scale * 3;
    g.strokeStyle = '#41607f'; g.beginPath(); g.moveTo(0, Y(0)); g.lineTo(w, Y(0)); g.stroke();
    g.fillStyle = 'rgba(190,205,225,0.6)';
    g.beginPath(); g.moveTo(X(-3.57), Y(0)); g.lineTo(X(3.57), Y(0)); g.lineTo(X(2.36), Y(111)); g.lineTo(X(-2.36), Y(111)); g.fill();
    g.fillRect(X(-8.7), Y(118), X(5) - X(-8.7), 8 * scale);
    const blade = (c: Case, colour: string, dash: number[]) => {
      const gap = clearance(c) + DATA.towerRadius;
      g.strokeStyle = colour; g.lineWidth = 3; g.setLineDash(dash); g.beginPath();
      g.moveTo(X(-8.7), Y(115)); g.quadraticCurveTo(X(-10.5), Y(72), X(-gap), Y(31)); g.stroke(); g.setLineDash([]); g.lineWidth = 1;
    };
    if (b) blade(b, REF, [5, 4]);
    blade(a, BLADE[0], []);
    g.fillStyle = '#8aa0b8'; g.textAlign = 'left';
    g.fillText('side view at closest passage', 8, 14);
    g.fillText('horizontal scale ×3 · blade shape schematic', 8, 28);
    g.fillText('wind →', 8, 44);
  }

  function info() {
    const a = current(), b = reference();
    const lines = [`Tip to tower surface, blade 1: ${clearance(a).toFixed(2)} m` + (b ? `   (reference ${clearance(b).toFixed(2)} m)` : ''),
      `Mean shaft tilt moment: ${(a.harm.LSSTipMys[0] * Math.sign(a.series.LSSTipMys.reduce((x, y) => x + y, 0)) / 1000).toFixed(2)} MNm`,
      `Rotor speed ${DATA.rpm} rpm · 1P = ${(DATA.rpm / 60).toFixed(3)} Hz`];
    readout.replaceChildren(...lines.map((t) => el('div', '', t)));
  }

  function build() {
    const t = TABS[tab];
    tabs.replaceChildren(...TABS.map((x, i) => {
      const b = el('button', i === tab ? 'on' : '', `${i + 1} · ${x.title}`);
      b.onclick = () => { tab = i; s = { ...BASE, ...TABS[i].start }; build(); };
      return b;
    }));
    const choice = (label: string, options: [string, string][], value: string, set: (v: string) => void) => {
      const wrap = el('label', 'exp-ctl', label), sel = el('select');
      options.forEach(([v, name]) => sel.add(new Option(name, v, false, v === value)));
      sel.onchange = () => { set(sel.value); build(); };
      wrap.append(sel);
      return wrap;
    };
    const flag = (label: string, value: boolean, set: (v: boolean) => void) =>
      choice(label, [['1', 'on'], ['0', 'off']], value ? '1' : '0', (v) => set(v === '1'));
    const items: HTMLElement[] = t.controls.map((c) => {
      if (c === 'point') return choice('Operating point', [['9', '9 m/s, pitch 0°'], ['15', '15 m/s, pitch 13.3°']], s.point, (v) => { s.point = v; });
      if (c === 'shear4') return choice('Shear exponent', [['-0.2', '−0.2 (negative)'], ['0', '0 (uniform)'], ['0.2', '+0.2'], ['0.4', '+0.4']], String(s.shear), (v) => { s.shear = Number(v); });
      if (c === 'shear2') return choice('Shear exponent', [['0', '0 (uniform)'], ['0.2', '+0.2']], String(s.shear), (v) => { s.shear = Number(v); });
      if (c === 'tower') return flag('Tower influence', s.tower, (v) => { s.tower = v; });
      if (c === 'flex') return flag('Flexible tower', s.flex, (v) => { s.flex = v; });
      if (c === 'gravity') return flag('Gravity', s.gravity, (v) => { s.gravity = v; });
      return flag('Heavier blade 1 (+2 %)', s.imbalance, (v) => { s.imbalance = v; });
    });
    items.push(choice('Playback', [['0.1', '0.1×'], ['0.25', '0.25×'], ['0.5', '0.5×'], ['1', '1× real time'], ['0', 'paused']], String(speed), (v) => { speed = Number(v); }));
    if (t.refName) items.push(el('span', 'exp-ref', `Grey dashed: ${t.refName}`));
    controls.replaceChildren(...items);
    ask.textContent = t.ask;
    limits.textContent = t.limits;
    canvases = t.plots.map((p) => ({ c: el('canvas'), p, spec: p.spectrum ? el('canvas') : null }));
    right.replaceChildren(...canvases.map(({ c, p, spec }) => {
      const block = el('div', 'exp-plot'), row = el('div', spec ? 'exp-row two' : 'exp-row');
      row.append(c);
      if (spec) row.append(spec);
      block.append(el('h4', '', `${p.title} [${p.unit}] — versus azimuth of blade 1${spec ? ' · rotor harmonics' : ''}`), row);
      return block;
    }));
    info();
    canvases.forEach(({ p, spec }) => { if (spec) requestAnimationFrame(() => spectrum(spec, p)); });
  }

  const frame = (now: number) => {
    if (screen.hidden) { running = false; return; }
    psi = (psi + Math.min(now - last, 100) / 1000 * speed * DATA.rpm * 6) % 360;
    last = now;
    drawRotor();
    drawSide();
    canvases.forEach(({ c, p }) => timePlot(c, p));
    requestAnimationFrame(frame);
  };
  const toggle = (on: boolean) => {
    screen.hidden = !on;
    if (on && !running) { running = true; build(); last = performance.now(); requestAnimationFrame(frame); }
  };
  open.onclick = () => toggle(true);
  close.onclick = () => toggle(false);
  explain.onclick = () => openGuide(TABS[tab].topic);
}
