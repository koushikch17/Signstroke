import type { Assets, Clip, HandFrame } from '../../contracts/types.ts';
import { WORDS } from '../../contracts/words.ts';
import { extract } from '../hands/index.ts';
import type { SkinMask, TrackedFrame } from '../hands/messages.ts';
import { COLORS } from './colors.ts';
import { place, skinAlpha } from './cutout.ts';
import { faceSize, growFace, keepFace, pickFaces, type FaceSeen } from './face.ts';
import { cutHands, type Pen } from './paint.ts';
import { handsAt, MIN_SHARE, prepare, skinAt, stageState, trackedShare, type Prepared } from './player.ts';
import type { Player } from './text-player.ts';

/** drawing: still loading. ready: the hands can play. failed: no hands, the caption and text carry on. */
export type StageState = 'drawing' | 'ready' | 'failed';
export interface StageOptions { clip: Clip | null; frames?: HandFrame[]; read?: HandFrame[]; readAll?: boolean; mirror: boolean; assets?: Assets }
export interface StageEvents {
  /** At every change of state, and once at the start. */
  onState(state: StageState): void;
  /** A picture was put on the stage. t is its own time in the clip, or the time asked for by a seek if that is a little later. */
  onTime(t: number): void;
  /** Playback reached the end, or could not go on. */
  onStop(): void;
}
/** The 4:3 picture above the caption: the hands of the clip itself, and nothing else of it. The Player part works while ready. */
export interface Stage extends Player {
  readonly element: HTMLElement;
  readonly state: StageState;
  /** Call once, after mounting. */
  start(events: StageEvents): void;
  /** Shows the first moment with a hand and stays there. time stays 0, and play starts at the beginning. */
  still(): void;
  /** Stops the work and forgets the clip and the hands. No callback runs after this. */
  destroy(): void;
}

/** The hands wait at most this long for the first mask, which tells where the face is. */
const FACE_WAIT_MS = 20_000;
/** So many pictures in a row may fail. */
const MOST_LOST = 5;
const LONGEST_SIDE = 1280; // of the picture that is cut out
const newCanvas = (): Pen | null => document.createElement('canvas').getContext('2d');

/**
 * The clip plays in a video element that is never on the page. Each of its frames is cut out on a canvas that is not on the page
 * either, and only the result goes to the stage. The time comes from the frame itself, so hand area and pixels always belong together.
 * Live points are used first, as soon as one mask from the clip tells where the face is. The better ones from the clip replace them when
 * all of it was read: at once when the picture stands still, else at the next pause, end or replay. What was read before this
 * opened (`read`) is there from the start, and only the rest is read here.
 */
