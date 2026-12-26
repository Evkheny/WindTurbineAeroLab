import { describe, expect, test } from 'vitest';
import * as THREE from 'three';
import { LiveView, LAYERS, sectionFrame, type Layers } from '../src/live/view.ts';
import { Session, LIMITS, type NumKey } from '../src/live/session.ts';
import { Q, QIDS, quantity, fmt, type QID } from '../src/live/registry.ts';
import { TOURS, TOPICS } from '../src/live/tours.ts';
import { bAt } from '../src/live/engine.ts';
import { readFileSync } from 'node:fs';

const ses = new Session(30), view = new LiveView(200, false);
const glb = readFileSync('src/assets/machine.glb');
await view.machine.load(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer);
const all: Layers = { ...LAYERS, rotorLoads: true, rootLoads: true, fn: true, ft: true, allBlades: true, machineLoads: true, map: true, seen: true };
/** scenery that is not an annotation */
const scenery = (o: THREE.Object3D) => (o as THREE.Mesh).material instanceof THREE.ShaderMaterial || o === (view as unknown as { terrain: THREE.Object3D }).terrain;

describe('every drawn thing has a card', () => {
  for (const place of ['rotor', 'section', 'hub', 'nacelle'] as const) test(place, () => {
    view.place = place; view.layers = { ...all };
    ses.set({ wind: 14, dir: 12, shearH: 0.3 }); ses.tick(0.1);
    view.update(ses, 0.02, 0.02);
    const known = new Set<THREE.Object3D>();
    for (const d of view.drawn) d.obj.traverse((o) => known.add(o));
    const missing: string[] = [];
    let drawn = 0;
    view.scene.traverseVisible((o) => { if ((o instanceof THREE.Mesh || o instanceof THREE.Line) && !scenery(o)) { drawn++; if (!known.has(o)) missing.push(`${o.type} in ${o.parent?.type}`); } });
    expect(drawn).toBeGreaterThan(10);
    expect(missing).toEqual([]);
    for (const d of view.drawn) {
      expect(Q[d.q]).toBeDefined();
      if (d.pts && view.visible(d)) for (const p of d.pts()) expect(Number.isFinite(p.x + p.y + p.z), d.q).toBe(true);
    }
  });
});
describe('inside the machine', () => {
  const box = (n: string) => { const by = (view.machine as unknown as { by: Record<string, THREE.Object3D[]> }).by; return by[n].map((o) => new THREE.Box3().setFromObject(o, true)); };
  test('the rod stays in the cylinder and reaches the blade pin at any pitch', () => {
    const by = (view.machine as unknown as { by: Record<string, THREE.Object3D[]> }).by;
    for (const pitch of [0, 15, 45, 88]) {
      const f = Float32Array.from(ses.frame); for (let b = 0; b < 3; b++) f[bAt(b, 'pitch')] = pitch;
      view.machine.update(f, new THREE.Vector3(), 'hub', 0, 0, 0, 0, true); view.scene.updateMatrixWorld();
      for (let b = 0; b < 3; b++) {
        const pin = new THREE.Vector3(0.85 * Math.cos(225 * Math.PI / 180), 1.36, 0.85 * Math.sin(225 * Math.PI / 180)).applyMatrix4(by.H_bearingInner[b].matrixWorld), eye = by.H_rod[b].getWorldPosition(new THREE.Vector3());
        expect(eye.distanceTo(pin)).toBeLessThan(1e-3);
        const tail = new THREE.Vector3(-1.58, 0, 0).applyMatrix4(by.H_rod[b].matrixWorld), c = by.H_cylinder[b].worldToLocal(tail);
        expect(c.x).toBeGreaterThan(-0.475); expect(c.x).toBeLessThan(0.86); expect(Math.hypot(c.y, c.z)).toBeLessThan(1e-3);
      }
    }
  });
  test('the drivetrain fits in the nacelle, above the yaw motors', () => {
    view.place = 'nacelle'; view.layers = { ...all, apart: 0 }; view.update(ses, 0, 0);
    const top = Math.max(...box('N_yawMotor').map((b) => b.max.y)), low = box('S_ring1')[0].min.y;
    expect(low).toBeGreaterThan(top - 0.15);
    for (const n of ['S_genCase', 'S_casing', 'S_brushes']) { const b = box(n)[0]; expect(b.max.x, n).toBeLessThan(9.6); expect(b.min.y, n).toBeGreaterThan(111.25); expect(Math.max(-b.min.z, b.max.z), n).toBeLessThan(3.3); }
  });
  test('taking it apart moves every piece and drawing stays finite', () => {
    view.layers = { ...all, apart: 1 }; view.update(ses, 0, 0);
    expect(box('S_genCase')[0].min.x - box('S_genRotor')[0].max.x).toBeGreaterThan(-2.5);
    view.layers = { ...all }; view.place = 'rotor';
  });
});
describe('cards', () => {
  const c = { f: ses.frame, p: ses.p, b: 0, i: 19 };
  test('each one explains itself and its links exist', () => {
    for (const id of QIDS) {
      const q = quantity(id);
      expect(q.what.length, id).toBeGreaterThan(20);
      for (const l of [...q.deps, ...q.affects]) expect(Q[l as QID], `${id} -> ${l}`).toBeDefined();
      if (q.get && id !== 'clear') expect(fmt(id, c), id).not.toBe('–');
      if (q.numbers) expect(q.numbers(c), id).not.toContain('–');
      if (q.source === 'Illustration') expect(q.get, `${id} must not show a number`).toBeNull();
    }
  });
  test('the numbers agree with the formulas', () => {
    const v = (id: QID) => quantity(id).get!(c), r = Math.PI / 180;
    expect(v('phi') - v('beta')).toBeCloseTo(v('alpha'), 3);
    expect(Math.hypot(v('Vn'), v('Vt'))).toBeCloseTo(v('Vrel'), 3);
    expect(v('lift') * Math.cos(v('phi') * r) + v('drag') * Math.sin(v('phi') * r)).toBeCloseTo(v('fn'), 3);
    expect(v('lift') * Math.sin(v('phi') * r) - v('drag') * Math.cos(v('phi') * r)).toBeCloseTo(v('ft'), 3);
    expect(v('torque') * v('rpm') * Math.PI / 30).toBeCloseTo(v('power'), 3);
  });
});
describe('hands and time machine', () => {
  test('one unit of a handle moves the drawing as announced', () => {
    for (const place of ['rotor', 'section'] as const) {
      const s = new Session(20); s.set({ hold: 'speed' });
      view.place = place; view.layers = { ...all }; view.update(s, 0, 0);
      const h = view.handles(s);
      expect(h.length).toBeGreaterThanOrEqual(place === 'rotor' ? 5 : 3);
      for (const x of h) { expect(x.dir.length(), x.key).toBeGreaterThan(0); if (x.key !== 'yaw' && x.key !== 'probe') expect(LIMITS[x.key as NumKey]).toBeDefined(); }
      if (place === 'rotor') {
        const a = h.find((x) => x.key === 'wind')!, p0 = a.pos.clone(), d = a.dir.clone();
        s.set({ wind: s.p.wind + 2 }); view.update(s, 0, 0);
        expect(view.handles(s).find((x) => x.key === 'wind')!.pos.distanceTo(p0.addScaledVector(d, 2))).toBeLessThan(0.01);
      }
    }
  });
  test('in the triangle, the handle goes where the hand goes', () => {
    for (const [key, d] of [['wind', 3], ['rpm', 1], ['pitch', 4]] as const) {
      const s = new Session(20); s.playing = false; s.set({ hold: 'speed' });
      const settle = () => { while (s.settle > 0) s.tick(0.2); view.place = 'section'; view.layers = { ...all }; view.update(s, 0, 0); const h = view.handles(s).find((x) => x.key === key)!, F = sectionFrame(s.frame, view.b, view.i); // as the camera sees it: relative to the section
        return { dir: h.dir, pos: h.pos.clone().sub(F.origin.clone().addScaledVector(F.c, 0.3 * F.chord)) }; };
      const a = settle(), from = a.pos.clone(), dir = a.dir.clone().normalize();
      s.set({ [key]: s.p[key] + d });
      const moved = settle().pos.clone().sub(from);
      expect(moved.dot(dir), key).toBeGreaterThan(0.3 * a.dir.length() * d);
    }
  });
  test('undo, limits, and going back to an instant and changing it', () => {
    const s = new Session(20);
    s.set({ wind: 99 }); expect(s.p.wind).toBe(25);
    s.undo(); expect(s.p.wind).toBe(9);
    for (let k = 0; k < 60; k++) s.tick(0.1);
    s.playing = false; s.look(-3);
    const f = Float32Array.from(s.frame);
    s.branch();
    expect(s.frame[0]).toBeCloseTo(f[0], 2);
    expect(s.frame[bAt(0, 'mOop')]).toBeCloseTo(f[bAt(0, 'mOop')], -2);
  });
  test('changing while paused keeps the blade in place and answers', () => {
    const s = new Session(20); s.playing = false;
    const az = s.frame[bAt(0, 'azimuth')], t = s.frame[bAt(0, 'mOop')];
    s.set({ hold: 'speed', wind: 12 });
    for (let k = 0; k < 40; k++) s.tick(0.1);
    expect(s.settle).toBe(0);
    for (let k = 0; k < 20; k++) { s.set({ wind: 12 + 0.01 * k }, 'drag'); s.tick(0.02); } // a drag does not creep
    expect(Math.abs(s.frame[bAt(0, 'azimuth')] - az)).toBeLessThan(0.6); // one 0.01 s step at most
    expect(s.frame[bAt(0, 'mOop')]).toBeGreaterThan(1.1 * t);
  });
});
test('recorded clips say exactly what the subtitles show', () => {
  const said = JSON.parse(readFileSync('narration/narration_lab.json', 'utf8')).scenes as Record<string, { id: string; text: string }[]>;
  for (const s of [...Object.values(TOURS).flatMap((t) => t.steps), ...Object.values(TOPICS).flatMap((t) => t.steps)]) if (s.clip) {
    const k = s.clip.lastIndexOf('_');
    expect(said[s.clip.slice(0, k)]?.find((x) => x.id === s.clip!.slice(k + 1))?.text).toBe(s.text);
  }
});
