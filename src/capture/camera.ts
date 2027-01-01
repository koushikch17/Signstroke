import { LIMITS } from '../../contracts/limits.ts';
import type { CaptureError, Clip, HandFrame, StopReason } from '../../contracts/types.ts';
import { prepareHands, warmHands, watchHands, type Watcher } from './hands.ts';
import type { CaptureOptions, RunningCapture } from './index.ts';
import { newRecorder } from './recorder.ts';
import { remux } from './remux.ts';
import { CHUNK_MS, PICTURE, cutBy, cutReason, errorCode, judgePicture, measure, tooShort } from './rules.ts';

/** Long enough for the waiting pictures, too short to notice. */
const FLUSH_MS = 40;
const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));
const fail = (code: CaptureError | 'cancelled'): Error => new Error(code);

export async function startCamera(options: CaptureOptions): Promise<RunningCapture> {
  const { signal } = options;
  const alive = (): void => { if (signal.aborted) throw fail('cancelled'); };
  alive();
  let stream: MediaStream;
  const opening = navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { width: { ideal: LIMITS.width }, height: { ideal: LIMITS.height }, frameRate: { ideal: 30 } },
  });
  const handsReady = prepareHands(); // nearly always ready since long; if not, it loads while the camera opens
  try { stream = await opening; } catch (e) { alive(); throw fail(errorCode(e)); }

  const video = document.createElement('video'); // for the picture check and the hands. The page shows the stream in an element of its own
  const track = stream.getVideoTracks()[0];
  const release = (): void => {
    for (const t of stream.getTracks()) t.stop();
    video.pause(); video.srcObject = null;
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    alive(); // cancelled while the camera was opening
    if (!track) throw fail('no_camera');
    video.muted = true; video.playsInline = true; video.srcObject = stream;
    video.play().catch(() => { /* the picture check notices */ });
    await waitForPicture(video, track, alive);
    options.onStream?.(stream);
    const ready = await handsReady; // before the first recorded picture, see hands.ts
    alive();
    if (ready) await warmHands(video);
    alive();
    if (track.readyState === 'ended') throw fail('no_camera');
    return await record(options, stream, track, video, release);
  } catch (e) {
    release();
    signal.removeEventListener('abort', release);
    alive();
    throw e;
  }
}

async function waitForPicture(video: HTMLVideoElement, track: MediaStreamTrack, alive: () => void): Promise<void> {
  const canvas = document.createElement('canvas');
  canvas.width = PICTURE.width; canvas.height = PICTURE.height;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  if (!pen) throw fail('camera_dark');
  const end = performance.now() + PICTURE.waitMs;
  let before: Uint8Array | null = null, last = 'none';
  for (;;) {
    alive();
    if (track.readyState === 'ended') throw fail('no_camera');
    let good = false;
    if (video.readyState >= 2) {
      pen.drawImage(video, 0, 0, PICTURE.width, PICTURE.height);
      const p = measure(pen.getImageData(0, 0, PICTURE.width, PICTURE.height).data, before);
      before = p.luma; good = judgePicture(p);
      last = `brightness ${p.brightness.toFixed(1)}, deviation ${p.deviation.toFixed(1)}, changed ${p.changed}`;
    }
    if (good || performance.now() >= end) {
      console.log(`camera picture: ${last}`); // three numbers, never a frame
      if (good) return;
      throw fail('camera_dark');
    }
    await sleep(PICTURE.everyMs);
  }
}

