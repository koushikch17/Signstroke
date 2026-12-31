import { LIMITS } from '../../contracts/limits.ts';
import { KEY_FRAME_MS } from './rules.ts';

/** TypeScript does not know the key-frame option yet. */
type RecorderOptions = MediaRecorderOptions & { videoKeyFrameIntervalDuration: number };

/**
 * src/main must set the switch disable-accelerated-video-encode. Measured: with Windows' hardware encoder the first
 * recording of a process starts 3 to 6 s late and loses the pictures in between. In software it is 0.2 s and none.
 */
export const newRecorder = (stream: MediaStream): MediaRecorder => new MediaRecorder(stream, {
  mimeType: 'video/mp4;codecs=avc1.42E01F', videoBitsPerSecond: LIMITS.bitsPerSecond, videoKeyFrameIntervalDuration: KEY_FRAME_MS,
} as RecorderOptions);
