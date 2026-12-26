/** Live laboratory: camera, hands (drag, click, right-click), cards, cause chain and professor. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import type { App } from '../app.ts';
import { V, Arrow, clamp, lerp } from '../render/util.ts';
import { envUniforms } from '../render/environment.ts';
import { Labels, type Label } from '../ui/labels.ts';
import { Session, LIMITS, type NumKey } from './session.ts';
import { Engine, FRAME_DT, rAt, bAt, sAt, LIVE_DEFAULTS, type LiveParams } from './engine.ts';
import { LiveView, basis, sectionFrame, arcFull, PAINT, type Drawn, type Handle, type Paint, type Layers, type Place } from './view.ts';
import { Q, QIDS, quantity, fmt, place, type Ctx, type QID } from './registry.ts';
import { SECS, NS, rOf, RTIP } from './model.ts';
import { plotQuantity, plotPolar, plotRadius, stationAt, type XAxis } from './plots.ts';
import { TOURS, TOPICS, EVENTS, type Step, type Stage } from './tours.ts';
import machineURL from '../assets/machine.glb?url';
import './live.css';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = '') => { const e = document.createElement(tag); e.className = cls; e.innerHTML = html; return e; };
const btn = (text: string, on: () => void, title = '') => { const b = el('button', '', text); b.onclick = on; b.title = title; return b; };
interface Hit { d: Drawn; dist: number; point?: THREE.Vector3; line?: THREE.Vector3[] }
type PlotId = QID | 'polar';
const SHORT: Partial<Record<QID, string>> = { U: 'Wind here', phi: 'Inflow angle', alpha: 'Angle of attack', cl: 'Lift coeff.', fn: 'Normal force', mOop: 'Root moment', tipOop: 'Tip deflection', clear: 'Tower gap', rpm: 'Rotor speed', pitch: 'Pitch', power: 'Power', thrust: 'Thrust', tilt: 'Tilt moment', yaw: 'Yaw moment', shear: 'Vertical shear', shearH: 'Lateral shear', wind: 'Free wind', torque: 'Rotor torque', mIp: 'In-plane root moment', ft: 'Tangential force', dir: 'Yaw error',
  mShaft: 'Main shaft', mSun1: '1st stage output', mSun2: '2nd stage output', mPinion: 'High-speed shaft', mGenRotor: 'Generator', mBrg1: 'Front bearing', mBrg2: 'Rear bearing', mYawMotor: 'Yaw motors', hubForce: 'Rotor force', mArms: 'Torque arms', yawTop: 'Yaw moment', mPitchCyl: 'Pitch cylinder', cylForce: 'Cylinder force', shaftTorque: 'Shaft torque', mSonic: 'Sonics', slip: 'Slip', oil: 'Oil pressure', mHpu: 'Hydraulic unit', mTrafo: 'Transformer', mConv: 'Converter', heading: 'Nacelle turn', windPt: 'Wind here', pumpQ: 'Pump flow', oilUse: 'Oil to cylinder' };
/** what each ring on the picture moves */
const GRIPS: Record<Handle['key'], [string, QID]> = { wind: ['Wind speed', 'wind'], dir: ['Wind direction', 'dir'], shear: ['Vertical shear', 'shear'], shearH: ['Lateral shear', 'shearH'], rpm: ['Rotor speed', 'rpm'], pitch: ['Pitch', 'pitch'], yaw: ['Turn the nacelle', 'heading'], probe: ['Probe', 'windPt'], cyl0: ['Cylinder of blade 1', 'mPitchCyl'], cyl1: ['Cylinder of blade 2', 'mPitchCyl'], cyl2: ['Cylinder of blade 3', 'mPitchCyl'] };
const GRIP_LIMITS = (k: Handle['key']): readonly [number, number] => (k === 'yaw' ? [-360, 360] : k.startsWith('cyl') ? [-8, 90] : k === 'probe' ? [0, 1] : LIMITS[k as NumKey]);
/** camera positions inside the machine: [position, point looked at] in the axes of each place */
const SPOTS: Record<'hub' | 'nacelle', [string, string, [number, number, number], [number, number, number]][]> = {
  hub: [['three', 'Whole hub', [-7.5, 3.8, 9], [-0.6, 0.6, 0]], ['front', 'Pitch cylinder', [-2.6, 0.5, 4.6], [-0.9, 1.35, -0.6]], ['gauge', 'Gauge', [-3.35, 0.2, -0.35], [-2.52, 0.33, -0.57]], ['side', 'Side', [-0.6, 0.6, 12], [-0.6, 0.6, 0]]],
  nacelle: [['three', 'All', [-6, 119, 20], [1, 114.2, 0]], ['front', 'Bearings', [-4.6, 116.4, 10.5], [-3.6, 114.4, 0]], ['gearbox', 'Gearbox', [-1.2, 116.6, 7], [0.9, 113.9, 0.2]], ['generator', 'Generator', [4.4, 115.8, 7.2], [5.6, 113.4, 0.8]], ['yaw', 'Yaw', [-1.6, 113.2, 6.2], [0, 111.5, 0.6]], ['oil', 'Oil', [1.4, 113.7, -8.2], [2.1, 112.2, -2.4]], ['power', 'Transformer', [5.6, 114.4, -11.5], [5.9, 112.7, -2.3]], ['roof', 'Roof', [15, 121, 8], [8.6, 119, 0]]],
};
const OUT: QID[] = ['U', 'phi', 'alpha', 'cl', 'fn', 'mOop', 'tipOop', 'clear'];
const CHAIN: Record<Place, QID[]> = { rotor: OUT, section: OUT, hub: ['wind', 'rpm', 'pitch', 'alpha', 'mPitch', 'cylForce', 'mPitchCyl', 'oil'], nacelle: ['wind', 'torque', 'shaftTorque', 'mSun1', 'mPinion', 'genTorque', 'slip', 'mGenStator'] }, EXTRA: QID[] = ['rpm', 'pitch', 'power', 'thrust', 'tilt', 'yaw'];

export class LiveLab {
  active = false;
  ses = new Session();
  view: LiveView;
  private app: App;
  private root = el('div');
  private cam = new THREE.PerspectiveCamera(40, 1, 0.05, 60000); // camera relative to the place it looks at
  private camera = new THREE.PerspectiveCamera(40, 1, 0.05, 60000); // the one that draws
  private controls: OrbitControls;
  /** start of the flight: position, point looked at and up, in the ground axes or in those of the moving blade */
  private flight = { t: 1, pos: V(), look: V(), up: V(0, 1, 0), fov: 40, riding: false };
  private looking = V();
  private follow = false;
  private labels: Labels;
  private glow: SVGSVGElement;
  private tip = el('div', 'lv-tip'); private menuEl = el('div', 'panel lv-menu');
  private right = el('div', 'lv-right'); private chain = el('div', 'panel lv-chain'); private prof = el('div', 'panel lv-prof');
  private left = el('div', 'panel lv-left'); private legend = el('div', 'panel lv-legend'); private find = el('div', 'panel lv-find'); private time = el('div', 'panel lv-time');
  private plotsEl = el('div', 'panel lv-plots');
  private syncs: (() => void)[] = [];
  private handleEls = new Map<string, HTMLDivElement>();
  private handles: Handle[] = [];
  private cards: { q: QID; el: HTMLElement; b: number; i: number; pt: { y: number; z: number } }[] = [];
  private pins: QID[] = [];
  private plots: PlotId[] = ['mOop', 'tipOop'];
  private xaxis: XAxis = 'time';
  private isolate: QID | null = null;
  private hover: Hit | null = null;
  private drag: { h: Handle; x: number; y: number; sx: number; sy: number; v0: number; acc: number } | null = null;
  private mouse = { x: 0, y: 0, in: false, moved: false, downX: 0, downY: 0 };
  private slow = 0;
  private audio = new Audio();
  private clips = new Map<string, string>();
  private voice = true;
  private guide: 'companion' | 'quiet' = 'companion';
  private talk: { steps: Step[]; k: number; title: string; tour: boolean; paused: boolean; left: number; done: boolean } | null = null;
  private said = new Map<string, number>();
  private night = false;
  private knobs: QID | null = null;

