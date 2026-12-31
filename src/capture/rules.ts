// Pure decisions for the camera. No DOM here, so node --test can load it.
import { LIMITS } from '../../contracts/limits.ts';
import type { CaptureError, HandFrame, StopReason } from '../../contracts/types.ts';

/** From section 6D. The three picture limits are guesses, not measured on many webcams. */
export const PICTURE = { width: 64, height: 48, minBrightness: 25, minDeviation: 8, waitMs: 2500, everyMs: 66 } as const;
export const KEY_FRAME_MS = 1000, CHUNK_MS = 1000;
const FRAMING_SEC = 1, EDGE = 0.01, GAP_SEC = 1;

export interface Picture { brightness: number; deviation: number; changed: number }

/** data is RGBA. before is the luma of the last frame, or null for the first one. */
export function measure(data: Uint8ClampedArray, before: Uint8Array | null): Picture & { luma: Uint8Array } {
  const n = data.length >> 2, luma = new Uint8Array(n);
  let sum = 0, squares = 0, changed = 0;
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const y = Math.round(0.299 * (data[p] ?? 0) + 0.587 * (data[p + 1] ?? 0) + 0.114 * (data[p + 2] ?? 0));
    luma[i] = y; sum += y; squares += y * y;
    if (before && before[i] !== y) changed++;
  }
  const brightness = n ? sum / n : 0;
  return { brightness, deviation: n ? Math.sqrt(Math.max(0, squares / n - brightness * brightness)) : 0, changed, luma };
}
export const judgePicture = (p: Picture): boolean =>
  p.brightness >= PICTURE.minBrightness && p.deviation >= PICTURE.minDeviation && p.changed > 0;

/** What getUserMedia threw. A name nobody planned for means we have no usable camera. */
export function errorCode(error: unknown): CaptureError {
  switch (error instanceof Error ? error.name : '') {
    case 'NotAllowedError': case 'SecurityError': return 'camera_blocked';
    case 'NotReadableError': case 'AbortError': return 'camera_in_use';
    default: return 'no_camera';
  }
}

export const cutReason = (bytes: number, seconds: number): 'size' | 'time' | null =>
  bytes >= LIMITS.recordStopBytes ? 'size' : seconds >= LIMITS.maxSec ? 'time' : null;
/** A key pressed this close to the limit: he was running out of time, and the page may have been too busy to stop first. */
const LAST_SEC = 0.5;
/** Did time or size end the message? Then part of it may be missing and the review must open. The key can win the race against our own timer, so the length and size count too, not only who was first. */
export const cutBy = (reason: StopReason, seconds: number, bytes: number): boolean =>
  reason === 'time' || reason === 'size' || bytes >= LIMITS.recordStopBytes || (reason === 'key' && seconds >= LIMITS.maxSec - LAST_SEC);
export const tooShort = (seconds: number): boolean => seconds < LIMITS.minSec;

/** Returns how many ms to wait. 0 means go now, and that counts as a start. */
export function createLimiter(perSecond: number): (nowMs: number) => number {
  const gap = 1000 / perSecond;
  let last = -Infinity, resting = false;
  return now => {
    const wait = gap - (now - last);
    if (wait > 0) { resting = false; return wait; }
    if (last !== -Infinity && !resting && wait < -gap / 2) { resting = true; return 20; } // detect was slow: let the page breathe
    last = now; resting = false; return 0;
  };
}

/** True while hands have touched the edge of the picture for a full second. */
export function createFraming(): (frame: HandFrame) => boolean {
  let since: number | null = null;
  return ({ t, hands }) => {
    const out = (v: number): boolean => v <= EDGE || v >= 1 - EDGE;
    if (!hands.some(h => h.points.some(([x, y]) => out(x) || out(y)))) { since = null; return false; }
    since ??= t;
    return t - since >= FRAMING_SEC;
  };
}

/**
 * Frames we can stand behind, else null. "Tracked, no hand seen" drops the clip without an upload,
 * so it may only be said when the tracker watched everything after fromSec, when the user was told to sign. If hands were seen, a late start is fine.
 */
export function honestFrames(frames: readonly HandFrame[], durationSec: number, fromSec = 0): HandFrame[] | null {
  if (frames.some(f => f.hands.length > 0)) return [...frames];
  if (!frames.length) return null;
  let last = fromSec;
  for (const { t } of frames) { if (t - last > GAP_SEC) return null; last = t; }
  return durationSec - last > GAP_SEC ? null : [...frames];
}

export interface Spare<T> {
  /** Makes one unless there is one. Never rejects. */
  prepare(): Promise<void>;
  /** Never starts making one: rejects when nothing was prepared, or when making it failed. */
  take(): Promise<T>;
  /** A used one, kept for a start that follows at once. */
  back(used: T): void;
  /** At rest: closes a used one and makes a new one. */
  renew(): Promise<void>;
}
/** Something slow to make, made ahead of time. */
export function createSpare<T>(make: () => Promise<T>, close: (t: T) => void): Spare<T> {
  let next: Promise<T> | null = null, used: { it: T } | null = null;
  const prepare = (): Promise<void> => {
    if (!next) { const mine = next = make(); mine.catch(() => { if (next === mine) next = null; }); }
    return next.then(() => {}, () => {});
  };
  return {
    prepare,
    take() { const mine = next ?? Promise.reject(new Error('nothing prepared')); next = null; used = null; return mine; },
    back(it) { if (next) close(it); else { next = Promise.resolve(it); used = { it }; } },
    renew() { if (used) { const { it } = used; next = null; used = null; close(it); } return prepare(); },
  };
}
