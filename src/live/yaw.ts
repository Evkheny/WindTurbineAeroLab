/**
 * Yaw manoeuvre: brakes, motors and motion of the nacelle. Moments are quasi-steady; the wind sees the new heading at once.
 * Brake pressures after US 2013/0032436 A1 (170 to 180 bar to hold, about 10 bar while turning). Error limit and waiting time are generic.
 */
import layout from '../data/machine.json' with { type: 'json' };
export const YAW = {
  hold: 175, turn: 10, // brake pressure [bar]
  mu: 0.4, area: 0.113, radius: 1.5, calipers: 8, // piston area on each side: chosen so that the brakes hold the largest moment found at 24 m/s with turbulence
  bearing: 0.15e6, // friction of the bearing [Nm], illustrative
  inertia: 6.5e7, // nacelle and rotor about the tower axis [kg m2], rounded from the public model
  gear: 1800, eff: 0.85, ramp: 2, release: 1.5, // reducer of each motor, time to reach speed and to change the pressure [s]
  limit: 8, wait: 30, rate: layout.yaw.rateDegS,
} as const;
export const PHASES = ['Brakes hold', 'Releasing the brakes', 'Motors turn the nacelle', 'Slowing down', 'Closing the brakes'] as const;
const D = Math.PI / 180;
/** loads of the manoeuvre from a recorded frame */
export function yawLoads(bar: number, rate: number, acc: number, Mz: number) {
  const cap = brakeMoment(bar) + YAW.bearing, moving = rate !== 0, ratio = layout.yaw.ring / layout.yaw.pinion;
  // a positive rate follows a positive wind direction: clockwise seen from above, so a positive Mz opposes it
  const need = moving ? Mz * Math.sign(rate) + cap + YAW.inertia * acc * D * Math.sign(rate) : Math.max(0, Math.abs(Mz) - cap);
  const pinion = need / layout.yaw.motors / ratio;
  return { cap, need, pinion, motor: pinion > 0 ? pinion / YAW.gear / YAW.eff : pinion / YAW.gear * YAW.eff, motorRpm: Math.abs(rate) / 6 * ratio * YAW.gear };
}
export const brakeMoment = (bar: number) => 2 * YAW.calipers * YAW.mu * YAW.area * YAW.radius * bar * 1e5;

export class Yaw {
  phase = 0; rate = 0; bar: number = YAW.hold; acc = 0; auto = false; avg = 0; over = 0;
  /** `error`: wind direction seen from the nacelle [deg]; `ask`: turning was requested. Returns the turn of this step [deg] */
  step(dt: number, error: number, ask: boolean) {
    let last = 0;
    this.avg += (error - this.avg) * dt / 10;
    this.over = Math.abs(this.avg) > YAW.limit ? this.over + dt : 0;
    const want = ask || (this.auto && this.over > YAW.wait), slope = (YAW.hold - YAW.turn) / YAW.release, a = YAW.rate / YAW.ramp, r0 = this.rate;
    if (this.phase === 0 && want && Math.abs(error) > 0.3) this.phase = 1;
    if (this.phase === 1) { this.bar = Math.max(YAW.turn, this.bar - slope * dt); if (this.bar <= YAW.turn) this.phase = 2; }
    else if (this.phase === 2) {
      const s = Math.sign(error);
      this.rate += Math.max(-a * dt, Math.min(a * dt, s * YAW.rate - this.rate));
      if (Math.abs(error) <= this.rate ** 2 / (2 * a) + 0.02 || (!ask && !this.auto)) this.phase = 3;
    } else if (this.phase === 3) { this.rate -= Math.sign(this.rate) * Math.min(Math.abs(this.rate), a * dt); if (Math.abs(this.rate) < 1e-6) { this.rate = 0; this.phase = 4; if (Math.abs(error) < 0.1) last = error; } }
    else if (this.phase === 4) { this.bar = Math.min(YAW.hold, this.bar + slope * dt); if (this.bar >= YAW.hold) { this.phase = 0; this.over = 0; } }
    this.acc = (this.rate - r0) / dt;
    return this.rate * dt + last;
  }
  get busy() { return this.phase !== 0; }
}
