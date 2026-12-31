import { LIMITS } from '../../../contracts/limits.ts';
import type { Clip, HandFrame } from '../../../contracts/types.ts';
import { extract } from '../../hands/index.ts';

const PIECE = 8; // frames, about 1 s of work
let reading: AbortController | undefined;
/** Ends the reading and lets go of the clip. give is not called after this. */
export function stopReading(): void { reading?.abort(); reading = undefined; }

/**
 * Reads the hands from the clip while the answer is awaited, so that a review can show them at once. It also makes the graphics chip
 * ready, which takes seconds the first time. give gets the frames in pieces, from the start of the clip: the answer may come before the
 * end. last: that was all of it. The work is in a worker, after the camera is off.
 */
export function readAhead(clip: Clip, give: (frames: HandFrame[], last: boolean) => void): void {
  stopReading();
  const mine = reading = new AbortController();
  let piece: HandFrame[] = [], count = 0, masks = 0;
  const hand = (last: boolean): void => { if (mine.signal.aborted) return; give(piece, last); piece = []; };
  void (async () => {
    for await (const frame of extract(clip, { signal: mine.signal })) {
      if (++count > LIMITS.readAheadFrames) { stopReading(); return; }
      piece.push(frame);
      if (piece.length >= PIECE || (frame.skin && masks++ === 0)) hand(false); // the first mask tells where the face is: at once
    }
    if (count) hand(true);
  })().catch(() => { /* the review reads the rest itself */ }).finally(() => { piece = []; if (reading === mine) reading = undefined; });
}
