import type { Assets, Trigger } from './types.ts';
// Every shared number. The two bars are guesses, not measured.
const DEFAULT_TRIGGER: Trigger = 'win'; // S1 changes this to 'space' if the key proof fails
export const LIMITS = {
  defaultTrigger: DEFAULT_TRIGGER,
  minSec: 0.5, maxSec: 25, warnSec: 20, recordStopBytes: 3_600_000, maxUploadBytes: 4_200_000,
  width: 640, height: 480, bitsPerSecond: 1_000_000,
  handsLowSec: 2, trackFps: 8,
  readAheadFrames: 200, // at most, while the answer is awaited: 128 KB of masks a frame
  slowNoticeMs: 8_000, giveUpMs: 90_000, keepLastClipMs: 600_000,
  lowBar: 0.5, carefulBar: 0.7,
  fakePort: 8787,
  pillSize: { width: 520, height: 150 }, welcomeSize: { width: 760, height: 640 },
} as const;
export const HAND_ASSETS: Assets = { mediapipe: '/mediapipe', model: '/assets/hand_landmarker.task', worker: '/hands-worker.js' };
