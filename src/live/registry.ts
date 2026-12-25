/** Every quantity that can appear on screen: one entry = one card. Drawing something without an entry does not compile. */
import { rAt, bAt, sAt, EFF_NOTE, K_OPT, type LiveParams, type SC, type BC, type RC } from './engine.ts';
import { M170, SECS, rOf, RROT, SPAN, prebendOf, bladeMass, topMass, HUBH, towerFreq, massOf } from './model.ts';

export interface Ctx { f: Float32Array; p: LiveParams; b: number; i: number }
export type Family = 'Inputs' | 'Velocities' | 'Angles' | 'Coefficients' | 'Forces' | 'Moments' | 'Flow around the section' | 'Structure' | 'Rotor and power' | 'Machine';
export type Source = 'Input' | 'Live model' | 'Geometry' | 'Illustration';
export interface Quantity {
  name: string; symbol: string; unit: string; fam: Family; source: Source; digits: number;
  /** value in display units; null when the item has no number to show */
  get: ((c: Ctx) => number) | null;
  what: string; sign?: string; axes?: string;
  formula?: string; numbers?: (c: Ctx) => string;
  comps?: (c: Ctx) => [string, number][];
  deps: string[]; affects: string[];
  where: 'section' | 'blade' | 'rotor' | 'site';
  scale?: string; note?: string; topic?: string;
}

const RHO = M170.airDensity, D2 = Math.PI / 180;
const s = (c: Ctx, k: SC) => c.f[sAt(c.b, c.i, k)], bl = (c: Ctx, k: BC) => c.f[bAt(c.b, k)], ro = (c: Ctx, k: RC) => c.f[rAt(k)];
const n = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : '–');
const chord = (c: Ctx) => SECS[c.i].chord, twist = (c: Ctx) => SECS[c.i].twist;
const sec = (k: SC, scale = 1) => (c: Ctx) => s(c, k) * scale, bld = (k: BC, scale = 1) => (c: Ctx) => bl(c, k) * scale, rot = (k: RC, scale = 1) => (c: Ctx) => ro(c, k) * scale;
const q = <T extends Record<string, Quantity>>(t: T) => t;
const live = { source: 'Live model' as const }, input = { source: 'Input' as const, fam: 'Inputs' as const }, geo = { source: 'Geometry' as const };
const VSC = 'In the section view, 1 chord length = 40 m/s for every velocity', FSC = 'In the section view, 1 chord length = 10 kN/m for every force';

