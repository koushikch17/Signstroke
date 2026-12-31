// A classic worker (IIFE): MP4 bytes in, hand points and skin masks out. Logs nothing and keeps nothing.
import { BufferSource, EncodedPacketSink, Input, MP4, VideoSampleSink, type InputVideoTrack } from 'mediabunny';
import type { Hand } from '../../contracts/types.ts';
import { createPace, gpuCanvas } from './gpu.ts';
import { openLandmarker, toHands } from './landmarker.ts';
import { addMissed } from './missed.ts';
import type { SkinMask, WorkerJob, WorkerNews } from './messages.ts';
import { openSkin } from './skin.ts';

const FPS = 15, MAX_SIDE = 640;
const scope = self as unknown as { postMessage(m: WorkerNews, move?: Transferable[]): void; onmessage: ((e: MessageEvent<WorkerJob>) => void) | null };

function* times(from: number, to: number): Generator<number> { for (let i = 0; from + i / FPS < to; i++) yield from + i / FPS; }

/** Start of the next part that can be decoded by itself, or null. */
async function nextKey(track: InputVideoTrack, after: number): Promise<number | null> {
  const packets = new EncodedPacketSink(track), here = await packets.getPacket(after);
  return (here && await packets.getNextKeyPacket(here))?.timestamp ?? null;
}

/** The last frame is over 1 s before the end: the clip is cut off or broken from there on. Frames missed before it are fine. */
export const endsEarly = (last: number, end: number): boolean => !(end - last <= 1);

type Finder = (pen: OffscreenCanvasRenderingContext2D, clock: number) => Promise<Hand[]>;
/** Hand points on the GPU, about twice as fast here. The CPU takes over when there is no real GPU or it fails, also halfway. */
async function openFinder(mediapipe: string, model: string, width: number, height: number): Promise<Finder> {
  const gpu = gpuCanvas(width, height), onCpu = () => openLandmarker(mediapipe, model);
  const loading = (): void => scope.postMessage({ type: 'loading' }); // opening a model halfway may take long: the page waits longer then
  let fast = gpu && await openLandmarker(mediapipe, model, gpu.canvas).catch(() => null), slow = fast ? null : await onCpu();
  // Tracking can drop a hand that is still there. One fresh look when a hand has just gone, on the GPU only.
  let before: Hand[] = [], fresh: Awaited<ReturnType<typeof openLandmarker>> | null | undefined;
  const lookAgain = async (pen: OffscreenCanvasRenderingContext2D, found: Hand[]): Promise<Hand[]> => {
    if (found.length >= before.length || fresh === null) return found;
    try {
      const own = fresh ? null : gpuCanvas(width, height);
      if (own) { loading(); fresh = await openLandmarker(mediapipe, model, own.canvas, 'IMAGE'); }
      return fresh ? addMissed(found, toHands(fresh.detect(pen.canvas))) : found;
    } catch { fresh = null; return found; }
  };
  return async (pen, clock) => {
    if (fast) {
      try {
        const found = toHands(fast.detectForVideo(pen.canvas, clock));
        if (!gpu?.gl.isContextLost()) return before = await lookAgain(pen, found);
      } catch { /* the CPU does this frame again */ }
      fast = null;
    }
    if (!slow) { loading(); slow = await onCpu(); }
    return toHands(slow.detectForVideo(pen.getImageData(0, 0, width, height), clock));
  };
}

async function run({ bytes, mediapipe, model, skinModel, after = -Infinity }: WorkerJob): Promise<void> {
  using input = new Input({ source: new BufferSource(bytes), formats: [MP4] });
  const track = await input.getPrimaryVideoTrack(); // before the model, so a broken clip fails at once
  if (!track || !await track.canDecode()) throw new Error('no video that can be decoded');
  // t stays on the file's own clock, the one the translation's segment times use. Our clips start at 0.
  const first = Math.max(0, await track.getFirstTimestamp(), after + 1 / FPS), end = await track.computeDuration();
  const w = await track.getDisplayWidth(), h = await track.getDisplayHeight(), shrink = Math.min(1, MAX_SIDE / Math.max(w, h));
  const width = Math.max(1, Math.round(w * shrink)), height = Math.max(1, Math.round(h * shrink));
  const pen = new OffscreenCanvas(width, height).getContext('2d');
  if (!pen) throw new Error('no canvas');
  scope.postMessage({ type: 'loading' });
  const find = await openFinder(mediapipe, model, width, height);
  scope.postMessage({ type: 'loading' });
  let skin = await openSkin(mediapipe, skinModel).catch(() => null); // without it the points still go out
  const pace = createPace((end - first) * 1000);
  const readSkin = (clock: number): SkinMask | undefined => {
    const began = performance.now();
    let mask: SkinMask | undefined;
    try { mask = skin?.read(pen.canvas, clock); } catch { /* this frame goes without */ }
    if (skin && !pace(performance.now() - began, !!mask)) skin = null;
    return mask;
  };
  const sink = new VideoSampleSink(track);
  let last = after, clock = 0, from: number | null = first, failure: unknown;
  while (from !== null) {
    let at: number = from;
    from = null;
    const samples = sink.samplesAtTimestamps(times(at, end));
    for (;;) {
      let next;
      // A frame that cannot be decoded ends this run. Go on from the next key frame.
      try { next = await samples.next(); } catch (e) { failure = e; from = await nextKey(track, at).catch(() => null); break; }
      if (next.done) break;
      const sample = next.value;
      at += 1 / FPS;
      if (!sample) continue;
      const t = sample.timestamp;
      try {
        if (t <= last) continue; // the same frame again
        sample.draw(pen, 0, 0, width, height);
      } finally { sample.close(); }
      last = t;
      clock = Math.max(clock + 1, Math.round(t * 1000)); // MediaPipe needs a rising time
      const hands = await find(pen, clock), mask = hands.length ? readSkin(clock) : undefined;
      scope.postMessage({ type: 'frame', frame: { t, hands, ...(mask && { skin: mask }) } }, mask ? [mask.data.buffer, mask.face.buffer] : []);
    }
  }
  if (endsEarly(last, end)) throw failure ?? new Error('no frames near the end of the clip');
}

scope.onmessage = e => {
  run(e.data).then(
    () => scope.postMessage({ type: 'done' }),
    (err: unknown) => scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : 'failed' }),
  );
};
