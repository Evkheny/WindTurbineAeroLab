/** What the professor says and does. `clip` = already recorded; steps without it are shown as text until they are recorded. */
import type { LiveParams } from './engine.ts';
import type { Layers, Place } from './view.ts';
import type { QID } from './registry.ts';

export interface Stage {
  place?: Place; set?: Partial<LiveParams>; layers?: Partial<Layers>; plot?: QID[]; show?: QID; radius?: number; rebase?: boolean; view?: string;
  /** taken apart 0 to 1, speed of the clock, and turn the nacelle to the wind */
  apart?: number; /** start from the settled machine */ fresh?: boolean; rate?: number; align?: boolean;
}
export interface Step extends Stage { text: string; clip?: string; task?: 'stall' | 'wind' }
const START: Partial<LiveParams> = { wind: 9, dir: 0, shear: 0.2, shearH: 0, veer: 0, ti: 0, wake: false, hold: 'speed', rpm: 8.83, pitch: 0, ipc: [0, 0, 0], tower: true };

export const TOURS: Record<Place, { title: string; steps: Step[] }> = {
  hub: { title: '', steps: [] }, nacelle: { title: '', steps: [] },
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

const INSIDE: Partial<LiveParams> = { wind: 9, dir: 0, shear: 0.2, shearH: 0, veer: 0, ti: 0, wake: false, hold: 'controller', ipc: [0, 0, 0], tower: true, stop: false, stuck: -1, pump: true, burst: -1 };
TOURS.hub = { title: 'The hub: how a blade is turned', steps: [
  { place: 'hub', view: 'three', set: INSIDE, fresh: true, rebase: true, layers: { cut: 0.55, machineLoads: false }, apart: 0, rate: 1, show: 'mHubCast', text: 'We are inside the hub, and we turn with it. The shapes are illustrative, but the motion and the loads come from the turbine that is running now.' },
  { show: 'mPitchCyl', view: 'front', text: 'Each blade has its own hydraulic cylinder. One end hangs from the hub. The other pushes a pin placed off the centre of the blade root. When the rod comes out, the blade turns.' },
  { set: { wind: 15 }, plot: ['pitch', 'cylForce'], text: 'More wind now. The controller asks for more pitch, and the three rods come out together. Follow the angle in the plot.' },
  { show: 'cylForce', layers: { machineLoads: true }, text: 'The rod must balance the moment that wind and weight make about the axis of the blade. It changes at every turn. In a real machine, friction in the pitch bearing adds a large part, and it is not included here.' },
  { show: 'oil', view: 'gauge', layers: { machineLoads: false }, plot: ['oil', 'oilUse'], text: 'Look at the gauges. Each blade has one. The needle falls when the cylinder takes oil, and it rises when the pump in the nacelle sends more. The green band is the working range.' },
  { show: 'mPitchAcc', view: 'three', layers: { machineLoads: false }, text: 'These bottles are the accumulators: oil on one side, compressed nitrogen on the other. They keep enough energy to turn the blade if the grid or the pump is lost.' },
  { show: 'mPitchCyl', set: { stop: true }, plot: ['pitch', 'rpm'], text: 'Emergency stop. The three blades go to feather, and the wind itself brakes the rotor. This is the main brake of the machine.' },
  { set: { stop: false, wind: 12 }, text: 'Your turn. Drag the ring at the end of a rod: only that blade turns. Block a cylinder with the right button, stop the pump, and stop the machine again. Two blades are enough to slow it down, but look at the loads.' },
] };
TOURS.nacelle = { title: 'The nacelle: from slow torque to electricity', steps: [
  { place: 'nacelle', view: 'three', set: { ...INSIDE, wind: 12 }, fresh: true, rebase: true, layers: { cut: 0.55, machineLoads: false }, apart: 0, rate: 1, show: 'mShaft', text: 'The housing is open. From left to right: rotor, main shaft with its two bearings, gearbox, brake, coupling and generator. The shapes are illustrative; speeds and torques are calculated.' },
  { show: 'hubForce', view: 'front', layers: { machineLoads: true }, plot: ['mBrg1', 'mBrg2'], text: 'The rotor hangs in front of its supports. Its weight pulls down, the wind pushes back, and the uneven wind adds moments. Two bearings hold everything, and a load on one side changes both.' },
  { show: 'mSun1', view: 'gearbox', layers: { machineLoads: false }, plot: ['shaftTorque', 'mSun1'], rate: 0.02, text: 'Time is now fifty times slower. In the first stage the carrier drags three planets inside a fixed ring, and they push the sun. Less torque, more speed, the same power.' },
  { show: 'mPinion', view: 'gearbox', text: 'A second planetary stage does the same again. Then a large wheel drives a small pinion, and that last pair reverses the direction. Altogether, the speed grows almost one hundred and twenty seven times.' },
  { show: 'mArms', layers: { machineLoads: true }, rate: 1, text: 'The gears also try to turn the casing. Two torque arms stop it: one is pushed down, the other up. That is where the rotor torque enters the frame.' },
  { show: 'mGenRotor', view: 'generator', layers: { machineLoads: false }, plot: ['slip', 'mSlip'], text: 'This is a doubly fed generator. The stator is connected straight to the grid. The rotor winding is fed through slip rings and a converter, and this allows the speed to change.' },
  { show: 'slip', set: { wind: 7 }, text: 'Less wind, less speed. The slip changes sign: below synchronous speed, the rotor winding takes power instead of giving it.' },
  { show: 'mYawMotor', view: 'yaw', set: { wind: 9, dir: 12 }, align: true, plot: ['dir', 'yawTop'], text: 'The wind has turned twelve degrees. Eight motors move eight pinions along the ring fixed to the tower, very slowly, until the nacelle faces the wind again.' },
  { show: 'mHpu', view: 'oil', plot: ['pumpQ', 'oilNac'], text: 'On the other side stands the hydraulic power unit. Its pump sends oil through the hollow main shaft to the hub. It does not run all the time: only when a blade needs pressure.' },
  { show: 'mTrafo', view: 'power', plot: ['pel'], text: 'Next to it is the transformer. It raises the voltage, and the same power leaves with far less current. In this machine it is in the nacelle. In others it stands in the tower.' },
  { show: 'mSonic', view: 'roof', text: 'And who measures that angle? These two sonic anemometers, at the back of the roof. They stand behind the rotor, in air already disturbed by the blades. How much it is disturbed is a calculation still to be done, so no number is shown here.' },
  { view: 'three', apart: 1, text: 'Your turn. The machine is taken apart so that you can click every piece. Use the two sliders on the left to open it and to put it together again.' },
] };

/** short explanations for "Explain this" */
export const TOPICS: Record<string, { q: QID; steps: Step[] }> = {
  section: { q: 'alpha', steps: TOURS.section.steps.slice(0, 2).map(({ text, clip }) => ({ text, clip })) },
  stall: { q: 'cl', steps: [2, 5].map((k) => ({ text: TOURS.section.steps[k].text, clip: TOURS.section.steps[k].clip })) },
  shear: { q: 'shear', steps: [2, 3].map((k) => ({ text: TOURS.rotor.steps[k].text, clip: TOURS.rotor.steps[k].clip })) },
  tower: { q: 'partTower', steps: [
    { clip: 'E03_tower_s0', text: 'A tower is an obstacle. Even upwind of it, the air slows down and moves aside before it arrives.' },
    { clip: 'E03_tower_s1', text: 'A blade crossing that region suddenly meets less wind. Its lift drops, it unloads, and it springs forward. Then it leaves the shadow and is loaded again.' },
    { clip: 'E03_tower_s3', text: 'Three blades pass, one after another. The tower feels a pulse three times per revolution: the blade passing frequency, 3P.' }] },
  pitchSystem: { q: 'mPitchCyl', steps: [1, 4].map((k) => ({ text: TOURS.hub.steps[k].text })) },
  bearings: { q: 'mBrg1', steps: [{ text: TOURS.nacelle.steps[1].text }] },
  gearbox: { q: 'mPinion', steps: [2, 3].map((k) => ({ text: TOURS.nacelle.steps[k].text.replace('Time is now fifty times slower. ', '') })) },
  generator: { q: 'mGenRotor', steps: [{ text: TOURS.nacelle.steps[5].text }] },
  yawSystem: { q: 'mYawMotor', steps: [{ text: 'First the brakes release most of their pressure. Then eight motors turn eight pinions, and these roll along the ring fixed to the tower. It is very slow. At the end the brakes close again and hold the nacelle.' }] },
  windSeen: { q: 'windPt', steps: [
    { text: 'The wind is not one number. Every point of the rotor area has its own. Click any arrow to read it, and see how much comes from the vertical shear and how much from the lateral one.' },
    { layers: { map: true, seen: true }, text: 'The coloured disc shows the wind over the whole rotor area. Each blade sweeps through it, so the same section meets more wind at the top and less at the bottom, once per turn. That is where 1P loads come from.' }] },
  oil: { q: 'oil', steps: [
    { text: 'The blade is moved by oil from its own accumulators. When the cylinder moves, the bottle gives oil, the nitrogen expands, and the needle of the gauge falls.' },
    { text: 'When a blade falls to the lower limit, the pump in the nacelle starts and fills the three groups again, until the upper limit. Between both, the pump rests.' }] },
  sonics: { q: 'mSonic', steps: [{ text: 'They stand behind the rotor, in air already disturbed by the blades. How much it is disturbed is a calculation still to be done, so no number is shown here.' }] },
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
  stop: 'The blades are going to feather. The air now pushes against the rotation, and the rotor slows down without using the mechanical brake.',
  trip: 'The protection has stopped the machine, because the rotor turned too fast or the grid was lost for too long. The blades go to feather on their own accumulators. Press Start again when you are ready.',
  lowOil: 'The oil pressure of one blade has fallen too low. The machine stops now, while there is still enough energy in the bottles to feather the blades. Repair the pump or the hose, and press Start again.',
  held: 'You are holding the rotor speed yourself, so the controller is off. More wind now means more angle of attack, not more pitch.',
};