export const Q = q({
  // ---------------------------------------------------------------- inputs
  wind: { ...input, name: 'Free wind speed', symbol: 'U∞', unit: 'm/s', digits: 1, get: (c) => c.p.wind, where: 'site',
    what: 'Mean wind at hub height, far in front of the rotor.', sign: 'Positive from the front of the turbine to the back.', deps: [], affects: ['U', 'phi', 'alpha', 'thrust', 'power'],
    scale: '1 m of arrow = 0.4 m/s, for the wind arrow and both profiles', topic: 'section' },
  dir: { ...input, name: 'Wind direction (yaw error)', symbol: 'θw', unit: '°', digits: 1, get: (c) => c.p.dir, where: 'site',
    what: 'Angle between the wind and the nacelle axis, seen from above.', sign: 'Positive when the wind moves towards the right, looking downwind.', deps: [], affects: ['U', 'yaw', 'mOop'] },
  shear: { ...input, name: 'Vertical wind shear exponent', symbol: 'αs', unit: '', digits: 2, get: (c) => c.p.shear, where: 'site',
    what: 'How fast the wind grows with height. Negative means more wind below than above, as under a low-level jet.', formula: 'U(y) = U∞ (y / hub height)^αs',
    numbers: (c) => `at the top ${n(c.p.wind * ((HUBH + RROT) / HUBH) ** c.p.shear)} m/s, at the bottom ${n(c.p.wind * ((HUBH - RROT) / HUBH) ** c.p.shear)} m/s`,
    deps: [], affects: ['U', 'mOop', 'tilt', 'clear'], topic: 'shear' },
  shearH: { ...input, name: 'Lateral wind shear', symbol: 'kh', unit: '', digits: 2, get: (c) => c.p.shearH, where: 'site',
    what: 'Wind difference between the two sides of the rotor, divided by the wind at the hub. The variation is linear.', sign: 'Positive: more wind on the right side, looking downwind.',
    formula: 'U(z) = U∞ (1 + kh z / D)', numbers: (c) => `right ${n(c.p.wind * (1 + c.p.shearH / 2))} m/s, left ${n(c.p.wind * (1 - c.p.shearH / 2))} m/s`, deps: [], affects: ['U', 'mOop', 'yaw'] },
  veer: { ...input, name: 'Wind veer across the rotor', symbol: 'Δθ', unit: '°', digits: 1, get: (c) => c.p.veer, where: 'site', what: 'Change of wind direction from the bottom to the top of the rotor.', deps: [], affects: ['U', 'mOop'] },
  ti: { ...input, name: 'Turbulence intensity', symbol: 'TI', unit: '%', digits: 0, get: (c) => c.p.ti * 100, where: 'site',
    what: 'Standard deviation of the wind divided by its mean. Both turbines receive exactly the same turbulence.', deps: [], affects: ['U', 'alpha', 'mOop'],
    note: 'Twenty frozen waves with a Kaimal-type spectrum: enough to excite the machine, not a certified wind field.' },
  setPitch: { ...input, name: 'Collective pitch demand', symbol: 'θd', unit: '°', digits: 1, get: (c) => c.p.pitch, where: 'rotor', what: 'Pitch you ask for when the rotor speed or tip-speed ratio is held. With the controller on, the controller decides.', sign: 'Positive towards feather.', deps: [], affects: ['pitch', 'alpha'] },
  // ---------------------------------------------------------------- velocities
  U: { ...live, fam: 'Velocities', name: 'Wind through this section', symbol: 'U', unit: 'm/s', digits: 1, get: sec('U'), where: 'section',
    what: 'Free wind at this blade station, perpendicular to the rotor, before the rotor slows it. Shear, tower, tilt and turbulence are included.', axes: 'Normal to the blade path', sign: 'Positive downwind.',
    deps: ['wind', 'shear', 'shearH', 'dir', 'ti'], affects: ['Wn', 'Vn', 'phi'], scale: VSC, topic: 'section' },
  Wn: { ...live, fam: 'Velocities', name: 'Axial induced velocity', symbol: 'a·U', unit: 'm/s', digits: 2, get: sec('Wn'), where: 'section',
    what: 'How much the rotor slows the wind here. It follows the load with a delay of several seconds: dynamic inflow.', formula: 'thrust of the ring = momentum lost by the air', deps: ['U', 'fn'], affects: ['Vn', 'phi', 'alpha'],
    note: 'Blade element momentum with the Øye two-step delay and a skewed-wake correction.' },
  indStr: { ...live, fam: 'Velocities', name: 'Induced and blade-motion velocity, axial', symbol: '−(a·U + vn)', unit: 'm/s', digits: 2, get: (c) => s(c, 'Vn') - s(c, 'U'), where: 'section',
    what: 'What is taken from the wind: the slowdown by the rotor plus the speed at which the blade itself moves downwind.', formula: 'Vn − U = −(a·U) − vn', numbers: (c) => `−${n(s(c, 'Wn'), 2)} − (${n(s(c, 'Vs'), 2)}) = ${n(s(c, 'Vn') - s(c, 'U'), 2)}`,
    comps: (c) => [['Induction', -s(c, 'Wn')], ['Blade and tower motion', -s(c, 'Vs')]], deps: ['Wn', 'Vs'], affects: ['Vn', 'phi'], scale: VSC },
  Vs: { ...live, fam: 'Velocities', name: 'Blade velocity out of the rotor plane', symbol: 'vn', unit: 'm/s', digits: 2, get: sec('Vs'), where: 'section',
    what: 'Speed of the section itself due to blade and tower bending. Moving downwind reduces the wind it feels: this is aerodynamic damping.', sign: 'Positive downwind.', deps: ['tipOop', 'ttFA'], affects: ['Vn', 'alpha'] },
  omr: { ...live, fam: 'Velocities', name: 'Speed of rotation at this radius', symbol: 'Ω·r', unit: 'm/s', digits: 1, get: (c) => ro(c, 'rpm') * Math.PI / 30 * rOf[c.i] * Math.cos(4 * D2), where: 'section',
    what: 'Air speed the blade creates by moving. It dominates near the tip.', formula: 'Ω·r', numbers: (c) => `${n(ro(c, 'rpm') * Math.PI / 30, 3)} rad/s × ${n(rOf[c.i])} m`, deps: ['rpm'], affects: ['Vt', 'Vrel', 'phi'], scale: VSC, topic: 'section' },
  otherT: { ...live, fam: 'Velocities', name: 'Other in-plane velocities', symbol: 'a′Ωr …', unit: 'm/s', digits: 2, get: (c) => s(c, 'Vt') - ro(c, 'rpm') * Math.PI / 30 * rOf[c.i] * Math.cos(4 * D2), where: 'section',
    what: 'Wake rotation, cross wind and edgewise motion of the blade added together.', comps: (c) => [['Wake rotation', s(c, 'Wt')], ['Cross wind', -s(c, 'Vlat')]], deps: ['torque', 'dir'], affects: ['Vt'], scale: VSC },
  Vn: { ...live, fam: 'Velocities', name: 'Relative wind, normal part', symbol: 'Vn', unit: 'm/s', digits: 1, get: sec('Vn'), where: 'section', what: 'Wind left to cross the section after induction and blade motion.', formula: 'Vn = U − a·U − vn',
    numbers: (c) => `${n(s(c, 'U'))} − ${n(s(c, 'Wn'))} − (${n(s(c, 'Vs'))})`, deps: ['U', 'Wn', 'Vs'], affects: ['phi', 'Vrel'] },
  Vt: { ...live, fam: 'Velocities', name: 'Relative wind, in-plane part', symbol: 'Vt', unit: 'm/s', digits: 1, get: sec('Vt'), where: 'section', what: 'Air speed along the rotor plane, mostly rotation.', deps: ['omr', 'otherT'], affects: ['phi', 'Vrel'] },
  Vrel: { ...live, fam: 'Velocities', name: 'Relative wind', symbol: 'Vrel', unit: 'm/s', digits: 1, get: sec('Vrel'), where: 'section',
    what: 'The wind the section really feels. Forces grow with its square.', formula: 'Vrel = √(Vn² + Vt²)', numbers: (c) => `√(${n(s(c, 'Vn'))}² + ${n(s(c, 'Vt'))}²) = ${n(s(c, 'Vrel'))}`,
    comps: (c) => [['Normal to rotor plane', s(c, 'Vn')], ['In rotor plane', s(c, 'Vt')]], deps: ['Vn', 'Vt'], affects: ['phi', 'lift', 'drag'], scale: VSC, topic: 'section' },
  // ---------------------------------------------------------------- angles
  phi: { ...live, fam: 'Angles', name: 'Inflow angle', symbol: 'φ', unit: '°', digits: 2, get: sec('phi'), where: 'section', what: 'Angle between the relative wind and the rotor plane.', formula: 'φ = atan(Vn / Vt)',
    numbers: (c) => `atan(${n(s(c, 'Vn'))} / ${n(s(c, 'Vt'))}) = ${n(s(c, 'phi'), 2)}°`, deps: ['Vn', 'Vt'], affects: ['alpha', 'fn', 'ft'], topic: 'section' },
  beta: { ...live, fam: 'Angles', name: 'Section angle (pitch + twist)', symbol: 'β', unit: '°', digits: 2, get: (c) => bl(c, 'pitch') + twist(c), where: 'section', what: 'Angle between the chord and the rotor plane.', formula: 'β = pitch + twist',
    numbers: (c) => `${n(bl(c, 'pitch'), 2)} + ${n(twist(c), 2)}`, sign: 'Positive towards feather.', deps: ['pitch', 'twist'], affects: ['alpha'], note: 'Elastic torsion of the blade is not in the live model.' },
  alpha: { ...live, fam: 'Angles', name: 'Angle of attack', symbol: 'α', unit: '°', digits: 2, get: sec('alpha'), where: 'section', what: 'Angle between the relative wind and the chord. It decides lift, drag and stall.', formula: 'α = φ − (pitch + twist)',
    numbers: (c) => `${n(s(c, 'phi'), 2)} − (${n(bl(c, 'pitch'), 2)} + ${n(twist(c), 2)}) = ${n(s(c, 'alpha'), 2)}°`, sign: 'Positive when the wind arrives on the pressure side.', deps: ['phi', 'pitch', 'twist'], affects: ['cl', 'cd', 'cm', 'f'], topic: 'section' },
  twist: { ...geo, fam: 'Angles', name: 'Built-in twist', symbol: 'θt', unit: '°', digits: 2, get: twist, where: 'section', what: 'Twist manufactured into the blade so that each radius works at a good angle of attack.', deps: [], affects: ['beta', 'alpha'] },
  pitch: { ...live, fam: 'Angles', name: 'Blade pitch', symbol: 'θ', unit: '°', digits: 2, get: bld('pitch'), where: 'blade', what: 'Rotation of the whole blade about its own axis.', sign: 'Positive towards feather: less angle of attack.', deps: ['setPitch', 'rpm'], affects: ['beta', 'alpha', 'power', 'thrust'], topic: 'section' },
  azimuth: { ...live, fam: 'Angles', name: 'Blade azimuth', symbol: 'ψ', unit: '°', digits: 0, get: bld('azimuth'), where: 'blade', what: 'Position of the blade in the rotor.', sign: '0° up, clockwise seen from the front. 180° is in front of the tower.', deps: ['rpm'], affects: ['U', 'gravEdge', 'clear'] },
  // ---------------------------------------------------------------- coefficients
  cl: { ...live, fam: 'Coefficients', name: 'Lift coefficient', symbol: 'Cl', unit: '', digits: 3, get: sec('cl'), where: 'section', what: 'Lift divided by dynamic pressure and chord. It grows with the angle of attack until the flow separates.', formula: 'Cl = L / (½ρVrel² c)',
    deps: ['alpha', 'f'], affects: ['lift'], note: 'Dynamic stall: it lags behind the static curve when the angle changes quickly.', topic: 'stall' },
  cd: { ...live, fam: 'Coefficients', name: 'Drag coefficient', symbol: 'Cd', unit: '', digits: 4, get: sec('cd'), where: 'section', what: 'Drag divided by dynamic pressure and chord. It rises quickly in stall.', formula: 'Cd = D / (½ρVrel² c)', deps: ['alpha', 'f'], affects: ['drag'], topic: 'stall' },
  cm: { ...live, fam: 'Coefficients', name: 'Pitching-moment coefficient', symbol: 'Cm', unit: '', digits: 3, get: sec('cm'), where: 'section', what: 'Twisting moment about the quarter chord, divided by dynamic pressure and chord squared.', sign: 'Positive nose up (towards more angle of attack).', formula: 'Cm = M / (½ρVrel² c²)', deps: ['alpha', 'f'], affects: ['mSec'] },
  f: { ...live, fam: 'Coefficients', name: 'Attached-flow fraction', symbol: 'f', unit: '', digits: 2, get: sec('f'), where: 'section', what: 'Part of the chord, from the leading edge, where the flow on the suction side is attached. 1 is fully attached, 0 fully separated.', deps: ['alpha'], affects: ['cl', 'cd', 'sepPoint'], topic: 'stall' },
  a: { ...live, fam: 'Coefficients', name: 'Axial induction factor', symbol: 'a', unit: '', digits: 3, get: sec('a'), where: 'section', what: 'Fraction of the wind removed by the rotor at this station. One third is the ideal value for power.', deps: ['Wn', 'U'], affects: ['Vn'] },
  F: { ...live, fam: 'Coefficients', name: 'Tip and root loss factor', symbol: 'F', unit: '', digits: 3, get: sec('F'), where: 'section', what: 'Correction because there are three blades and not a full disc: near the tip and the root the load falls.', deps: ['phi'], affects: ['Wn'] },
  cp: { ...live, fam: 'Coefficients', name: 'Power coefficient', symbol: 'Cp', unit: '', digits: 3, get: rot('cp'), where: 'rotor', what: 'Aerodynamic power divided by the power in the free wind. The physical limit for an ideal rotor is 0.593.', deps: ['power', 'wind', 'tsr'], affects: [] },
  ct: { ...live, fam: 'Coefficients', name: 'Thrust coefficient', symbol: 'Ct', unit: '', digits: 3, get: rot('ct'), where: 'rotor', what: 'Thrust divided by dynamic pressure and rotor area.', deps: ['thrust', 'wind', 'tsr'], affects: ['a'] },
  // ---------------------------------------------------------------- forces
  lift: { ...live, fam: 'Forces', name: 'Lift per unit length', symbol: 'L', unit: 'kN/m', digits: 2, get: sec('lift', 1e-3), where: 'section', what: 'Force perpendicular to the relative wind. It drives the rotor and also pushes it back.', axes: 'Perpendicular to Vrel', formula: 'L = ½ρ Vrel² c Cl',
    numbers: (c) => `½ × ${RHO} × ${n(s(c, 'Vrel'))}² × ${n(chord(c), 2)} × ${n(s(c, 'cl'), 3)} = ${n(s(c, 'lift') / 1e3, 2)} kN/m`, deps: ['Vrel', 'cl'], affects: ['fn', 'ft'], scale: FSC, topic: 'section' },
  drag: { ...live, fam: 'Forces', name: 'Drag per unit length', symbol: 'D', unit: 'kN/m', digits: 3, get: sec('drag', 1e-3), where: 'section', what: 'Force along the relative wind. It brakes the rotor.', axes: 'Along Vrel', formula: 'D = ½ρ Vrel² c Cd',
    numbers: (c) => `½ × ${RHO} × ${n(s(c, 'Vrel'))}² × ${n(chord(c), 2)} × ${n(s(c, 'cd'), 4)} = ${n(s(c, 'drag') / 1e3, 3)} kN/m`, deps: ['Vrel', 'cd'], affects: ['fn', 'ft'], scale: FSC },
  res: { ...live, fam: 'Forces', name: 'Resultant aerodynamic force', symbol: 'R', unit: 'kN/m', digits: 2, get: (c) => Math.hypot(s(c, 'lift'), s(c, 'drag')) / 1e3, where: 'section', what: 'Lift and drag added as vectors. The same force can be read as normal and tangential.', formula: 'R = √(L² + D²)',
    comps: (c) => [['Normal, Fn', s(c, 'fn') / 1e3], ['Tangential, Ft', s(c, 'ft') / 1e3]], deps: ['lift', 'drag'], affects: ['fn', 'ft'], scale: FSC },
  fn: { ...live, fam: 'Forces', name: 'Normal force per unit length', symbol: 'Fn', unit: 'kN/m', digits: 2, get: sec('fn', 1e-3), where: 'section', what: 'Part of the force that pushes the blade downwind. It bends the blade towards the tower.', axes: 'Perpendicular to the blade path', sign: 'Positive downwind.', formula: 'Fn = L cos φ + D sin φ',
    numbers: (c) => `${n(s(c, 'lift') / 1e3, 2)} cos ${n(s(c, 'phi'))}° + ${n(s(c, 'drag') / 1e3, 2)} sin ${n(s(c, 'phi'))}° = ${n(s(c, 'fn') / 1e3, 2)}`, deps: ['lift', 'drag', 'phi'], affects: ['mOop', 'thrust', 'Wn', 'tipOop'], scale: `${FSC}. Along the blade in the rotor view, 1 m = 0.5 kN/m` },
  ft: { ...live, fam: 'Forces', name: 'Tangential force per unit length', symbol: 'Ft', unit: 'kN/m', digits: 3, get: sec('ft', 1e-3), where: 'section', what: 'Part of the force that turns the rotor. Much smaller than the normal force, and yet it is the one that makes power.', axes: 'In the rotor plane', sign: 'Positive in the direction of rotation.', formula: 'Ft = L sin φ − D cos φ',
    numbers: (c) => `${n(s(c, 'lift') / 1e3, 2)} sin ${n(s(c, 'phi'))}° − ${n(s(c, 'drag') / 1e3, 3)} cos ${n(s(c, 'phi'))}° = ${n(s(c, 'ft') / 1e3, 3)}`, deps: ['lift', 'drag', 'phi'], affects: ['torque', 'mIp'], scale: `${FSC}. Along the blade in the rotor view, 1 m = 0.5 kN/m` },
  fShear: { ...live, fam: 'Forces', name: 'Blade root shear force', symbol: 'Fx', unit: 'kN', digits: 0, get: bld('fShear', 1e-3), where: 'blade', what: 'Total force that one blade passes to the hub, out of plane. Air, weight and inertia included.', sign: 'Positive downwind.', deps: ['fn'], affects: ['thrust', 'tilt', 'yaw'] },
  thrust: { ...live, fam: 'Forces', name: 'Rotor thrust', symbol: 'T', unit: 'kN', digits: 0, get: rot('thrust', 1e-3), where: 'rotor', what: 'Total aerodynamic push on the rotor along the shaft.', axes: 'Along the shaft', sign: 'Positive downwind.', formula: 'sum of Fn over the three blades', deps: ['fn', 'wind', 'pitch'], affects: ['ttFA', 'twrFA', 'ct'], scale: '1 m of arrow = 25 kN' },
  // ---------------------------------------------------------------- moments
  mSec: { ...live, fam: 'Moments', name: 'Pitching moment per unit length', symbol: 'M', unit: 'kNm/m', digits: 2, get: sec('m', 1e-3), where: 'section', what: 'Aerodynamic twisting moment of the section about its quarter chord.', sign: 'Positive nose up.', formula: 'M = ½ρ Vrel² c² Cm',
    numbers: (c) => `½ × ${RHO} × ${n(s(c, 'Vrel'))}² × ${n(chord(c), 2)}² × ${n(s(c, 'cm'), 3)} = ${n(s(c, 'm') / 1e3, 2)}`, deps: ['Vrel', 'cm'], affects: ['mTors'], scale: 'Arc: 6 kNm/m = 264°, and it stops growing there' },
  mTors: { ...live, fam: 'Moments', name: 'Aerodynamic torsion at the root', symbol: 'Mz', unit: 'kNm', digits: 0, get: bld('mTors', 1e-3), where: 'blade', what: 'Pitching moments of all the sections added along the blade.', note: 'Only the section moments: the contribution of the bent shape is not included.', deps: ['mSec'], affects: [] },
  mOop: { ...live, fam: 'Moments', name: 'Out-of-plane root bending moment', symbol: 'My', unit: 'MNm', digits: 2, get: bld('mOop', 1e-6), where: 'blade', what: 'Bends the blade downwind, towards the tower. It follows the wind the blade meets.', axes: 'Rotor axes: does not turn with pitch', sign: 'Positive bends the tip downwind.', formula: '∫ Fn (r − rroot) dr, with weight and inertia',
    comps: (c) => [['Aerodynamic part', bl(c, 'aeroFlap') / 1e6], ['Weight, inertia and shape', (bl(c, 'mOop') - bl(c, 'aeroFlap')) / 1e6]], deps: ['fn', 'shear', 'azimuth'], affects: ['tilt', 'yaw', 'tipOop'], topic: 'shear' },
  mIp: { ...live, fam: 'Moments', name: 'In-plane root bending moment', symbol: 'Mx', unit: 'MNm', digits: 2, get: bld('mIp', 1e-6), where: 'blade', what: 'Bends the blade inside the rotor plane. The weight of the blade dominates it: once per revolution, left then right.', axes: 'Rotor axes: does not turn with pitch', sign: 'Positive in the direction of rotation.',
    comps: (c) => [['Aerodynamic part', bl(c, 'aeroEdge') / 1e6], ['Weight', bl(c, 'gravEdge') / 1e6]], deps: ['ft', 'gravEdge', 'azimuth'], affects: ['torque', 'tipIp'] },
  flap: { ...live, fam: 'Moments', name: 'Flapwise root bending moment', symbol: 'Mflap', unit: 'MNm', digits: 2, get: bld('flap', 1e-6), where: 'blade', what: 'The same moment as the out-of-plane one, seen by a sensor that turns with the pitch of the blade.', formula: 'Mflap = My cos θ + Mx sin θ',
    numbers: (c) => `${n(bl(c, 'mOop') / 1e6, 2)} cos ${n(bl(c, 'pitch'))}° + ${n(bl(c, 'mIp') / 1e6, 2)} sin ${n(bl(c, 'pitch'))}°`, axes: 'Blade axes: turns with pitch', deps: ['mOop', 'mIp', 'pitch'], affects: [] },
  edge: { ...live, fam: 'Moments', name: 'Edgewise root bending moment', symbol: 'Medge', unit: 'MNm', digits: 2, get: bld('edge', 1e-6), where: 'blade', what: 'The same moment as the in-plane one, seen by a sensor that turns with the pitch of the blade.', formula: 'Medge = Mx cos θ − My sin θ', axes: 'Blade axes: turns with pitch', deps: ['mOop', 'mIp', 'pitch'], affects: [] },
  gravEdge: { ...live, fam: 'Moments', name: 'In-plane moment from blade weight', symbol: 'Mg', unit: 'MNm', digits: 2, get: bld('gravEdge', 1e-6), where: 'blade', what: 'Weight of the blade seen at its root. Largest with the blade horizontal, zero when vertical. It exists even without wind.', deps: ['azimuth'], affects: ['mIp'] },
  torque: { ...live, fam: 'Moments', name: 'Aerodynamic rotor torque', symbol: 'Q', unit: 'MNm', digits: 2, get: rot('torque', 1e-6), where: 'rotor', what: 'Moment that turns the rotor.', axes: 'About the shaft', sign: 'Positive in the direction of rotation.', formula: '∫ Ft r dr over the three blades', deps: ['ft'], affects: ['power', 'rpm'] },
  tilt: { ...live, fam: 'Moments', name: 'Tilt moment at the hub', symbol: 'Mtilt', unit: 'MNm', digits: 2, get: rot('tilt', 1e-6), where: 'rotor', what: 'Difference of load between the top and the bottom of the rotor, plus the effect of blade weight on a tilted, coned rotor.', axes: 'Fixed axes: does not rotate', sign: 'Positive pushes the top of the rotor downwind.',
    formula: 'sum of root moments × cos ψ, plus root shear at the hub radius', deps: ['mOop', 'fShear', 'azimuth', 'shear'], affects: ['twrFA'], topic: 'coleman' },
  yaw: { ...live, fam: 'Moments', name: 'Yaw moment at the hub', symbol: 'Myaw', unit: 'MNm', digits: 2, get: rot('yaw', 1e-6), where: 'rotor', what: 'Difference of load between the two sides of the rotor. The yaw system has to hold it.', axes: 'Fixed axes: does not rotate', sign: 'Positive pushes the right side downwind, looking downwind.',
    formula: 'sum of root moments × sin ψ, plus root shear at the hub radius', deps: ['mOop', 'fShear', 'azimuth', 'shearH', 'dir'], affects: [], topic: 'coleman' },
  twrFA: { ...live, fam: 'Moments', name: 'Tower-base moment, fore-aft', symbol: 'MyT', unit: 'MNm', digits: 1, get: rot('twrFA', 1e-6), where: 'rotor', what: 'Thrust times hub height plus the tilt moment.', note: 'Aerodynamic loads only: wind on the tower and nacelle weight are not included.', formula: 'MyT = T·cos(tilt)·H + tilt moment', deps: ['thrust', 'tilt'], affects: [] },
  // ---------------------------------------------------------------- flow pictures
  stream: { fam: 'Flow around the section', source: 'Illustration', name: 'Moving air around the section', symbol: '', unit: '', digits: 0, get: null, where: 'section', what: 'Blue: air over the suction side. Violet: pressure side. Orange: separated air. Red: air moving backwards.', note: 'Potential flow around the real shape, with a drawn separated zone placed at the calculated separation point. It is not a CFD result.', deps: ['alpha', 'f'], affects: [] },
  pressure: { fam: 'Flow around the section', source: 'Illustration', name: 'Pressure on the surface', symbol: 'Cp', unit: '', digits: 0, get: null, where: 'section', what: 'Blue band: suction. Orange band: pressure. The thicker the band, the stronger. Lift is the difference between both sides.', note: 'Shape from inviscid theory, matched to the calculated lift. No number is given because it is an illustration.', deps: ['cl'], affects: ['lift'] },
  boundary: { fam: 'Flow around the section', source: 'Illustration', name: 'Boundary layer', symbol: '', unit: '', digits: 0, get: null, where: 'section', what: 'Thin layer of slow air next to the surface. When the pressure rises towards the trailing edge it can stop and separate.', note: 'Thickness enlarged for visibility and not calculated.', deps: ['f'], affects: ['f'] },
  sepPoint: { ...live, fam: 'Flow around the section', name: 'Separation point', symbol: 'xs/c', unit: '', digits: 2, get: sec('f'), where: 'section', what: 'Where the flow leaves the suction side. In stall it moves from the trailing edge towards the leading edge.', deps: ['alpha', 'f'], affects: ['cl', 'cd'], topic: 'stall' },
  stagPoint: { fam: 'Flow around the section', source: 'Illustration', name: 'Stagnation point', symbol: '', unit: '', digits: 0, get: null, where: 'section', what: 'Where the air stops and divides between the two sides. It moves under the nose when the angle of attack grows.', note: 'Position from inviscid theory.', deps: ['alpha'], affects: [] },
  chordLine: { ...geo, fam: 'Flow around the section', name: 'Chord', symbol: 'c', unit: 'm', digits: 2, get: chord, where: 'section', what: 'Straight line from the leading edge to the trailing edge. Angles are measured from it. Drag its end to pitch the blade.', deps: [], affects: ['lift', 'drag'] },
  plane: { ...geo, fam: 'Angles', name: 'Rotor plane', symbol: '', unit: '', digits: 0, get: null, where: 'section', what: 'Direction in which the blade moves at this station. The inflow angle and the pitch are measured from it.', deps: [], affects: ['phi', 'beta'] },
  profile: { ...geo, fam: 'Machine', name: 'Blade section', symbol: 'r', unit: 'm', digits: 1, get: (c) => rOf[c.i], where: 'section', what: 'Real aerofoil shape of the public reference blade at this radius.', comps: (c) => [['Chord [m]', chord(c)], ['Thickness / chord', SECS[c.i].tc], ['Twist [°]', twist(c)]], deps: [], affects: ['cl', 'cd'] },
  // ---------------------------------------------------------------- structure
  tipOop: { ...live, fam: 'Structure', name: 'Tip deflection out of plane', symbol: 'δx', unit: 'm', digits: 2, get: bld('tipOop'), where: 'blade', what: 'How far the tip moves from its unloaded position, out of the rotor plane.', sign: 'Positive downwind, towards the tower.', deps: ['mOop', 'fn'], affects: ['clear', 'Vs'], topic: 'shear' },
  tipIp: { ...live, fam: 'Structure', name: 'Tip deflection in plane', symbol: 'δy', unit: 'm', digits: 2, get: bld('tipIp'), where: 'blade', what: 'How far the tip moves inside the rotor plane.', sign: 'Positive in the direction of rotation.', deps: ['mIp'], affects: [] },
  clear: { ...live, fam: 'Structure', name: 'Distance from tip to tower', symbol: 'gap', unit: 'm', digits: 1, get: bld('clear'), where: 'blade', what: 'Distance from the blade tip to the tower wall. It only exists while the tip is below the tower top.', deps: ['tipOop', 'azimuth'], affects: [], note: 'Includes the 5.3 m of prebend. The OpenFAST cases of the Experiments screen use a straight blade, so their gap is about 5 m smaller. With a straight blade both models agree within 1 m.', topic: 'shear' },
  ttFA: { ...live, fam: 'Structure', name: 'Tower-top displacement, fore-aft', symbol: 'xT', unit: 'm', digits: 3, get: rot('ttFA'), where: 'rotor', what: 'Movement of the nacelle downwind.', deps: ['thrust'], affects: ['Vs'], note: `First tower mode at ${towerFreq.toFixed(2)} Hz.` },
  ttSS: { ...live, fam: 'Structure', name: 'Tower-top displacement, side-side', symbol: 'yT', unit: 'm', digits: 3, get: rot('ttSS'), where: 'rotor', what: 'Movement of the nacelle to the side. It has little aerodynamic damping.', deps: ['torque'], affects: [] },
  // ---------------------------------------------------------------- rotor
  rpm: { ...live, fam: 'Rotor and power', name: 'Rotor speed', symbol: 'Ω', unit: 'rpm', digits: 2, get: rot('rpm'), where: 'rotor', what: 'It results from the balance between aerodynamic and generator torque, unless you hold it.', sign: 'Clockwise seen from the front.', deps: ['torque', 'genTorque'], affects: ['omr', 'power', 'tsr'], scale: 'Ring around the hub: 12 rpm = 270°' },
  tsr: { ...live, fam: 'Rotor and power', name: 'Tip-speed ratio', symbol: 'λ', unit: '', digits: 2, get: rot('tsr'), where: 'rotor', what: 'Tip speed divided by wind speed. This rotor is most efficient close to 9.', formula: 'λ = ΩR / U∞', deps: ['rpm', 'wind'], affects: ['cp', 'phi'] },
  power: { ...live, fam: 'Rotor and power', name: 'Aerodynamic power', symbol: 'P', unit: 'MW', digits: 2, get: rot('power', 1e-6), where: 'rotor', what: 'Power taken from the wind.', formula: 'P = Q · Ω', numbers: (c) => `${n(ro(c, 'torque') / 1e6, 2)} MNm × ${n(ro(c, 'rpm') * Math.PI / 30, 3)} rad/s`, deps: ['torque', 'rpm'], affects: ['pel', 'cp'] },
  pel: { ...live, fam: 'Rotor and power', name: 'Electrical power', symbol: 'Pe', unit: 'MW', digits: 2, get: rot('pel', 1e-6), where: 'rotor', what: 'Generator torque times speed, after losses.', note: EFF_NOTE, deps: ['genTorque', 'rpm'], affects: [] },
  genTorque: { ...live, fam: 'Rotor and power', name: 'Generator torque (low-speed side)', symbol: 'Qg', unit: 'MNm', digits: 2, get: rot('genTorque', 1e-6), where: 'rotor', what: 'Torque that brakes the rotor to make electricity. Below rated wind it follows the optimum law.', formula: 'Qg = K Ω² below rated speed', numbers: () => `K = ${(K_OPT / 1e6).toFixed(2)} MNm/(rad/s)²`, deps: ['rpm'], affects: ['pel', 'rpm'], note: 'Generic public controller written for this laboratory.' },
  // ---------------------------------------------------------------- machine
  partBlade: { ...geo, fam: 'Machine', name: 'Blade', symbol: '', unit: 'm', digits: 1, get: () => SPAN, where: 'blade', what: 'Length from root to tip. Right-click on it to see forces, angles, coefficients and moments.', comps: () => [['Mass [t]', bladeMass / 1e3], ['Largest chord [m]', Math.max(...SECS.map((x) => x.chord))], ['Prebend at the tip [m]', prebendOf[prebendOf.length - 1]], ['Mass per metre at the root [kg/m]', massOf[0]]], deps: [], affects: ['mOop', 'mIp', 'tipOop'], note: 'Public model: IEA 10 MW reference blade scaled to this rotor.' },
  partHub: { ...geo, fam: 'Machine', name: 'Hub', symbol: '', unit: 'm', digits: 1, get: () => HUBH, where: 'rotor', what: 'Height of the rotor centre above the ground. The three blades meet here, and their moments become tilt, yaw and torque.', deps: [], affects: ['tilt', 'yaw', 'torque'], note: 'Its interior comes in the next phase.' },
  partNacelle: { ...geo, fam: 'Machine', name: 'Nacelle', symbol: '', unit: 't', digits: 0, get: () => topMass / 1e3, where: 'rotor', what: 'Mass on top of the tower, rotor included.', deps: [], affects: ['ttFA'], note: 'Shape is illustrative. Its interior comes in the next phase.' },
  partTower: { ...geo, fam: 'Machine', name: 'Tower', symbol: '', unit: 'm', digits: 0, get: () => M170.towerHeight, where: 'site', what: 'Steel tube. It slows and deflects the air in front of it, and each blade notices when it passes.', comps: () => [['Diameter at the base [m]', M170.tower.diam[0]], ['Diameter at the top [m]', M170.tower.diam[M170.tower.diam.length - 1]], ['First frequency [Hz]', towerFreq]], deps: [], affects: ['U', 'clear'], topic: 'tower' },
  shadow: { ...live, fam: 'Machine', name: 'The turbine before your change', symbol: '', unit: '', digits: 0, get: null, where: 'rotor', what: 'A second simulation that keeps the starting settings and receives the same turbulence. It is drawn with its blades at the same position as yours, so the difference is only your change.', deps: [], affects: [] },
  air: { ...input, fam: 'Flow around the section', name: 'Air in front of the rotor', symbol: '', unit: '', digits: 0, get: null, where: 'site', what: 'Each streak moves with the wind of its own height and side. Bright is fast.', note: 'The streaks show the undisturbed wind: they are not slowed by the rotor in this drawing.', deps: ['wind', 'shear', 'shearH', 'dir'], affects: ['U'] },
});
export type QID = keyof typeof Q;
export const quantity = (id: QID) => Q[id] as Quantity;
export const QIDS = Object.keys(Q) as QID[];

export function fmt(id: QID, c: Ctx, withUnit = true) {
  const d = quantity(id);
  if (!d.get) return '';
  const v = d.get(c);
  return Number.isFinite(v) ? `${v.toFixed(d.digits)}${withUnit && d.unit ? (d.unit === '°' || d.unit === '%' ? '' : ' ') + d.unit : ''}` : '–';
}
export function place(id: QID, c: Ctx) {
  const w = quantity(id).where;
  const az = `azimuth ${n(bl(c, 'azimuth'), 0)}°`;
  return w === 'section' ? `Blade ${c.b + 1}, r = ${rOf[c.i].toFixed(1)} m, ${az}` : w === 'blade' ? `Blade ${c.b + 1}, ${az}` : w === 'rotor' ? 'Whole rotor' : 'Site';
}
