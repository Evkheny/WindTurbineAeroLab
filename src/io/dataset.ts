/** Maps an external table onto the internal simulation layout. Unmapped signals stay NaN. */
import { BC, BI, RC, RI, SC, SI, DEFAULTS, type SimData } from '../physics/sim.ts';
import { CFG, makeSections } from '../physics/turbine.ts';
import type { Mapping, Table } from './import.ts';

export interface Report { ok: boolean; messages: string[]; available: string[]; missing: string[] }

const EXPECTED_UNITS: Record<string, string[]> = {
  alpha: ['deg'], pitch: ['deg'], azimuth: ['deg'], aeroFlap: ['N-m', 'Nm', 'N·m', 'kN-m', 'kNm'], aeroEdge: ['N-m', 'Nm', 'kN-m', 'kNm'],
  tipFlap: ['m'], tipEdge: ['m'], wind: ['m/s'], Vrel: ['m/s'], fn: ['N/m'], ft: ['N/m'], power: ['W', 'kW', 'MW'], thrust: ['N', 'kN'],
};

export function buildDataset(t: Table, m: Mapping): { data: SimData | null; report: Report } {
  const msg: string[] = [], available: string[] = [];
  const col = (name: string) => { const i = t.names.indexOf(name); return i < 0 ? null : { v: t.cols[i], unit: t.units[i] }; };
  const fail = (why: string) => ({ data: null, report: { ok: false, messages: [...msg, why], available, missing: [] } });
  const tc = col(m.time.channel);
  if (!tc) return fail(`time channel "${m.time.channel}" not found. Channels: ${t.names.slice(0, 30).join(', ')}`);
  if (t.rows < 10) return fail('fewer than 10 samples');
  const time = Float64Array.from(tc.v, (v) => v * (m.time.scale ?? 1));
  const dts = Array.from({ length: t.rows - 1 }, (_, i) => time[i + 1] - time[i]);
  if (dts.some((d) => !(d > 0))) return fail('time is not strictly increasing');
  const dt = (time[t.rows - 1] - time[0]) / (t.rows - 1);
  if (Math.max(...dts) > 1.05 * dt || Math.min(...dts) < 0.95 * dt) msg.push('Non-uniform sampling: resampled to the mean time step.');
  msg.push(`${t.rows} samples, ${(1 / dt).toFixed(1)} Hz, ${(time[t.rows - 1] - time[0]).toFixed(1)} s`);
  const n = t.rows;
  const resample = (v: Float64Array, scale: number) => {
    const out = new Float64Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const tt = time[0] + i * dt;
      while (j < n - 2 && time[j + 1] < tt) j++;
      const w = Math.min(1, Math.max(0, (tt - time[j]) / (time[j + 1] - time[j])));
      out[i] = (v[j] * (1 - w) + v[j + 1] * w) * scale;
    }
    return out;
  };
  const get = (spec: { channel: string; scale?: number; unit?: string } | undefined, key: string, label: string) => {
    if (!spec) return null;
    const c = col(spec.channel);
    if (!c) { msg.push(`Missing: ${label} (channel "${spec.channel}")`); return null; }
    const unit = spec.unit ?? c.unit, exp = EXPECTED_UNITS[key];
    if (exp && unit && !exp.includes(unit)) msg.push(`Check units of ${label}: file says "${unit}", expected ${exp.join(' | ')} before scaling.`);
    if (exp && !unit) msg.push(`No unit for ${label}: assumed SI after scale ${spec.scale ?? 1}.`);
    available.push(label);
    return resample(c.v, spec.scale ?? 1);
  };
  const nodes = Object.values(m.section ?? {}).length ? (m.sectionRadii ?? []) : [];
  const secs = makeSections();
  const ns = secs.length;
  const sec = new Float32Array(n * 3 * ns * SC.length).fill(NaN);
  const blade = new Float32Array(n * 3 * BC.length).fill(NaN);
  const rotor = new Float32Array(n * RC.length).fill(NaN);
  const order = m.bladeOrder ?? [1, 2, 3];
  if ([...order].sort().join() !== '1,2,3') return fail('bladeOrder must be a permutation of [1,2,3]');
  let rpm = NaN;
  for (const [key, spec] of Object.entries(m.rotor ?? {})) {
    if (key === 'rpm') { const v = get(spec, key, 'rotor speed'); if (v) rpm = v.reduce((a, b) => a + b, 0) / n; continue; }
    if (!(key in RI)) { msg.push(`Unknown rotor signal "${key}" ignored.`); continue; }
    const v = get(spec, key, key);
    if (v) for (let k = 0; k < n; k++) rotor[k * RC.length + RI[key as keyof typeof RI]] = v[k];
  }
  for (let b = 0; b < 3; b++) {
    for (const [key, spec] of Object.entries(m.blade ?? {})) {
      if (!(key in BI)) { if (b === 0) msg.push(`Unknown blade signal "${key}" ignored.`); continue; }
      const v = get({ ...spec, channel: spec.channel.replaceAll('{b}', String(order[b])) }, key, `${key} B${b + 1}`);
      if (v) for (let k = 0; k < n; k++) blade[(k * 3 + b) * BC.length + BI[key as keyof typeof BI]] = v[k];
    }
    for (const [key, spec] of Object.entries(m.section ?? {})) {
      if (!(key in SI) || !nodes.length) { if (b === 0) msg.push(`Section signal "${key}" ignored (unknown name or no sectionRadii).`); continue; }
      const series: (Float64Array | null)[] = nodes.map((_, j) =>
        get({ ...spec, channel: spec.channel.replaceAll('{b}', String(order[b])).replace('{n}', String(j + 1).padStart(spec.node?.length || 3, '0')) }, key, `${key} B${b + 1} node ${j + 1}`));
      secs.forEach((s, i) => {
        let j = 0;
        while (j < nodes.length - 2 && nodes[j + 1] < s.r) j++;
        const a = series[j], c = series[Math.min(nodes.length - 1, j + 1)];
        if (!a || !c) return;
        const w = Math.min(1, Math.max(0, (s.r - nodes[j]) / ((nodes[j + 1] ?? nodes[j] + 1) - nodes[j])));
        for (let k = 0; k < n; k++) sec[((k * 3 + b) * ns + i) * SC.length + SI[key as keyof typeof SI]] = a[k] * (1 - w) + c[k] * w;
      });
    }
  }
  // a single (rotor) azimuth channel refers to blade 1: blades 2 and 3 follow at +120 / +240 deg
  const azSpec = m.blade?.azimuth;
  if (azSpec && !azSpec.channel.includes('{b}') && available.includes('azimuth B1')) {
    for (let k = 0; k < n; k++) for (let b = 1; b < 3; b++) {
      const o = (k * 3 + b) * BC.length + BI.azimuth;
      blade[o] = (blade[o] + 120 * b) % 360;
    }
    msg.push('RECONSTRUCTION: blade 2 and 3 azimuth = blade 1 azimuth + 120 / 240 deg.');
  }
  // azimuth convention: internal 0 = blade 1 up, clockwise seen from upwind
  const az = blade[BI.azimuth];
  if (!Number.isFinite(rpm)) {
    if (Number.isFinite(az)) {
      let total = 0;
      for (let k = 1; k < n; k++) total += (((blade[k * 3 * BC.length + BI.azimuth] - blade[(k - 1) * 3 * BC.length + BI.azimuth]) % 360) + 360) % 360;
      rpm = total / 360 / ((n - 1) * dt) * 60;
      msg.push(`RECONSTRUCTION: rotor speed ${rpm.toFixed(2)} rpm derived from azimuth.`);
    } else { rpm = CFG.ratedRotorRpm; msg.push('RECONSTRUCTION: no rotor speed or azimuth; rated speed assumed for the 3-D rotation only.'); }
  }
  if (Number.isFinite(az) && rpm > 0.1) {
    const a0 = (((az + (m.azimuthOffsetDeg ?? 0)) % 360) + 360) % 360;
    const shift = Math.round(a0 / (rpm * 6) / dt) % n;
    const roll = (arr: Float32Array) => {
      const stride = arr.length / n, copy = arr.slice();
      for (let k = 0; k < n; k++) arr.set(copy.subarray(k * stride, (k + 1) * stride), ((k + shift) % n) * stride);
    };
    roll(sec); roll(blade); roll(rotor);
    for (let k = 0; k < n; k++) for (let b = 0; b < 3; b++) {
      const o = (k * 3 + b) * BC.length + BI.azimuth;
      if (Number.isFinite(blade[o])) blade[o] = (((blade[o] + (m.azimuthOffsetDeg ?? 0)) % 360) + 360) % 360;
    }
    msg.push(`Azimuth aligned (offset ${m.azimuthOffsetDeg ?? 0} deg, first sample ${a0.toFixed(1)} deg); constant mean rotor speed is used for the 3-D rotation.`);
  }
  const missing = ['alpha', 'cl', 'cd', 'cm', 'f', 'fn', 'ft'].filter((k) => !available.some((a) => a.startsWith(k + ' ')))
    .concat(['aeroFlap', 'aeroEdge', 'tipFlap'].filter((k) => !available.some((a) => a.startsWith(k + ' '))));
  const data: SimData = {
    params: { ...DEFAULTS, rpm }, n, ns, dt, duration: n * dt, pitch: Number.isFinite(blade[BI.pitch]) ? blade[BI.pitch] : 0,
    r: Float32Array.from(secs, (s) => s.r), sec, blade, rotor,
    induction: new Float32Array(ns).fill(NaN), inductionT: new Float32Array(ns).fill(NaN),
  };
  return { data, report: { ok: true, messages: msg, available, missing } };
}