export function createStage(options: StageOptions): Stage {
  const { clip } = options, aspect = clip && clip.width > 0 && clip.height > 0 ? clip.width / clip.height : 4 / 3;
  const element = document.createElement('div'), message = document.createElement('p'), canvas = document.createElement('canvas'), notice = document.createElement('p');
  element.className = 'stage'; message.className = 'message'; element.append(message, canvas, notice);
  canvas.setAttribute('aria-hidden', 'true'); canvas.hidden = true; // the group around it has the label
  for (const el of [canvas, notice]) { el.style.position = 'absolute'; el.style.background = COLORS.stage; el.style.setProperty('forced-color-adjust', 'none'); }
  canvas.style.inset = '0'; canvas.style.width = canvas.style.height = '100%';
  notice.textContent = WORDS.review.notTrackedHere; notice.hidden = true;
  notice.style.bottom = '8px'; notice.style.padding = '2px 8px'; notice.style.borderRadius = '4px'; notice.style.color = COLORS.white;

  /** null: hands are seen too little to show. */
  const usable = (frames: readonly TrackedFrame[]): Prepared | null => trackedShare(frames) >= MIN_SHARE ? prepare(frames, aspect, clip && clip.durationSec > 0 ? clip.durationSec : null) : null;
  const ended = new AbortController(), reading = new AbortController(), { signal } = ended;
  let shown = clip && options.frames ? usable(options.frames) : null, better: Prepared | null = null;
  let work: 'running' | 'failed' = clip ? 'running' : 'failed', loaded = false, broken = !clip, was: StageState | null = null;
  let events: StageEvents = { onState() {}, onTime() {}, onStop() {} };
  /** The masks so far that tell where the face is, and the larger faces made of those that were needed. waited: the first one takes too long. */
  const faces: FaceSeen[] = [], larger = new WeakMap<SkinMask, SkinMask>();
  const learn = ({ t, skin: mask }: TrackedFrame): boolean => {
    if (!mask) return false;
    const face = { t, skin: mask, size: faceSize(mask) };
    return keepFace(faces, face) && faces.push(face) > 0;
  };
  const early = clip && options.read || [], earlyEnd = early.at(-1)?.t;
  if (earlyEnd !== undefined) {
    early.forEach(learn);
    shown = usable(options.readAll ? early : [...early, ...(options.frames ?? []).filter(f => f.t > earlyEnd)]) ?? shown;
    if (options.readAll) work = 'failed'; // nothing more is coming
  }
  let waited = false, waiter: ReturnType<typeof setTimeout> | undefined;
  /** Whether the face can be kept out as well as it ever will. */
  const faceKnown = (): boolean => faces.length > 0 || waited || work === 'failed';
  const state = (): StageState => stageState(shown !== null && faceKnown() && loaded && !broken, broken || (work === 'failed' && !shown) ? 'failed' : 'running');

  // Cutting out: see paint.ts.
  const cut = newCanvas(), one = newCanvas(), part = newCanvas(), skin = newCanvas(), pens = [cut, one, part, skin];
  /** Masks as canvases of their own size. Only their alpha matters. The last ones stay ready, as most frames need the same again. */
  const held: { of: Uint8Array; pen: Pen }[] = [];
  let filled = false;
  function maskCanvas({ width, height, data, face }: SkinMask, which: 'body' | 'face'): HTMLCanvasElement {
    const bytes = which === 'face' ? face : data, known = held.findIndex(h => h.of === bytes), pen = held[known]?.pen ?? (held.length < 6 ? newCanvas() : held.pop()?.pen);
    if (!pen) throw new Error('no canvas');
    if (known < 0) {
      const picture = new ImageData(width, height);
      skinAlpha(picture.data, bytes, which === 'face' ? width : 0);
      if (pen.canvas.width !== width || pen.canvas.height !== height) { pen.canvas.width = width; pen.canvas.height = height; }
      pen.putImageData(picture, 0, 0);
    } else held.splice(known, 1);
    held.unshift({ of: bytes, pen });
    return pen.canvas;
  }
  /** Puts the hands of the picture at t on `cut`. Answers whether "Hand not tracked here" should show. */
  function cutOut(picture: VideoFrame, t: number, from: Prepared): boolean {
    filled = false;
    const { hands, missing } = handsAt(from, t), masks = skinAt(from, t);
    // Without masks of its own, the picture borrows the face of other moments.
    const borrowed = masks.length ? [] : pickFaces(faces, t).map(({ skin: mask }) => { const known = larger.get(mask) ?? growFace(mask); larger.set(mask, known); return known; });
    if (cut && one && part && skin) filled = cutHands({ cut, one, part, skin }, maskCanvas, picture, { hands, masks, borrowed, t, step: from.step, aspect });
    return missing;
  }

  // The stage
  const ctx = canvas.getContext('2d', { alpha: false });
  // Device pixels. Measured when the size changes, never while playing: asking the page for its layout on every frame costs time.
  let measured = false;
  function show(): void {
    if (!ctx) return;
    const { width, height } = canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.fillStyle = COLORS.stage; ctx.fillRect(0, 0, width, height);
    if (!filled || !cut) return;
    const box = place(width, height, cut.canvas.width, cut.canvas.height);
    if (options.mirror) ctx.setTransform(-1, 0, 0, 1, width, 0);
    ctx.drawImage(cut.canvas, box.x, box.y, box.width, box.height);
  }
  /** A new size clears the canvas. The last cut-out picture goes back on it at once. */
  function fit(width: number, height: number): void {
    if (!width || !height) return;
    measured = true;
    if (canvas.width === width && canvas.height === height) return;
    canvas.width = width; canvas.height = height; show();
  }
  const look = (): void => { const scale = devicePixelRatio || 1; fit(Math.round(element.clientWidth * scale), Math.round(element.clientHeight * scale)); };
  const sizes = new ResizeObserver(entries => { const device = entries.at(-1)?.devicePixelContentBoxSize?.[0]; if (device) fit(device.inlineSize, device.blockSize); else look(); });

  // The clip
  const video = document.createElement('video');
  let url = '', asked = 0, waiting = 0, resting = false, lost = 0;
  function paint(): void {
    if (signal.aborted || !shown || state() !== 'ready') return;
    let picture: VideoFrame | null = null, missing = false, t = 0;
    try {
      // The frame's own time. The time that requestVideoFrameCallback gives can belong to an earlier frame when the page is slow.
      picture = new VideoFrame(video); t = picture.timestamp / 1e6; lost = 0;
      missing = cutOut(picture, t, shown);
    } catch {
      filled = false;
      // No picture, though there should be one. The hands would stand still without a word, so after some times the text goes on alone.
      if (!picture) { if (video.readyState >= 2 && !video.seeking && ++lost >= MOST_LOST) { broken = true; update(); } return; }
    } finally { picture?.close(); }
    if (!measured) look();
    show();
    if (notice.hidden === missing) notice.hidden = !missing;
    events.onTime(video.seeking ? asked : Math.max(t, asked)); // while it seeks, this is still the old picture
  }
  /** The better points, as soon as nothing moves, on the same picture. While it plays the change would show as a jump. */
  function improve(): void {
    if (!better || !(video.paused || over())) return;
    shown = better; better = null; paint();
  }
  const wait = (): void => { waiting = video.requestVideoFrameCallback(() => { wait(); paint(); }); };
  /** On a busy PC Chrome says `ended` up to seconds after the last frame. */
  const over = (): boolean => video.ended || video.currentTime >= video.duration;
  function go(t: number): void { asked = t; video.currentTime = t; }

  function update(): void {
    const now = state();
    if (now === was || signal.aborted) return;
    was = now;
    message.textContent = now === 'drawing' ? WORDS.review.drawing : now === 'failed' ? WORDS.review.handsFailed : '';
    message.hidden = now === 'ready'; canvas.hidden = now !== 'ready';
    if (now !== 'ready') { filled = false; notice.hidden = true; }
    show(); events.onState(now); // it still says `playing` here, so the text player can go on from there
    if (now === 'failed') { reading.abort(); video.pause(); }
  }
  function open(from: Clip): void {
    video.muted = true; video.playsInline = true; video.preload = 'auto';
    video.addEventListener('loadeddata', () => {
      if (pens.includes(null) || !video.videoWidth) { broken = true; update(); return; }
      const shrink = Math.min(1, LONGEST_SIDE / Math.max(video.videoWidth, video.videoHeight));
      for (const c of pens.flatMap(p => p?.canvas ?? [])) { c.width = Math.round(video.videoWidth * shrink); c.height = Math.round(video.videoHeight * shrink); }
      loaded = true; update();
    }, { once: true, signal });
    video.addEventListener('error', () => { broken = true; update(); }, { signal });
    video.addEventListener('seeked', paint, { signal }); // a seek inside the same frame gives no new one
    const stopAtEnd = (): void => { if (over() && !video.seeking) { video.pause(); improve(); paint(); events.onStop(); } };
    video.addEventListener('ended', stopAtEnd, { signal }); video.addEventListener('timeupdate', stopAtEnd, { signal });
    wait();
    url = URL.createObjectURL(new Blob([from.bytes], { type: from.mime })); video.src = url;
  }
  async function read(from: Clip): Promise<void> {
    const frames: TrackedFrame[] = [...early];
    let found: Prepared | null = null;
    try {
      for await (const frame of extract(from, { signal: reading.signal, ...(earlyEnd !== undefined && { after: earlyEnd }), ...(options.assets && { assets: options.assets }) })) {
        frames.push(frame);
        if (learn(frame)) update();
      }
      if (!reading.signal.aborted) found = usable(frames);
    } catch { /* The text and the buttons work without hands. */ }
    frames.length = 0;
    if (reading.signal.aborted) return; // an abort ends the loop quietly: these are not all the frames
    work = 'failed'; // no more is coming. It only shows when there is nothing to show.
    if (shown) { better = found; update(); improve(); return; } // poor or no hands from the clip: the live ones stay
    shown = found; update();
  }

  return {
    element,
    get state() { return state(); },
    get playing() { return !video.paused && !over(); },
    get ended() { return over(); },
    get time() { return resting ? 0 : video.currentTime; },
    start(given) {
      events = given; update();
      if (signal.aborted) return; // onState may close the review
      // Device pixels also change when the window moves to another screen.
      try { sizes.observe(element, { box: 'device-pixel-content-box' }); } catch { sizes.observe(element); } // some browsers do not know this box
      if (clip) { waiter = setTimeout(() => { waited = true; update(); }, FACE_WAIT_MS); open(clip); if (work === 'running') void read(clip); }
    },
    play() {
      if (resting || over() || video.currentTime === 0) { if (better) { shown = better; better = null; } go(0); }
      resting = false;
      video.play().catch(() => { if (!signal.aborted) events.onStop(); }); // a pause right after play also ends here
    },
    pause() { video.pause(); improve(); },
    seek(t) { resting = false; go(t); },
    setRate(rate) { video.playbackRate = rate; },
    still() { video.pause(); improve(); resting = true; go(shown?.first ?? 0); },
    destroy() {
      ended.abort(); reading.abort(); clearTimeout(waiter); sizes.disconnect(); events = { onState() {}, onTime() {}, onStop() {} };
      video.cancelVideoFrameCallback(waiting); video.pause(); video.removeAttribute('src'); video.load(); // lets go of the clip and the decoder
      if (url) URL.revokeObjectURL(url);
      shown = better = null; filled = false; faces.length = early.length = 0;
      for (const c of [canvas, ...pens.flatMap(p => p?.canvas ?? []), ...held.splice(0).map(h => h.pen.canvas)]) c.width = c.height = 0;
      message.textContent = notice.textContent = ''; element.remove();
    },
  };
}
