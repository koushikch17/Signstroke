import { LIMITS } from '../../contracts/limits.ts';
import type { Stopper } from '../../contracts/types.ts';
import { isRaised } from './facts.ts';

const ARM_SEC = 1;    // raised hands needed before a low hand can mean "finished"
const LOST_SEC = 0.4; // no hand for longer than this is lost tracking
const TINY = 1e-6;

/**
 * Ends a recording when the hands rest. Make a new one for each recording. Uses frame.t only.
 * secondsLeft counts 2, 1 while low, and is 0 when not low or when it is time to stop.
 */
export function createStopper(): Stopper {
  let raisedSec = 0, wasRaised = false, last = -Infinity, lastHand = -Infinity, lowSince: number | null = null;
  return {
    push({ t, hands }) {
      const step = t - last;
      if (wasRaised && step > 0 && step <= LOST_SEC + TINY) raisedSec += step;
      last = t;
      wasRaised = hands.some(isRaised);
      if (wasRaised || t - lastHand > LOST_SEC + TINY) lowSince = null;
      if (hands.length) {
        lastHand = t;
        if (!wasRaised && raisedSec >= ARM_SEC - TINY) lowSince ??= t;
      }
      if (lowSince === null) return { low: false, secondsLeft: 0, stop: false };
      const left = LIMITS.handsLowSec - (t - lowSince);
      // Only a frame that shows the low hand may stop. A miss just before the end waits for the next frame.
      if (left <= TINY && hands.length) return { low: true, secondsLeft: 0, stop: true };
      return { low: true, secondsLeft: Math.max(1, Math.ceil(left - TINY)), stop: false };
    },
  };
}
