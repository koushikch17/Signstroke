import type { Point } from '../../contracts/types.ts';
import type { SkinMask } from '../hands/messages.ts';
import { handSpeed, onFace } from './cutout.ts';

/** Where the face is in a picture that has no mask of its own: while only live points are here, or when a mask failed. */
export interface FaceSeen { t: number; skin: SkinMask; size: number }

/** How many cells of the mask a borrowed face grows: about 2% of the picture each way, for what the head moves meanwhile. */
export const GROW = 5;
/** Weaker than this it is no face, only noise on arms and hands. */
const WEAK = 64;
/** The number of cells that are probably face. */
export const faceSize = ({ face }: SkinMask): number => { let n = 0; for (const v of face) if (v >= 128) n++; return n; };

/** The same mask with a larger face: every cell takes the highest value within `by` cells. */
export function growFace(mask: SkinMask, by = GROW): SkinMask {
  const { width, height, face } = mask, across = new Uint8Array(face.length), grown = new Uint8Array(face.length);
  for (let i = 0; i < face.length; i++) {
    const v = face[i]!, x = i % width;
    if (v >= WEAK) for (let j = i - Math.min(by, x), end = i + Math.min(by, width - 1 - x); j <= end; j++) if (across[j]! < v) across[j] = v;
  }
  for (let i = 0; i < face.length; i++) {
    const v = across[i]!, y = Math.floor(i / width);
    if (v) for (let row = Math.max(0, y - by), end = Math.min(height - 1, y + by); row <= end; row++) { const j = row * width + i % width; if (grown[j]! < v) grown[j] = v; }
  }
  return { ...mask, face: grown };
}
/**
 * The faces to take away at t, out of all masks so far: the one nearest in time, and the one with the most face. A hand in front of the
 * face leaves a hole in a mask, and in the fullest one there was no hand, or the least.
 */
export function pickFaces<T extends FaceSeen>(seen: readonly T[], t: number): T[] {
  let near: T | undefined, full: T | undefined;
  for (const f of seen) { if (!near || Math.abs(f.t - t) < Math.abs(near.t - t)) near = f; if (!full || f.size > full.size) full = f; }
  return near && full ? [...new Set([near, full])] : [];
}
/** Which parts of the hand lie on one of these faces at t, as in onFace. A part comes and goes over 0.1 s. */
export function backOnFace(at: (t: number) => readonly Point[], t: number, faces: readonly SkinMask[]): number[] {
  const shares = [0, 0, 0, 0, 0, 0, 0];
  for (const away of [-0.08, -0.04, 0, 0.04, 0.08]) {
    const points = at(t + away);
    for (const face of faces) onFace(points, face).forEach((share, n) => { shares[n] = Math.max(shares[n]!, share - Math.abs(away) * 10); });
  }
  return shares;
}
/** Whether to keep this mask as a face: one every 0.2 s is enough, as a head moves slowly, or one with clearly more face than all before. */
export const keepFace = (seen: readonly FaceSeen[], next: FaceSeen): boolean =>
  !seen.length || next.t - seen.at(-1)!.t > 0.199 || next.size > 1.05 * Math.max(...seen.map(f => f.size));
/**
 * How surely the points are on the hand at t, 0 to 1. Live points come 6 to 8 times a second: a fast hand is no longer where they say, and
 * after the last one they stand still. A finger there would be a strip of bare face. held: seconds since the last reading.
 */
export function trusted(at: (t: number) => readonly Point[], t: number, aspect: number, held: number): number {
  const speed = Math.max(...[-0.05, 0, 0.05].map(away => handSpeed(at(t + away - 0.034), at(t + away + 0.034), aspect, 0.068)));
  return Math.min(1, Math.max(0, (6 - speed) / 2)) * Math.max(0, 1 - held / 0.05);
}
