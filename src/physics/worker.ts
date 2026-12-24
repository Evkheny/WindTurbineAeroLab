import { simulate, type SimParams } from './sim.ts';

self.onmessage = (e: MessageEvent<{ id: number; params: SimParams }>) => {
  const { id, params } = e.data;
  const data = simulate(params, (f) => (self as unknown as Worker).postMessage({ id, progress: f }));
  (self as unknown as Worker).postMessage({ id, data }, [data.sec.buffer, data.blade.buffer, data.rotor.buffer]);
};
