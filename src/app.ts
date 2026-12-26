import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import SimWorker from './physics/worker.ts?worker&inline';
import { CFG, R, RHUB, DEG, makeSections } from './physics/turbine.ts';
import { SI, BI, RI, secIdx, bladeIdx, type SimData, type SimParams } from './physics/sim.ts';
import { SCENARIOS, scenario } from './scenarios.ts';
import { Turbine, axisPoint, radialDir, tangDir } from './render/turbine.ts';
import { makeSky, makeTerrain, makeRoads, envUniforms, SUN } from './render/environment.ts';
import { makeParticles, makeWakeEnvelope, makeTipVortices, makeDiskMap, wakeUniforms } from './render/flow.ts';
import { SectionLab, type SectionState } from './render/section.ts';
import { Loads } from './render/loads.ts';
import { V, clamp, lerp } from './render/util.ts';
import { Labels, type Label } from './ui/labels.ts';
import { shotAt, baseView, lookPose, mixPose, START, TOTAL, TITLES, type Ctx, type View, type Pose, type Shot } from './cinematic/director.ts';
import { wakeShape, makeWind } from './physics/wind.ts';
import { UI } from './ui/ui.ts';
import { shape } from './physics/structure.ts';

export type Mode = 'cinematic' | 'interactive' | 'engineering';
type Quality = 'performance' | 'balanced' | 'cinematic';

export class App {
  renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(40, 1, 0.05, 60000);
  controls: OrbitControls;
  composer!: EffectComposer;
  bloom!: UnrealBloomPass;
  private sky = makeSky();
  private terrain = makeTerrain();
  private roads!: THREE.Group;
  private sun = new THREE.DirectionalLight(0xfff0d8, 3.2);
  private rim = new THREE.DirectionalLight(0x3fbfff, 0);
  private hemi = new THREE.HemisphereLight(0xbcd4ee, 0x45402f, 0.9);
  turbine = new Turbine('high');
  private upstream = new Turbine('low');
  private farm: Turbine[] = [];
  private particles!: THREE.LineSegments;
  private envelope = makeWakeEnvelope();
  private vortices = makeTipVortices();
  private disk = makeDiskMap();
  lab!: SectionLab;
  private lab2!: SectionLab;
  private insetScene = new THREE.Scene();
  private insetCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  loads = new Loads();
  private labels = new Labels(document.getElementById('labels')!);
  ui!: UI;
  secs = makeSections();

  mode: Mode = 'cinematic';
  playing = true;
  rate = 1;
  filmT = 0;
  simT = 0;
  blade = 0;
  sec = 24;
  secB = 9;
  bladeB = 1;
  follow: 'free' | 'blade' | 'airfoil' = 'free';
  frozen = false;
  zoom = 1;
  view: View = baseView();
  compareSections = false;
  scenarioId = 'nominal';
  params: SimParams = { ...scenario('nominal').params };
  data!: SimData;
  sets = new Map<string, SimData>();
  external: SimData | null = null;
  private event = { t: 40, blade: 0, sec: 19, calmBlade: 1, calmSec: 30 };
  private workers = new Map<number, (d: SimData) => void>();
  private worker = new SimWorker();
  private jobId = 0;
  shot: Shot | null = null;
  quality: Quality = 'balanced';
  qualitySetting = 'auto';
  renderScale = 1;
  stats = { fps: 0, ms: 0, calls: 0, tris: 0 };
  private last = performance.now();
  private acc: number[] = [];
  private envCur = 0;
  private exporting = false;
  ready = false;

  constructor() {
    const host = document.getElementById('stage')!;
    host.appendChild(this.renderer.domElement);
    const r = this.renderer;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 0.92;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.info.autoReset = false;
    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.screenSpacePanning = true;
    this.controls.maxDistance = 4000;
    this.scene.fog = new THREE.FogExp2(0xaebfd0, 0.000105);
    this.worker.onmessage = (e: MessageEvent) => {
      if (e.data.progress !== undefined) { this.ui?.progress(e.data.progress); return; }
      this.workers.get(e.data.id)?.(e.data.data);
      this.workers.delete(e.data.id);
    };
    this.buildScene();
    this.setQuality('auto');
    addEventListener('resize', () => this.resize());
    this.bindPicking();
    this.ui = new UI(this);
  }

  private detect(): Quality {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    this.gpuName = name;
    const cores = navigator.hardwareConcurrency || 4;
    if (/swiftshader|software|basic render/i.test(name)) return 'performance';
    if (/nvidia|radeon rx|apple m/i.test(name) && cores >= 8) return 'cinematic';
    return cores >= 8 ? 'balanced' : 'performance';
  }
  gpuName = '';

