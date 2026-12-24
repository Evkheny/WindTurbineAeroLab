/** DOM wiring: controls, inspector, engineering plots, timeline, export and import. */
import { CFG, R, lut, ALPHA } from '../physics/turbine.ts';
import { SI, BI, RI, secIdx, bladeIdx, type SimData, type SimParams } from '../physics/sim.ts';
import { spectrum, spectrogram } from '../physics/spectrum.ts';
import { SCENARIOS, scenario } from '../scenarios.ts';
import { linePlot, heatmap, type LineSpec } from './charts.ts';
import { START, TOTAL, TITLES, sceneOf } from '../cinematic/director.ts';
import { readTable, type Mapping } from '../io/import.ts';
import { buildDataset } from '../io/dataset.ts';
import type { SectionState } from '../render/section.ts';
import type { App, Mode } from '../app.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const BCOL = ['#35dfff', '#ffc23d', '#ff6adf'];

interface Qty { id: string; name: string; unit: string; sec?: keyof typeof SI; blade?: keyof typeof BI; rotor?: keyof typeof RI; scale?: number }
const QTY: Qty[] = [
  { id: 'azimuth', name: 'Azimuth', unit: 'deg', blade: 'azimuth' },
  { id: 'U', name: 'Local wind speed', unit: 'm/s', sec: 'U' },
  { id: 'alpha', name: 'Angle of attack', unit: 'deg', sec: 'alpha' },
  { id: 'cl', name: 'Lift coefficient', unit: '-', sec: 'cl' },
  { id: 'cd', name: 'Drag coefficient', unit: '-', sec: 'cd' },
  { id: 'cm', name: 'Moment coefficient', unit: '-', sec: 'cm' },
  { id: 'f', name: 'Separation state f (1 = attached)', unit: '-', sec: 'f' },
  { id: 'fn', name: 'Normal force', unit: 'kN/m', sec: 'fn', scale: 1e-3 },
  { id: 'ft', name: 'Tangential force', unit: 'kN/m', sec: 'ft', scale: 1e-3 },
  { id: 'aeroFlap', name: 'Root flapwise moment (aero)', unit: 'MN·m', blade: 'aeroFlap', scale: 1e-6 },
  { id: 'aeroEdge', name: 'Root edgewise moment (aero)', unit: 'MN·m', blade: 'aeroEdge', scale: 1e-6 },
  { id: 'aeroTors', name: 'Root torsion moment (aero)', unit: 'kN·m', blade: 'aeroTors', scale: 1e-3 },
  { id: 'flap', name: 'Root flapwise moment (total structural)', unit: 'MN·m', blade: 'flap', scale: 1e-6 },
  { id: 'edge', name: 'Root edgewise moment (total structural)', unit: 'MN·m', blade: 'edge', scale: 1e-6 },
  { id: 'tipFlap', name: 'Tip flapwise displacement', unit: 'm', blade: 'tipFlap' },
  { id: 'tipAcc', name: 'Tip flapwise acceleration', unit: 'm/s²', blade: 'tipAcc' },
  { id: 'power', name: 'Aerodynamic power (rotor)', unit: 'MW', rotor: 'power', scale: 1e-6 },
  { id: 'torque', name: 'Aerodynamic torque (rotor)', unit: 'MN·m', rotor: 'torque', scale: 1e-6 },
  { id: 'thrust', name: 'Rotor thrust', unit: 'kN', rotor: 'thrust', scale: 1e-3 },
  { id: 'tilt', name: 'Rotor tilt moment (aero)', unit: 'MN·m', rotor: 'tilt', scale: 1e-6 },
  { id: 'yawM', name: 'Rotor yaw moment (aero)', unit: 'MN·m', rotor: 'yawM', scale: 1e-6 },
];

export class UI {
  private app: App;
  private tab = 'time';
  private dataKey = 0;
  private lastData: SimData | null = null;
  private frameCount = 0;
  private timer = 0;
  private rec: MediaRecorder | null = null;
  private sliders: { sync: () => void }[] = [];

  constructor(app: App) {
    this.app = app;
    for (const s of SCENARIOS) $<HTMLSelectElement>('scenario').add(new Option(s.name, s.id));
    this.buildControls();
    this.bind();
  }

  static stateName(st: SectionState): [string, string] {
    if (st.tau >= 0 && st.cv > 0.05) return ['Dynamic stall', '#ff3b47'];
    if (st.f < 0.4) return ['Separated', '#ff3b47'];
    if (st.f < 0.7) return ['Partial separation', '#ff8a2a'];
    if (st.f < 0.86) return ['Trailing-edge separation', '#ffc23d'];
    return ['Attached flow', '#2ee6c8'];
  }

  private slider(host: string, label: string, get: () => number, set: (v: number) => void, min: number, max: number, step: number, unit = '', recompute = true) {
    const l = document.createElement('label');
    l.className = 'slider';
    l.innerHTML = `<span>${label}</span><output></output><input type="range" min="${min}" max="${max}" step="${step}">`;
    const inp = l.querySelector('input')!, out = l.querySelector('output')!;
    const sync = () => { inp.value = String(get()); out.textContent = `${+get().toFixed(3)} ${unit}`; };
    inp.oninput = () => {
      set(+inp.value); sync();
      if (recompute) { clearTimeout(this.timer); this.timer = window.setTimeout(() => this.app.recompute(), 350); }
    };
    $(host).appendChild(l);
    this.sliders.push({ sync });
    sync();
  }

