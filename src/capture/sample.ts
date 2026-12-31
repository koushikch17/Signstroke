import { LIMITS } from '../../contracts/limits.ts';
import type { Clip, HandFrame, Sample, SampleId, StopReason } from '../../contracts/types.ts';
import { prepareHands, watchHands, type Watcher } from './hands.ts';
import type { CaptureOptions, RunningCapture } from './index.ts';

const FOLDER = '/samples/';
const isSample = (v: unknown): v is Sample => {
  const s = v as Partial<Sample> | null;
  return typeof s === 'object' && s !== null && typeof s.id === 'string' && typeof s.file === 'string'
    && typeof s.cutAtEnd === 'boolean' && typeof s.durationSec === 'number' && s.durationSec > 0;
};
async function get(path: string, signal: AbortSignal): Promise<Response> {
  const r = await fetch(new URL(path, location.origin + FOLDER), { signal });
  if (!r.ok) throw new Error('bad_clip');
  return r;
}

/** Plays a made-up signer without touching the camera, then hands over the very same file. */
export async function startSample(options: CaptureOptions, id: SampleId): Promise<RunningCapture> {
  const { signal, source } = options, video = document.createElement('video'); // never added to the page
  let url = '', dead = false, live = false, over = false, hands: Watcher | null = null, kept: HandFrame[] | null = null;
  const halt = (): void => {
    if (over) return;
    over = true; signal.removeEventListener('abort', kill);
    const at = video.currentTime;
    video.pause(); video.removeAttribute('src'); video.load();
    if (url) URL.revokeObjectURL(url);
    kept = hands?.close(at, 0) ?? null;
  };
  const kill = (): void => { dead = true; halt(); kept = null; };
  signal.addEventListener('abort', kill, { once: true });
  try {
    const list: unknown = await (await get('manifest.json', signal)).json();
    const sample = (Array.isArray(list) ? list : []).find((s): s is Sample => isSample(s) && s.id === id);
    if (!sample) throw new Error('bad_clip');
    const bytes = new Uint8Array(await (await get(sample.file, signal)).arrayBuffer());
    if (!bytes.length || bytes.length > LIMITS.maxUploadBytes) throw new Error('bad_clip');
    if (dead) throw new Error('cancelled');

    // The end of the file is an ordinary end, unless the manifest says the message was cut off.
    const reason: StopReason = sample.cutAtEnd ? 'time' : 'hands_low';
    const auto = (): void => { if (!over) { halt(); options.onAutoStop(reason); } };
    url = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }));
    video.muted = true; video.playsInline = true; video.src = url;
    video.addEventListener('ended', auto);
    video.addEventListener('error', () => { if (live && !over) { kill(); options.onFail('bad_clip'); } });
    await prepareHands();
    if (dead) throw new Error('cancelled');
    await video.play();
    const clip: Clip = {
      bytes, mime: 'video/mp4', durationSec: sample.durationSec, width: video.videoWidth, height: video.videoHeight, cutAtEnd: sample.cutAtEnd, source,
    };
    live = true; options.onLive();
    // Hands dropping does not end a sample: its own last frame does.
    hands = watchHands({ video, clock: () => video.currentTime, onFrame: (f, h) => options.onFrame(f, { ...h, secondsLeft: null, framing: false }), onHandsLow: () => {} });
    return {
      stop: () => { halt(); return dead ? Promise.reject(new Error('cancelled')) : Promise.resolve(clip); },
      cancel: kill,
      frames: () => kept,
    };
  } catch {
    const cancelled = dead; kill();
    throw new Error(cancelled || signal.aborted ? 'cancelled' : 'bad_clip');
  }
}
