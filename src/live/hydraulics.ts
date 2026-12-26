/**
 * Hydraulic pitch system of the three blades. Structure and equations after the public benchmark of
 * Liniger et al. (2018) and "Fault Diagnosis and Prognosis Capabilities for Wind Turbine Hydraulic Pitch Systems" (arXiv 2312.09018):
 * pump in the nacelle, rotary union, and in the hub, for each blade, accumulators, a proportional valve and a differential cylinder
 * that returns the rod-side oil to the supply while it extends. Oil chambers are quasi-steady (their natural frequencies are far above the blade).
 * When that way of extending has little force left, the valve sends the rod side to the tank instead: about four times the force, but much more oil (our choice).
 * Sizes are ours: bore and rod are those of the drawing, the rest is chosen for the working band 200 to 260 bar.
 */
const BAR = 1e5, LPM = 1 / 60000;
export const HYD = {
  on: 200 * BAR, off: 260 * BAR, relief: 275 * BAR, low: 190 * BAR, // pump start and stop, relief valve, protective stop
  bore: 0.19, rod: 0.10,
  vol: 0.1, precharge: 160 * BAR, // two accumulators of 50 l per blade, nitrogen
  tau: 40, room: 303, // heat exchange of the gas with the wall [s], temperature [K]
  pump: 80 * LPM, leak: 1.5 * LPM, // pump flow; internal leakage of each proportional valve at 250 bar
  valve: 150 * LPM / Math.sqrt(35 * BAR), union: 15 * LPM / (4 * BAR), // valve edge at 35 bar; pipes and check valve to each blade
  burst: 15 * LPM, tank: 3 * BAR, crack: 0.5 * BAR, gamma: 1.4,
} as const;
export const AP = Math.PI / 4 * HYD.bore ** 2, AR = AP - Math.PI / 4 * HYD.rod ** 2;
/** gas filled at room temperature; its mass stays: p V / T = constant */
const PVT = HYD.precharge * HYD.vol / HYD.room;
const VMIN = 0.2 * HYD.vol;

export interface Hydraulics { gas: number[]; T: number[]; run: boolean; nac: number; q: number }
export const pressure = (h: Hydraulics, b: number) => (h.gas[b] >= HYD.vol * 0.9999 ? 0 : PVT * h.T[b] / h.gas[b]);
export function filled(p = 245 * BAR): Hydraulics {
  const v = PVT * HYD.room / p;
  return { gas: [v, v, v], T: [HYD.room, HYD.room, HYD.room], run: false, nac: p, q: 0 };
}
/** pressure left to push the oil through the valve while extending with the rod side returned to the supply */
const spare = (ps: number, force: number) => ps - (AR * (ps + HYD.crack) + force) / AP;
/** true when the cylinder has to extend with full force, rod side to the tank */
export const fullForce = (ps: number, force: number) => spare(ps, force) < 25 * BAR;
/** highest piston speed [m/s] each way for a supply pressure and an external force that the cylinder must overcome when it extends */
export function speedLimit(ps: number, force: number) {
  const ext = spare(ps, force), full = ps * AP - HYD.tank * AR - force, k = AR / AP;
  const ret = ps - (HYD.tank * AP - force) / AR;
  return {
    out: !fullForce(ps, force) ? HYD.valve * Math.sqrt(ext) / AP : full > 0 ? HYD.valve * Math.sqrt(full / (AP ** 3 + AR ** 3)) : 0,
    back: ret > 0 ? Math.sqrt(ret / ((AR / (HYD.valve * k)) ** 2 + (AP / HYD.valve) ** 2 * AP / AR)) : 0,
  };
}
/** chamber pressures [Pa] and oil taken from the accumulators [m3/s] for a piston speed v (positive: extends, towards feather) */
export function chambers(ps: number, force: number, v: number) {
  // a load that pulls ahead of the oil is held by throttling the way out: no chamber falls below the tank pressure
  const held = (head: number, rod: number, q: number) => (rod < HYD.tank ? { head: (AR * HYD.tank + force) / AP, rod: HYD.tank, q } : head < HYD.tank ? { head: HYD.tank, rod: (HYD.tank * AP - force) / AR, q } : { head, rod, q });
  if (v > 1e-6 && fullForce(ps, force)) { const rod = HYD.tank + (AR * v / HYD.valve) ** 2; return held((AR * rod + force) / AP, rod, AP * v); }
  if (v > 1e-6) { const rod = ps + HYD.crack; return held((AR * rod + force) / AP, rod, (AP - AR) * v); } // regenerative
  if (v < -1e-6) { const head = HYD.tank + (AP * -v / HYD.valve) ** 2; return held(head, (head * AP - force) / AR, AR * -v); }
  const head = (0.5 * ps * AR + force) / AP; // valve closed: the mean pressure stays between tank and supply and the difference carries the load
  return held(head, (head * AP - force) / AR, 0);
}
/** one step. use: oil taken by each cylinder [m3/s]; pump: available; burst: blade with a broken hose, or -1 */
export function step(h: Hydraulics, dt: number, use: number[], pump: boolean, burst: number) {
  const ps = [0, 1, 2].map((b) => pressure(h, b));
  if (!pump) h.run = false;
  else if (Math.min(...ps) < HYD.on) h.run = true;
  else if (h.nac > HYD.off) h.run = false;
  // the pump feeds first the blade with the lowest pressure; check valves stop the oil from coming back
  const inn = [0, 0, 0]; h.q = 0;
  if (h.run) {
    const s = [...ps].sort((a, b) => a - b);
    let p = s[0] + HYD.pump / HYD.union;
    for (let n = 2; n <= 3; n++) if (p > s[n - 1]) p = (HYD.pump / HYD.union + s.slice(0, n).reduce((a, b) => a + b)) / n;
    p = Math.min(p, HYD.relief);
    ps.forEach((q, b) => { inn[b] = Math.max(0, HYD.union * (p - q)); h.q += inn[b]; });
    h.nac = p;
  }
  for (let b = 0; b < 3; b++) {
    const lost = (HYD.leak * ps[b] / (250 * BAR)) + (b === burst ? HYD.burst * Math.sqrt(ps[b] / (250 * BAR)) : 0);
    const v0 = h.gas[b], v = Math.min(HYD.vol, Math.max(VMIN, v0 + (use[b] + lost - inn[b]) * dt));
    // first law for the gas: expansion cools it, the wall gives heat back
    h.T[b] += -(HYD.gamma - 1) * h.T[b] * (v - v0) / v + (HYD.room - h.T[b]) * dt / HYD.tau;
    h.gas[b] = v;
  }
}
