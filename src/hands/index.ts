import type { Assets, CaptureFacts, Clip, HandFrame, Stopper, Tracker } from '../../contracts/types.ts';

// Starter only. S3 builds these. S2 may call them now: each one is safe or throws.
export async function createTracker(_assets?: Assets): Promise<Tracker> { throw new Error('not built yet'); }
export async function* extract(_clip: Clip, _options?: { assets?: Assets; signal?: AbortSignal }): AsyncGenerator<HandFrame> { throw new Error('not built yet'); }
/** Pass null when tracking did not run. The answer then has tracked: false. */
export function facts(_frames: readonly HandFrame[] | null, durationSec: number, cutAtEnd: boolean): CaptureFacts {
  return { durationSec, signingSec: 0, handsSeen: 0, cutAtEnd, tracked: false };
}
export function createStopper(): Stopper { return { push: () => ({ low: false, secondsLeft: 0, stop: false }) }; }
