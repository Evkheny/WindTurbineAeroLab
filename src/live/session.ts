/** Running experiment: live turbine, "before" turbine, one minute of history, undo and rewind. No drawing here. */
import { Yaw } from './yaw.ts';
import { Engine, LIVE_DEFAULTS, FRAME, FRAME_DT, rAt, bAt, type LiveParams } from './engine.ts';

export const LIMITS = {
  wind: [3, 25], dir: [-40, 40], shear: [-0.4, 0.5], shearH: [-0.6, 0.6], veer: [-20, 20], ti: [0, 0.25], rpm: [2, 12], tsr: [3, 12], pitch: [-3, 30],
} as const;
export type NumKey = keyof typeof LIMITS;

const HIST = Math.round(60 / FRAME_DT), SNAP = Math.round(2 / FRAME_DT), BINS = 72;

/** last minute of frames of one engine */
class Track {
  buf = new Float32Array(HIST * FRAME);
  n = 0; // frames ever written
  /** most recent frame for each azimuth bin of blade 1, to compare both turbines at the same blade position */
  bin = new Float32Array(BINS * FRAME);
  has = new Uint8Array(BINS);
  push(f: Float32Array) {
    this.buf.set(f, (this.n++ % HIST) * FRAME);
    const k = Math.floor(f[bAt(0, 'azimuth')] / 360 * BINS) % BINS;
    this.bin.set(f, k * FRAME); this.has[k] = 1;
  }
  get oldest() { return Math.max(0, this.n - HIST); }
  at(k: number) { const o = (Math.min(this.n - 1, Math.max(this.oldest, k)) % HIST) * FRAME; return this.buf.subarray(o, o + FRAME); }
  atAzimuth(az: number) {
    const k0 = Math.floor(az / 360 * BINS) % BINS;
    for (let d = 0; d < 4; d++) for (const k of [(k0 + d) % BINS, (k0 - d + BINS) % BINS]) if (this.has[k]) return this.bin.subarray(k * FRAME, (k + 1) * FRAME);
    return this.at(this.n - 1);
  }
  clear() { this.n = 0; this.has.fill(0); }
}
export interface Stats { min: number; mean: number; max: number }

export class Session {
  live = new Engine({ ...LIVE_DEFAULTS });
  before = new Engine({ ...LIVE_DEFAULTS });
  now = new Track();
  old = new Track();
  /** the before turbine only differs after a change */
  changed = false;
  playing = true;
  rate = 1;
  /** frame shown when looking back, or -1 for the present */
  back = -1;
  /** seconds of held-blade settling still to run after a change made while paused */
  settle = 0;
  version = 0;
  /** nacelle turned since the start [deg, towards the right looking downwind], and whether it is following the wind */
  heading = 0;
  aligning = false;
  /** heading asked for by hand, or null */
  goal: number | null = null;
  drive = new Yaw();
  private acc = 0;
  private snaps: { n: number; s: ReturnType<Engine['snapshot']>; p: LiveParams }[] = [];
  private pAt: LiveParams[] = new Array(HIST);
  private undoStack: { p: LiveParams; heading: number; turned: boolean }[] = [];
  private openEdit = '';

  constructor(warm = 40) {
    this.live.run(warm / FRAME_DT);
    this.before.restore(this.live.snapshot());
    // fill one revolution so averages exist from the first picture
    this.advance(Math.round(8 / FRAME_DT));
    this.steady = this.live.snapshot();
  }
  private steady: ReturnType<Engine['snapshot']>;
  /** back to the settled machine of the start, without waiting for the rotor to speed up again */
  fresh() {
    this.back = -1; this.reset();
    this.live.restore(this.steady); this.before.restore(this.steady);
    this.advance(1);
  }
  get p() { return this.live.p; }
  get frame() { return this.back >= 0 ? this.now.at(this.back) : this.now.at(this.now.n - 1); }
  get shown() { return this.back >= 0 ? this.back : this.now.n - 1; }
  get past() { return this.old.atAzimuth(this.frame[bAt(0, 'azimuth')]); }

