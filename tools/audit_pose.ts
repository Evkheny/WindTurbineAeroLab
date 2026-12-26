/** Angles of every moving part for one pose, for tools/blender_src/audit.py. Usage: node --experimental-strip-types tools/audit_pose.ts <rotor deg> <pitch deg> <yaw deg> */
import { angles, cylinder, yawPinion, LAYOUT } from '../src/live/machine.ts';
const [th, pitch, yaw] = process.argv.slice(2).map((v) => +v * Math.PI / 180), c = cylinder(+process.argv[3]), Y = LAYOUT.yaw, T = LAYOUT.pitchCylinder.trunnion;
console.log(JSON.stringify({ az: th, pitch, ring: yaw, ...angles(th), cyl: { pin: T, eye: [c.x, T[1], c.z], a: Math.atan2(-c.dz, c.dx) }, yawPin: Array.from({ length: Y.motors }, (_, k) => yawPinion(yaw, (Y.firstDeg + k * 360 / Y.motors) * Math.PI / 180)) }));
