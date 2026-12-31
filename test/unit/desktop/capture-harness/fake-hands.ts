// Stands in for src/hands in the harness only: invented hands, so outlines, hands_low and a tracker that breaks can be tried.
import type { Assets, CaptureFacts, Hand, HandFrame, Stopper, Tracker } from '../../../../contracts/types.ts';

declare global { interface Window { fakeHands?: { goneAt?: number; throwAt?: number; edge?: boolean; closed?: number } } }
const TIPS: [number, number][] = [[-0.11, -0.05], [-0.05, -0.17], [0, -0.2], [0.05, -0.18], [0.1, -0.13]];
function hand(side: 'L' | 'R', x: number, y: number): Hand {
  const points: Hand['points'] = [[x, y, 0]];
  for (const [dx, dy] of TIPS) for (const k of [0.4, 0.6, 0.8, 1]) points.push([x + dx * k, y + dy * k, 0]);
  return { side, score: 0.9, points };
}
export async function createTracker(_assets?: Assets): Promise<Tracker> {
  return {
    detect(_video, tMs): HandFrame {
      const plan = (window.fakeHands ??= {}), t = tMs / 1000; // read now: the tracker is made long before its recording
      if (plan.throwAt !== undefined && t > plan.throwAt) throw new Error('fake tracker broke');
      const gone = plan.goneAt !== undefined && t > plan.goneAt;
      return { t, hands: gone ? [] : [hand('R', plan.edge ? 1 : 0.3, 0.7 + Math.sin(t * 3) * 0.05), hand('L', 0.8, 0.6)] };
    },
    close() { const plan = (window.fakeHands ??= {}); plan.closed = (plan.closed ?? 0) + 1; },
  };
}
/** Reading the finished clip finds nothing here, so the review reads it itself. */
export async function* extract(): AsyncGenerator<HandFrame> { /* no frames */ }
export function facts(frames: readonly HandFrame[] | null, durationSec: number, cutAtEnd: boolean): CaptureFacts {
  return { durationSec, signingSec: 0, handsSeen: frames?.filter(f => f.hands.length).length ?? 0, cutAtEnd, tracked: frames !== null };
}
export function createStopper(): Stopper {
  let low: number | null = null;
  return { push: ({ t, hands }) => {
    if (hands.length) low = null; else low ??= t;
    const left = low === null ? 0 : 2 - (t - low);
    return { low: low !== null, secondsLeft: Math.max(0, left), stop: low !== null && left <= 0 };
  } };
}
