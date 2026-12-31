import type { HandFrame, SkinMask } from '../../contracts/types.ts';

export type { SkinMask };
/** A frame read from the clip. skin is missing when there is no hand in it, or the mask was not possible. */
export type TrackedFrame = HandFrame;

/** after: only the frames later than this. */
export interface WorkerJob { bytes: Uint8Array<ArrayBuffer>; mediapipe: string; model: string; skinModel: string; after?: number }
/** loading: the clip is open and a model is next. */
export type WorkerNews = { type: 'loading' } | { type: 'frame'; frame: TrackedFrame } | { type: 'done' } | { type: 'error'; message: string };