  private advance(frames: number) {
    for (let k = 0; k < frames; k++) {
      if (this.now.n % SNAP === 0) { this.snaps.push({ n: this.now.n, s: this.live.snapshot(), p: this.live.p }); if (this.snaps.length > 31) this.snaps.shift(); }
      this.pAt[this.now.n % HIST] = this.live.p;
      this.live.run(1); this.before.run(1);
      this.now.push(this.live.frame); this.old.push(this.before.frame);
    }
  }
  /** advance with wall-clock time */
  tick(real: number) {
    if (this.settle > 0) { // blade held where it is, flow and structure go to their new balance
      const n = Math.min(this.settle, 6 * real);
      this.hold(true);
      this.advance(Math.max(1, Math.round(n / FRAME_DT)));
      this.settle = Math.max(0, this.settle - n);
      return;
    }
    if (!this.playing) return;
    if (this.back >= 0) { // replaying the recorded past
      this.acc += real * this.rate / FRAME_DT;
      const n = Math.floor(this.acc); this.acc -= n;
      this.back += n;
      if (this.back >= this.now.n - 1) this.back = -1;
      return;
    }
    this.hold(false);
    this.acc += real * this.rate / FRAME_DT;
    const n = Math.min(12, Math.floor(this.acc));
    this.acc = Math.min(1, this.acc - Math.floor(this.acc));
    this.yaw(n * FRAME_DT);
    this.advance(n);
  }
  /** the nacelle turns with its motors: what the rotor feels is the angle between wind and nacelle */
  private yaw(dt: number) {
    if (!dt) return;
    const d = this.live.p.dir, Y = this.drive, error = this.goal !== null ? this.goal - this.heading : d;
    const step = Y.step(dt, error, this.aligning || this.goal !== null);
    if (Y.phase === 4) { this.aligning = false; this.goal = null; }
    if (Y.phase === 0 && this.aligning && Math.abs(d) <= 0.3) this.aligning = false;
    if (step) this.turn(step);
    this.live.ext = [Y.bar, Y.rate, Y.acc, Y.phase, this.heading];
  }
  /** move the nacelle by an angle; the wind stays where it is */
  private turn(step: number) { this.live.p = { ...this.live.p, dir: this.live.p.dir - step }; this.heading += step; this.changed = true; }
  /** nacelle moved by the hand, without its motors */
  turnTo(heading: number, tag = '') {
    if (!tag || tag !== this.openEdit) this.undoStack.push({ p: { ...this.live.p }, heading: this.heading, turned: true });
    this.openEdit = tag;
    const h = Math.min(this.live.p.dir + this.heading + 40, Math.max(this.live.p.dir + this.heading - 40, heading));
    if (this.back >= 0) this.branch();
    this.goal = null; this.aligning = false; this.turn(h - this.heading); this.live.ext[4] = this.heading;
    if (!this.playing) this.settle = 12;
    this.version++;
  }
  private hold(on: boolean) {
    if (this.live.p.holdAzimuth !== on) { this.live.p = { ...this.live.p, holdAzimuth: on }; this.before.p = { ...this.before.p, holdAzimuth: on }; }
  }

