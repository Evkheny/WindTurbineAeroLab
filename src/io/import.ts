/** External results import: CSV, JSON, OpenFAST text (.out) and binary (.outb). */
export interface Table { names: string[]; units: string[]; rows: number; cols: Float64Array[] }
export interface Mapping {
  comment?: string;
  time: { channel: string; scale?: number };
  azimuthOffsetDeg?: number;
  bladeOrder?: number[];
  rotor?: Record<string, { channel: string; scale?: number; unit?: string }>;
  blade?: Record<string, { channel: string; scale?: number; unit?: string }>;
  section?: Record<string, { channel: string; scale?: number; node: string; unit?: string }>;
  sectionRadii?: number[];
}

export function parseDelimited(text: string): Table {
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length);
  // OpenFAST .out: header block, then "Time ..." and a units line
  let h = lines.findIndex((l) => /^\s*Time(\s|,|;|\t)/i.test(l));
  if (h < 0) h = 0;
  const sep = lines[h].includes(';') ? ';' : lines[h].includes(',') ? ',' : lines[h].includes('\t') ? '\t' : /\s+/;
  const split = (l: string) => l.trim().split(sep).map((s) => s.trim());
  const names = split(lines[h]);
  let start = h + 1;
  let units = names.map(() => '');
  if (lines[start] && lines[start].trim().startsWith('(')) { units = split(lines[start]).map((u) => u.replace(/[()]/g, '')); start++; }
  const rows = lines.length - start;
  const cols = names.map(() => new Float64Array(rows));
  for (let i = 0; i < rows; i++) {
    const v = split(lines[start + i]);
    for (let j = 0; j < names.length; j++) { const s = v[j]; cols[j][i] = s === undefined || s === '' ? NaN : Number(s); }
  }
  return { names, units, rows, cols };
}

export function parseJson(text: string): Table {
  const j = JSON.parse(text);
  const ch: Record<string, number[]> = j.channels ?? j;
  const names = Object.keys(ch).filter((k) => Array.isArray(ch[k]));
  if (!names.length) throw new Error('JSON has no channel arrays (expected {"channels":{"Time":[...],...}})');
  const rows = ch[names[0]].length;
  return { names, rows, units: names.map((n) => j.units?.[n] ?? ''), cols: names.map((n) => Float64Array.from(ch[n], (v) => (v === null ? NaN : v))) };
}

/** OpenFAST binary output, file ids 1-4 (WrOutput format of the FAST library) */
export function parseOutb(buf: ArrayBuffer): Table {
  const d = new DataView(buf);
  let o = 0;
  const i16 = () => { const v = d.getInt16(o, true); o += 2; return v; };
  const i32 = () => { const v = d.getInt32(o, true); o += 4; return v; };
  const f32 = () => { const v = d.getFloat32(o, true); o += 4; return v; };
  const f64 = () => { const v = d.getFloat64(o, true); o += 8; return v; };
  const str = (n: number) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(d.getUint8(o++)); return s.trim(); };
  const id = i16();
  if (id < 1 || id > 4) throw new Error(`unsupported .outb file id ${id}`);
  const nameLen = id === 4 ? i16() : 10;
  const nCh = i32(), nt = i32();
  let t0 = 0, dt = 0, tScl = 1, tOff = 0;
  if (id === 1) { tScl = f64(); tOff = f64(); } else { t0 = f64(); dt = f64(); }
  const scl = new Float64Array(nCh).fill(1), off = new Float64Array(nCh);
  if (id !== 3) { for (let i = 0; i < nCh; i++) scl[i] = f32(); for (let i = 0; i < nCh; i++) off[i] = f32(); }
  const descLen = i32();
  o += descLen;
  const names = Array.from({ length: nCh + 1 }, () => str(nameLen));
  const units = Array.from({ length: nCh + 1 }, () => str(nameLen).replace(/[()]/g, ''));
  const cols = names.map(() => new Float64Array(nt));
  if (id === 1) { for (let i = 0; i < nt; i++) cols[0][i] = (i32() - tOff) / tScl; }
  else for (let i = 0; i < nt; i++) cols[0][i] = t0 + i * dt;
  for (let i = 0; i < nt; i++)
    for (let c = 0; c < nCh; c++) cols[c + 1][i] = id === 3 ? f64() : (i16() - off[c]) / scl[c];
  return { names, units, rows: nt, cols };
}

export async function readTable(file: File): Promise<Table> {
  const n = file.name.toLowerCase();
  if (n.endsWith('.outb')) return parseOutb(await file.arrayBuffer());
  if (n.endsWith('.json')) return parseJson(await file.text());
  if (n.endsWith('.h5') || n.endsWith('.hdf5')) throw new Error('HDF5: convert first with  python tools/h5_to_json.py file.h5  and load the .json');
  return parseDelimited(await file.text());
}
