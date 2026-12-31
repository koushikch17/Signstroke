import type { Capture, CaptureError, HandFrame, Source, StopReason } from '../../contracts/types.ts';
import { startCamera } from './camera.ts';
import type { FrameHint } from './hands.ts';
import { startSample } from './sample.ts';

export interface CaptureOptions {
  source: Source;
  onLive(): void;
  /** The camera's own stream, to show to the signer. It ends with the recording. Not for a sample. */
  onStream?(stream: MediaStream): void;
  onFrame(frame: HandFrame, hint: FrameHint): void;
  /** Recording has already ended by itself. */
  onAutoStop(reason: StopReason): void;
  /** Cancels at any time, also while the camera is still opening. */
  signal: AbortSignal;
  /** The camera went away after onLive. Nothing is kept. */
  onFail(code: CaptureError): void;
  /** LIMITS.warnSec has passed. */
  onNearLimit(): void;
}
export interface RunningCapture extends Capture {
  /** Ask after stop() has resolved. Null means tracking did not run, or not well enough to be trusted: facts(null, ...). */
  frames(): HandFrame[] | null;
}
/** Rejects with a CaptureError code as the message, or with 'cancelled' if the signal was used. */
export const startCapture = (options: CaptureOptions): Promise<RunningCapture> =>
  options.source.kind === 'camera' ? startCamera(options) : startSample(options, options.source.sample);