  /** change inputs; changes with the same tag belong to one undo step */
  set(change: Partial<LiveParams>, tag = '') {
    if (this.back >= 0) this.branch();
    if (!tag || tag !== this.openEdit) { this.undoStack.push({ p: { ...this.live.p }, heading: this.heading, turned: false }); if (this.undoStack.length > 100) this.undoStack.shift(); }
    this.openEdit = tag;
    const p = { ...this.live.p, ...change };
    for (const [k, [lo, hi]] of Object.entries(LIMITS) as [NumKey, readonly [number, number]][]) p[k] = Math.min(hi, Math.max(lo, p[k]));
    this.live.p = p;
    this.changed = true;
    if (!this.playing) this.settle = 12;
    this.version++;
  }
  endEdit() { this.openEdit = ''; }
  undo() {
    const u = this.undoStack.pop();
    if (!u) return false;
    // the wind keeps its direction over the ground even if the nacelle has turned since
    const p = { ...u.p, dir: u.p.dir + (u.turned ? 0 : u.heading - this.heading) };
    if (u.turned) { this.heading = u.heading; this.live.ext[4] = u.heading; this.goal = null; this.aligning = false; }
    this.openEdit = '';
    this.live.p = { ...p, holdAzimuth: this.live.p.holdAzimuth };
    if (!this.playing) this.settle = 12;
    this.version++;
    return true;
  }
  /** the present becomes the new reference */
  rebase() {
    this.before.p = { ...this.live.p };
    this.before.restore(this.live.snapshot());
    this.old.buf.set(this.now.buf); this.old.bin.set(this.now.bin); this.old.has.set(this.now.has); this.old.n = this.now.n;
    this.changed = false; this.version++;
  }
  reset() { this.aligning = false; this.goal = null; this.drive = new Yaw(); this.live.ext = [175, 0, 0, 0, this.heading]; this.set({ ...LIVE_DEFAULTS }); this.changed = false; this.before.p = { ...LIVE_DEFAULTS }; this.version++; }

  /** look at an earlier instant, seconds relative to the present (0 = present) */
  look(seconds: number) {
    const k = this.now.n - 1 + Math.round(seconds / FRAME_DT);
    this.back = seconds >= -FRAME_DT / 2 ? -1 : Math.max(this.now.oldest, k);
  }
  get lookSeconds() { return this.back < 0 ? 0 : (this.back - this.now.n + 1) * FRAME_DT; }
  /** continue the simulation from the instant being looked at: exact state, recomputed from the nearest snapshot */
  branch() {
    const k = this.back;
    this.back = -1;
    if (k < 0) return;
    const p = this.live.p;
    let s = this.snaps[0];
    for (const c of this.snaps) if (c.n <= k + 1) s = c;
    this.live.restore(s.s);
    const first = s.n;
    for (let n = first; n <= k; n++) { this.live.p = this.pAt[n % HIST]; this.live.run(1); }
    // both turbines restart together from that instant, so that the only difference is the coming change
    const pk = this.pAt[k % HIST] ?? p;
    this.live.p = pk; this.before.p = { ...pk };
    this.before.restore(this.live.snapshot());
    this.now.n = Math.max(first, k + 1);
    this.snaps = this.snaps.filter((c) => c.n <= k);
    this.old.buf.set(this.now.buf); this.old.bin.set(this.now.bin); this.old.has.set(this.now.has); this.old.n = this.now.n;
    this.changed = false;
  }

  /** frames of the last whole revolution ending at the shown instant */
  private rev(track: Track) {
    const end = this.back >= 0 ? this.back : track.n - 1, rpm = Math.max(1, track.at(end)[rAt('rpm')]);
    return [Math.max(track.oldest, end - Math.min(HIST - 1, Math.round(60 / rpm / FRAME_DT))), end];
  }
  stats(get: (f: Float32Array) => number, track = this.now): Stats {
    const [a, b] = this.rev(track);
    let min = Infinity, max = -Infinity, sum = 0, n = 0;
    for (let k = a; k <= b; k += 2) { const v = get(track.at(k)); if (Number.isFinite(v)) { min = Math.min(min, v); max = Math.max(max, v); sum += v; n++; } }
    return n ? { min, mean: sum / n, max } : { min: NaN, mean: NaN, max: NaN };
  }
  /** samples of the last `seconds` up to the shown instant: [seconds relative to it, value] */
  series(get: (f: Float32Array) => number, seconds: number, track = this.now, step = 3): [number, number][] {
    const end = this.back >= 0 ? this.back : track.n - 1, a = Math.max(track.oldest, end - Math.round(seconds / FRAME_DT)), out: [number, number][] = [];
    for (let k = a; k <= end; k += step) out.push([(k - end) * FRAME_DT, get(track.at(k))]);
    return out;
  }
}
