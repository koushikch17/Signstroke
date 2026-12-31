import type { Capture, HandFrame, Source, StopReason } from '../../contracts/types.ts';

export interface CaptureOptions {
  source: Source;
  onLive(): void;
  onFrame(frame: HandFrame): void;
  /** Recording has already ended by itself. */
  onAutoStop(reason: StopReason): void;
}
/** Starter only. S2 builds it. Rejects with a CaptureError code as the message. */
export async function startCapture(_options: CaptureOptions): Promise<Capture> { throw new Error('not built yet'); }
