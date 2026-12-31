import { LIMITS } from '../../contracts/limits.ts';
import type { CaptureFacts, Hand, HandFrame } from '../../contracts/types.ts';

const RAISED_Y = 0.8;  // a palm centre above this line (smaller y) is raised
const JOIN_SEC = 0.25; // a shorter time without a hand is a tracking miss, not a gap
const HOLD_SEC = 0.5;  // one reading is trusted this long at most, so a stalled tracker is not "seen"
const TINY = 1e-6;     // 1.25 - 1.0 may land just over 0.25

/** Mean y of the wrist and the first knuckles of the index and little finger. */
export const palmY = (h: Hand): number => ((h.points[0]?.[1] ?? 1) + (h.points[5]?.[1] ?? 1) + (h.points[17]?.[1] ?? 1)) / 3;
export const isRaised = (h: Hand): boolean => palmY(h) < RAISED_Y;

/** Each frame stands for the time until the next one. The last frame stands for a usual step, inside the clip. */
function measure(frames: readonly HandFrame[], durationSec: number, has: (f: HandFrame) => boolean): { seconds: number; missed: number } {
  const steps = frames.slice(1).map((f, i) => Math.max(0, f.t - frames[i]!.t));
  const usual = [...steps].sort((a, b) => a - b)[steps.length >> 1] || 1 / LIMITS.trackFps;
  let seconds = 0, missed = 0, gap = 0, started = false;
  frames.forEach((f, i) => {
    const step = steps[i] ?? Math.min(usual, Math.max(0, durationSec - f.t));
    if (!has(f)) { gap += step; return; }
    if (started) { if (gap <= JOIN_SEC + TINY) seconds += gap; else missed += gap; }
    started = true;
    seconds += Math.min(step, HOLD_SEC);
    gap = Math.max(0, step - HOLD_SEC);
  });
  return { seconds, missed }; // time before the first and after the last is in neither
}

/** Pass null when tracking did not run. The answer then has tracked: false. */
export function facts(frames: readonly HandFrame[] | null, durationSec: number, cutAtEnd: boolean): CaptureFacts {
  if (!frames) return { durationSec, signingSec: 0, handsSeen: 0, cutAtEnd, tracked: false };
  const seen = measure(frames, durationSec, f => f.hands.length > 0), span = seen.seconds + seen.missed;
  const handsSeen = span > 0 ? seen.seconds / span : frames.some(f => f.hands.length) ? 1 : 0;
  return { durationSec, signingSec: measure(frames, durationSec, f => f.hands.some(isRaised)).seconds, handsSeen, cutAtEnd, tracked: true };
}
