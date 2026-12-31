import { createClock } from './clock.ts';

/** What the review's buttons work on: the clip's picture (stage.ts), or without one only the times of the phrases (below). */
export interface Player {
  readonly playing: boolean; readonly ended: boolean;
  /** Seconds. 0: nothing was played yet, also when a still picture from later in the clip shows. */
  readonly time: number;
  /** After the end it starts again. */
  play(): void; pause(): void; seek(t: number): void; setRate(rate: number): void;
}
/** After a longer time without a frame, playback goes on one STEP_MS after the last one. */
const STALL_MS = 100, STEP_MS = 50;

/** onTime runs on every screen frame while it plays. onStop: the end was reached. */
export function createTextPlayer(onTime: (t: number) => void, onStop: () => void): Player & { setLength(seconds: number): void } {
  const clock = createClock(0);
  let frame = 0, shownAt = 0, shown = 0;
  function tick(now: number): void {
    // The page stood still, for example while the window was opening: go on from the last moment and skip nothing.
    if (now - shownAt > STALL_MS) clock.seek(shown, now - STEP_MS);
    shown = clock.time(now); shownAt = now;
    onTime(shown);
    if (clock.playing) frame = requestAnimationFrame(tick); else onStop();
  }
  return {
    get playing() { return clock.playing; },
    get ended() { return clock.ended; },
    get time() { return clock.time(performance.now()); },
    play() { cancelAnimationFrame(frame); shownAt = performance.now(); clock.play(shownAt); shown = clock.time(shownAt); if (clock.playing) tick(shownAt); },
    pause() { cancelAnimationFrame(frame); clock.pause(performance.now()); },
    seek(t) { shownAt = performance.now(); clock.seek(t, shownAt); shown = clock.time(shownAt); },
    setRate(rate) { clock.setRate(rate, performance.now()); },
    setLength(seconds) { clock.setLength(seconds); },
  };
}
