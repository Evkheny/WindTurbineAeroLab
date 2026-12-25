/** What the professor says and does. `clip` = already recorded; steps without it are shown as text until they are recorded. */
import type { LiveParams } from './engine.ts';
import type { Layers } from './view.ts';
import type { QID } from './registry.ts';

export interface Stage {
  place?: 'rotor' | 'section'; set?: Partial<LiveParams>; layers?: Partial<Layers>; plot?: QID[]; show?: QID; radius?: number; rebase?: boolean; view?: 'front' | 'side' | 'three';
}
export interface Step extends Stage { text: string; clip?: string; task?: 'stall' | 'wind' }
const START: Partial<LiveParams> = { wind: 9, dir: 0, shear: 0.2, shearH: 0, veer: 0, ti: 0, wake: false, hold: 'speed', rpm: 8.83, pitch: 0, ipc: [0, 0, 0], tower: true };

export const TOURS: Record<'rotor' | 'section', { title: string; steps: Step[] }> = {
  rotor: { title: 'The rotor: wind, loads and tower', steps: [
    { place: 'rotor', view: 'three', set: START, rebase: true, layers: { profiles: true, wind: true, rotorLoads: false, rootLoads: false, fn: false, ft: false, paint: 'none' }, clip: 'L00_welcome_s1',
      text: 'This is our machine: three blades, a rotor of one hundred and seventy metres, a hub one hundred and fifteen metres above the ground, and seven megawatts. It is a public reference model, not a commercial product.' },
    { text: 'Nothing here is a film. The turbine is being calculated now, and it answers to your hand. Every ring you see on an arrow is a handle: drag it. Everything drawn can be clicked, and the right button offers more.' },
    { show: 'shear', view: 'side', clip: 'E02_shear_s0', text: 'The wind is not the same at all heights. With normal shear it is faster at the top. Each blade therefore meets a stronger wind going over the top, and a weaker one going past the tower.' },
    { show: 'mOop', layers: { rootLoads: true, fn: true }, plot: ['mOop', 'tipOop'], view: 'three', clip: 'E02_shear_s1', text: 'Watch the root bending moment of one blade. It rises and falls once per revolution. That is a 1P load, and here most of it comes from the difference in wind between up and down.' },
    { show: 'shear', set: { shear: -0.2 }, view: 'side', clip: 'E02_shear_s2', text: 'Now reverse the profile: faster below than above. Low level jets can produce this. The blade is now loaded more at the bottom, where it passes the tower.' },
    { show: 'clear', plot: ['tipOop', 'clear'], clip: 'E02_shear_s3', text: 'So it bends more towards the tower there, and the distance between tip and tower shrinks. Compare the two cases, and read the minimum clearance, not the average.' },
    { show: 'partTower', set: { shear: 0 }, rebase: true, plot: ['mOop', 'U'], clip: 'E03_tower_s0', text: 'A tower is an obstacle. Even upwind of it, the air slows down and moves aside before it arrives.' },
    { show: 'mOop', set: { tower: false }, clip: 'E03_tower_s2', text: 'Switch the tower influence off, and keep everything else. The sharp dip disappears. What remains comes from gravity, the tilted shaft and, if there is any, shear.' },
    { show: 'yaw', set: { tower: true, shear: 0.2, shearH: 0.3 }, rebase: false, layers: { rotorLoads: true, fn: false }, plot: ['tilt', 'yaw'], view: 'three',
      text: 'Now more wind on one side than on the other. This is lateral shear, and you have a handle for it too. The rotor is pushed harder on one side, and the yaw moment changes. Vertical shear acts mainly on tilt; lateral shear acts mainly on yaw.' },
    { set: { hold: 'controller', shearH: 0 }, text: 'Your turn. Drag the wind arrow, the two profiles, and the ring around the hub. The orange blades keep the machine as it was before your change.' },
  ] },
  section: { title: 'The blade section: from wind to stall', steps: [
    { place: 'section', radius: 40, set: { ...START, shear: 0.1 }, rebase: true, layers: { triangle: true, forces: false, flow: true }, plot: ['alpha', 'cl'], clip: 'E01_stall_s0', show: 'Vrel',
      text: 'We cut one blade and look at its section. The wind it feels is the sum of two velocities: the wind through the rotor, and the speed of the blade itself.' },
    { show: 'alpha', clip: 'E01_stall_s1', text: 'The angle between that relative wind and the chord is the angle of attack. Raise the wind, and it grows. Pitch towards feather, and it falls. Try both.' },
    { show: 'lift', layers: { forces: true }, clip: 'E01_stall_s2', text: 'While the flow stays attached, lift grows with the angle of attack. Beyond the stall angle the flow separates, lift stops growing and drag rises quickly.' },
    { task: 'stall', show: 'U', text: 'Make it stall. The rotor speed is held, so nothing protects the blade. Take the ring at the lower end of the blue wind arrow and pull it down, until the red point leaves the trailing edge and moves forward.' },
    { show: 'sepPoint', plot: ['alpha', 'f'], text: 'There it is. More wind, same rotation: the relative wind turns, the angle of attack grows, and the air can no longer follow the surface. Look at the chain below: each link is a cause of the next one.' },
    { show: 'cl', set: { shear: 0.4 }, plot: ['cl', 'alpha'], clip: 'E01_stall_s3', text: 'Now the angle changes fast. The flow needs time to react, so lift follows one path going up and another coming down. That loop is dynamic stall.' },
    { show: 'pitch', set: { hold: 'controller', shear: 0.1 }, plot: ['alpha', 'power'], text: 'Same wind, but now the controller is on. It turns the blade towards feather, the angle of attack falls and the flow attaches again. Same action, opposite result: always ask what is being held.' },
    { text: 'Your turn. Move the wind, the rotation and the chord. Change the radius, and see which part of the blade stalls first.' },
  ] },
};