  private check(host: string, label: string, get: () => boolean, set: (v: boolean) => void) {
    const l = document.createElement('label');
    l.className = 'check';
    l.innerHTML = `<input type="checkbox"> ${label}`;
    const inp = l.querySelector('input')!;
    inp.onchange = () => set(inp.checked);
    $(host).appendChild(l);
    this.sliders.push({ sync: () => (inp.checked = get()) });
    inp.checked = get();
  }

  private buildControls() {
    const a = this.app;
    const p = <K extends keyof SimParams>(k: K) => [() => a.params[k] as number, (v: number) => { (a.params as unknown as Record<string, number>)[k] = v; }] as const;
    const sl = (host: string, label: string, k: keyof SimParams, min: number, max: number, step: number, unit = '') => this.slider(host, label, ...p(k), min, max, step, unit);
    for (const [label, key] of [['Wind particles', 'particles'], ['Wake envelope', 'wake'], ['Rotor wind map', 'disk']] as const)
      this.check('display', label, () => a.view[key] > 0, (v) => (a.view[key] = v ? (key === 'disk' ? 1 : 0.8) : 0));
    for (const [label, key] of [['Force vectors', 'vectors'], ['Moment diagrams', 'diagrams'], ['Root moment arrows', 'moments'], ['Undeformed reference', 'ghost'], ['Section flow field', 'flow'], ['Velocity triangle', 'triangle'], ['Section forces', 'forces'], ['Upstream turbine', 'upstream']] as const)
      this.check('display', label, () => a.view[key], (v) => (a.view[key] = v));
    const sel = (label: string, opts: [string, string][], get: () => string, set: (v: string) => void) => {
      const l = document.createElement('label');
      l.className = 'check';
      l.innerHTML = `${label}<select></select>`;
      const s = l.querySelector('select')!;
      for (const [v, t] of opts) s.add(new Option(t, v));
      s.onchange = () => set(s.value);
      $('display').appendChild(l);
      this.sliders.push({ sync: () => (s.value = get()) });
      s.value = get();
    };
    sel('Blade colour', [['none', 'Paint'], ['alpha', 'Angle of attack'], ['sep', 'Separation'], ['cl', 'Lift coefficient']], () => a.view.color, (v) => { a.view.color = v as never; a.view.colorMix = 1; });
    sel('Deformation', [['1', 'Real'], ['5', '×5'], ['10', '×10'], ['20', '×20']], () => String(a.view.amp), (v) => { a.view.amp = +v; if (+v > 1) { a.view.ghost = true; this.syncDisplay(); } });

    sl('ctlWind', 'Free-stream wind speed', 'uinf', 5, 20, 0.1, 'm/s');
    sl('ctlWind', 'Wind direction', 'windDir', -8, 8, 0.5, '°');
    sl('ctlWind', 'Wind shear exponent', 'shear', 0, 0.4, 0.01);
    sl('ctlWind', 'Wind veer across rotor', 'veer', -15, 15, 1, '°');
    sl('ctlWind', 'Turbulence intensity', 'ti', 0, 0.2, 0.01);
    sl('ctlWind', 'Random seed', 'seed', 1, 50, 1);
    sl('ctlWind', 'Yaw misalignment', 'yaw', -25, 25, 1, '°');
    sl('ctlWind', 'Turbine spacing', 'spacingD', 3, 10, 0.25, 'D');
    sl('ctlWind', 'Wake lateral offset', 'lateralD', -1.5, 1.5, 0.05, 'D');
    sl('ctlWind', 'Wake vertical offset', 'verticalD', -0.5, 0.5, 0.05, 'D');
    sl('ctlWind', 'Upstream thrust coefficient', 'ct', 0.3, 0.9, 0.01);
    sl('ctlWind', 'Wake deficit factor', 'deficitScale', 0, 1.5, 0.05, '×');
    sl('ctlWind', 'Wake width factor', 'widthScale', 0.7, 1.6, 0.05, '×');
    sl('ctlWind', 'Wake meandering', 'meander', 0, 0.15, 0.005, 'D');
    sl('ctlOp', 'Rotor speed', 'rpm', 4, 11, 0.01, 'rpm');
    sl('ctlOp', 'Collective pitch', 'pitch', -3, 30, 0.25, '°');
    this.check('ctlOp', 'Limit to rated power with collective pitch', () => a.params.autoPitch, (v) => { a.params.autoPitch = v; a.recompute(); });
    for (let b = 0; b < 3; b++) this.slider('ctlOp', `Individual pitch B${b + 1}`, () => a.params.ipc[b], (v) => { const c = [...a.params.ipc] as [number, number, number]; c[b] = v; a.params.ipc = c; }, -5, 5, 0.25, '°');
    sl('ctlOp', 'Structural damping factor', 'dampingScale', 0.2, 8, 0.1, '×');
    this.check('ctlOp', 'Unsteady aerodynamics (dynamic stall)', () => a.params.unsteady, (v) => { a.params.unsteady = v; a.recompute(); });
  }

  syncDisplay() { for (const s of this.sliders) s.sync(); }

