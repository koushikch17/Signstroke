import { LIMITS } from '../../contracts/limits.ts';
import type { HandFrame, Tracker } from '../../contracts/types.ts';
import { createStopper, createTracker } from '../hands/index.ts';
import { createFraming, createLimiter, createSpare, honestFrames } from './rules.ts';

/** What the pill may show beside the outlines. secondsLeft is null unless we are about to stop by ourselves. */
export interface FrameHint { secondsLeft: number | null; framing: boolean }
export interface Watcher {
  /** Ends tracking. fromSec: when the user was told to sign. Null when tracking failed or cannot be trusted. */
  close(durationSec: number, fromSec: number): HandFrame[] | null;
}
interface WatchOptions {
  video: HTMLVideoElement;
  /** Seconds from the first recorded frame. */
  clock(): number;
  onFrame(frame: HandFrame, hint: FrameHint): void;
  onHandsLow(): void;
}

/**
 * Loading the tracker holds the page for 0.3 s, and over 1 s on a busy PC. The recorder keeps only about 10 waiting
 * pictures and drops the rest, so loading during a recording cut a hole of up to 0.7 s into it. So the tracker is
 * loaded before: when the page is idle, and again some time after each recording. A recording never starts a load.
 */
const shut = (t: Tracker): void => { try { t.close(); } catch { /* it is gone either way */ } };
const spare = createSpare(() => createTracker(), shut);
const PATIENCE_MS = 2000;
/** Settles when the next tracker is ready, or failed, or took too long (then false). Never rejects. */
export const prepareHands = (): Promise<boolean> => Promise.race([spare.prepare().then(() => true), new Promise<boolean>(r => setTimeout(r, PATIENCE_MS, false))]);

/**
 * A tracker's first look at a camera picture holds the page: 0.2 s on a PC, 1 s on a Mac without a graphics chip. During a recording
 * that cut a hole of up to 0.5 s into it, for the reason above. So it looks once before the recorder starts. Only after prepareHands said true. Never rejects.
 */
export async function warmHands(video: HTMLVideoElement): Promise<void> {
  let made: Tracker | null = null;
  try { made = await spare.take(); made.detect(video, 0); spare.back(made); } catch { if (made) shut(made); } // then the recording goes on without a tracker
}

/** Call when nothing has been recorded for a moment. Closes the tracker that was used and loads a new one. Holds the page. Never rejects. */
export const renewHands = (): Promise<void> => spare.renew();

/** Optional by design: if anything in here throws, tracking is dropped and the recording goes on. */
export function watchHands({ video, clock, onFrame, onHandsLow }: WatchOptions): Watcher {
  const frames: HandFrame[] = [], wait = createLimiter(LIMITS.trackFps), framing = createFraming();
  let last = -1, tracker: Tracker | null = null, failed = false, over = false, timer: ReturnType<typeof setTimeout> | undefined;
  const drop = (): void => { failed = true; clearTimeout(timer); if (tracker) shut(tracker); tracker = null; };

  void (async () => {
    const made = await spare.take();
    if (over) { spare.back(made); return; }
    tracker = made;
    const stopper = createStopper();
    const tick = (): void => {
      if (over || !tracker) return;
      const pause = wait(performance.now());
      if (pause > 0) { timer = setTimeout(tick, pause); return; }
      try {
        const t = Math.max(0, clock());
        if (video.readyState >= 2 && t > last) { // MediaPipe wants a new, later time for every picture
          last = t;
          const frame: HandFrame = { ...tracker.detect(video, t * 1000), t };
          frames.push(frame);
          const { low, secondsLeft, stop } = stopper.push(frame);
          onFrame(frame, { secondsLeft: low ? Math.max(1, Math.ceil(secondsLeft)) : null, framing: framing(frame) });
          if (stop) onHandsLow();
        }
      } catch { drop(); return; }
      timer = setTimeout(tick, 0);
    };
    tick();
  })().catch(drop);

  return { close: (durationSec, fromSec) => { over = true; clearTimeout(timer); if (tracker) spare.back(tracker); tracker = null; return failed ? null : honestFrames(frames, durationSec, fromSec); } };
}