function record(options: CaptureOptions, stream: MediaStream, track: MediaStreamTrack, video: HTMLVideoElement, release: () => void): Promise<RunningCapture> {
  const { signal, source } = options;
  const recorder = newRecorder(stream);
  // Zero is the call to start(). Measured: the first recorded frame comes within 50 ms of it, but the 'start' event
  // is 0.1 s late with the software encoder and 0.4 s to over 4 s with the hardware one. Counting from the event would move the hands against the video and let a clip pass maxSec.
  let zero = 0, live = 0; // live: seconds from zero until the user was told to sign
  let chunks: Blob[] = [], size = 0, dead = false, ended: StopReason | null = null, seconds = 0;
  let hands: Watcher | null = null, kept: HandFrame[] | null = null, clip: Promise<Clip> | null = null;
  const timers: ReturnType<typeof setTimeout>[] = [];
  const clock = (): number => (performance.now() - zero) / 1000;
  const flushed = new Promise<void>(done => { recorder.addEventListener('stop', () => done(), { once: true }); });

  /** Ends the recording once. The first reason wins. */
  const halt = (reason: StopReason): void => {
    if (ended || dead) return;
    ended = reason; seconds = clock();
    timers.forEach(clearTimeout);
    kept = hands?.close(seconds, live) ?? null;
    // Pictures taken while the page was held, by a slow look at the hands for instance, still wait for the page.
    // stop() would throw them away: the end of the clip was missing for as long as the page was held. So they go first.
    setTimeout(() => {
      if (dead) return;
      if (recorder.state !== 'inactive') recorder.stop(); // before the tracks, so the last chunk is not lost
      release();
    }, FLUSH_MS);
  };
  const auto = (reason: StopReason): void => {
    if (ended || dead) return;
    halt(reason); options.onAutoStop(reason);
  };
  const kill = (): void => {
    if (dead) return;
    dead = true; chunks = []; kept = null;
    timers.forEach(clearTimeout); hands?.close(0, 0);
    if (recorder.state !== 'inactive') recorder.stop();
    release();
  };
  const lost = (code: CaptureError): void => {
    if (!live || ended || dead) return;
    kill(); options.onFail(code);
  };
  const finish = async (): Promise<Clip> => {
    signal.removeEventListener('abort', kill);
    await flushed;
    const parts = chunks; chunks = [];
    if (dead) throw fail('cancelled');
    if (tooShort(seconds - live)) throw fail('no_signing'); // a slip of the key, not a message
    let out: Clip;
    try { out = { ...await remux(await new Blob(parts).arrayBuffer()), mime: 'video/mp4', cutAtEnd: cutBy(ended ?? 'key', seconds, size), source }; }
    catch { throw fail('bad_clip'); }
    if (dead) throw fail('cancelled');
    if (out.bytes.length > LIMITS.maxUploadBytes || tooShort(out.durationSec)) throw fail('bad_clip');
    return out;
  };

  recorder.addEventListener('dataavailable', e => {
    if (dead) return;
    chunks.push(e.data); size += e.data.size;
    const cut = live ? cutReason(size, clock()) : null;
    if (cut) auto(cut);
  });
  track.addEventListener('ended', () => lost('no_camera'));
  stream.addEventListener('removetrack', () => lost('no_camera'));
  signal.addEventListener('abort', kill, { once: true });

  return new Promise<RunningCapture>((ready, no) => {
    const early = (): void => { kill(); no(fail('bad_clip')); };
    recorder.addEventListener('error', () => { if (live) lost('bad_clip'); else early(); });
    signal.addEventListener('abort', () => no(fail('cancelled')), { once: true });
    track.addEventListener('ended', () => { if (!live) { kill(); no(fail('no_camera')); } });
    recorder.addEventListener('start', () => {
      if (dead) return;
      live = Math.max(clock(), 0.001);
      timers.push(setTimeout(options.onNearLimit, (LIMITS.warnSec - live) * 1000), setTimeout(() => auto('time'), (LIMITS.maxSec - live) * 1000 - FLUSH_MS));
      ready({
        stop: reason => { halt(reason); return clip ??= finish(); },
        cancel: kill,
        frames: () => kept,
      });
      options.onLive();
      hands = watchHands({ video, clock, onFrame: options.onFrame, onHandsLow: () => auto('hands_low') });
    }, { once: true });
    zero = performance.now();
    recorder.start(CHUNK_MS);
  });
}