/** short explanations for "Explain this" */
export const TOPICS: Record<string, { q: QID; steps: Step[] }> = {
  section: { q: 'alpha', steps: TOURS.section.steps.slice(0, 2).map(({ text, clip }) => ({ text, clip })) },
  stall: { q: 'cl', steps: [2, 5].map((k) => ({ text: TOURS.section.steps[k].text, clip: TOURS.section.steps[k].clip })) },
  shear: { q: 'shear', steps: [2, 3].map((k) => ({ text: TOURS.rotor.steps[k].text, clip: TOURS.rotor.steps[k].clip })) },
  tower: { q: 'partTower', steps: [
    { clip: 'E03_tower_s0', text: 'A tower is an obstacle. Even upwind of it, the air slows down and moves aside before it arrives.' },
    { clip: 'E03_tower_s1', text: 'A blade crossing that region suddenly meets less wind. Its lift drops, it unloads, and it springs forward. Then it leaves the shadow and is loaded again.' },
    { clip: 'E03_tower_s3', text: 'Three blades pass, one after another. The tower feels a pulse three times per revolution: the blade passing frequency, 3P.' }] },
  coleman: { q: 'tilt', steps: [
    { clip: 'E05_coleman_s0', text: 'Each blade root has its own strain gauges, turning with the rotor. Three signals, all oscillating. What does the main bearing feel? We must change the frame of reference.' },
    { clip: 'E05_coleman_s1', text: 'Multiply each blade moment by the cosine of its azimuth and add the three. That gives the tilt moment at the hub. With the sine you obtain the yaw moment. Scaled by two thirds, these sums are the coordinates of the Coleman transform.' },
    { clip: 'E05_coleman_s2', text: 'A steady difference between top and bottom was a 1P oscillation on the blade. In the fixed frame it becomes a constant tilt moment: 0P.' }] },
};

/** comments triggered by what the user does */
export const EVENTS = {
  stall: 'You have just stalled this section. The angle of attack is beyond what the flow can follow, so lift stops growing and drag rises. Bring the wind down, or pitch towards feather, to attach it again.',
  rated: 'The machine has reached rated power. From here the controller no longer wants more torque: it pitches the blades to throw away the extra wind, and the thrust starts to fall.',
  close: 'Look at the gap between the tip and the tower. Your change has reduced it by more than one metre.',
  held: 'You are holding the rotor speed yourself, so the controller is off. More wind now means more angle of attack, not more pitch.',
};
