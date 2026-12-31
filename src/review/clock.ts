/** Playback time in seconds. Plays once and stops at the end. Pass the current time in milliseconds to every call. */
export interface Clock {
  readonly playing: boolean; readonly ended: boolean;
  time(now: number): number; play(now: number): void; pause(now: number): void;
  seek(t: number, now: number): void; setRate(rate: number, now: number): void; setLength(seconds: number): void;
}
export function createClock(length: number): Clock {
  let at = 0, since = 0, rate = 1, playing = false;
  const time = (now: number): number => {
    if (playing) { at = Math.min(length, at + Math.max(0, now - since) / 1000 * rate); since = now; if (at >= length) playing = false; }
    return at;
  };
  return {
    get playing() { return playing; },
    get ended() { return !playing && at >= length; },
    time,
    play(now) { time(now); if (at >= length) at = 0; since = now; playing = length > 0; },
    pause(now) { time(now); playing = false; },
    seek(t, now) { at = Math.min(length, Math.max(0, t)); since = now; },
    setRate(r, now) { time(now); rate = r; },
    setLength(s) { length = s; },
  };
}
