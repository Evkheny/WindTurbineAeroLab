import { DEFAULTS, type SimParams } from './physics/sim.ts';

export interface Scenario { id: string; name: string; note: string; params: SimParams }

export const SCENARIOS: Scenario[] = [
  { id: 'nominal', name: 'Nominal partial wake', note: '12 m/s · 5D · 0.5D offset · TI 10 % · rated-power pitch limit', params: { ...DEFAULTS } },
  {
    id: 'stall', name: 'Dynamic stall demonstration',
    note: 'DIDACTIC CASE — 15.9 m/s gust with pitch held at −0.1° and 7.55 rpm (pitch controller not responding). Above rated power.',
    params: { ...DEFAULTS, uinf: 15.96, lateralD: 0.46, shear: 0.23, autoPitch: false, pitch: -0.07, rpm: 7.55, yaw: 2.56, ct: 0.76, spacingD: 5.28 },
  },
  { id: 'uniform', name: 'Uniform reference', note: 'No wake, no shear, no turbulence, no gravity', params: { ...DEFAULTS, wake: false, shear: 0, ti: 0, gravity: false, meander: 0 } },
];
export const scenario = (id: string) => SCENARIOS.find((s) => s.id === id) ?? SCENARIOS[0];
