import { describe, it, expect } from 'vitest';
import { parseDelimited, parseJson, parseOutb, type Mapping } from '../src/io/import.ts';
import { buildDataset } from '../src/io/dataset.ts';
import { BI, SI, bladeIdx, secIdx } from '../src/physics/sim.ts';
import example from '../config/mapping.example.json' with { type: 'json' };

const rows = Array.from({ length: 200 }, (_, i) => `${(i * 0.05).toFixed(2)}\t${((i * 0.05 * 48 + 90) % 360).toFixed(2)}\t8\t${1000 + i}`);
const OUT = `OpenFAST test header\n\nTime\tAzimuth\tRotSpeed\tRootMyb1\n(s)\t(deg)\t(rpm)\t(kN-m)\n${rows.join('\n')}\n`;

function outb(): ArrayBuffer {
  const names = ['Time', 'Wind1VelX'], units = ['(s)', '(m/s)'], desc = 'synthetic';
  const nt = 20, buf = new ArrayBuffer(2 + 4 + 4 + 16 + 4 + 4 + 4 + desc.length + 40 + nt * 2);
  const d = new DataView(buf);
  let o = 0;
  d.setInt16(o, 2, true); o += 2;
  d.setInt32(o, 1, true); o += 4;
  d.setInt32(o, nt, true); o += 4;
  d.setFloat64(o, 0, true); o += 8;
  d.setFloat64(o, 0.1, true); o += 8;
  d.setFloat32(o, 100, true); o += 4;
  d.setFloat32(o, 0, true); o += 4;
  d.setInt32(o, desc.length, true); o += 4;
  for (const s of [desc, ...[...names, ...units].map((n) => n.padEnd(10))]) for (const ch of s) d.setUint8(o++, ch.charCodeAt(0));
  for (let i = 0; i < nt; i++) { d.setInt16(o, 1200 + i, true); o += 2; }
  return buf;
}

describe('external data import', () => {
  it('parses OpenFAST text and binary outputs', () => {
    const t = parseDelimited(OUT);
    expect(t.names).toEqual(['Time', 'Azimuth', 'RotSpeed', 'RootMyb1']);
    expect(t.units[3]).toBe('kN-m');
    expect(t.rows).toBe(200);
    const b = parseOutb(outb());
    expect(b.names).toEqual(['Time', 'Wind1VelX']);
    expect(b.cols[1][3]).toBeCloseTo(12.03, 5);
    expect(b.cols[0][19]).toBeCloseTo(1.9, 9);
    expect(parseJson('{"channels":{"Time":[0,1],"a":[2,null]}}').cols[1][1]).toBeNaN();
  });
  it('maps channels, converts units, aligns azimuth and never invents signals', () => {
    const { data, report } = buildDataset(parseDelimited(OUT), example as Mapping);
    expect(report.ok).toBe(true);
    expect(data!.params.rpm).toBeCloseTo(8, 6);
    // azimuth 90 deg at t = 0 -> that sample moves to the frame where internal azimuth is 90 deg
    const k = Math.round(90 / 48 / 0.05);
    expect(data!.blade[bladeIdx(k, 0, BI.flap)]).toBeCloseTo(1_000_000, 0);
    expect(Number.isNaN(data!.sec[secIdx(data!, 0, 0, 5, SI.alpha)])).toBe(true);
    expect(Number.isNaN(data!.blade[bladeIdx(0, 1, BI.flap)])).toBe(true);
    expect(data!.blade[bladeIdx(k, 1, BI.azimuth)] - data!.blade[bladeIdx(k, 0, BI.azimuth)]).toBeCloseTo(120, 3);
    expect(report.missing).toContain('alpha');
  });
  it('rejects bad time bases and blade numbering', () => {
    const bad = parseDelimited(OUT.replace('\n0.10\t', '\n0.00\t'));
    expect(buildDataset(bad, example as Mapping).report.ok).toBe(false);
    expect(buildDataset(parseDelimited(OUT), { ...(example as Mapping), bladeOrder: [1, 1, 2] }).report.ok).toBe(false);
  });
});