  setQuality(q: string) {
    this.qualitySetting = q;
    this.quality = q === 'auto' ? this.detect() : (q as Quality);
    const Q = this.quality;
    this.renderScale = 1;
    this.sun.castShadow = Q !== 'performance';
    const size = Q === 'cinematic' ? 2048 : 1024;
    if (this.sun.shadow.mapSize.x !== size) { this.sun.shadow.mapSize.set(size, size); this.sun.shadow.map?.dispose(); this.sun.shadow.map = null; }
    const count = { performance: 3000, balanced: 7000, cinematic: 12000 }[Q];
    if (this.particles) { this.scene.remove(this.particles); this.particles.geometry.dispose(); (this.particles.material as THREE.Material).dispose(); }
    this.particles = makeParticles(count);
    this.scene.add(this.particles);
    if (this.lab) this.scene.remove(this.lab.group);
    this.lab = new SectionLab({ performance: 1100, balanced: 2200, cinematic: 3200 }[Q]);
    this.scene.add(this.lab.group);
    if (this.lab2) this.insetScene.remove(this.lab2.group);
    this.lab2 = new SectionLab(700);
    this.lab2.group.matrixAutoUpdate = true;
    this.insetScene.add(this.lab2.group);
    this.composer?.dispose();
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: Q === 'performance' ? 0 : 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.3, 0.45, 0.9);
    if (Q !== 'performance') this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.resize();
  }
  particleCount() {
    return (this.particles.geometry.getAttribute('position').count / 2) + { performance: 1100, balanced: 2200, cinematic: 3200 }[this.quality];
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    const cap = { performance: 0.8, balanced: 1, cinematic: 1.5 }[this.quality];
    const pr = Math.min(devicePixelRatio || 1, cap) * this.renderScale;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h);
    this.composer?.setPixelRatio(pr);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private buildScene() {
    const s = this.scene;
    s.add(this.sky, this.terrain, this.turbine.group, this.upstream.group);
    this.sun.position.copy(SUN).multiplyScalar(600).add(V(0, 100, 0));
    this.sun.target.position.set(0, 90, 0);
    const c = this.sun.shadow.camera;
    c.left = c.bottom = -420; c.right = c.top = 420; c.near = 50; c.far = 1600;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.6;
    this.rim.position.set(0.4, 0.3, -1);
    s.add(this.sun, this.sun.target, this.rim, this.hemi);
    const farmPos = [V(-850, 0, 85), V(120, 0, 780), V(-720, 0, -760), V(880, 0, 420), V(900, 0, -560), V(-60, 0, -1350)];
    this.upstream.group.position.copy(farmPos[0]);
    farmPos.slice(1).forEach((p) => {
      const t = new Turbine('low', this.upstream.blades[0].rings);
      t.group.position.copy(p);
      this.farm.push(t);
      s.add(t.group);
    });
    this.roads = makeRoads([V(0, 0, 0), ...farmPos.slice(0, 3)]);
    s.add(this.roads, this.envelope, this.vortices, this.disk, this.loads.group);
    // environment reflections for the metals and clear coat
    const pm = new THREE.PMREMGenerator(this.renderer);
    const es = new THREE.Scene();
    es.add(makeSky());
    s.environment = pm.fromScene(es, 0.02).texture;
    s.environmentIntensity = 0.45;
    pm.dispose();
    this.insetScene.background = new THREE.Color(0x050c18);
    this.insetCam.position.set(0, 0, 3);
  }

  solve(params: SimParams): Promise<SimData> {
    const id = ++this.jobId;
    return new Promise((res) => { this.workers.set(id, res); this.worker.postMessage({ id, params }); });
  }

  /** live laboratory, drawn instead of the film while it is active */
  live: { active: boolean; tick(real: number): void } | null = null;
  resumeView() { if (this.ready) this.setMode(this.mode); }
  startLoop() { this.renderer.setAnimationLoop(() => this.tick()); }

  async start() {
    this.ui.busy(true);
    const [nom, st] = [await this.solve(scenario('nominal').params), await this.solve(scenario('stall').params)];
    this.sets.set('nominal', nom);
    this.sets.set('stall', st);
    this.data = nom;
    this.event = this.findStallEvent(st);
    this.ui.busy(false);
    this.resetCamera();
    this.setMode('cinematic');
    this.ready = true;
    if (this.live?.active) this.controls.enabled = false;
    this.startLoop();
    const q = new URLSearchParams(location.search);
    if (q.has('export')) void this.exportFilm(Number(q.get('from') ?? 0), Number(q.get('to') ?? TOTAL), Number(q.get('fps') ?? 30));
  }

  /** strongest attached -> separated transition at mid span with another blade attached */
  findStallEvent(d: SimData) {
    let best = { score: -1, t: 0, blade: 0, sec: 19, calmBlade: 1, calmSec: 30 };
    const f = (k: number, b: number, i: number) => d.sec[secIdx(d, k, b, i, SI.f)];
    const lag = Math.round(1.2 / d.dt);
    for (let i = 0; i < d.ns; i++) {
      const mu = d.r[i] / R;
      if (mu < 0.36 || mu > 0.56) continue;
      for (let k = lag; k < d.n - lag; k += 4)
        for (let b = 0; b < 3; b++) {
          const drop = f(k - lag, b, i) - f(k, b, i);
          const calm = f(k, (b + 1) % 3, i) > f(k, (b + 2) % 3, i) ? (b + 1) % 3 : (b + 2) % 3;
          const score = drop + 0.6 * f(k, calm, i) - 0.4 * f(k, b, i) + 0.3 * d.sec[secIdx(d, k, b, i, SI.cv)] + 0.2 * mu;
          if (score > best.score) best = { score, t: k * d.dt, blade: b, sec: i, calmBlade: calm, calmSec: 30 };
        }
    }
    // comparison section: the one that stays most attached around the event
    let calmest = -1;
    for (let i = Math.round(d.ns * 0.35); i < d.ns * 0.85; i++)
      for (let b = 0; b < 3; b++) {
        let lo = 1;
        for (let t = best.t - 2.3; t <= best.t + 3.1; t += 0.1) lo = Math.min(lo, f(this.frameOf(d, t), b, i));
        if (lo > calmest + 0.005) { calmest = lo; best.calmBlade = b; best.calmSec = i; }
      }
    return best;
  }

  frameOf(d: SimData, t: number) {
    const k = Math.floor((((t % d.duration) + d.duration) % d.duration) / d.dt);
    return Math.min(d.n - 1, Math.max(0, k));
  }

  /** section frame: chord direction c (LE->TE), suction normal n, pitch-axis point */
  sectionFrame(d: SimData, t: number, b: number, i: number, amp = 1) {
    const k = this.frameOf(d, t), s = this.secs[i];
    const psi = d.params.rpm * Math.PI / 30 * t + b * 2 * Math.PI / 3;
    const pitch = d.blade[bladeIdx(k, b, BI.pitch)] || 0;
    const x = (s.r - RHUB) / (R - RHUB), m = CFG.structure.modes;
    const q = (j: number) => (d.blade[bladeIdx(k, b, BI.q0) + j] || 0) * amp;
    const flap = q(0) * shape(m[0].poly, x) + q(1) * shape(m[1].poly, x);
    const edge = q(2) * shape(m[2].poly, x) + q(3) * shape(m[3].poly, x);
    const tors = (q(4) * shape(null, x)) / DEG;
    const beta = (s.twist + pitch + tors) * DEG;
    const et = tangDir(psi), ex = V(1, 0, 0);
    const c = et.clone().multiplyScalar(-Math.cos(beta)).addScaledVector(ex, Math.sin(beta));
    const n = et.clone().multiplyScalar(Math.sin(beta)).addScaledVector(ex, Math.cos(beta));
    const w = new THREE.Vector3().crossVectors(c, n);
    const axis = axisPoint(psi, s.r, pitch, flap, edge, s.prebend);
    const origin = axis.clone().addScaledVector(c, -s.xpa * s.chord);
    return { s, k, psi, pitch, tors, c, n, w, origin, axis };
  }

  sectionPose(d: SimData, t: number, b: number, i: number, dist: number, dx: number, dy: number): Pose {
    const f = this.sectionFrame(d, t, b, i);
    const centre = f.origin.clone().addScaledVector(f.c, (0.35 + dx) * f.s.chord).addScaledVector(f.n, dy * f.s.chord);
    const aspectFix = Math.max(1, 1.72 / this.camera.aspect);
    const pos = centre.clone().addScaledVector(f.w, dist * f.s.chord * aspectFix);
    return lookPose(pos, centre, 36, f.n);
  }

  ctx(): Ctx {
    const d = this.sets.get('stall')!;
    return { sectionPose: (t, b, i, dist, dx, dy) => this.sectionPose(d, t, b, i, dist, dx, dy), event: this.event, secMid: this.event.sec };
  }

  sectionState(d: SimData, k: number, b: number, i: number): SectionState {
    const g = (ch: keyof typeof SI) => d.sec[secIdx(d, k, b, i, SI[ch])];
    const s = this.secs[i];
    const pitch = d.blade[bladeIdx(k, b, BI.pitch)] || 0, tors = g('tors') || 0;
    const om = d.params.rpm * Math.PI / 30;
    const st: SectionState = {
      alpha: g('alpha'), phi: g('phi'), twist: s.twist, pitch, tors, beta: s.twist + pitch + tors,
      U: g('U'), Va: g('Va'), Vt: g('Vt'), Vrel: g('Vrel'), omr: om * s.r,
      cl: g('cl'), cd: g('cd'), cm: g('cm'), f: g('f'), cv: g('cv'), tau: g('tau'), fn: g('fn'), ft: g('ft'), m: g('m'),
    };
    // external data may lack signals: never invent them, fall back to neutral geometry
    for (const key of Object.keys(st) as (keyof SectionState)[]) if (!Number.isFinite(st[key])) st[key] = key === 'f' ? 1 : key === 'tau' ? -1 : 0;
    return st;
  }

  setMode(m: Mode) {
    this.mode = m;
    document.body.classList.toggle('cine', m === 'cinematic');
    document.body.classList.toggle('engineering', m === 'engineering');
    if (m !== 'cinematic') {
      if (this.shot) {
        this.simT = this.shot.simT;
        this.data = this.external ?? this.sets.get(this.shot.dataset)!;
        this.scenarioId = this.shot.dataset;
        this.params = { ...this.data.params };
        this.blade = this.shot.blade; this.sec = this.shot.sec;
        this.shot = null;
        this.view = { ...baseView(), env: 1, color: 'sep', colorMix: 1, particles: 0.6, wake: 0.5, upstream: true, disk: 0 };
        this.resetCamera();
      }
      this.playing = true;
    } else { this.filmT = 0; this.rate = 1; this.playing = true; this.compareSections = false; }
    this.ui.onMode();
  }

  resetCamera() {
    this.follow = 'free';
    this.zoom = 1;
    this.view.airfoil = 0; this.view.bladeFade = 0; this.view.triangle = this.view.forces = false;
    this.camera.position.set(-300, 150, 170);
    this.camera.up.set(0, 1, 0);
    this.camera.fov = 36;
    this.camera.updateProjectionMatrix();
    this.controls.target.set(0, 110, 0);
    this.controls.update();
  }

  async recompute() {
    this.ui.busy(true);
    const d = await this.solve({ ...this.params });
    this.external = null;
    this.data = d;
    this.sets.set('custom', d);
    this.ui.busy(false);
  }

  async selectScenario(id: string) {
    this.scenarioId = id;
    this.params = { ...scenario(id).params };
    if (!this.sets.has(id)) { this.ui.busy(true); this.sets.set(id, await this.solve(this.params)); this.ui.busy(false); }
    this.external = null;
    this.data = this.sets.get(id)!;
    this.ui.onData();
  }

  /** jump to events in the current data set */
  find(kind: 'aoa' | 'stall' | 'moment') {
    const d = this.data;
    if (kind === 'stall') {
      const e = this.findStallEvent(d);
      this.simT = e.t; this.blade = e.blade; this.sec = e.sec; this.bladeB = e.calmBlade;
    } else {
      let best = -Infinity;
      for (let k = 0; k < d.n; k += 2)
        for (let b = 0; b < 3; b++) {
          if (kind === 'moment') {
            const v = d.blade[bladeIdx(k, b, BI.aeroFlap)];
            if (v > best) { best = v; this.simT = k * d.dt; this.blade = b; }
          } else for (let i = 0; i < d.ns; i++) {
            if (d.r[i] < 0.25 * R) continue;
            const v = d.sec[secIdx(d, k, b, i, SI.alpha)];
            if (v > best) { best = v; this.simT = k * d.dt; this.blade = b; this.sec = i; }
          }
        }
      if (!Number.isFinite(best)) { this.ui.toast('Signal not available in the loaded data'); return; }
    }
    this.playing = false;
    if (kind === 'moment') { this.follow = 'free'; this.view.airfoil = 0; this.view.bladeFade = 0; this.view.moments = this.view.diagrams = this.view.vectors = true; }
    else this.followAirfoil();
    this.ui.onData();
  }

  followAirfoil() {
    this.follow = 'airfoil';
    this.zoom = 1;
    Object.assign(this.view, { airfoil: 1, bladeFade: 1, triangle: true, forces: true, flow: true, env: 1, upstream: false, particles: 0, wake: 0 });
    this.ui.syncDisplay();
  }
  followBlade() {
    this.follow = 'blade';
    this.zoom = 1;
    Object.assign(this.view, { airfoil: 0, bladeFade: 0, triangle: false, forces: false });
  }

  private bindPicking() {
    const el = this.renderer.domElement, ray = new THREE.Raycaster();
    let down = [0, 0];
    el.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]));
    el.addEventListener('wheel', (e) => { if (this.follow !== 'free') this.zoom = clamp(this.zoom * Math.exp(e.deltaY * 0.001), 0.3, 6); }, { passive: true });
    el.addEventListener('pointerup', (e) => {
      if (this.mode === 'cinematic' || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || this.follow === 'airfoil') return;
      ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, -e.clientY / innerHeight * 2 + 1), this.camera);
      for (const b of this.turbine.blades) b.mesh.geometry.computeBoundingSphere();
      const hit = ray.intersectObjects([...this.turbine.blades.map((b) => b.mesh), this.turbine.hubParts, this.envelope.visible ? this.disk : this.disk], true)[0];
      if (!hit) return;
      const bi = this.turbine.blades.findIndex((b) => b.mesh === hit.object);
      if (bi >= 0) {
        this.blade = bi;
        const r = Math.hypot(hit.point.y - CFG.hubHeight, hit.point.z);
        this.sec = Math.round(clamp((r - RHUB) / (R - RHUB)) * (this.secs.length - 1));
        this.ui.toast(`Blade ${bi + 1}, r = ${this.secs[this.sec].r.toFixed(1)} m — “Follow airfoil” to travel there`);
      } else if (hit.object === this.disk && this.disk.visible) this.ui.toast(`Wake region at y = ${hit.point.y.toFixed(0)} m, z = ${hit.point.z.toFixed(0)} m: ${this.windAt(hit.point).toFixed(1)} m/s`);
      else if (hit.object !== this.disk) { this.ui.toast('Hub / rotor'); this.follow = 'free'; this.controls.target.set(0, CFG.hubHeight, 0); }
    });
  }

  windAt(p: THREE.Vector3) {
    const d = this.data, o = new Float64Array(3);
    makeWind(d.params, d.duration).at(this.simT, 0, p.y, p.z, o);
    return Math.hypot(o[0], o[2]);
  }

  private applyEnv(env: number) {
    this.envCur = env;
    envUniforms.uMix.value = env;
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.setRGB(0.42, 0.52, 0.64).lerp(new THREE.Color(0.004, 0.009, 0.02), env);
    fog.density = lerp(0.000105, 0.00019, env);
    this.sun.intensity = lerp(3.1, 1.5, env);
    this.sun.color.setRGB(1, lerp(0.93, 0.96, env), lerp(0.82, 1, env));
    this.rim.intensity = env * 2.4;
    this.hemi.intensity = lerp(0.85, 0.32, env);
    this.scene.environmentIntensity = lerp(0.5, 0.22, env);
    this.bloom.strength = lerp(0.1, 0.34, env);
    this.bloom.threshold = lerp(1.05, 0.86, env);
    (this.roads.userData.material as THREE.MeshStandardMaterial).color.setHex(0x9b9180).multiplyScalar(lerp(1, 0.12, env));
  }

  tick() {
    const now = performance.now();
    const real = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    if (this.exporting) return;
    if (this.resizeNext) { this.resizeNext = false; this.resize(); } // before drawing: a resize clears the canvas
    if (this.live?.active) { this.live.tick(real); this.measure(real); return; }
    if (!this.data) return;
    this.frame(real);
    this.measure(real);
  }

  /** advance by dt seconds of wall clock and draw one frame */
  frame(real: number) {
    let view = this.view;
    let dtFlow = 0;
    if (this.mode === 'cinematic') {
      if (this.playing) this.filmT = Math.min(TOTAL, this.filmT + real * this.rate);
      if (this.filmT >= TOTAL) { this.setMode('interactive'); return; }
      const shot = shotAt(this.filmT, this.ctx());
      this.shot = shot;
      this.data = this.sets.get(shot.dataset)!;
      this.simT = shot.simT;
      this.blade = shot.blade;
      this.sec = shot.sec;
      view = shot.view;
      this.camera.position.copy(shot.pose.pos);
      this.camera.quaternion.copy(shot.pose.quat);
      this.camera.fov = shot.pose.fov;
      this.camera.updateProjectionMatrix();
      this.controls.enabled = false;
      dtFlow = this.playing ? real * this.rate * 0.75 : 0;
    } else {
      if (this.playing && !this.frozen) this.simT += real * this.rate;
      this.controls.enabled = this.follow === 'free';
      dtFlow = this.playing || this.frozen ? real * 0.75 * Math.min(1, Math.max(0.35, this.rate)) : 0;
    }
    const d = this.data, k = this.frameOf(d, this.simT);
    this.draw(d, k, view, dtFlow);
    this.ui.update(d, k);
  }

  private draw(d: SimData, k: number, view: View, dtFlow: number) {
    const t = this.simT;
    const shift = this.mode === 'engineering' ? 150 : 0;
    if (shift) this.camera.setViewOffset(innerWidth, innerHeight, 0, shift, innerWidth, innerHeight);
    else this.camera.clearViewOffset();
    this.applyEnv(view.env);
    envUniforms.uTime.value = t;
    // turbines
    this.turbine.apply(d, k, t, view.amp, view.ghost);
    const om = d.params.rpm * Math.PI / 30;
    for (const [i, tb] of [this.upstream, ...this.farm].entries()) {
      const psi = om * t * 0.93 + i * 1.3;
      tb.setAzimuth(psi);
      tb.blades.forEach((b, j) => b.update(psi + j * 2 * Math.PI / 3, 2, null));
      tb.group.visible = view.upstream || (i > 0 && view.env < 0.5);
    }
    const fade = view.bladeFade;
    this.turbine.blades.forEach((b, j) => {
      b.paint(d, k, j, view.color, view.colorMix);
      const m = this.turbine.bladeMats[j];
      const opacity = 1 - fade * (j === this.blade ? 0.95 : 1);
      m.transparent = opacity < 0.999;
      m.opacity = opacity;
      m.depthWrite = opacity > 0.6;
      b.mesh.visible = opacity > 0.01;
    });
    this.turbine.body.visible = this.turbine.hubParts.visible = fade < 0.6;
    this.terrain.visible = this.roads.visible = fade < 0.85;
    // wind and wake
    const p = d.params, w = wakeShape(p, p.spacingD * 2 * R);
    const c0 = d.rotor[k * 7 + RI.wakeZ], cy = d.rotor[k * 7 + RI.wakeY];
    wakeUniforms.uTime.value = t;
    wakeUniforms.uU.value = p.uinf;
    wakeUniforms.uShear.value = p.shear;
    wakeUniforms.uC.value = p.wake ? w.c : 0;
    wakeUniforms.uSigma.value = w.sigma;
    wakeUniforms.uSpacing.value = p.spacingD * 2 * R;
    wakeUniforms.uCentre.value.set(Number.isFinite(cy) ? cy : CFG.hubHeight, Number.isFinite(c0) ? c0 : p.lateralD * 2 * R);
    wakeUniforms.uUp.value.set(CFG.hubHeight, p.lateralD * 2 * R);
    wakeUniforms.uOpacity.value = 1;
    this.upstream.group.position.set(-p.spacingD * 2 * R, 0, p.lateralD * 2 * R);
    this.particles.visible = view.particles > 0.01 && fade < 0.5;
    this.envelope.visible = this.vortices.visible = view.wake > 0.01 && p.wake && fade < 0.5;
    this.disk.visible = view.disk > 0.01;
    // the shared uniform block is refined per object just before it is drawn
    this.particles.onBeforeRender = () => { wakeUniforms.uOpacity.value = view.particles; (this.particles.material as THREE.ShaderMaterial).uniformsNeedUpdate = true; };
    this.envelope.onBeforeRender = () => { wakeUniforms.uOpacity.value = view.wake; (this.envelope.material as THREE.ShaderMaterial).uniformsNeedUpdate = true; };
    for (const l of this.vortices.children) l.onBeforeRender = () => { wakeUniforms.uOpacity.value = view.wake; ((l as THREE.Line).material as THREE.ShaderMaterial).uniformsNeedUpdate = true; };
    (this.disk.material as THREE.ShaderMaterial).uniforms.uDisk.value = view.disk;
    // loads
    this.loads.group.visible = (view.vectors || view.diagrams || view.moments) && fade < 0.5;
    this.loads.arrows.visible = view.vectors;
    this.loads.diagrams.visible = view.diagrams;
    this.loads.moments.visible = view.moments;
    if (this.loads.group.visible) this.loads.update(d, k, t, view.amp, view.diagrams ? this.blade : null);
    // airfoil laboratory
    const lab = this.lab;
    lab.group.visible = view.airfoil > 0.02;
    let labState: SectionState | null = null;
    if (lab.group.visible) {
      const f = this.sectionFrame(d, t, this.blade, this.sec);
      labState = this.sectionState(d, k, this.blade, this.sec);
      lab.setSection(f.s, `${this.sec}`);
      const s = f.s.chord * (0.6 + 0.4 * view.airfoil);
      lab.group.matrix.makeBasis(f.c.clone().multiplyScalar(s), f.n.clone().multiplyScalar(s), f.w.clone().multiplyScalar(s)).setPosition(f.origin);
      lab.group.matrixWorldNeedsUpdate = true;
      lab.update(labState, dtFlow, { flow: view.flow, triangle: view.triangle, forces: view.forces });
    }
    // camera follow (interactive)
    if (this.mode !== 'cinematic') this.followCamera(d);
    this.renderer.info.reset();
    this.composer.render();
    this.drawInset(d, k, dtFlow);
    this.updateLabels(d, k, view, labState);
  }

  private followCamera(d: SimData) {
    if (this.follow === 'airfoil') {
      const p = this.sectionPose(d, this.simT, this.blade, this.sec, (this.mode === 'engineering' ? 6.4 : 4.1) * this.zoom, -0.12, 0.02);
      this.camera.position.copy(p.pos);
      this.camera.quaternion.copy(p.quat);
      this.camera.fov = p.fov;
    } else if (this.follow === 'blade') {
      const psi = d.params.rpm * Math.PI / 30 * this.simT + this.blade * 2 * Math.PI / 3;
      const er = radialDir(psi);
      const target = V(0, CFG.hubHeight, 0).addScaledVector(er, 0.55 * R);
      const pos = target.clone().addScaledVector(V(-1, 0, 0), 120 * this.zoom).addScaledVector(tangDir(psi), 18);
      const p = lookPose(pos, target, 40, er);
      this.camera.position.copy(p.pos);
      this.camera.quaternion.copy(p.quat);
      this.camera.fov = 40;
    } else { this.controls.update(); return; }
    this.camera.updateProjectionMatrix();
  }

  /** second section rendered in a corner: comparison of two stations / blades */
  private drawInset(d: SimData, k: number, dtFlow: number) {
    const show = this.compareSections || (this.shot?.compare ?? false);
    const el = document.getElementById('inset')!;
    el.classList.toggle('hidden', !show);
    if (!show) return;
    const b = this.shot ? this.event.calmBlade : this.bladeB;
    const i = this.shot ? this.event.calmSec : this.secB;
    const st = this.sectionState(d, k, b, i);
    this.lab2.group.visible = true;
    this.lab2.setSection(this.secs[i], `b${i}`);
    this.lab2.update(st, dtFlow, { flow: true, triangle: false, forces: true });
    const rc = el.getBoundingClientRect();
    const half = 1.15, asp = rc.width / rc.height;
    Object.assign(this.insetCam, { left: -half + 0.45, right: half + 0.45, top: half / asp + 0.12, bottom: -half / asp + 0.12 });
    this.insetCam.updateProjectionMatrix();
    const r = this.renderer;
    r.setScissorTest(true);
    r.setViewport(rc.left, innerHeight - rc.bottom, rc.width, rc.height);
    r.setScissor(rc.left, innerHeight - rc.bottom, rc.width, rc.height);
    r.render(this.insetScene, this.insetCam);
    r.setScissorTest(false);
    r.setViewport(0, 0, innerWidth, innerHeight);
    document.getElementById('insetTitle')!.innerHTML = `<b>Comparison · Blade ${b + 1}</b>, r = ${this.secs[i].r.toFixed(0)} m · α ${st.alpha.toFixed(1)}° · f ${st.f.toFixed(2)} · ${UI.stateName(st)[0]}`;
  }

  private updateLabels(d: SimData, k: number, view: View, st: SectionState | null) {
    const out: Label[] = [];
    const kind = this.shot ? this.shot.labels : this.follow === 'airfoil' ? 'forces' : this.view.diagrams ? 'loads' : this.follow === 'free' ? 'blades' : '';
    const om = d.params.rpm * Math.PI / 30;
    const lab = this.lab;
    const world = (key: string) => (lab.anchors[key] ?? V()).clone().applyMatrix4(lab.group.matrix);
    const add = (id: string, text: string, pos: THREE.Vector3, color?: string, dx?: number, dy?: number) => out.push({ id, text, pos, color, dx, dy });
    const num = (v: number, dg = 1) => (Number.isFinite(v) ? v.toFixed(dg) : 'n/a');
    if (kind === 'dims') {
      add('hh', 'Hub height <b>115 m</b>', V(CFG.overhang, 80, 0), '#35dfff', 60, 0);
      add('th', 'Tower <b>111 m</b>', V(CFG.overhang, 45, 0), '#35dfff', 60, 0);
      add('rd', 'Rotor Ø <b>170 m</b>', V(0, CFG.hubHeight + R, 0), '#35dfff', 60, 10);
      add('tc', 'Lower tip <b>30 m</b>', V(0, 30, 0), '#35dfff', -50, 0);
      add('rt', `7 MW · <b>${num(d.params.rpm, 2)} rpm</b>`, V(8, CFG.hubHeight + 4, 0), '#ffc23d', 60, -30);
    }
    if (kind === 'wake') {
      const x0 = -d.params.spacingD * 2 * R, z = d.params.lateralD * 2 * R;
      add('up', 'Upstream turbine', V(x0, CFG.hubHeight + 20, z), '#35dfff');
      add('wk', 'Wake: momentum deficit, expanding', V(x0 * 0.55, CFG.hubHeight + 75, z), '#ffc23d');
      add('dn', `Downstream rotor, ${num(d.params.lateralD, 2)} D off-centre`, V(0, CFG.hubHeight + R, 0), '#35dfff', -40, -30);
    }
    if (kind === 'blades' && view.airfoil < 0.1) {
      for (let b = 0; b < 3; b++) {
        const psi = om * this.simT + b * 2 * Math.PI / 3;
        const i = 24, al = d.sec[secIdx(d, k, b, i, SI.alpha)], U = d.blade[bladeIdx(k, b, BI.wind)];
        const az = ((psi / DEG) % 360 + 360) % 360;
        add(`b${b}`, `<b>B${b + 1}</b><em>ψ ${az.toFixed(0)}° · U ${num(U)} m/s · α ${num(al)}°</em>`, axisPoint(psi, 0.88 * R, 0, 0, 0, 2), b === this.blade ? '#ffc23d' : '#35dfff', 24, -18);
      }
    }
    if ((kind === 'triangle' || kind === 'forces') && st) {
      if (view.triangle) {
        add('u', `Axial wind <em>${num(st.U)} m/s</em>`, world('wind'), '#8fe9ff', -40, -30);
        add('ind', `Induced + structural <em>${num(st.Va - st.U)} m/s</em>`, world('induced'), '#d06bff', 40, -30);
        add('rot', `Blade speed Ωr <em>${num(st.omr)} m/s</em>`, world('rot'), '#39e59b', 40, 20);
        add('rel', `Relative wind <em>${num(st.Vrel)} m/s</em>`, world('rel'), '#ffc23d', -50, 30);
        add('al', `α <em>${num(st.alpha)}°</em>`, world('alpha'), '#ff5a5f', -46, 26);
        add('ph', `Inflow φ <em>${num(st.phi)}°</em>`, world('phi'), '#ffc23d', -60, -8);
        add('be', `Twist ${num(st.twist)}° + pitch ${num(st.pitch)}° + torsion ${num(st.tors, 2)}°`, world('beta'), '#b8c4d0', -60, -44);
        add('pl', 'Rotor plane', world('plane'), '#39e59b', -30, 24);
      }
      if (view.forces) {
        const q = 0.5 * CFG.airDensity * st.Vrel ** 2 * this.secs[this.sec].chord / 1000;
        add('L', `Lift <em>${num(q * st.cl, 2)} kN/m</em>`, world('lift'), '#33e1ff', 40, -22);
        add('D', `Drag <em>${num(q * st.cd, 2)} kN/m</em>`, world('drag'), '#ff7a2f', 50, 26);
        add('Fn', `Normal <em>${num(st.fn / 1000, 2)}</em>`, world('fn'), '#7d8cff', 60, -4);
        add('Ft', `Tangential <em>${num(st.ft / 1000, 2)}</em>`, world('ft'), '#52e07a', -60, -30);
        add('Mo', `Pitching moment <em>${num(st.m / 1000, 2)} kN·m/m</em>`, world('moment'), '#ff6adf', 40, 36);
      }
    }
    if ((kind === 'stall' || kind === 'airfoil') && st) {
      add('suc', 'Suction side', world('suction'), '#2fd0ff', 30, -30);
      add('pre', 'Pressure side', world('pressure'), '#8a96ff', 30, 34);
      add('stg', 'Stagnation point', world('stag'), '#ffffff', -50, 36);
      if (st.f < 0.93) {
        add('sep', `Separation point <em>x/c = ${num(st.f, 2)}</em>`, world('sep'), '#ff3b30', -30, -56);
        if (st.f < 0.7) add('rec', 'Recirculation', world('recirc'), '#ffa126', 40, -30);
      }
      if (st.tau >= 0 && st.cv > 0.05) add('vx', 'Dynamic stall vortex', world('suction').lerp(world('sep'), 0.3), '#ff5a5f', 60, -60);
      add('state', `<b>${UI.stateName(st)[0]}</b><em>α ${num(st.alpha)}° · Cl ${num(st.cl, 2)}</em>`, V(0, 0, 0).set(-0.5, -0.55, 0).applyMatrix4(lab.group.matrix), UI.stateName(st)[1], 0, 0);
    }
    if (kind === 'loads') {
      for (const [key, txt, col, ch] of [['flap', 'Flapwise bending moment', '#2f9bff', 'aeroFlap'], ['edge', 'Edgewise bending moment', '#2ee6a0', 'aeroEdge'], ['tors', 'Torsional moment', '#ff5fd2', 'aeroTors']] as const) {
        const a = this.loads.anchors[key];
        if (a) add('m' + key, `${txt} <em>root ${num(d.blade[bladeIdx(k, this.blade, BI[ch])] / 1e6, 2)} MN·m</em>`, a, col, key === 'edge' ? 60 : -60, key === 'tors' ? 40 : -30);
      }
      add('nf', 'Cyan: normal force · Green: tangential force', V(0, CFG.hubHeight - 0.7 * R, 0), '#35dfff', 40, 30);
    }
    if (kind === 'deflection') {
      for (let b = 0; b < 3; b++) {
        const psi = om * this.simT + b * 2 * Math.PI / 3;
        const tf = d.blade[bladeIdx(k, b, BI.tipFlap)];
        add(`d${b}`, `<b>B${b + 1}</b><em>tip flap ${num(tf, 2)} m (shown ×${view.amp.toFixed(0)})</em>`, axisPoint(psi, R, 0, (tf || 0) * view.amp, 0, CFG.prebendTip), '#35dfff', 24, -16);
      }
    }
    // the engineering drawer already lists every value: keep only the physical landmarks
    if (this.mode === 'engineering') {
      const keep = new Set(['u', 'rot', 'rel', 'al', 'L', 'D', 'sep', 'state', 'b0', 'b1', 'b2']);
      for (let i = out.length - 1; i >= 0; i--) if (!keep.has(out[i].id)) out.splice(i, 1);
    }
    // keep labels off the panels
    const avoid: number[][] = [];
    for (const id of ['top', 'controls', 'inspector', 'caption', 'side', 'inset', 'compare', 'eng', 'timeline', 'diag', 'legend', 'note']) {
      const el = document.getElementById(id)!;
      if (el.offsetParent === null && getComputedStyle(el).display === 'none') continue;
      if (document.body.classList.contains('noui')) break;
      const r = el.getBoundingClientRect();
      if (r.width > 0) avoid.push([r.left, r.top, r.right, r.bottom]);
    }
    this.labels.update(out, this.camera, innerWidth, innerHeight, avoid);
  }

  private resizeNext = false;
  private measure(real: number) {
    this.acc.push(real);
    this.stats.calls = this.renderer.info.render.calls;
    this.stats.tris = this.renderer.info.render.triangles;
    const sum = this.acc.reduce((a, b) => a + b, 0);
    if (sum < 1) return;
    this.stats.fps = this.acc.length / sum;
    this.stats.ms = 1000 * sum / this.acc.length;
    this.acc = [];
    // adaptive resolution
    if (document.visibilityState === 'visible' && this.stats.fps > 3) {
      if (this.stats.fps < 27 && this.renderScale > 0.55) { this.renderScale = Math.max(0.55, this.renderScale - 0.12); this.resizeNext = true; }
      else if (this.stats.fps > 52 && this.renderScale < 1) { this.renderScale = Math.min(1, this.renderScale + 0.08); this.resizeNext = true; }
    }
  }

  /** deterministic rendering of the film at time t (used by tools/export-video.mjs and tests) */
  renderAt(filmT: number, dt = 1 / 30, warm = 0) {
    this.exporting = true;
    if (this.mode !== 'cinematic') this.setMode('cinematic');
    this.playing = false;
    for (let i = warm; i >= 0; i--) {
      this.filmT = filmT - i * dt;
      const shot = shotAt(this.filmT, this.ctx());
      this.shot = shot;
      this.data = this.sets.get(shot.dataset)!;
      this.simT = shot.simT; this.blade = shot.blade; this.sec = shot.sec;
      this.camera.position.copy(shot.pose.pos);
      this.camera.quaternion.copy(shot.pose.quat);
      this.camera.fov = shot.pose.fov;
      this.camera.updateProjectionMatrix();
      const k = this.frameOf(this.data, this.simT);
      this.draw(this.data, k, shot.view, dt * 0.75);
      this.ui.update(this.data, k);
    }
  }
  resume() { this.exporting = false; this.last = performance.now(); }

  /** frame-by-frame film export through the local server (START.bat), independent of GPU speed */
  async exportFilm(from = 0, to = TOTAL, fps = 30) {
    const post = async (url: string, body?: Blob) => {
      const r = await fetch(url, { method: 'POST', body });
      if (!r.ok) throw new Error(await r.text());
      return r.text();
    };
    await post('/export/begin');
    const n = Math.round((to - from) * fps);
    for (let i = 0; i < n; i++) {
      this.renderAt(from + i / fps, 1 / fps, i === 0 ? 45 : 0);
      const blob = await new Promise<Blob>((res) => this.ui.composite().toBlob((b) => res(b!), 'image/jpeg', 0.93));
      await post(`/export/frame?i=${i}`, blob);
    }
    const msg = await post(`/export/encode?fps=${fps}`);
    this.resume();
    this.ui.toast(msg);
    return msg;
  }
}

export { SCENARIOS, START, TOTAL, TITLES, mixPose, secIdx };
