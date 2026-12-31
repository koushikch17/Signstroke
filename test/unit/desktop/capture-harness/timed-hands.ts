// The real src/hands with a stopwatch around it, for the harness only. Nothing here goes into the app.
import type { Assets, Tracker } from '../../../../contracts/types.ts';
import * as real from '../../../../src/hands/index.ts';

export interface Timing { asked: number; made: number; detects: [at: number, ms: number][]; closed: number }
declare global { interface Window { timed?: Timing[] } }
export const { facts, createStopper, extract } = real;
export async function createTracker(assets?: Assets): Promise<Tracker> {
  const t: Timing = { asked: performance.now(), made: 0, detects: [], closed: 0 };
  (window.timed ??= []).push(t);
  const tracker = await real.createTracker(assets);
  t.made = performance.now();
  return {
    detect(video, tMs) { const at = performance.now(); try { return tracker.detect(video, tMs); } finally { t.detects.push([at, performance.now() - at]); } },
    close() { t.closed++; tracker.close(); },
  };
}