  private bind() {
    const a = this.app;
    $('modes').onclick = (e) => { const m = (e.target as HTMLElement).dataset.mode; if (m) a.setMode(m as Mode); };
    $<HTMLSelectElement>('scenario').onchange = (e) => {
      const id = (e.target as HTMLSelectElement).value;
      if (a.mode === 'cinematic') a.setMode('interactive');
      a.selectScenario(id);
    };
    $('envBtn').onclick = () => { if (a.mode === 'cinematic') a.setMode('interactive'); a.view.env = a.view.env > 0.5 ? 0 : 1; a.view.upstream = true; };
    $<HTMLSelectElement>('quality').onchange = (e) => a.setQuality((e.target as HTMLSelectElement).value);
    $('shot').onclick = () => this.screenshot();
    $('rec').onclick = () => this.record();
    $('diagBtn').onclick = () => { const d = $('diag'); d.style.display = d.style.display === 'block' ? 'none' : 'block'; };
    $('fsBtn').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen());
    $('hideBtn').onclick = () => document.body.classList.toggle('noui');
    $('play').onclick = () => { a.playing = !a.playing; a.frozen = false; };
    $<HTMLSelectElement>('rate').onchange = (e) => (a.rate = +(e.target as HTMLSelectElement).value);
    $<HTMLInputElement>('scrub').oninput = (e) => {
      const v = +(e.target as HTMLInputElement).value;
      if (a.mode === 'cinematic') a.filmT = v * TOTAL; else a.simT = v * a.data.duration;
    };
    TITLES.forEach((t, i) => {
      const b = document.createElement('button');
      b.textContent = String(i + 1);
      b.title = t;
      b.onclick = () => { if (a.mode !== 'cinematic') a.setMode('cinematic'); a.filmT = START[i] + 0.01; };
      $('chapters').appendChild(b);
    });
    $('bladeSel').onclick = (e) => { const b = (e.target as HTMLElement).dataset.b; if (b !== undefined) a.blade = +b; };
    $<HTMLInputElement>('secSel').oninput = (e) => (a.sec = +(e.target as HTMLInputElement).value);
    document.querySelector('.actions')!.addEventListener('click', (e) => {
      const act = (e.target as HTMLElement).dataset.act;
      if (act === 'followBlade') { a.followBlade(); this.syncDisplay(); }
      else if (act === 'followAirfoil') a.followAirfoil();
      else if (act === 'freeze') { a.frozen = !a.frozen; a.playing = true; (e.target as HTMLElement).classList.toggle('on', a.frozen); if (a.frozen) this.toast('Rotor frozen. Change collective pitch to see the velocity triangle respond.'); }
      else if (act === 'maxAoA') a.find('aoa');
      else if (act === 'stall') a.find('stall');
      else if (act === 'maxM') a.find('moment');
      else if (act === 'cmpB') $('compare').classList.toggle('hidden');
      else if (act === 'cmpS') { a.compareSections = !a.compareSections; a.secB = a.sec < 20 ? 32 : 10; a.bladeB = a.blade; if (a.compareSections) this.toast('Inset: second section of the same blade. Press B to change its blade, [ ] to move it.'); }
      else if (act === 'resetCam') { a.resetCamera(); this.syncDisplay(); }
      else if (act === 'resetSim') { a.simT = 0; a.playing = true; a.frozen = false; a.rate = 1; $<HTMLSelectElement>('rate').value = '1'; a.selectScenario(a.scenarioId).then(() => this.syncDisplay()); }
    });
    document.querySelector('[data-close="compare"]')!.addEventListener('click', () => $('compare').classList.add('hidden'));
    $('engTabs').onclick = (e) => { const t = (e.target as HTMLElement).dataset.tab; if (t) { this.tab = t; this.dataKey++; this.eng(); } };
    for (const q of QTY) { $('qty').appendChild(new Option(q.name, q.id)); }
    for (const s of SCENARIOS) $('qtyB').appendChild(new Option('B: ' + s.name, s.id));
    $<HTMLSelectElement>('qty').value = 'alpha';
    $<HTMLSelectElement>('qtyB').value = 'stall';
    $('qty').onchange = () => { this.dataKey++; };
    $('qtyB').onchange = async () => { const id = $<HTMLSelectElement>('qtyB').value; if (!a.sets.has(id)) a.sets.set(id, await a.solve(scenario(id).params)); this.dataKey++; };
    $('engMin').onclick = () => $('eng').classList.toggle('min');
    $('csv').onclick = () => this.exportCsv();
    $('csvSec').onclick = () => this.exportSectionCsv();
    $('plotPng').onclick = () => { this.tabShot(); };
    $('doImport').onclick = () => this.import();
    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (k === ' ') { e.preventDefault(); $('play').click(); }
      else if (k === 'h') document.body.classList.toggle('noui');
      else if (k === 'f') $('fsBtn').click();
      else if (k === 'd') $('diagBtn').click();
      else if (k === 'v') $('envBtn').click();
      else if (k === 'p') this.screenshot();
      else if (k === '1' || k === '2' || k === '3') a.blade = +k - 1;
      else if (k === 'b') a.bladeB = (a.bladeB + 1) % 3;
      else if (k === '[') a.secB = Math.max(4, a.secB - 2);
      else if (k === ']') a.secB = Math.min(39, a.secB + 2);
      else if (k === 'r') a.resetCamera();
      else if (k === 'arrowright' || k === 'arrowleft') {
        const s = k === 'arrowright' ? 1 : -1;
        if (a.mode === 'cinematic') a.filmT = Math.min(TOTAL - 0.01, Math.max(0, a.filmT + 5 * s)); else a.simT += 0.05 * s;
      }
    });
  }

  onMode() {
    const a = this.app, cine = a.mode === 'cinematic';
    for (const b of $('modes').querySelectorAll('button')) b.classList.toggle('on', (b as HTMLElement).dataset.mode === a.mode);
    for (const id of ['controls', 'inspector']) $(id).classList.toggle('hidden', cine);
    $('eng').classList.toggle('hidden', a.mode !== 'engineering');
    $('caption').classList.toggle('hidden', !cine);
    $('side').classList.toggle('hidden', true);
    $('compare').classList.add('hidden');
    $('chapters').classList.remove('hidden');
    $<HTMLSelectElement>('rate').value = String(a.rate);
    this.syncDisplay();
    this.onData();
  }

  onData() {
    this.dataKey++;
    $<HTMLSelectElement>('scenario').value = this.app.scenarioId;
    this.syncDisplay();
  }

  busy(on: boolean) { $('busy').classList.toggle('hidden', !on); if (!on) { this.progress(0); this.dataKey++; } }
  progress(f: number) { $('bar').style.width = `${f * 100}%`; }
  toast(msg: string) {
    const c = $('busy');
    c.classList.remove('hidden');
    c.innerHTML = `${msg}<i id="bar"></i>`;
    clearTimeout((c as unknown as { t: number }).t);
    (c as unknown as { t: number }).t = window.setTimeout(() => { c.classList.add('hidden'); c.innerHTML = 'Solving aero-elastic model…<i id="bar"></i>'; }, 3200);
  }

  update(d: SimData, k: number) {
    const a = this.app;
    this.frameCount++;
    if (d !== this.lastData) { this.lastData = d; this.dataKey++; }
    const cine = a.mode === 'cinematic';
    const tm = cine ? a.filmT / TOTAL : ((a.simT % d.duration) + d.duration) % d.duration / d.duration;
    if (document.activeElement !== $('scrub')) $<HTMLInputElement>('scrub').value = String(tm);
    const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    $('clock').textContent = cine ? `${fmt(a.filmT)} / ${fmt(TOTAL)}` : `t ${(tm * d.duration).toFixed(2)} s · ψ1 ${d.blade[bladeIdx(k, 0, BI.azimuth)].toFixed(0)}°`;
    $('play').textContent = a.playing ? '❚❚' : '▶';
    const sc = scenario(a.shot ? a.shot.dataset : a.scenarioId);
    const note = a.external ? 'External data' : a.data === a.sets.get('custom') ? 'Custom parameters' : sc.note;
    if ($('scName').textContent !== note) $('scName').textContent = note;
    $('envBtn').textContent = a.view.env > 0.5 ? 'Realistic' : 'Scientific';
    $('chapters').querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', cine && sceneOf(a.filmT) === i));
    const diag = $('diag');
    if (diag.style.display === 'block' && this.frameCount % 15 === 0) {
      const mem = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory;
      const c = a.renderer.domElement;
      diag.textContent = `FPS ${a.stats.fps.toFixed(0)}   frame ${a.stats.ms.toFixed(1)} ms\ndraw calls ${a.stats.calls}   triangles ${(a.stats.tris / 1000).toFixed(0)}k\nparticles ${a.particleCount()}\nrender ${c.width}×${c.height} (scale ${a.renderScale.toFixed(2)})\nJS heap ${mem ? (mem.usedJSHeapSize / 1048576).toFixed(0) + ' MB' : 'n/a'}\nquality ${a.quality}\nGPU ${a.gpuName.slice(0, 60)}`;
    }
    this.legend();
    if (a.shot) this.cinePanels(d, k);
    else {
      this.inspector(d, k);
      if (a.mode === 'engineering' && this.frameCount % 3 === 0) this.eng();
      if (!$('compare').classList.contains('hidden') && this.frameCount % 4 === 0) this.compare(d, k);
    }
  }

  private legend() {
    const a = this.app, v = a.shot ? a.shot.view : a.view;
    const bar = (g: string, name: string, lo: string, hi: string) => `<div><span>${name}</span><em>${lo}</em><i style="background:linear-gradient(90deg,${g})"></i><em>${hi}</em></div>`;
    const ramp = '#1b3a8a,#1791d0,#2ee6c8,#f2d15a,#ff8a2a,#ff2d3d';
    let html = '';
    if (v.color !== 'none' && v.colorMix > 0.5 && v.airfoil < 0.5) {
      html += v.color === 'alpha' ? bar(ramp, 'Blade: angle of attack', '−2°', '18°') : v.color === 'cl' ? bar(ramp, 'Blade: lift coefficient', '0', '2') : bar(ramp, 'Blade: flow separation', 'attached', 'separated');
    }
    if (v.disk > 0.5) html += bar('#730d8c,#0d59e6,#33f2d9', 'Disc: wind / free stream', '0.66', '1.08');
    if (v.airfoil > 0.9 && v.flow) html += '<div><span style="color:#2fd0ff">■ suction-side flow</span><span style="color:#8a96ff">■ pressure-side flow</span><span style="color:#ffa126">■ separated</span><span style="color:#ff5a46">■ reverse flow</span></div>';
    const el = $('legend');
    el.classList.toggle('hidden', !html);
    if (el.dataset.h !== html) { el.innerHTML = html; el.dataset.h = html; }
  }

  private inspector(d: SimData, k: number) {
    const a = this.app, st = a.sectionState(d, k, a.blade, a.sec), s = a.secs[a.sec];
    $('bladeSel').querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', i === a.blade));
    $<HTMLInputElement>('secSel').value = String(a.sec);
    $('secOut').textContent = `r ${s.r.toFixed(1)} m (${(s.mu * 100).toFixed(0)} %)`;
    const have = (ch: keyof typeof SI) => Number.isFinite(d.sec[secIdx(d, k, a.blade, a.sec, SI[ch])]);
    const [name, col] = have('f') ? UI.stateName(st) : ['Separation not available', '#93aac0'];
    const badge = $('status');
    badge.textContent = name; badge.style.color = col;
    if (this.frameCount % 4) return this.polar(d, k, st);
    const g = (ch: keyof typeof SI, dg = 2, sc = 1) => (have(ch) ? (d.sec[secIdx(d, k, a.blade, a.sec, SI[ch])] * sc).toFixed(dg) : 'n/a');
    const rows: [string, string][] = [
      ['Azimuth [°]', d.blade[bladeIdx(k, a.blade, BI.azimuth)].toFixed(0)],
      ['Chord [m] · t/c', `${s.chord.toFixed(2)} · ${(s.tc * 100).toFixed(0)} %`],
      ['Wind U [m/s]', g('U')], ['Axial rel. [m/s]', g('Va')], ['Tangential rel. [m/s]', g('Vt')], ['Relative V [m/s]', g('Vrel')],
      ['Induced axial [m/s]', Number.isFinite(d.induction[a.sec]) ? d.induction[a.sec].toFixed(2) : 'n/a'],
      ['Axial / tang. induction', Number.isFinite(d.induction[a.sec]) ? `${(d.induction[a.sec] / Math.max(1, st.U)).toFixed(3)} / ${(d.inductionT[a.sec] / Math.max(1, st.omr)).toFixed(3)}` : 'n/a'],
      ['Inflow φ [°]', g('phi')], ['Twist [°]', s.twist.toFixed(2)], ['Pitch [°]', st.pitch.toFixed(2)], ['Elastic torsion [°]', g('tors', 3)],
      ['Angle of attack [°]', g('alpha')], ['Reynolds [10⁶]', have('Vrel') ? (CFG.airDensity * st.Vrel * s.chord / CFG.airViscosity / 1e6).toFixed(1) : 'n/a'],
      ['Cl · Cd', `${g('cl')} · ${g('cd', 3)}`], ['Cm', g('cm', 3)], ['Separation f', g('f')],
      ['Normal · tang. [kN/m]', `${g('fn', 2, 1e-3)} · ${g('ft', 2, 1e-3)}`], ['Pitching moment [kN·m/m]', g('m', 2, 1e-3)],
    ];
    $('vals').innerHTML = rows.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td></tr>`).join('');
    this.polar(d, k, st);
  }

  private hyst(d: SimData, k: number, b: number, i: number, ch: 'cl' | 'cd' | 'cm', cv: HTMLCanvasElement, title: string) {
    const s = this.app.secs[i];
    const xs = ALPHA.filter((v) => v >= -6 && v <= 28);
    const table = ch === 'cl' ? s.cl : ch === 'cd' ? s.cd : s.cm;
    const lag = Math.min(k, Math.round(3.5 / d.dt));
    const tx: number[] = [], ty: number[] = [];
    for (let j = k - lag; j <= k; j += 2) { tx.push(d.sec[secIdx(d, j, b, i, SI.alpha)]); ty.push(d.sec[secIdx(d, j, b, i, SI[ch])]); }
    // whole-record envelope fixes the axes so the loop does not rescale
    let lo = 1e9, hi = -1e9, a0 = 1e9, a1 = -1e9;
    for (let j = 0; j < d.n; j += 9) {
      const v = d.sec[secIdx(d, j, b, i, SI[ch])], al = d.sec[secIdx(d, j, b, i, SI.alpha)];
      lo = Math.min(lo, v); hi = Math.max(hi, v); a0 = Math.min(a0, al); a1 = Math.max(a1, al);
    }
    if (!Number.isFinite(lo + a0)) { lo = 0; hi = 1; a0 = 0; a1 = 20; }
    linePlot(cv, {
      key: `h${ch}${this.dataKey}-${b}-${i}`, title, xlabel: 'α [°]', xlim: [a0 - 2, a1 + 2], ylim: [lo - 0.1 * (hi - lo), hi + 0.15 * (hi - lo)],
      series: [{ x: xs, y: xs.map((v) => lut(table, v)), color: 'rgba(170,195,215,.65)', name: 'static', dash: [4, 3] }],
      trail: [{ x: tx, y: ty, color: ch === 'cl' ? '#35dfff' : ch === 'cd' ? '#ff8a2a' : '#ff6adf' }],
      markers: [{ x: tx[tx.length - 1], y: ty[ty.length - 1], color: '#ffffff' }],
    });
  }

  private polar(d: SimData, k: number, _st: SectionState) {
    this.hyst(d, k, this.app.blade, this.app.sec, 'cl', $<HTMLCanvasElement>('polar'), 'Cl versus AoA (last 3.5 s)');
  }

  private series(d: SimData, q: Qty, b: number, sec: number, step = 4) {
    const x: number[] = [], y: number[] = [];
    if (q.rotor) {   // one rotor signal, not one per blade
      if (b === 0) for (let k = 0; k < d.n; k += step) { x.push(k * d.dt); y.push(d.rotor[k * 7 + RI[q.rotor]] * (q.scale ?? 1)); }
      return { x, y, color: '#ffffff', name: b === 0 ? 'rotor' : undefined, width: 1.1 };
    }
    for (let k = 0; k < d.n; k += step) {
      x.push(k * d.dt);
      y.push((q.sec ? d.sec[secIdx(d, k, b, sec, SI[q.sec])] : d.blade[bladeIdx(k, b, BI[q.blade!])]) * (q.scale ?? 1));
    }
    return { x, y, color: BCOL[b], name: `B${b + 1}`, width: 1.1 };
  }

  private cinePanels(d: SimData, k: number) {
    const a = this.app, shot = a.shot!;
    if ($('capT').textContent !== shot.title || $('capX').textContent !== shot.text) {
      $('capK').textContent = `Scene ${shot.scene + 1} of 9${shot.dataset === 'stall' ? ' · didactic stall case' : ''}`;
      $('capT').textContent = shot.title;
      $('capX').textContent = shot.text;
    }
    const side = $('side');
    side.classList.toggle('hidden', !shot.charts);
    if (!shot.charts || this.frameCount % 2) return;
    const cv = [$<HTMLCanvasElement>('c1'), $<HTMLCanvasElement>('c2'), $<HTMLCanvasElement>('c3')];
    const tNow = ((a.simT % d.duration) + d.duration) % d.duration;
    const window4: [number, number] = [Math.max(0, tNow - 6), Math.max(6, tNow + 2)];
    if (shot.charts === 'hysteresis') {
      this.hyst(d, k, a.blade, a.sec, 'cl', cv[0], 'Lift coefficient Cl');
      this.hyst(d, k, a.blade, a.sec, 'cd', cv[1], 'Drag coefficient Cd');
      this.hyst(d, k, a.blade, a.sec, 'cm', cv[2], 'Moment coefficient Cm');
    } else if (shot.charts === 'history') {
      // previous (previous blade passage) versus current values
      const prevK = a.frameOf(d, a.simT - 60 / d.params.rpm / 2);
      ['U', 'alpha', 'Vrel'].forEach((id, j) => {
        const q = QTY.find((z) => z.id === id) ?? { id, name: 'Relative velocity', unit: 'm/s', sec: 'Vrel' as const };
        const s = this.series(d, q, a.blade, a.sec, 2);
        const at = (i: number) => d.sec[secIdx(d, i, a.blade, a.sec, SI[q.sec!])];
        linePlot(cv[j], { key: `t${id}${this.dataKey}-${Math.floor(tNow / 2)}`, title: `${q.name}: now ${at(k).toFixed(1)} · half rev. ago ${at(prevK).toFixed(1)} ${q.unit}`, series: [{ ...s, name: undefined }], xlim: window4, cursorX: tNow, markers: [{ x: tNow, y: at(k), color: '#fff' }, { x: (prevK * d.dt), y: at(prevK), color: '#93aac0' }] });
      });
    } else if (shot.charts === 'summary') {
      ['aeroFlap', 'aeroEdge', 'aeroTors'].forEach((id, j) => {
        const q = QTY.find((z) => z.id === id)!;
        linePlot(cv[j], { key: `s${id}${this.dataKey}-${Math.floor(tNow / 2)}`, title: `${q.name} [${q.unit}]`, series: [0, 1, 2].map((b) => this.series(d, q, b, 0, 3)), xlim: [Math.max(0, tNow - 10), Math.max(10, tNow + 2)], cursorX: tNow });
      });
    } else {
      const q = QTY.find((z) => z.id === 'tipFlap')!;
      linePlot(cv[0], { key: `v${this.dataKey}-${Math.floor(tNow / 2)}`, title: 'Tip flapwise displacement [m]', series: [0, 1, 2].map((b) => this.series(d, q, b, 0, 3)), xlim: [Math.max(0, tNow - 16), Math.max(16, tNow + 3)], cursorX: tNow });
      this.spectra(d, cv[1], cv[2]);
    }
  }

  private spectra(d: SimData, psdCv: HTMLCanvasElement, sgCv: HTMLCanvasElement) {
    const a = this.app;
    const q = QTY.find((z) => z.id === 'aeroFlap')!;
    const flap = this.series(d, { ...QTY.find((z) => z.id === 'tipFlap')! }, a.blade, 0, 1).y;
    const load = this.series(d, q, a.blade, 0, 1).y;
    const P = d.params.rpm / 60;
    const s1 = spectrum(flap, d.duration), s2 = spectrum(load, d.duration);
    const lg = (v: Float64Array) => Array.from(v, (x) => Math.log10(x + 1e-9));
    linePlot(psdCv, {
      key: `psd${this.dataKey}-${a.blade}`, title: 'PSD (log10): response and excitation', xlabel: 'Hz', xlim: [0, 2.2], ylim: [-7, 2.5],
      series: [{ x: s1.f, y: lg(s1.psd), color: BCOL[a.blade], name: 'tip flap [m²/Hz]' }, { x: s2.f, y: lg(s2.psd), color: '#7f93a8', name: 'root Mflap [(MN·m)²/Hz]' }],
      vlines: [...[1, 2, 3, 6, 9].map((n) => ({ x: n * P, label: `${n}P`, color: 'rgba(255,194,61,.75)' })), { x: CFG.structure.modes[0].freq, label: 'F1', color: '#2ee6c8' }, { x: CFG.structure.modes[2].freq, label: 'E1', color: '#2ee6c8' }],
    });
    const sg = spectrogram(flap, d.duration, 2.2);
    let top = -1e9;
    for (const v of sg.z) top = Math.max(top, v);
    heatmap(sgCv, { key: `sg${this.dataKey}-${a.blade}`, title: 'Spectrogram of tip flap [dB]', z: sg.z, nx: sg.cols, ny: sg.rows, x: [0, d.duration], y: [0, sg.fmax], zlim: [top - 55, top], xlabel: 's', ylabel: 'Hz', cursorX: ((a.simT % d.duration) + d.duration) % d.duration });
  }

  private eng() {
    const a = this.app, d = a.data, e1 = $<HTMLCanvasElement>('e1'), e2 = $<HTMLCanvasElement>('e2');
    const q = QTY.find((z) => z.id === $<HTMLSelectElement>('qty').value)!;
    $('engTabs').querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', (b as HTMLElement).dataset.tab === this.tab));
    $('dataTab').classList.toggle('hidden', this.tab !== 'data');
    e1.classList.toggle('hidden', this.tab === 'data');
    e2.classList.toggle('hidden', this.tab === 'data');
    $('qty').classList.toggle('hidden', this.tab === 'freq' || this.tab === 'data');
    $('qtyB').classList.toggle('hidden', this.tab !== 'cmp');
    if (this.tab === 'data') return;
    const t = ((a.simT % d.duration) + d.duration) % d.duration;
    const T = 60 / d.params.rpm;
    const t0 = Math.floor(t / (4 * T)) * 4 * T;
    if (this.tab === 'time') {
      const spec = (sec: number, title: string, key: string): LineSpec => ({ key, title, xlabel: 's', series: [0, 1, 2].map((b) => this.series(d, q, b, sec, 2)), xlim: [t0, t0 + 4 * T], cursorX: t });
      linePlot(e1, spec(a.sec, `${q.name} [${q.unit}]${q.sec ? ` at r = ${a.secs[a.sec].r.toFixed(0)} m` : ''}`, `e1${this.dataKey}-${q.id}-${a.sec}-${t0}`));
      this.hyst(d, a.frameOf(d, a.simT), a.blade, a.sec, 'cl', e2, `Cl versus AoA, blade ${a.blade + 1}`);
    } else if (this.tab === 'maps') {
      const nx = 72;
      const rev = Math.floor(t / T) * T;
      const map = (qq: Qty) => {
        const z = new Float32Array(nx * d.ns);
        const om = d.params.rpm / 60 * 360;
        const az = ((om * t + a.blade * 120) % 360 + 360) % 360;
        for (let j = 0; j < nx; j++) {
          const k = a.frameOf(d, rev + ((j + 0.5) / nx * 360 - a.blade * 120 + 720) % 360 / om);
          for (let i = 0; i < d.ns; i++) z[j * d.ns + i] = d.sec[secIdx(d, k, a.blade, i, SI[qq.sec!])] * (qq.scale ?? 1);
        }
        return { z, az };
      };
      const first = q.sec ? q : QTY.find((z) => z.id === 'alpha')!;
      const second = QTY.find((z) => z.id === (first.id === 'f' ? 'alpha' : 'f'))!;
      for (const [cv, qq] of [[e1, first], [e2, second]] as const) {
        const m = map(qq);
        heatmap(cv, { key: `m${this.dataKey}-${qq.id}-${a.blade}-${Math.round(rev * 10)}`, title: `${qq.name} [${qq.unit}], blade ${a.blade + 1}`, z: m.z, nx, ny: d.ns, x: [0, 360], y: [d.r[0] / R, d.r[d.ns - 1] / R], xlabel: 'azimuth [°]', ylabel: 'r/R', cursorX: m.az, cursorY: a.secs[a.sec].mu, zlim: qq.id === 'f' ? [1, 0] : undefined });
      }
    } else if (this.tab === 'freq') this.spectra(d, e1, e2);
    else {
      const other = a.sets.get($<HTMLSelectElement>('qtyB').value);
      for (const [cv, dd, name, key] of [[e1, d, 'A: current', 'A'], [e2, other, 'B: ' + $<HTMLSelectElement>('qtyB').value, 'B']] as const) {
        if (!dd) continue;
        const tt = ((a.simT % dd.duration) + dd.duration) % dd.duration;
        linePlot(cv, { key: `c${key}${this.dataKey}-${q.id}-${a.sec}-${Math.floor(tt / 30)}`, title: `${name} · ${q.name} [${q.unit}] · seed ${dd.params.seed}`, series: [0, 1, 2].map((b) => this.series(dd, q, b, a.sec, 2)), xlim: [Math.floor(tt / 30) * 30, Math.floor(tt / 30) * 30 + 30], cursorX: tt });
      }
    }
  }

  private compare(d: SimData, k: number) {
    const a = this.app;
    const row = (name: string, f: (b: number) => number, dg = 2) => `<tr><td>${name}</td>${[0, 1, 2].map((b) => `<td>${Number.isFinite(f(b)) ? f(b).toFixed(dg) : 'n/a'}</td>`).join('')}</tr>`;
    const s = (ch: keyof typeof SI) => (b: number) => d.sec[secIdx(d, k, b, a.sec, SI[ch])];
    const bl = (ch: keyof typeof BI, sc = 1) => (b: number) => d.blade[bladeIdx(k, b, BI[ch])] * sc;
    $('cmpT').innerHTML = `<tr><th style="text-align:left">r = ${a.secs[a.sec].r.toFixed(0)} m</th><th>B1</th><th>B2</th><th>B3</th></tr>`
      + row('Azimuth [°]', bl('azimuth'), 0) + row('Wind [m/s]', s('U')) + row('AoA [°]', s('alpha')) + row('Cl', s('cl')) + row('Cd', s('cd'), 3) + row('Cm', s('cm'), 3)
      + row('Separation f', s('f')) + row('Root flap aero [MN·m]', bl('aeroFlap', 1e-6)) + row('Root edge aero [MN·m]', bl('aeroEdge', 1e-6))
      + row('Root flap total [MN·m]', bl('flap', 1e-6)) + row('Root edge total [MN·m]', bl('edge', 1e-6)) + row('Tip flap [m]', bl('tipFlap')) + row('Tip acc. [m/s²]', bl('tipAcc'));
  }

  private save(name: string, blob: Blob) {
    const l = document.createElement('a');
    l.href = URL.createObjectURL(blob);
    l.download = name;
    l.click();
    setTimeout(() => URL.revokeObjectURL(l.href), 4000);
  }

  /** 3-D view plus labels, caption and charts composed into one image */
  composite(): HTMLCanvasElement {
    const src = this.app.renderer.domElement;
    const c = document.createElement('canvas');
    c.width = innerWidth; c.height = innerHeight;
    const g = c.getContext('2d')!;
    g.drawImage(src, 0, 0, innerWidth, innerHeight);
    const visible = (el: Element) => getComputedStyle(el).display !== 'none' && !el.classList.contains('hidden');
    const box = (el: Element, edge: string) => {
      const r = el.getBoundingClientRect();
      g.fillStyle = 'rgba(8,15,30,.78)'; g.fillRect(r.left, r.top, r.width, r.height);
      g.fillStyle = edge; g.fillRect(r.left, r.top, 2, r.height);
      return r;
    };
    g.textBaseline = 'middle';
    for (const l of document.querySelectorAll<HTMLElement>('.label')) {
      if (!visible(l)) continue;
      const r = box(l, l.style.borderColor || '#35dfff');
      g.fillStyle = '#e8f1f8'; g.font = '12px Inter'; g.fillText(l.textContent ?? '', r.left + 8, r.top + r.height / 2, r.width - 10);
    }
    for (const id of ['side', 'caption']) {
      const el = $(id);
      if (!visible(el)) continue;
      const r = box(el, id === 'caption' ? '#35dfff' : 'transparent');
      if (id === 'side') for (const cv of el.querySelectorAll('canvas')) { const q = cv.getBoundingClientRect(); g.drawImage(cv, q.left, q.top, q.width, q.height); }
      else {
        g.textBaseline = 'top';
        g.fillStyle = '#35dfff'; g.font = '10px Inter'; g.fillText(($('capK').textContent ?? '').toUpperCase(), r.left + 16, r.top + 12);
        g.fillStyle = '#e8f1f8'; g.font = '300 20px Inter'; g.fillText($('capT').textContent ?? '', r.left + 16, r.top + 30);
        g.font = '12.5px Inter'; g.fillStyle = '#c3d6e6';
        let line = '', y = r.top + 62;
        for (const w of ($('capX').textContent ?? '').split(' ')) {
          if (g.measureText(line + w).width > r.width - 30) { g.fillText(line, r.left + 16, y); line = ''; y += 18; }
          line += w + ' ';
        }
        g.fillText(line, r.left + 16, y);
      }
    }
    g.font = '10px Inter'; g.textAlign = 'right'; g.textBaseline = 'bottom'; g.fillStyle = 'rgba(220,235,248,.7)';
    g.fillText('Reduced-order aerodynamic model · Illustrative flow visualization', innerWidth - 16, innerHeight - 12);
    return c;
  }

  private screenshot() {
    this.app.composer.render();
    this.composite().toBlob((b) => b && this.save('aerolab.png', b));
  }

  private record() {
    if (this.rec) { this.rec.stop(); this.rec = null; $('rec').classList.remove('on'); return; }
    const stream = this.app.renderer.domElement.captureStream(30);
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm', videoBitsPerSecond: 12e6 });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = () => this.save('aerolab.webm', new Blob(chunks, { type: 'video/webm' }));
    rec.start();
    this.rec = rec;
    $('rec').classList.add('on');
    this.toast('Recording the 3-D view (without HTML panels). Click again to stop.');
  }

  private tabShot() {
    this.tab = 'time';
    this.dataKey++;
    this.eng();
    for (const id of ['e1', 'e2']) $<HTMLCanvasElement>(id).toBlob((b) => b && this.save(`plot_${id}.png`, b));
  }

  private exportCsv() {
    const d = this.app.data;
    const keys = Object.keys(BI) as (keyof typeof BI)[];
    const head = ['time_s', ...Object.keys(RI), ...[1, 2, 3].flatMap((b) => keys.map((c) => `${c}_B${b}`))];
    const lines = [head.join(',')];
    for (let k = 0; k < d.n; k++) {
      const row: number[] = [k * d.dt];
      for (const c of Object.values(RI)) row.push(d.rotor[k * 7 + c]);
      for (let b = 0; b < 3; b++) for (const c of keys) row.push(d.blade[bladeIdx(k, b, BI[c])]);
      lines.push(row.map((v) => (Number.isFinite(v) ? +v.toPrecision(6) : '')).join(','));
    }
    this.save('aerolab_blades_rotor.csv', new Blob([lines.join('\n')], { type: 'text/csv' }));
  }

  private exportSectionCsv() {
    const d = this.app.data, i = this.app.sec, keys = Object.keys(SI) as (keyof typeof SI)[];
    const lines = [['time_s', ...[1, 2, 3].flatMap((b) => keys.map((c) => `${c}_B${b}`))].join(',')];
    for (let k = 0; k < d.n; k++) {
      const row: number[] = [k * d.dt];
      for (let b = 0; b < 3; b++) for (const c of keys) row.push(d.sec[secIdx(d, k, b, i, SI[c])]);
      lines.push(row.map((v) => (Number.isFinite(v) ? +v.toPrecision(6) : '')).join(','));
    }
    this.save(`aerolab_section_r${d.r[i].toFixed(0)}m.csv`, new Blob([lines.join('\n')], { type: 'text/csv' }));
  }

  private async import() {
    const a = this.app, rep = $('report');
    const df = $<HTMLInputElement>('fData').files?.[0], mf = $<HTMLInputElement>('fMap').files?.[0];
    if (!df || !mf) { rep.textContent = 'Select both a data file and a mapping JSON.'; return; }
    try {
      const table = await readTable(df);
      const { data, report } = buildDataset(table, JSON.parse(await mf.text()) as Mapping);
      rep.textContent = [report.ok ? 'LOADED' : 'REJECTED', ...report.messages, `Mapped signals: ${report.available.length}`, report.missing.length ? `Not available (shown as n/a, never invented): ${report.missing.join(', ')}` : ''].join('\n');
      if (data) { a.external = data; a.data = data; a.simT = 0; this.dataKey++; }
    } catch (e) { rep.textContent = `REJECTED\n${(e as Error).message}`; }
  }
}
