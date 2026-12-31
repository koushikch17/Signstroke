import { HAND_ASSETS } from '../../contracts/limits.ts';
import type { Assets, Clip, HandFrame, Tracker } from '../../contracts/types.ts';
import type { TrackedFrame, WorkerJob, WorkerNews } from './messages.ts';

export { facts } from './facts.ts';
export { createStopper } from './stopper.ts';
export type { SkinMask, TrackedFrame } from './messages.ts';

const STUCK_MS = 20_000, LOADING_MS = 60_000; // the first GPU use on a PC compiles for 14 s, and longer when it is busy
const SKIN_MODEL = 'selfie_multiclass_256x256.tflite'; // next to the hand model
/** location.href, not origin: an app:// origin can be the text "null". */
const absolute = (a: Assets): Assets => {
  const url = (path: string): string => new URL(path, location.href).href;
  return { mediapipe: url(a.mediapipe).replace(/\/$/, ''), model: url(a.model), worker: url(a.worker) };
};

/**
 * Live tracking on the page. Rejects when it cannot run (no WebGL, a missing file): then pass null to facts.
 * detect may throw if tracking breaks later. One tracker can serve many recordings: tMs may start again at 0.
 */
export async function createTracker(assets: Assets = HAND_ASSETS): Promise<Tracker> {
  const { mediapipe, model } = absolute(assets);
  const { openLandmarker, toHands } = await import('./landmarker.ts');
  const landmarker = await openLandmarker(mediapipe, model);
  let clock = 0, last = 0, open = true;
  return {
    detect(video, tMs) {
      const frame: HandFrame = { t: tMs / 1000, hands: [] };
      if (!open || !video.videoWidth || video.readyState < 2) return frame; // no picture yet
      // MediaPipe throws on an equal or falling time, so it gets its own clock that always rises.
      const step = tMs - last;
      clock += step >= 1 ? step : 1;
      last = tMs;
      frame.hands = toHands(landmarker.detectForVideo(video, clock));
      return frame;
    },
    close() { if (open) { open = false; landmarker.close(); } },
  };
}

/**
 * Hands from a finished clip, 15 frames a second, in order of t. Frames without a hand come too. after: only the frames later than this time.
 * A frame with a hand also has its body-skin and face-skin masks, unless this PC cannot make them (no real GPU, no model, far too slow).
 * An abort, before or during, ends the loop quietly and never throws: check signal.aborted before trusting the result.
 * Any failure throws. clip.bytes stays usable. The worker is always stopped.
 */
export async function* extract(clip: Clip, options: { assets?: Assets; signal?: AbortSignal; after?: number } = {}): AsyncGenerator<TrackedFrame> {
  const { signal } = options;
  if (signal?.aborted) return;
  const { mediapipe, model, worker: script } = absolute(options.assets ?? HAND_ASSETS);
  const news: WorkerNews[] = [];
  let wake = (): void => {}, timer: ReturnType<typeof setTimeout> | undefined;
  const add = (n: WorkerNews): void => { news.push(n); wake(); };
  const wait = (ms = STUCK_MS): void => {
    clearTimeout(timer);
    timer = setTimeout(() => add({ type: 'error', message: 'no progress' }), ms);
  };
  const onAbort = (): void => { worker.terminate(); wake(); };
  const worker = new Worker(script); // classic: MediaPipe does not start in a module worker
  try {
    signal?.addEventListener('abort', onAbort);
    worker.onmessage = (e: MessageEvent<WorkerNews>) => { wait(e.data.type === 'loading' ? LOADING_MS : STUCK_MS); add(e.data); };
    worker.onerror = e => { e.preventDefault(); add({ type: 'error', message: e.message || 'worker did not start' }); };
    wait();
    const bytes = clip.bytes.slice(); // the copy is handed over, the caller keeps the original
    worker.postMessage({ bytes, mediapipe, model, skinModel: new URL(SKIN_MODEL, model).href, ...(options.after !== undefined && { after: options.after }) } satisfies WorkerJob, [bytes.buffer]);
    while (!signal?.aborted) {
      const next = news.shift();
      if (!next) await new Promise<void>(resolve => { wake = resolve; });
      else if (next.type === 'frame') yield next.frame;
      else if (next.type === 'done') return;
      else if (next.type === 'error') throw new Error(`hands: ${next.message}`);
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    worker.terminate();
  }
}