  constructor(app: App) {
    this.app = app;
    this.view = new LiveView({ performance: 900, balanced: 1800, cinematic: 2600 }[app.quality], app.quality !== 'performance');
    this.view.scene.environment = app.scene.environment; this.view.scene.environmentIntensity = 0.45;
    app.renderer.localClippingEnabled = true;
    this.view.scene.environment = app.scene.environment;
    void this.loadMachine();
    this.root.id = 'live'; this.root.hidden = true;
    const lb = el('div', 'labels');
    this.glow = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); this.glow.classList.add('glow');
    this.root.append(lb, this.glow);
    this.labels = new Labels(lb);
    this.controls = new OrbitControls(this.cam, app.renderer.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.1, zoomToCursor: true, screenSpacePanning: true, maxDistance: 2500, enabled: false });
    this.controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: null };
    this.controls.keys = { LEFT: '', UP: '', RIGHT: '', BOTTOM: '' };
    this.buildUI();
    document.body.append(this.root);
    this.bind();
    void fetch('narration/manifest.json').then((r) => (r.ok ? r.json() : [])).then((t: { segments: { file: string }[] }[]) => {
      for (const s of t.flatMap((x) => x.segments)) this.clips.set(s.file.replace(/\.\w+$/, ''), s.file);
    }).catch(() => {});
    this.audio.onended = () => { if (this.talk) this.talk.left = 0.6; };
    this.home('three', false);
    this.update(0);
  }

  /** the parts travel inside the page as a data address, so nothing is downloaded */
  private async loadMachine() {
    const bin = machineURL.startsWith('data:') ? Uint8Array.from(atob(machineURL.slice(machineURL.indexOf(',') + 1)), (c) => c.charCodeAt(0)).buffer : await (await fetch(machineURL)).arrayBuffer();
    await this.view.machine.load(bin);
  }
  private get inside() { const p = this.view.place; return p === 'hub' || p === 'nacelle' ? p : null; }
  /** the camera travels with a moving part */
  private get riding() { return this.view.place !== 'rotor' && this.view.place !== 'nacelle' || this.follow; }
  get ctx(): Ctx { return { f: this.ses.frame, p: this.ses.p, b: this.view.b, i: this.view.i, pt: this.view.probe }; }
  /** the values that belong to one drawn thing: its own blade, station or point of the wind */
  private ctxOf(d: Drawn, p?: THREE.Vector3): Ctx { const c = this.ctx; return { ...c, b: d.blade?.() ?? c.b, i: d.sec?.() ?? c.i, pt: d.pt?.() ?? (d.q === 'windPt' && p ? { y: p.y, z: p.z } : c.pt) }; }

  // ------------------------------------------------------------------ switching with the film and the analysis screens
  open() {
    this.active = true; this.root.hidden = false; document.body.classList.add('live');
    this.app.controls.enabled = false; this.controls.enabled = true;
  }
  close() {
    this.active = false; this.root.hidden = true; document.body.classList.remove('live');
    this.audio.pause(); this.controls.enabled = false; this.app.controls.enabled = true;
    const p = this.app.composer.passes[0] as RenderPass; p.scene = this.app.scene; p.camera = this.app.camera;
    this.app.resumeView();
  }

  // ------------------------------------------------------------------ interface
  private seg(items: [string, string][], get: () => string, set: (v: string) => void) {
    const d = el('div', 'lv-seg');
    for (const [v, t] of items) { const b = btn(t, () => { set(v); this.sync(); }); b.dataset.v = v; d.append(b); }
    this.syncs.push(() => d.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === get())));
    return d;
  }
  private slider(q: QID, k: NumKey, step: number, scale = 1) {
    const l = el('label', 'slider', '<span></span><output></output><input type="range">'), [lo, hi] = LIMITS[k], d = quantity(q);
    const name = l.querySelector('span')!, out = l.querySelector('output')!, inp = l.querySelector('input')!;
    name.textContent = d.name; name.style.cursor = 'pointer'; name.title = 'Open its card';
    name.onclick = (e) => { e.preventDefault(); this.card(q); };
    inp.min = String(lo * scale); inp.max = String(hi * scale); inp.step = String(step);
    inp.oninput = () => this.change({ [k]: Number(inp.value) / scale }, k);
    inp.onchange = () => this.ses.endEdit();
    l.ondblclick = () => this.change({ [k]: LIVE_DEFAULTS[k] });
    this.syncs.push(() => { const v = this.ses.p[k] * scale; if (document.activeElement !== inp || Math.abs(Number(inp.value) - v) > step) inp.value = String(v); out.textContent = `${v.toFixed(d.digits)} ${d.unit}`; });
    return l;
  }
  private check(text: string, get: () => boolean, set: (v: boolean) => void) {
    const l = el('label', 'check', '<input type="checkbox"> '), i = l.querySelector('input')!;
    l.append(text); i.onchange = () => { set(i.checked); this.sync(); };
    this.syncs.push(() => { i.checked = get(); });
    return l;
  }
  private layer<K extends keyof Layers>(text: string, k: K) { return this.check(text, () => !!this.view.layers[k], (v) => { (this.view.layers[k] as boolean) = v; }); }
  sync() { for (const s of this.syncs) s(); }

  private buildUI() {
    const R = this.root, top = el('div', 'panel lv-top', '<b>Live laboratory</b>'), Y = this.view.layers;
    const places = this.seg([['rotor', 'Rotor'], ['section', 'Section'], ['hub', 'Hub'], ['nacelle', 'Nacelle']], () => this.view.place, (v) => this.go(v as Place));
    places.style.width = '290px';
    const cams = this.seg([['three', '3/4'], ['front', 'Front'], ['side', 'Side'], ['blade', 'Ride the blade']], () => (this.follow ? 'blade' : ''), (v) => this.home(v));
    this.syncs.push(() => { cams.style.display = this.view.place === 'rotor' ? '' : 'none'; });
    const spots = (['hub', 'nacelle'] as const).map((p) => { const g = this.seg(SPOTS[p].map(([k, t]) => [k, t]), () => '', (v) => this.home(v)); this.syncs.push(() => { g.style.display = this.view.place === p ? '' : 'none'; }); return g; });
    top.append(places, cams, ...spots, el('span', 'grow'),
      btn('🔍 Elements', () => this.openFind(), 'List of everything that can be clicked (Ctrl+F)'),
      btn('▶ Guided tour', () => this.tour(), 'The professor explains this place'),
      btn('☾', () => { this.night = !this.night; }, 'Day or dark background'),
      btn('Hide', () => R.classList.toggle('quiet'), 'Hide the interface (H)'),
      btn('Film & more', () => this.close(), 'Go to the other screens'));

    const L = this.left;
    L.append(el('h4', '', 'What is held'), this.seg([['controller', 'Controller'], ['speed', 'Speed'], ['tsr', 'Tip ratio']], () => this.ses.p.hold, (v) => this.hold(v as LiveParams['hold'])));
    const w = (e: HTMLElement, on: () => boolean) => { this.syncs.push(() => { e.style.display = on() ? '' : 'none'; }); return e; };
    L.append(w(this.slider('rpm', 'rpm', 0.05), () => this.ses.p.hold === 'speed'), w(this.slider('tsr', 'tsr', 0.1), () => this.ses.p.hold === 'tsr'), w(this.slider('setPitch', 'pitch', 0.1), () => this.ses.p.hold !== 'controller'));
    L.append(el('h4', '', 'Wind'), this.slider('wind', 'wind', 0.1), this.slider('shear', 'shear', 0.01), this.slider('shearH', 'shearH', 0.02), this.slider('dir', 'dir', 0.5), this.slider('veer', 'veer', 0.5), this.slider('ti', 'ti', 1, 100));
    L.append(this.check('Tower influence on the wind', () => this.ses.p.tower, (v) => this.change({ tower: v })), this.check('Dynamic stall', () => this.ses.p.stall, (v) => this.change({ stall: v })),
      this.check('Dynamic inflow', () => this.ses.p.inflow, (v) => this.change({ inflow: v })), this.check('Weight', () => this.ses.p.gravity, (v) => this.change({ gravity: v })));
    L.append(el('h4', '', 'Blade and radius'), this.seg([['0', 'Blade 1'], ['1', 'Blade 2'], ['2', 'Blade 3']], () => String(this.view.b), (v) => this.select(Number(v), this.view.i)));
    const rad = el('label', 'slider', `<span>Radius</span><output></output><input type="range" min="4" max="${NS - 1}" step="1">`), ri = rad.querySelector('input')!;
    ri.oninput = () => { this.select(this.view.b, Number(ri.value)); this.sync(); };
    this.syncs.push(() => { ri.value = String(this.view.i); rad.querySelector('output')!.textContent = `${rOf[this.view.i].toFixed(1)} m · ${Math.round(100 * rOf[this.view.i] / RTIP)} %`; });
    L.append(rad, el('h4', '', 'Show'));
    const roL = el('div'), seL = el('div'), inL = el('div');
    const amount = (text: string, k: 'cut' | 'apart') => { const l = el('label', 'slider', `<span>${text}</span><output></output><input type="range" min="0" max="1" step="0.01">`), i = l.querySelector('input')!; i.oninput = () => { Y[k] = Number(i.value); this.sync(); }; this.syncs.push(() => { i.value = String(Y[k]); l.querySelector('output')!.textContent = `${Math.round(100 * Y[k])} %`; }); return l; };
    const align = btn('Turn the nacelle to the wind', () => this.align()), halt = btn('Emergency stop', () => this.halt());
    align.className = halt.className = 'lv-wide';
    const nacOnly = el('div'), hubOnly = el('div'), together = btn('Same pitch on the three blades', () => this.change({ ipc: [0, 0, 0] }));
    together.className = 'lv-wide';
    nacOnly.append(this.check('Follow the wind by itself', () => this.ses.drive.auto, (v) => { this.ses.drive.auto = v; }));
    hubOnly.append(together, this.check('Leaking hose on this blade', () => this.ses.p.burst === this.view.b, (v) => this.change({ burst: v ? this.view.b : -1 })));
    this.syncs.push(() => { nacOnly.style.display = this.view.place === 'nacelle' ? '' : 'none'; hubOnly.style.display = this.view.place === 'hub' ? '' : 'none'; together.style.display = this.ses.p.ipc.some((v) => v) ? '' : 'none'; });
    inL.append(amount('Open the housing', 'cut'), amount('Take it apart', 'apart'), this.layer('Loads inside the machine', 'machineLoads'), this.check('Hydraulic pump available', () => this.ses.p.pump, (v) => this.change({ pump: v })), nacOnly, hubOnly, align, halt);
    this.syncs.push(() => { inL.style.display = this.inside ? '' : 'none'; align.style.display = this.view.place === 'nacelle' ? '' : 'none';  align.textContent = this.ses.aligning ? 'Stop turning the nacelle' : 'Turn the nacelle to the wind'; });
    roL.append(this.layer('Wind arrow', 'wind'), this.layer('Wind profiles', 'profiles'), this.layer('Wind over the rotor area', 'map'), this.layer('Wind at each blade section', 'seen'), this.layer('Moving air', 'air'), this.layer('Thrust, torque, tilt, yaw', 'rotorLoads'), this.layer('Blade root moments', 'rootLoads'),
      this.layer('Normal force along the blade', 'fn'), this.layer('Tangential force along the blade', 'ft'), this.layer('On all blades', 'allBlades'), this.layer('Same scale for all moments', 'sameScale'), this.layer('Turbine before the change', 'before'));
    const sel = (text: string, opts: [string, string][], get: () => string, set: (v: string) => void) => {
      const l = el('label', 'check', text), s = el('select');
      for (const [v, t] of opts) s.add(new Option(t, v));
      s.onchange = () => { set(s.value); this.sync(); }; l.append(s); this.syncs.push(() => { s.value = get(); });
      return l;
    };
    roL.append(sel('Blade colour', [['none', 'Paint'], ['U', 'Wind'], ['alpha', 'Angle of attack'], ['f', 'Separation'], ['cl', 'Lift coefficient'], ['cd', 'Drag coefficient'], ['cm', 'Moment coefficient'], ['fn', 'Normal force']], () => Y.paint, (v) => { Y.paint = v as Paint; }),
      sel('Deformation', [['1', 'Real'], ['3', '×3'], ['5', '×5']], () => String(Y.amp), (v) => { Y.amp = Number(v); }));
    seL.append(this.layer('Velocity triangle', 'triangle'), this.layer('Forces and moment', 'forces'), this.layer('Air around the section', 'flow'));
    this.syncs.push(() => { roL.style.display = this.view.place === 'rotor' ? '' : 'none'; seL.style.display = this.view.place === 'section' ? '' : 'none'; });
    L.append(roL, seL, inL);

    this.right.append(this.plotsEl);
    const t = this.time, play = btn('❚❚', () => this.togglePlay(), 'Play / pause (Space)'), rate = el('select'), scrub = el('input'), out = el('output');
    for (const r of [0.02, 0.1, 0.25, 0.5, 1, 2, 4]) rate.add(new Option(`${r}×`, String(r), r === 1, r === 1));
    rate.onchange = () => { this.ses.rate = Number(rate.value); };
    Object.assign(scrub, { type: 'range', min: '-58', max: '0', step: '0.1', value: '0', title: 'Look back up to one minute; change something and it continues from there' });
    scrub.oninput = () => { this.ses.playing = false; this.ses.look(Number(scrub.value)); this.sync(); };
    this.syncs.push(() => { play.textContent = this.ses.playing ? '❚❚' : '▶'; rate.value = String(this.ses.rate); });
    t.append(play, rate, scrub, out, btn('Now', () => { this.ses.look(0); this.ses.playing = true; this.sync(); }, 'Back to the present'), btn('↶ Undo', () => { this.ses.undo(); this.sync(); }, 'Ctrl+Z'),
      btn('Compare from here', () => { this.ses.rebase(); this.sync(); }, 'The present becomes the reference (orange)'), btn('Reset', () => { this.ses.reset(); this.sync(); }));
    this.slowTasks.push(() => { halt.textContent = this.stopped ? 'Start again' : 'Emergency stop'; });
    this.slowTasks.push(() => {
      const s = this.ses;
      if (document.activeElement !== scrub || s.playing) scrub.value = String(s.lookSeconds);
      out.textContent = s.settle > 0 ? 'blade held · settling' : s.back >= 0 ? `${s.lookSeconds.toFixed(1)} s (past)` : s.playing ? `t = ${s.frame[0].toFixed(1)} s` : 'paused · blade held';
    });
    this.tip.hidden = this.menuEl.hidden = this.prof.hidden = this.legend.hidden = this.find.hidden = true;
    R.append(top, L, this.legend, this.right, this.prof, this.chain, t, this.find, this.menuEl, this.tip);
    this.buildPlots(); this.buildChain(); this.sync();
  }
  private slowTasks: (() => void)[] = [];

  // ------------------------------------------------------------------ changes
  change(c: Partial<LiveParams>, tag = '') {
    if (this.talk?.tour && !this.talk.paused && !this.driving) this.pauseTalk(true);
    this.ses.set(c, tag);
    this.sync();
  }
  private align() {
    if (this.ses.aligning) { this.ses.aligning = false; this.sync(); return; }
    if (Math.abs(this.ses.p.dir) < 0.5) this.change({ dir: 12 });
    this.ses.look(0); this.ses.playing = true; this.ses.aligning = true; this.sync();
  }
  /** stopped by the user or by the protection */
  private get stopped() { return this.ses.p.stop || this.ses.frame[rAt('trip')] > 0; }
  private halt() {
    if (this.stopped && !this.ses.p.stop) { this.ses.live.s.trip = false; this.ses.look(0); this.ses.playing = true; this.sync(); return; }
    const on = !this.ses.p.stop; this.change({ stop: on, ...(on ? { hold: 'controller' } : {}) }); this.ses.look(0); this.ses.playing = true; if (on) this.event('stop'); this.sync(); }
  private driving = false;
  hold(h: LiveParams['hold']) {
    const f = this.ses.frame, c: Partial<LiveParams> = { hold: h };
    if (h !== 'controller') Object.assign(c, { rpm: f[rAt('rpm')], tsr: f[rAt('tsr')], pitch: this.ses.p.hold === 'controller' ? f[rAt('pitch')] : this.ses.p.pitch });
    this.change(c);
    if (h !== 'controller') this.event('held');
  }
  /** change one input by hand; taking speed or pitch by the hand switches the controller off */
  private setKey(k: NumKey, v: number, tag: string) {
    const p = this.ses.p, c: Partial<LiveParams> = { [k]: v };
    if ((k === 'rpm' && p.hold !== 'speed') || (k === 'pitch' && p.hold === 'controller')) {
      c.hold = 'speed';
      if (k === 'rpm') { if (p.hold === 'controller') c.pitch = this.ses.frame[rAt('pitch')]; } else c.rpm = this.ses.frame[rAt('rpm')];
      this.event('held');
    }
    this.change(c, tag);
  }
  private keyValue(k: NumKey) { const f = this.ses.frame, p = this.ses.p; return k === 'rpm' ? (p.hold === 'speed' ? p.rpm : f[rAt('rpm')]) : k === 'pitch' ? (p.hold === 'controller' ? f[rAt('pitch')] : p.pitch) : p[k]; }
  private togglePlay() { this.ses.playing = !this.ses.playing; this.sync(); }
  select(b: number, i: number) {
    const j = Math.min(NS - 1, Math.max(4, i)), section = this.view.place === 'section';
    if (this.view.b === b && this.view.i === j) return;
    if (this.riding) this.takeOff();
    if (section) { const k = SECS[j].chord / SECS[this.view.i].chord; this.cam.position.multiplyScalar(k); this.controls.target.multiplyScalar(k); } // same framing at every radius
    this.view.b = b; this.view.i = j;
    this.sync();
  }

  // ------------------------------------------------------------------ camera
  private takeOff() {
    const F = this.flight, riding = this.riding;
    Object.assign(F, { t: 0, pos: this.camera.position.clone(), look: this.looking.clone(), up: V(0, 1, 0).applyQuaternion(this.camera.quaternion), fov: this.camera.fov, riding });
    if (riding) { const I = this.carrier(new THREE.Matrix4()).invert(); F.pos.applyMatrix4(I); F.look.applyMatrix4(I); F.up.transformDirection(I); }
  }
  go(p: Place) {
    if (p === this.view.place) return;
    this.takeOff(); this.menuEl.hidden = true;
    this.view.place = p; this.follow = false;
    this.plots = { section: ['polar', 'alpha'], rotor: ['mOop', 'tipOop'], hub: ['cylForce', 'pitch'], nacelle: ['shaftTorque', 'mBrg2'] }[p] as PlotId[];
    this.home('three', false);
    this.isolate = null;
    this.buildPlots(); this.buildChain(); this.sync();
  }
  home(v: string, fly = true) {
    if (fly) this.takeOff();
    this.follow = v === 'blade' && this.view.place === 'rotor';
    const c = this.controls, A = Math.max(1, 1.75 / (innerWidth / innerHeight));
    if (this.view.place === 'section') {
      const ch = SECS[this.view.i].chord;
      this.cam.fov = 36; this.cam.position.set(-0.1 * ch, -0.05 * ch, 4.7 * ch * A); c.target.set(-0.1 * ch, -0.05 * ch, 0);
    } else if (this.inside) {
      const [, , p, t] = SPOTS[this.inside].find((x) => x[0] === v) ?? SPOTS[this.inside][0], P = new THREE.Vector3(...p), T = new THREE.Vector3(...t);
      this.cam.fov = 38; this.view.machine.yawOpen = v === 'yaw'; this.view.machine.open = v === 'oil' || v === 'power' ? -1 : 1; this.cam.position.copy(P.sub(T).multiplyScalar(A).add(T)); c.target.copy(T);
    } else if (this.follow) { this.cam.fov = 45; this.cam.position.set(-34, 8, 46); c.target.set(0, 46, 0); }
    else {
      this.cam.fov = 40;
      const [p, t] = { three: [[-300, 150, 215], [-52, 104, 0]], front: [[-330, 112, 0.01], [0, 108, 0]], side: [[-50, 92, 385], [-50, 82, 0]], blade: [[0, 0, 1], [0, 0, 0]] }[v as 'three'];
      this.cam.position.set(p[0] * A, p[1], p[2] * A); c.target.set(t[0], t[1], t[2]);
    }
    this.cam.up.set(0, 1, 0); this.cam.updateProjectionMatrix(); c.update();
  }
  /** axes that carry the camera: fixed ground, the turning blade, or the blade section */
  private carrier(out: THREE.Matrix4) {
    const f = this.ses.frame, b = this.view.b;
    if (this.view.place === 'section') {
      const F = sectionFrame(f, b, this.view.i);
      return out.makeBasis(F.et.clone().negate(), F.nb, F.w).setPosition(F.origin.clone().addScaledVector(F.c, 0.3 * F.chord));
    }
    if (this.view.place === 'hub') { const B = basis(f, b); return out.makeBasis(V().crossVectors(B.er, B.et), B.er, B.et).setPosition(B.hub); }
    if (this.view.place === 'nacelle') return out.makeTranslation(f[rAt('ttFA')], 0, f[rAt('ttSS')]);
    if (this.follow) { const B = basis(f, b); return out.makeBasis(V().crossVectors(B.er, B.et), B.er, B.et).setPosition(B.hub); }
    return out.identity();
  }
  private moveCamera(real: number) {
    this.controls.update();
    this.cam.updateMatrix();
    const C = this.carrier(new THREE.Matrix4()), F = this.flight, moving = this.riding;
    F.t = Math.min(1, F.t + real / 1.8);
    const e = F.t * F.t * (3 - 2 * F.t), P1 = this.cam.position.clone().applyMatrix4(C), T1 = this.controls.target.clone().applyMatrix4(C), U1 = V(0, 1, 0).transformDirection(C);
    if (F.t >= 1) { this.camera.position.copy(P1); this.looking.copy(T1); this.camera.up.copy(U1); } else {
      // turn around the point looked at, closing in evenly: something is always in the picture
      const start = (v: THREE.Vector3) => (F.riding && moving ? v.clone().applyMatrix4(C) : v.clone()), P0 = start(F.pos), T0 = start(F.look), U0 = F.riding && moving ? F.up.clone().transformDirection(C) : F.up;
      const d0 = P0.clone().sub(T0), d1 = P1.clone().sub(T1), l0 = d0.length(), l1 = d1.length(), q = new THREE.Quaternion().setFromUnitVectors(d0.normalize(), d1.normalize());
      this.looking.lerpVectors(T0, T1, 1 - (1 - e) ** 2);
      this.camera.position.copy(d0.applyQuaternion(new THREE.Quaternion().slerp(q, e))).multiplyScalar(l0 * (l1 / l0) ** e).add(this.looking);
      this.camera.up.lerpVectors(U0, U1, e).normalize();
    }
    this.camera.lookAt(this.looking);
    this.camera.fov = lerp(F.fov, this.cam.fov, e); this.camera.aspect = innerWidth / innerHeight;
    this.cam.aspect = this.camera.aspect; this.cam.updateProjectionMatrix();
    this.camera.updateProjectionMatrix(); this.camera.updateMatrixWorld();
  }

  // ------------------------------------------------------------------ picking
  private screen(p: THREE.Vector3): [number, number, number] { const v = p.clone().project(this.camera); return [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight, v.z]; }
  private lines(d: Drawn): THREE.Vector3[][] {
    if (d.pts) return [d.pts()];
    const o = d.obj, out: THREE.Vector3[][] = [], ends = (a: Arrow) => { const h = a.children[1]; return [V(), V(0, h.position.y + h.scale.y, 0)].map((p) => p.applyMatrix4(a.matrixWorld)); };
    if (o instanceof THREE.Group) { for (const c of o.children) if (c instanceof Arrow && c.visible) out.push(ends(c)); return out; }
    const a = (o as THREE.Line).geometry?.getAttribute('position'), at = (k: number) => V(a.getX(k), a.getY(k), a.getZ(k)).applyMatrix4(o.matrixWorld);
    if (o instanceof THREE.LineSegments) { const step = Math.max(2, 2 * Math.ceil(a.count / 2400)); for (let k = 0; k + 1 < a.count; k += step) out.push([at(k), at(k + 1)]); } else if (a) out.push(Array.from({ length: a.count }, (_, k) => at(k)));
    return out;
  }
  private background(q: QID) { return q === 'air' || q === 'stream'; }
  hits(x: number, y: number): Hit[] {
    const out: Hit[] = [], solids: Drawn[] = [];
    for (const d of this.view.drawn) {
      if (!this.view.visible(d)) continue;
      if (d.solid) { solids.push(d); continue; }
      let best = Infinity, bl: THREE.Vector3[] | undefined;
      for (const l of this.lines(d)) {
        const s = l.map((p) => this.screen(p));
        for (let k = 0; k < s.length - 1; k++) {
          const [ax, ay, az] = s[k], [bx, by, bz] = s[k + 1];
          if (az > 1 || bz > 1) continue;
          const dx = bx - ax, dy = by - ay, t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy + 1e-9)), r = Math.hypot(x - ax - t * dx, y - ay - t * dy);
          if (r < best) { best = r; bl = l; }
        }
      }
      if (best < (this.background(d.q) ? 5 : 11)) out.push({ d, dist: best + (this.background(d.q) ? 30 : 0), line: bl });
    }
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(x / innerWidth * 2 - 1, 1 - y / innerHeight * 2), this.camera);
    let near: Hit | null = null, nd = Infinity;
    for (const d of solids) {
      const g = (d.obj as THREE.Mesh).geometry;
      if (g && !d.still) (g.boundingSphere ??= new THREE.Sphere()).set(V(), 1e5); // shapes move every frame
      const h = ray.intersectObject(d.obj, true).find((x) => { const m = (x.object as THREE.Mesh).material as THREE.Material; return !m.clippingPlanes?.some((p) => p.distanceToPoint(x.point) < 0); }); // what the opening plane removes cannot be touched
      const rank = h ? h.distance + (d.q === 'shadow' ? 5 : 0) + (d.q === 'partBlade' && this.view.place === 'section' ? 1e4 : 0) : Infinity;
      if (h && rank < nd) { nd = rank; near = { d, dist: 20, point: h.point }; }
    }
    if (near) out.push(near);
    const seen = new Set<string>();
    return out.sort((a, b) => a.dist - b.dist).filter((h) => { const k = h.d.q + (h.d.blade?.() ?? '') + (h.d.sec?.() ?? '') + (h.d.pt ? JSON.stringify(h.d.pt()) : ''); return !seen.has(k) && seen.add(k); });
  }
  /** the blade and radius under the pointer become the selected ones */
  private adopt(h: Hit) {
    if (h.d.q === 'windPt') { const c = this.ctxOf(h.d, h.point); this.view.probe = { ...c.pt! }; return; }
    const b = h.d.blade?.();
    if (b === undefined) return;
    if (h.d.sec) { this.select(b, h.d.sec()); return; }
    let i = this.view.i;
    if (h.point && this.view.place === 'rotor') { const r = h.point.distanceTo(basis(this.ses.frame, b).hub); i = 4; for (let k = 4; k < NS; k++) if (Math.abs(rOf[k] - r) < Math.abs(rOf[i] - r)) i = k; }
    if (b !== this.view.b || i !== this.view.i) this.select(b, i);
  }

  private bind() {
    const cv = this.app.renderer.domElement;
    cv.addEventListener('pointerdown', (e) => { if (!this.active) return; this.mouse.downX = e.clientX; this.mouse.downY = e.clientY; this.menuEl.hidden = true; });
    cv.addEventListener('pointermove', (e) => { Object.assign(this.mouse, { x: e.clientX, y: e.clientY, in: true, moved: true }); });
    cv.addEventListener('pointerleave', () => { this.mouse.in = false; this.hover = null; });
    const still = (e: MouseEvent) => Math.hypot(e.clientX - this.mouse.downX, e.clientY - this.mouse.downY) < 5;
    cv.addEventListener('click', (e) => {
      if (!this.active || !still(e)) return;
      const h = this.hits(e.clientX, e.clientY);
      if (!h.length) return;
      const close = h.filter((x) => x.dist < 20 && x.dist - h[0].dist < 3);
      const pick = (x: Hit) => { this.adopt(x); this.card(x.d.q, e.shiftKey); };
      if (close.length > 1) this.menu(e.clientX, e.clientY, [['Which one?', close.map((x) => { const v = quantity(x.d.q).get ? fmt(x.d.q, this.ctxOf(x.d, x.point)) : ''; return [`${quantity(x.d.q).name}${v ? ` · ${v}` : ''}`, () => pick(x)]; })]]);
      else pick(h[0]);
    });
    cv.addEventListener('dblclick', (e) => {
      if (!this.active) return;
      const all = this.hits(e.clientX, e.clientY), h = all.find((x) => x.d.q === 'partBlade' || x.d.q === 'fn' || x.d.q === 'ft'), part = all.find((x) => x.d.solid)?.d.q;
      if (this.view.place === 'rotor' && (part === 'partHub' || part === 'partNacelle')) { this.menuEl.hidden = true; this.go(part === 'partHub' ? 'hub' : 'nacelle'); return; }
      if (h && this.view.place === 'rotor') { this.adopt(h); this.menuEl.hidden = true; this.go('section'); }
    });
    addEventListener('contextmenu', (e) => {
      if (!this.active) return;
      e.preventDefault();
      if (e.target !== cv) return;
      const h = this.hits(e.clientX, e.clientY)[0];
      if (h) this.adopt(h);
      this.context(e.clientX, e.clientY, h?.d.q ?? null);
    });
    addEventListener('pointermove', (e) => { if (this.drag) this.moveDrag(e); });
    addEventListener('pointerup', () => { if (!this.drag) return; this.handleEls.get(this.drag.h.key)?.classList.remove('on'); this.drag = null; this.ses.endEdit(); this.controls.enabled = this.active; });
    this.root.addEventListener('click', (e) => { // names on the picture and in the interface open cards
      const l = (e.target as HTMLElement).closest<HTMLElement>('.label'), id = l?.dataset.id;
      if (!id) return;
      const [q, a, c] = id.split('|'); // the label of a point or of a station also selects it
      if (q === 'windPt') this.view.probe = { y: Number(a), z: Number(c) }; else if (c) this.select(Number(a), Number(c));
      this.card(q as QID, e.shiftKey);
    });
    addEventListener('keydown', (e) => {
      if (!this.active) return;
      const t = e.target as HTMLElement, typing = t.tagName === 'INPUT' && (t as HTMLInputElement).type === 'text', k = e.key.toLowerCase();
      if (k === 'escape') { this.menuEl.hidden = this.find.hidden = true; this.isolate = null; }
      if (typing) return;
      const stop = () => { e.preventDefault(); e.stopImmediatePropagation(); };
      if (k === ' ') { stop(); this.togglePlay(); } else if (e.ctrlKey && k === 'z') { stop(); this.ses.undo(); this.sync(); } else if (e.ctrlKey && k === 'f') { stop(); this.openFind(); }
      else if (e.ctrlKey || e.altKey) return;
      else if (k === 'arrowleft' || k === 'arrowright') { if (t.tagName === 'INPUT') return; stop(); this.ses.playing = false; this.ses.look(Math.min(0, this.ses.lookSeconds + (k === 'arrowleft' ? -0.25 : 0.25))); this.sync(); }
      else if (k === 'h') { stop(); this.root.classList.toggle('quiet'); } else if ('123'.includes(k)) { stop(); this.select(Number(k) - 1, this.view.i); } else if (/^[a-z[\]]$/.test(k)) e.stopImmediatePropagation();
    }, true);
  }
  private grab(h: Handle, e: PointerEvent) {
    e.preventDefault(); e.stopPropagation();
    if (h.blade !== undefined && h.blade !== this.view.b) { this.select(h.blade, this.view.i); return; } // the view goes to that blade first
    const [ax, ay] = this.screen(h.pos), [bx, by] = this.screen(h.pos.clone().addScaledVector(h.dir, 0.02));
    let sx = (bx - ax) / 0.02, sy = (by - ay) / 0.02; // pixels per unit
    const [lo, hi] = GRIP_LIMITS(h.key), len = Math.hypot(sx, sy), least = 220 / (hi - lo);
    if (len < least) { if (len < 1e-6) { sx = least; sy = 0; } else { sx *= least / len; sy *= least / len; } } // seen end-on: keep it draggable
    this.drag = { h, x: e.clientX, y: e.clientY, sx, sy, v0: this.gripValue(h.key), acc: 0 };
    this.controls.enabled = false;
    this.handleEls.get(h.key)?.classList.add('on');
  }
  /** move whatever the ring holds */
  private setGrip(k: Handle['key'], v: number) {
    if (k === 'yaw') { this.ses.turnTo(v, 'drag'); this.sync(); } else if (k.startsWith('cyl')) { const ipc = [...this.ses.p.ipc] as [number, number, number]; ipc[Number(k[3])] = v; this.change({ ipc }, 'drag'); } else if (k !== 'probe') this.setKey(k as NumKey, v, 'drag');
  }
  private gripValue(k: Handle['key']) { return k === 'yaw' ? this.ses.heading : k.startsWith('cyl') ? this.ses.p.ipc[Number(k[3])] : k === 'probe' ? 0 : this.keyValue(k as NumKey); }
  private moveDrag(e: PointerEvent) {
    if (this.drag!.h.key === 'probe') { // follows the pointer over the disc
      const ray = new THREE.Raycaster(), p = V();
      ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2), this.camera);
      if (ray.ray.intersectPlane(new THREE.Plane(V(-1, 0, 0), LiveView.PROBE_X), p)) { const r = Math.hypot(p.y - 115, p.z), s = Math.min(1, 85 / Math.max(1, r)); this.view.probe = { y: 115 + (p.y - 115) * s, z: p.z * s }; }
      return;
    }
    const d = this.drag!, u = ((e.clientX - d.x) * d.sx + (e.clientY - d.y) * d.sy) / (d.sx * d.sx + d.sy * d.sy);
    d.x = e.clientX; d.y = e.clientY; d.acc += u * (e.shiftKey ? 0.15 : 1);
    const [lo, hi] = GRIP_LIMITS(d.h.key);
    d.acc = clamp(d.acc, lo - d.v0, hi - d.v0);
    this.setGrip(d.h.key, d.v0 + d.acc);
  }
  private drawHandles() {
    this.handles = this.isolate ? [] : this.view.handles(this.ses);
    const used = new Set<string>();
    for (const h of this.handles) {
      let e = this.handleEls.get(h.key);
      if (!e) {
        e = el('div', 'lv-handle');
        const key = h.key;
        e.onpointerdown = (ev) => { if (ev.button === 0) this.grab(this.handles.find((x) => x.key === key)!, ev); };
        e.ondblclick = () => { if (key === 'probe' || key === 'yaw') return; if (key.startsWith('cyl')) { this.change({ ipc: [0, 0, 0] }); return; } this.change(key === 'pitch' || key === 'rpm' ? { hold: 'controller' } : { [key]: LIVE_DEFAULTS[key as NumKey] }); };
        e.oncontextmenu = (ev) => { ev.preventDefault(); ev.stopPropagation(); this.context(ev.clientX, ev.clientY, this.handles.find((x) => x.key === key)!.q); };
        this.handleEls.set(h.key, e); this.glow.after(e);
      }
      const [x, y, z] = this.screen(h.pos), on = z < 1 && x > 0 && y > 0 && x < innerWidth && y < innerHeight;
      if (!on) continue;
      used.add(h.key);
      e.style.display = ''; e.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      const [n, q] = GRIPS[h.key];
      e.dataset.tip = h.key === 'probe' ? `Wind here: ${fmt(q, this.ctx)}` : h.blade !== undefined ? `${n}: ${this.ses.frame[bAt(h.blade, 'pitch')].toFixed(1)}°, ${fmt('oil', { ...this.ctx, b: h.blade })}` : `${n}: ${this.gripValue(h.key).toFixed(quantity(q).digits)} ${quantity(q).unit}`;
    }
    for (const [k, e] of this.handleEls) if (!used.has(k)) e.style.display = 'none';
  }

  // ------------------------------------------------------------------ menus, cards, search
  private menu(x: number, y: number, groups: [string, [string, () => void, boolean?][]][]) {
    const m = this.menuEl;
    m.innerHTML = '';
    for (const [t, items] of groups) { if (t) m.append(el('h5', '', t)); for (const [n, f, on] of items) { const b = btn(n, () => { m.hidden = true; f(); this.sync(); }); if (on) b.classList.add('on'); m.append(b); } }
    m.hidden = false;
    m.style.left = `${Math.min(x, innerWidth - m.offsetWidth - 8)}px`; m.style.top = `${Math.max(6, Math.min(y, innerHeight - m.offsetHeight - 8))}px`;
  }
  context(x: number, y: number, q: QID | null) {
    const Y = this.view.layers, G: [string, [string, () => void, boolean?][]][] = [], tog = (t: string, k: 'fn' | 'ft' | 'rootLoads' | 'rotorLoads' | 'wind' | 'profiles' | 'map' | 'seen' | 'air' | 'triangle' | 'forces' | 'flow' | 'sameScale'): [string, () => void, boolean] => [t, () => { Y[k] = !Y[k]; }, Y[k]];
    if (q) {
      const d = quantity(q);
      G.push([`${d.name}${d.get ? ` · ${fmt(q, this.ctx)}` : ''}`, [['Open card', () => this.card(q)], ['Explain this', () => this.explain(q)], ...(d.get ? [['Plot', () => this.addPlot(q)], ['Pin value', () => this.pin(q)], ['Which input matters most?', () => this.which(q)]] as [string, () => void][] : []),
        ...((d.source !== 'Geometry' || this.inside) && !['shadow'].includes(q) ? [[this.isolate === q ? 'Show everything again' : 'Isolate', () => { this.isolate = this.isolate === q ? null : q; }] as [string, () => void]] : [])]]);
    }
    const blade = q === 'U' && this.view.place === 'rotor' || q === 'partBlade' || q === 'fn' || q === 'ft' || q === 'shadow' || q === 'mOop' || q === 'mIp';
    if (this.view.place === 'rotor') {
      if (blade) G.push([`Blade ${this.view.b + 1}, r = ${rOf[this.view.i].toFixed(0)} m`, [['Fly to this section', () => this.go('section')], ['Ride this blade', () => this.home('blade')], tog('Wind at each section', 'seen'), ['Wind along the three blades', () => { this.xaxis = 'radius'; this.addPlot('U'); }], tog('Normal force', 'fn'), tog('Tangential force', 'ft'), tog('Root moments and tip', 'rootLoads')]],
        ['Colour the blade by', (Object.keys(PAINT) as Exclude<Paint, 'none'>[]).map((k) => [quantity(PAINT[k].q).name, () => { Y.paint = Y.paint === k ? 'none' : k; }, Y.paint === k])]);
      else G.push(['Go inside', [['Hub: pitch system', () => this.go('hub')], ['Nacelle: drivetrain and yaw', () => this.go('nacelle')]]], ['Show', [tog('Thrust, torque, tilt and yaw', 'rotorLoads'), tog('Same scale for all moments', 'sameScale'), tog('Wind arrow', 'wind'), tog('Wind profiles', 'profiles'), tog('Wind over the rotor area', 'map'), tog('Wind at each blade section', 'seen'), tog('Moving air', 'air')]]);
    } else if (this.inside) this.insideMenu(G, q);
    else G.push(['Show', [tog('Velocity triangle', 'triangle'), tog('Forces and moment', 'forces'), tog('Air around the section', 'flow')]],
      ['Coefficient curves', [['Lift coefficient', () => this.setPolar('cl')], ['Drag coefficient', () => this.setPolar('cd')], ['Moment coefficient', () => this.setPolar('cm')]]], ['', [['Back to the rotor', () => this.go('rotor')]]]);
    this.menu(x, y, G);
  }
  private insideMenu(G: [string, [string, () => void, boolean?][]][], q: QID | null) {
    const Y = this.view.layers, p = this.ses.p, b = this.view.b, fam = q ? quantity(q).fam : '', near = (k: string): [string, () => void] => [`Look closer`, () => this.home(k)];
    if (this.view.place === 'hub') G.push([`Pitch of blade ${b + 1}`, [near('front'), [p.stuck === b ? 'Repair this pitch cylinder' : 'Block this pitch cylinder', () => this.change({ stuck: p.stuck === b ? -1 : b }), p.stuck === b], [this.stopped ? 'Start again' : 'Emergency stop: feather with the accumulators', () => this.halt(), this.stopped]]], ['Oil', [['Plot the pressure and the oil used', () => { this.addPlot('oilUse'); this.addPlot('oil'); }], [p.pump ? 'Stop the pump' : 'Start the pump', () => this.change({ pump: !p.pump }), !p.pump], [p.burst === b ? 'Repair the hose of this blade' : 'Make the hose of this blade leak', () => this.change({ burst: p.burst === b ? -1 : b }), p.burst === b], ['Same pitch on the three blades', () => this.change({ ipc: [0, 0, 0] })]]]);
    else if (q === 'mHpu' || q === 'oilNac' || q === 'pumpQ') G.push(['Hydraulic unit', [near('oil'), [p.pump ? 'Stop the pump' : 'Start the pump', () => this.change({ pump: !p.pump }), !p.pump], ['Plot pressure and pump', () => { this.addPlot('pumpQ'); this.addPlot('oilNac'); }]]]);
    else if (q === 'mTrafo' || q === 'mConv') G.push(['Electrical', [near('power'), ['Plot power', () => this.addPlot('pel')]]]);
    else if (fam === 'Yaw and roof' && q !== 'mSonic' && q !== 'mCooler' && q !== 'mBeacon') G.push(['Yaw', [near('yaw'), [this.ses.aligning ? 'Stop turning' : 'Turn the nacelle to the wind', () => this.align(), this.ses.aligning], ['Follow the wind by itself', () => { this.ses.drive.auto = !this.ses.drive.auto; }, this.ses.drive.auto], ['Plot brakes and yaw moment', () => { this.addPlot('mYawBrake'); this.addPlot('yawTop'); }]]]);
    else if (q === 'mSonic') G.push(['Sonics', [near('roof')]]);
    else if (q === 'mBrg1' || q === 'mBrg2' || q === 'mShaft' || q === 'hubForce') G.push(['Main bearings', [near('front'), ['Show the path of the loads', () => { Y.machineLoads = true; Y.apart = 0; this.addPlot('mBrg1'); this.addPlot('mBrg2'); }], ['Speed and torque of each shaft', () => this.addPlot('shaftTorque')]]]);
    else if (q && /Gen|slip|Slip/.test(q)) G.push(['Generator', [near('generator'), ['Plot slip and power of the rotor winding', () => { this.addPlot('slip'); this.addPlot('mSlip'); }]]]);
    else G.push(['Drivetrain', [near('gearbox'), ['Turn slowly (0.02×)', () => { this.ses.rate = this.ses.rate === 0.02 ? 1 : 0.02; }, this.ses.rate === 0.02]]]);
    G.push(['Show', [['Loads inside the machine', () => { Y.machineLoads = !Y.machineLoads; }, Y.machineLoads], [Y.cut > 0.05 ? 'Close the housing' : 'Open the housing', () => { Y.cut = Y.cut > 0.05 ? 0 : 0.55; }], [Y.apart > 0.02 ? 'Put it together' : 'Take it apart', () => { this.parts(Y.apart > 0.02 ? 0 : 1); }]]],
      ['', [this.view.place === 'hub' ? ['Go to the nacelle', () => this.go('nacelle')] : ['Go to the hub', () => this.go('hub')], ['Back to the rotor', () => this.go('rotor')]]]);
  }
  /** take the machine apart or together, little by little */
  private wanted: number | null = null;
  private lastHeading = 0;
  private parts(v: number) { this.wanted = v; }
  card(q: QID, add = false) {
    const same = this.cards.find((c) => c.q === q && c.b === this.view.b && c.i === this.view.i && (q !== 'windPt' || this.cards.length === 1 && !add || (c.pt.y === this.view.probe.y && c.pt.z === this.view.probe.z)));
    if (same) { this.closeCard(same); this.right.prepend(same.el); this.cards.unshift(same); return; }
    while (this.cards.length > (add ? 1 : 0)) this.closeCard(this.cards[this.cards.length - 1]);
    const d = quantity(q), e = el('div', 'panel lv-card'), c = { q, el: e, b: this.view.b, i: this.view.i, pt: { ...this.view.probe } };
    e.innerHTML = `<h3>${d.name}${d.symbol ? `<i>${d.symbol}</i>` : ''}</h3><div class="big" data-k="v"></div><span class="lv-src ${d.source}">${d.source}</span> <span class="lv-key" data-k="w"></span><p>${d.what}</p><dl></dl><div class="links"></div><div class="acts"></div><div class="lv-knobs"></div>`;
    const x = btn('✕', () => this.closeCard(c)); x.className = 'x'; e.append(x);
    const dl = e.querySelector('dl')!, row = (t: string, h: string, k = '') => { dl.append(el('dt', '', t), el('dd', '', h)); if (k) (dl.lastChild as HTMLElement).dataset.k = k; };
    if (d.get) row('Last turn', '', 'r');
    if (d.comps) row('Made of', '', 'c');
    if (d.formula) row('Formula', `<code>${d.formula}</code>`);
    if (d.numbers) row('Now', '', 'n');
    if (d.axes) row('Axes', d.axes);
    if (d.sign) row('Sign', d.sign);
    const arc = q in Q && ['torque', 'tilt', 'yaw', 'mOop', 'mIp', 'yawTop'].includes(q);
    if (d.scale || arc) row('Drawing', d.scale ?? '', arc ? 's' : '');
    if (d.note) row('Limits', d.note);
    const links = e.querySelector('.links')!;
    for (const [t, l] of [['Depends on', d.deps], ['Affects', d.affects]] as const) if (l.length) {
      const r = el('div', '', `<span class="lv-key">${t} </span>`);
      for (const id of l) r.append(btn(quantity(id as QID).name, () => this.card(id as QID)));
      links.append(r);
    }
    const acts = e.querySelector('.acts')!;
    acts.append(btn('Explain', () => this.explain(q)));
    if (d.get) acts.append(btn('Plot', () => this.addPlot(q)), btn('Pin', () => this.pin(q)), btn('Which input matters most?', () => this.which(q)));
    acts.append(btn('Isolate', () => { this.isolate = this.isolate === q ? null : q; }));
    this.cards.unshift(c); this.right.prepend(e); this.right.scrollTop = 0;
    this.fillCards();
  }
  private closeCard(c: { el: HTMLElement }) { c.el.remove(); this.cards = this.cards.filter((x) => x !== c); if (!this.cards.length) this.isolate = null; }
  private fillCards() {
    if (this.cards.length === 1) { this.cards[0].b = this.view.b; this.cards[0].i = this.view.i; this.cards[0].pt = { ...this.view.probe }; } // one card follows the selection; two are a comparison
    for (const c of this.cards) {
      const x: Ctx = { ...this.ctx, b: c.b, i: c.i, pt: c.pt }, d = quantity(c.q), set = (k: string, h: string) => { const n = c.el.querySelector<HTMLElement>(`[data-k="${k}"]`); if (n && n.innerHTML !== h) n.innerHTML = h; };
      const get = d.get, u = d.unit;
      if (get) {
        const s = this.ses.stats((f) => get({ ...x, f }));
        set('v', `${fmt(c.q, x)}${this.ses.changed && (d.source === 'Live model' || c.q === 'windPt') ? `<small>before ${fmt(c.q, { ...x, f: this.ses.past, p: this.ses.before.p })}</small>` : ''}`);
        set('r', `min ${s.min.toFixed(d.digits)} · mean ${s.mean.toFixed(d.digits)} · max ${s.max.toFixed(d.digits)} ${u}`);
      } else set('v', '');
      set('w', place(c.q, x));
      if (d.comps) set('c', d.comps(x).map(([n, v]) => `${n}: <b>${v.toFixed(2)}</b>`).join('<br>'));
      if (d.numbers) set('n', `<code>${d.numbers(x)}</code>`);
      set('s', `Full arc (270°) = ${arcFull(c.q, this.view.layers.sameScale) / 1e6 || ''} MNm, and it stops growing there`);
    }
  }
  private pin(q: QID) { this.pins = this.pins.includes(q) ? this.pins.filter((x) => x !== q) : [...this.pins, q].slice(-6); this.buildChain(); }
  private openFind() {
    const f = this.find;
    f.innerHTML = ''; f.hidden = false;
    const i = el('input'), list = el('div'); i.type = 'text'; i.placeholder = 'Search: lift, tilt, separation…';
    const fill = () => {
      list.innerHTML = '';
      const t = i.value.toLowerCase(); let fam = '';
      for (const id of [...QIDS].sort((a, b) => quantity(a).fam.localeCompare(quantity(b).fam))) {
        const d = quantity(id);
        if (!`${d.name} ${d.symbol} ${d.fam}`.toLowerCase().includes(t)) continue;
        if (d.fam !== fam) { fam = d.fam; list.append(el('h5', 'kicker', fam)); }
        list.append(btn(`${d.name}${d.symbol ? ` · ${d.symbol}` : ''}`, () => { f.hidden = true; this.card(id); }));
      }
    };
    i.oninput = fill; fill();
    f.append(i, list, btn('Close', () => { f.hidden = true; }));
    i.focus();
  }

  // ------------------------------------------------------------------ plots
  private polar: 'cl' | 'cd' | 'cm' = 'cl';
  private setPolar(k: 'cl' | 'cd' | 'cm') { this.polar = k; if (!this.plots.includes('polar')) this.plots = (['polar', ...this.plots] as PlotId[]).slice(0, 3); this.buildPlots(); }
  addPlot(q: QID) { this.plots = [q, ...this.plots.filter((x) => x !== q)].slice(0, 3); this.buildPlots(); }
  private buildPlots() {
    const P = this.plotsEl;
    P.innerHTML = '';
    const head = el('div', 't', '<span class="lv-key"><b>now</b> · <i>before</i></span>'), s = this.xaxis;
    head.append(btn({ time: 'Time', azimuth: 'Azimuth', radius: 'Radius' }[s], () => { this.xaxis = ({ time: 'azimuth', azimuth: 'radius', radius: 'time' } as const)[s]; this.buildPlots(); }, 'Horizontal axis: last 20 s, position of the blade, or radius (only for quantities of a section)'));
    P.append(head);
    for (const id of this.plots) {
      const q: QID = id === 'polar' ? this.polar : id, d = quantity(q), t = el('div', 't'), a = el('a', '', `${d.name}${id === 'polar' ? ' against angle of attack [°]' : d.unit ? ` [${d.unit}]` : ''}`), cv = el('canvas');
      a.onclick = () => this.card(q);
      cv.onclick = (e) => { if (id !== 'polar' && s === 'radius' && d.where === 'section') this.select(this.view.b, stationAt(cv, e.clientX)); this.card(q); };
      cv.dataset.id = id; cv.title = 'Open the card of this curve';
      if (id === 'polar') cv.style.height = '150px';
      t.append(a, btn('✕', () => { this.plots = this.plots.filter((x) => x !== id); this.buildPlots(); }));
      P.append(t, cv);
    }
  }

  // ------------------------------------------------------------------ what changed
  private buildChain() {
    const C = this.chain;
    C.innerHTML = '<span></span>';
    const cell = (q: QID, opt: boolean) => { const b = el('button', `lv-link${opt ? ' opt' : ''}`, `<em>${quantity(q).name}</em><b></b><s></s>`); b.dataset.q = q; b.title = quantity(q).name; b.onclick = (e) => this.card(q, e.shiftKey); return b; };
    CHAIN[this.view.place].forEach((q, k) => { if (k) C.append(el('div', 'lv-arrow', '›')); C.append(cell(q, false)); });
    C.append(el('div', 'lv-arrow', '|'));
    for (const q of [...this.pins, ...(this.view.place === 'nacelle' ? ['pel', 'mBrg1', 'mBrg2', 'mArms', 'yawTop', 'mSlip'] as QID[] : EXTRA).filter((x) => !this.pins.includes(x) && !CHAIN[this.view.place].includes(x))].slice(0, 6)) C.append(cell(q, true));
  }
  /** average of the last turn; for the tip gap, the smallest value; with the blade held, the instant */
  private read(q: QID, old: boolean) {
    const get = quantity(q).get!, s = this.ses, p = old ? s.before.p : s.p;
    if (!s.playing) return get({ ...this.ctx, f: old ? s.past : s.frame, p });
    const st = s.stats((f) => get({ ...this.ctx, f, p }), old ? s.old : s.now);
    return q === 'clear' ? st.min : st.mean;
  }
  private fillChain() {
    const ch = this.ses.changed;
    this.chain.firstElementChild!.innerHTML = `${ch ? '<b>What changed?</b>' : '<b>Cause chain</b>'}<br>${this.ses.playing ? 'mean of a turn' : 'this instant'}`;
    for (const e of this.chain.querySelectorAll<HTMLElement>('.lv-link')) {
      const q = e.dataset.q as QID, d = quantity(q), a = this.read(q, false), b = ch ? this.read(q, true) : a, ref = Math.max(Math.abs(b), 2 * 10 ** -d.digits), rel = (a - b) / ref;
      const t = (v: number) => (Number.isFinite(v) ? v.toFixed(d.digits) : '–');
      e.children[0].textContent = q === 'clear' && this.ses.playing ? 'Min tower gap' : SHORT[q] ?? d.name;
      e.children[1].textContent = Number.isFinite(a) ? `${t(a)} ${d.unit}` : 'not at tower';
      e.children[2].textContent = ch && d.source === 'Live model' ? `was ${t(b)}` : '\u00a0';
      e.classList.toggle('up', ch && rel > 0.02); e.classList.toggle('down', ch && rel < -0.02);
    }
  }
  /** small push on every input, each in its own copy of the turbine */
  which(q: QID) {
    this.card(q);
    this.knobs = q;
    const box = this.cards[0].el.querySelector<HTMLElement>('.lv-knobs')!, get = quantity(q).get!, p: LiveParams = { ...this.ses.live.p, holdAzimuth: false }, b = this.view.b, i = this.view.i, s = this.ses.live.snapshot(), held = p.hold === 'speed';
    const tries: [string, Partial<LiveParams>][] = [['Wind +1 m/s', { wind: p.wind + 1 }], ['Vertical shear +0.1', { shear: p.shear + 0.1 }], ['Lateral shear +0.1', { shearH: p.shearH + 0.1 }], ['Direction +5°', { dir: p.dir + 5 }], ...(held ? [['Rotor speed +0.5 rpm', { rpm: p.rpm + 0.5 }]] as [string, Partial<LiveParams>][] : []), ...(p.hold !== 'controller' ? [['Pitch +1°', { pitch: p.pitch + 1 }]] as [string, Partial<LiveParams>][] : [])];
    const runs = [{ name: '', c: {} as Partial<LiveParams> }, ...tries.map(([name, c]) => ({ name, c }))].map((t) => { const e = new Engine({ ...p, ...t.c }); e.restore(s); return { ...t, e, sum: 0, n: 0, left: 0 }; });
    const settle = Math.round(18 / FRAME_DT), rev = Math.round(60 / Math.max(2, s.w * 30 / Math.PI) / FRAME_DT);
    for (const r of runs) r.left = settle + rev;
    box.innerHTML = '<p>Trying each input…</p>';
    const work = () => {
      const r = runs.find((x) => x.left > 0);
      if (!box.isConnected || this.knobs !== q) return;
      if (r) {
        const m = Math.min(60, r.left);
        r.e.run(m, (f) => { if (r.left-- <= rev) { const v = get({ f, p: r.e.p, b, i }); if (Number.isFinite(v)) { r.sum += v; r.n++; } } });
        setTimeout(work, 0); return;
      }
      const base = runs[0].sum / runs[0].n, res = runs.slice(1).map((x) => ({ name: x.name, d: x.sum / x.n - base })).sort((x, y) => Math.abs(y.d) - Math.abs(x.d)), top = Math.abs(res[0].d) || 1, D = quantity(q);
      box.innerHTML = `<p>Change of the average over one turn, starting from ${base.toFixed(D.digits)} ${D.unit}${p.hold === 'controller' ? '. The controller decides speed and pitch' : ''}:</p>` + res.map((x) => `<div><span>${x.name}</span><i style="width:${(100 * Math.abs(x.d) / top).toFixed(0)}%"></i><span>${x.d >= 0 ? '+' : '−'}${Math.abs(x.d).toFixed(D.digits + 1)}</span></div>`).join('');
    };
    work();
  }

  // ------------------------------------------------------------------ professor
  value(q: QID) { return quantity(q).get?.(this.ctx) ?? null; }
  tour() { const t = TOURS[this.view.place]; this.start(t.steps, t.title, true); }
  explain(q: QID) {
    const d = quantity(q), t = d.topic ? TOPICS[d.topic] : undefined, own: Step = { text: `${d.name}. ${d.what}${d.sign ? ' ' + d.sign : ''}`, show: q };
    this.start(t ? [own, ...t.steps] : [own], d.name, false);
  }
  private event(k: keyof typeof EVENTS) {
    if (this.guide === 'quiet' || this.talk || performance.now() - (this.said.get(k) ?? -1e9) < 90000) return;
    this.said.set(k, performance.now());
    this.start([{ text: EVENTS[k] }], 'Look at this', false);
  }
  start(steps: Step[], title: string, tour: boolean) { this.audio.pause(); this.talk = { steps, k: 0, title, tour, paused: false, left: 0, done: false }; this.say(); }
  private stage(s: Stage) {
    this.driving = true;
    if (s.place) this.go(s.place);
    if (s.radius) { let i = 4; for (let k = 4; k < NS; k++) if (Math.abs(rOf[k] - s.radius) < Math.abs(rOf[i] - s.radius)) i = k; this.select(this.view.b, i); }
    if (s.layers) Object.assign(this.view.layers, s.layers);
    if (s.view && this.view.place !== 'section') this.home(s.view);
    if (s.apart !== undefined) this.parts(s.apart);
    if (s.rate) this.ses.rate = s.rate;
    if (s.align) { this.ses.playing = true; this.ses.aligning = true; }
    if (s.fresh) this.ses.fresh();
    if (s.set) { this.ses.playing = true; this.ses.look(0); this.change(s.set); }
    if (s.rebase) this.ses.rebase();
    if (s.plot) { this.plots = this.view.place === 'section' ? (['polar', ...s.plot] as PlotId[]).slice(0, 3) : s.plot; this.buildPlots(); }
    if (s.show) this.card(s.show);
    this.driving = false; this.sync();
  }
  private say() {
    const t = this.talk!, s = t.steps[t.k], P = this.prof;
    this.stage(s);
    P.hidden = false; P.innerHTML = `<div class="kicker">${t.title}${t.steps.length > 1 ? ` · ${t.k + 1}/${t.steps.length}` : ''}</div>`;
    const p = el('p', '', s.text), row = el('div', 'row'), file = s.clip ? this.clips.get(s.clip) : undefined;
    P.append(p, row);
    row.append(btn('⏮', () => this.step(-1)), btn(t.paused ? '▶ Continue' : '❚❚', () => this.pauseTalk(!t.paused)), btn('⏭', () => this.step(1)), btn(this.voice ? '🔊' : '🔇', () => { this.voice = !this.voice; if (!this.voice) this.audio.pause(); this.say(); }, 'Voice'),
      el('span', 'grow', s.task ? 'Your turn: it continues when you succeed' : file ? '' : 'Text only: this sentence is not recorded yet'));
    const g = el('select');
    for (const [v, n] of [['companion', 'Comments when something happens'], ['quiet', 'Only when I ask']] as const) g.add(new Option(n, v, false, this.guide === v));
    g.onchange = () => { this.guide = g.value as 'quiet'; };
    row.append(g, btn('✕', () => this.endTalk()));
    this.audio.pause();
    t.left = 1.5 + s.text.length * 0.062;
    if (file && this.voice && !t.paused) { this.audio.src = `narration/${file}`; t.left = 60; void this.audio.play().catch(() => { t.left = 1.5 + s.text.length * 0.062; }); }
  }
  private pauseTalk(on: boolean) {
    const t = this.talk;
    if (!t) return;
    if (t.paused === on) return;
    t.paused = on;
    const b = this.prof.querySelectorAll('button')[1];
    if (on) { this.audio.pause(); if (b) b.textContent = '▶ Continue'; } else if (this.audio.src && this.voice && !this.audio.ended && this.audio.currentTime > 0) { void this.audio.play(); if (b) b.textContent = '❚❚'; } else if (t.left <= 0) this.step(1); else if (b) b.textContent = '❚❚';
  }
  private step(d: number) { const t = this.talk; if (!t) return; if (t.k + d >= t.steps.length) return this.endTalk(); t.k = Math.max(0, t.k + d); t.paused = false; this.say(); }
  private endTalk() { this.audio.pause(); this.talk = null; this.prof.hidden = true; }
  private professor(real: number) {
    const t = this.talk, f = this.ses.frame, b = this.view.b, i = this.view.i, stalled = f[sAt(b, i, 'f')] < 0.6 && f[sAt(b, i, 'alpha')] > 8;
    if (t) {
      const task = t.steps[t.k].task;
      if (task === 'stall') { if (stalled) { t.paused = false; this.step(1); } return; }
      if (t.paused) return;
      t.left -= real;
      if (t.left <= 0) { if (t.k + 1 < t.steps.length) this.step(1); else this.endTalk(); }
      return;
    }
    if (!this.ses.changed) return;
    if (f[rAt('trip')] && !this.ses.p.stop) this.event(Math.min(...[0, 1, 2].map((b) => f[bAt(b, 'oil')])) < 192 ? 'lowOil' : 'trip');
    else if (stalled && this.view.place === 'section') this.event('stall');
    else if (this.ses.p.hold === 'controller' && f[rAt('pel')] > 6.95e6 && this.ses.before.frame[rAt('pel')] < 6.5e6) this.event('rated');
    else if (this.view.place === 'rotor' && this.read('clear', true) - this.read('clear', false) > 1) this.event('close');
  }

  // ------------------------------------------------------------------ frame
  private paintGlow() {
    const show = new Map<Drawn, string>();
    for (const c of this.cards) for (const d of this.view.drawn) if (d.q === c.q && !d.solid && !this.background(d.q) && (d.blade?.() ?? this.view.b) === this.view.b && (!d.sec || d.sec() === c.i) && (!d.pt || (d.pt().y === c.pt.y && d.pt().z === c.pt.z))) show.set(d, '#ffc23d');
    if (this.hover && !this.hover.d.solid) show.set(this.hover.d, '#ffffff');
    let h = '';
    for (const [d, col] of show) {
      if (!this.view.visible(d)) continue;
      const L = this.hover?.d === d && this.hover.line && !d.pts ? [this.hover.line] : this.lines(d).slice(0, 12);
      for (const l of L) {
        const s = l.map((p) => this.screen(p)).filter((p) => p[2] < 1).map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
        h += `<polyline points="${s}" stroke="${col}" stroke-width="13" opacity=".28"/><polyline points="${s}" stroke="${col}" stroke-width="2" opacity=".9"/>`;
      }
    }
    if (this.glow.innerHTML !== h) this.glow.innerHTML = h;
  }
  private paintLabels() {
    const out: Label[] = [], c = this.ctx, seen = new Set<QID>(), open = this.cards.map((x) => x.q), hub = this.screen(V(-8.6, 115, 0));
    for (const d of this.view.drawn) {
      if (!d.label || !d.at || seen.has(d.q) || !this.view.visible(d)) continue;
      if (this.inside && d.solid && (this.view.place === 'hub') !== (d.q === 'mPitchCyl' || d.q === 'oil')) continue; // each place names its own parts
      if ((d.q === 'mPitchCyl' || d.q === 'oil') && d.blade?.() !== this.view.b) continue;
      if (this.inside && this.view.layers.machineLoads && d.solid && !open.includes(d.q)) continue; // the arrows have their own names
      const q = quantity(d.q), short = this.view.place === 'section' && !open.includes(d.q) && this.hover?.d.q !== d.q;
      const pos = d.at(), far = this.view.place === 'rotor' ? this.screen(pos) : null; // rotor names go outwards, away from the hub
      out.push({ id: `${d.q}|`, pos, color: d.color, ...(far ? { dx: far[0] < hub[0] ? -64 : 64, dy: far[1] < hub[1] ? -40 : 40 } : {}), text: `<b>${short && q.symbol ? q.symbol : SHORT[d.q] ?? q.name}</b>${q.get ? `<em>${fmt(d.q, c)}</em>` : ''}` });
    }
    if (this.isolate === null) for (const x of this.view.notes(this.ses)) { const at = this.screen(x.pos); out.push({ ...x, dx: x.id.startsWith('U|') ? -24 : 26, dy: at[1] < innerHeight / 2 ? -14 : 14 }); }
    const avoid = [this.left, this.right, this.chain, this.time, this.prof, this.legend].filter((e) => !e.hidden).map((e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
    avoid.push([0, 0, innerWidth, 52]);
    this.labels.update(out, this.camera, innerWidth, innerHeight, this.root.classList.contains('quiet') ? [] : avoid);
  }
  private light(real: number) {
    const to = this.view.place === 'section' || this.view.place === 'hub' || this.night ? 1 : 0, u = envUniforms.uMix;
    u.value = Math.abs(to - u.value) < 0.002 ? to : u.value + (to - u.value) * Math.min(1, real * 2.5);
    this.view.scene.environmentIntensity = (this.inside ? 0.38 : 0.45) - (this.inside ? 0.05 : 0.2) * u.value;
    for (const o of this.view.scene.children) if (o instanceof THREE.DirectionalLight) o.intensity = o.color.r > 0.9 ? (this.view.place === 'nacelle' ? 2.1 : 3) - 1.9 * u.value : 0.4 + 2.2 * u.value; else if (o instanceof THREE.HemisphereLight) o.intensity = 0.9 - 0.6 * u.value;
    (this.view.scene.fog as THREE.FogExp2).color.setRGB(lerp(0.42, 0.003, u.value), lerp(0.52, 0.006, u.value), lerp(0.63, 0.015, u.value));
  }
  private update(real: number) {
    const s = this.ses;
    if (!this.drag || s.playing || s.settle > 0) s.tick(real);
    const run = s.playing || s.settle > 0;
    this.view.update(s, run || this.view.place === 'section' ? Math.min(0.05, real * (run ? Math.max(0.25, s.rate) * 1.5 : 0.5)) : 0, real); // paused: the blade stops, the air keeps passing
    const turn = (s.heading - this.lastHeading) * Math.PI / 180;
    this.lastHeading = s.heading;
    if (turn && !this.riding) for (const p of [this.cam.position, this.controls.target, ...(this.flight.riding ? [] : [this.flight.pos, this.flight.look])]) p.applyAxisAngle(V(0, 1, 0), turn); // the camera stays on the ground, so the nacelle is seen turning
    if (this.wanted !== null) { const Y = this.view.layers, d = this.wanted - Y.apart; Y.apart += Math.sign(d) * Math.min(Math.abs(d), real / 1.6); if (Math.abs(this.wanted - Y.apart) < 1e-4) this.wanted = null; this.sync(); }
    if (this.isolate) for (const d of this.view.drawn) if ((!d.solid || this.inside) && d.q !== this.isolate) d.obj.visible = false;
    this.moveCamera(real);
  }
  /** advance and draw one picture */
  tick(real: number) {
    this.light(real); this.update(real);
    envUniforms.uTime.value += real;
    if (this.mouse.moved && this.mouse.in && !this.drag) {
      this.mouse.moved = false;
      this.hover = this.hits(this.mouse.x, this.mouse.y)[0] ?? null;
      this.app.renderer.domElement.style.cursor = this.hover ? 'pointer' : '';
    }
    const h = this.mouse.in && !this.drag ? this.hover : null;
    this.tip.hidden = !h;
    if (h) { const q = h.d.q; this.tip.innerHTML = `${quantity(q).name}${quantity(q).get ? `<em>${fmt(q, this.ctxOf(h.d, h.point))}</em>` : ''}`; this.tip.style.transform = `translate(${Math.min(innerWidth - 260, this.mouse.x + 16)}px,${this.mouse.y + 18}px)`; }
    this.drawHandles(); this.paintLabels(); this.paintGlow();
    if ((this.slow += real) > 0.12) {
      this.slow = 0;
      this.fillCards(); this.fillChain(); this.professorLegend();
      for (const f of this.slowTasks) f();
      for (const cv of this.plotsEl.querySelectorAll('canvas')) { const id = cv.dataset.id as PlotId; if (id === 'polar') plotPolar(cv, this.ses, this.polar, this.ctx); else if (this.xaxis === 'radius' && quantity(id).where === 'section' && quantity(id).get) plotRadius(cv, this.ses, id, this.ctx); else plotQuantity(cv, this.ses, id, this.ctx, this.xaxis === 'radius' ? 'time' : this.xaxis); }
    }
    this.professor(real);
    const p = this.app.composer.passes[0] as RenderPass; p.scene = this.view.scene; p.camera = this.camera;
    this.app.renderer.info.reset();
    this.app.composer.render();
  }
  private legendKey = '';
  private professorLegend() {
    const Y = this.view.layers, m: Paint = Y.paint !== 'none' ? Y.paint : Y.map || Y.seen ? 'U' : 'none', on = m !== 'none' && this.view.place === 'rotor', L = this.legend;
    L.hidden = !on;
    if (!on) return;
    const p = PAINT[m as Exclude<Paint, 'none'>], key = `${m}${p.lo}`;
    if (this.legendKey !== key) { this.legendKey = key; const t = (v: number) => (m === 'U' ? v.toFixed(1) : v); L.innerHTML = `${m === 'U' ? 'Local wind' : quantity(p.q).name}<i></i><span><span>${t(p.lo)}</span><span>${t(p.hi)} ${p.unit}</span></span>`; L.style.cursor = 'pointer'; L.onclick = () => this.card(p.q); }
  }
  /** for tests: channel with the attached-flow fraction of the selected section */
  sepIndex() { return sAt(this.view.b, this.view.i, 'f'); }
  /** for tests: what is drawn now, and what its card says */
  report() { return this.view.drawn.filter((d) => this.view.visible(d)).map((d) => ({ q: d.q, name: Q[d.q]?.name })); }
}
