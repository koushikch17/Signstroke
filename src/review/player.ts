import type { HandFrame, Point } from '../../contracts/types.ts';
import { facts } from '../hands/facts.ts';
import type { SkinMask, TrackedFrame } from '../hands/messages.ts';
import { badSpans, blurred, doubt, fadeAround, handSize, handSpeed, maskWeight, onFace, skinShare } from './cutout.ts';
import { makePath, pointsAt, type Path } from './motion.ts';
import type { StageState } from './stage.ts';

/** A shorter gap is filled in. A longer one is left empty. */
const GAP_SEC = 0.25;
/** A wrist moves at most this many hand sizes between two readings. Two hands apart are further than that. */
const REACH = 2.5;
/** Extra distance, in hand sizes, when the label changes. It only settles close calls. */
const OTHER_LABEL = 0.5;
/** A hand does not double or halve its size between two readings: that is another hand. */
const RESIZE = 2;
/** A hand that comes or goes in the middle of the clip fades over this time. */
const FADE_SEC = 0.1;
/** With no hand left for longer than this before the clip ends, the notice says so. */
const EMPTY_END_SEC = 1;
/** Two times this close are the same video frame. */
const SAME_SEC = 0.004;
const TINY = 1e-6; // 1.25 - 1.0 may land just over 0.25
/** Under this share the hands are not shown. */
export const MIN_SHARE = 0.6;

/** One reading. It stands until `until`, the time of the next frame, as a video frame does. */
interface Sample { t: number; until: number; points: Point[]; label: 'L' | 'R'; size: number }
/** One hand, followed without a gap over 0.25 s. After a longer gap a new track starts, so nothing is carried over. */
export interface Track { side: 'L' | 'R'; size: number; samples: Sample[] }
interface Span { from: number; to: number }
/** How much is added to the masks at one reading, 0 to 1. */
interface Help { t: number; share: number }
/**
 * A track as it is drawn, from `from` to `to`. Fading in starts at the first reading, along the real way of the hand. Fading out ends
 * at `to`, when the last reading no longer stands: about as long as one video frame the hand waits in its last place, never longer.
 */
interface Shown { side: 'L' | 'R'; path: Path; bad: Span[]; help: Help[]; lost: Help[][]; onFace: Help[][]; from: number; to: number; fadeIn: boolean; fadeOut: boolean }
/** first: a moment when a hand is fully there, 0 if there is none. step: the usual time between two readings. */
export interface Prepared { tracks: Shown[]; missing: { from: number; to: number }[]; first: number; step: number; masks: { t: number; skin?: SkinMask }[] }
/** points are 0..1 of the unmirrored picture. masked: how far the skin masks are used, 0 to 1.
 * core: how much of the palm and wrist shows whatever the masks say. lost: the same for each finger, thumb first.
 * onFace: which parts come back where the face is taken away: five fingers, wrist, palm. held: seconds since its last reading, 0 before that.
 * at: the same hand at another moment nearby. */
export interface ShownHand { side: 'L' | 'R'; opacity: number; masked: number; core: number; lost: number[]; onFace: number[]; points: Point[]; held: number; at(t: number): Point[] }

const most = (yes: number, all: number): boolean => yes * 2 >= all;

/** How different two hands are, in hand sizes: the mean way between their joints with the wrists on each other. */
function unlike(a: Sample, b: Sample): number {
  const [ax, ay] = a.points[0]!, [bx, by] = b.points[0]!;
  let sum = 0;
  for (let i = 1; i < 21; i++) { const p = a.points[i]!, q = b.points[i]!; sum += Math.hypot(p[0] - ax - q[0] + bx, p[1] - ay - q[1] + by); }
  return sum / 20 / Math.max(a.size, b.size, TINY);
}
/** Where the wrist should be at t when the hand goes on as before. Two hands that cross are then not taken for each other. */
function ahead(track: Track, t: number): [number, number] {
  const b = track.samples.at(-1)!, a = track.samples.at(-2), [x, y] = b.points[0]!, k = a ? (t - b.t) / (b.t - a.t) : 0;
  return a ? [x + (x - a.points[0]![0]) * k, y + (y - a.points[0]![1]) * k] : [x, y];
}
/** Gives each hand of a frame to a track, or to none: as many pairs as possible, then the best fit in place, shape and label. */
function link(tracks: readonly Track[], hands: readonly Sample[]): (Track | null)[] {
  let best: (Track | null)[] = hands.map(() => null), bestCost = Infinity;
  const place = (i: number, chosen: (Track | null)[], cost: number): void => {
    const hand = hands[i];
    if (!hand) { if (cost < bestCost) { best = chosen; bestCost = cost; } return; }
    place(i + 1, [...chosen, null], cost + 1000);
    for (const track of tracks) {
      const last = track.samples.at(-1);
      if (!last || chosen.includes(track)) continue;
      const a = last.points[0]!, b = hand.points[0]!, scale = Math.max(last.size, hand.size, TINY), [x, y] = ahead(track, hand.t);
      if (Math.hypot(a[0] - b[0], a[1] - b[1]) / scale <= REACH && Math.max(last.size, hand.size) <= RESIZE * Math.min(last.size, hand.size)) place(i + 1, [...chosen, track], cost + Math.hypot(x - b[0], y - b[1]) / scale + unlike(last, hand) + (last.label === hand.label ? 0 : OTHER_LABEL));
    }
  };
  place(0, [], 0);
  return best;
}

/**
 * When "Hand not tracked here" shows. Two hands are counted, not named: the notice shows while fewer hands are seen than
 * both before and after, for longer than 0.25 s. So: a hand was there, is missing, and comes back, or there is no hand at
 * all between the first and the last one. It never shows before the first hand or when one of two hands just leaves. After the last
 * hand it shows when the clip goes on for over a second, and then stays: playback rests at the end of the clip.
 */
function findMissing(frames: readonly { t: number; until: number; count: number }[], end: number): Prepared['missing'] {
  const missing: Prepared['missing'] = [];
  for (let level = 1; level <= Math.max(0, ...frames.map(f => f.count)); level++) {
    let last: { t: number; until: number } | null = null;
    for (const f of frames) if (f.count >= level) { if (last && f.t - last.t > GAP_SEC + TINY) missing.push({ from: last.until, to: f.t }); last = f; }
  }
  const last = frames.findLast(f => f.count > 0);
  if (last && end - last.t > EMPTY_END_SEC + TINY) missing.push({ from: last.until, to: Infinity });
  return missing;
}

/** How much of a hand is there, 0 to 1. */
const opacityAt = ({ from, to, fadeIn, fadeOut }: Shown, t: number): number => Math.max(0, Math.min(1, fadeIn ? (t - from) / FADE_SEC : 1, fadeOut ? (to - t) / FADE_SEC : 1));

/**
 * Turns frames into hands that can be drawn at any time. Points stay 0..1. aspect is width / height of the picture. clipSec is the
 * length of the clip, when it is known. All the work is done here, once: handsAt only reads the curves.
 */
export function prepare(input: readonly TrackedFrame[], aspect = 4 / 3, clipSec: number | null = null): Prepared {
  let latest = -Infinity;
  const frames = input.filter(f => f.t > latest && Number.isFinite(f.t) && (latest = f.t, true)); // time only goes forward
  const steps = frames.slice(1).map((f, i) => f.t - frames[i]!.t).sort((a, b) => a - b);
  const step = steps[steps.length >> 1] ?? 1 / 12, longest = Math.min(GAP_SEC, 1.5 * step); // the last reading before a gap or the end stands no longer than this
  const tracks: Track[] = [], counts: { t: number; until: number; count: number }[] = [];
  frames.forEach((f, i) => {
    const until = Math.min(f.t + longest, frames[i + 1]?.t ?? Infinity);
    const hands = f.hands.filter(h => h.points.length >= 21 && h.points.every(p => p.every(Number.isFinite))).map((h): Sample => {
      const square = h.points.map(([x, y, z]): Point => [x * aspect, y, z * aspect]); // one unit is the picture's height, every way
      return { t: f.t, until, points: square, label: h.side, size: handSize(square) };
    });
    counts.push({ t: f.t, until, count: hands.length });
    const open = tracks.filter(k => f.t - k.samples.at(-1)!.t <= GAP_SEC + TINY);
    link(open, hands).forEach((track, n) => { if (track) track.samples.push(hands[n]!); else tracks.push({ side: 'R', size: 0, samples: [hands[n]!] }); });
  });
  const lastT = frames.at(-1)?.t ?? 0, end = Math.max(lastT, clipSec ?? 0);
  // A hand seen in one single frame, while another hand is followed, is a mistake of the tracker. It would only flash.
  const real = tracks.filter(({ samples: [s, more] }) => more || !tracks.some(o => o.samples[0]!.t < s!.t && o.samples.at(-1)!.t > s!.t));
  for (const k of tracks) if (!real.includes(k)) counts.find(c => c.t === k.samples[0]!.t)!.count--;
  const seen = frames.filter(f => f.hands.length), masks = seen.map(({ t, skin }) => ({ t, ...(skin && { skin }) }));
  const shown = real.map(({ samples }): Shown => {
    const side = most(samples.filter(s => s.label === 'R').length, samples.length) ? 'R' : 'L', size = samples.reduce((sum, s) => sum + s.size, 0) / samples.length;
    const from = samples[0]!.t, last = samples.at(-1)!;
    // The clip starts or ends with the hand in the picture: there is nothing to fade. At the end the last picture stays, as in any video.
    const stays = clipSec !== null && last.t === lastT && end - lastT <= GAP_SEC + TINY;
    const path = makePath(samples, aspect, size);
    // Frames where the tracker saw no hand at all have no mask. The masks on both sides are moved along there too.
    const readings = seen.filter(f => f.t >= from && f.t <= last.t).map(f => ({ t: f.t, skin: f.skin, pose: poseAt({ path }, f.t) }));
    const shares = (some: (pose: Point[]) => Point[]): Help[] => readings.map(({ t, skin, pose }) => ({ t, share: skin ? skinShare(some(pose), skin) : 0 }));
    const all = shares(pose => pose), bad = badSpans(all), help = all.map(({ t, share }) => ({ t, share: doubt(share) }));
    const quick = help.map(({ t, share }) => { const a = Math.max(from, t - step / 2), b = Math.min(last.t, t + step / 2); return share && share * blurred(handSpeed(poseAt({ path }, a), poseAt({ path }, b), aspect, b - a)); });
    const lost = [0, 1, 2, 3, 4].map(f => { const off = badSpans(shares(pose => pose.slice(f * 4 + 1, f * 4 + 5))); return help.map(({ t }, i) => ({ t, share: quick[i]! * (1 - maskWeight(off, t)) })); });
    const parts = readings.map(({ t, skin, pose }) => ({ t, shares: skin ? onFace(pose, skin) : [] })), faces = [0, 1, 2, 3, 4, 5, 6].map(n => parts.map(({ t, shares: s }) => ({ t, share: s[n] ?? 0 })));
    return { side, path, bad, help, lost, onFace: faces, from, to: stays ? Infinity : last.until, fadeIn: from > FADE_SEC, fadeOut: !stays };
  });
  const full = shown.map(k => k.fadeIn ? Math.min(k.from + FADE_SEC, (k.from + k.to) / 2) : k.from), clear = full.filter((t, i) => opacityAt(shown[i]!, t) > 0.99);
  return { tracks: shown, missing: findMissing(counts, end), first: full.length ? Math.min(...clear.length ? clear : full) : 0, step, masks };
}

/** The last entry at or before t, or the first. */
function lastBefore(count: number, timeOf: (i: number) => number, t: number): number {
  let i = 0, high = count - 1;
  while (i < high) { const mid = (i + high + 1) >> 1; if (timeOf(mid) <= t + TINY) i = mid; else high = mid - 1; }
  return i;
}
const poseAt = ({ path }: Pick<Shown, 'path'>, t: number): Point[] => pointsAt(path, lastBefore(path.t.length, i => path.t[i]!, t), t);

/** The hands at one moment. A hand between two readings up to 0.25 s apart is on its way from one to the other. */
export function handsAt({ tracks, missing }: Prepared, t: number): { hands: ShownHand[]; missing: boolean } {
  const hands: ShownHand[] = [];
  for (const track of tracks) if (t + TINY >= track.from && t < track.to) hands.push({ side: track.side, opacity: opacityAt(track, t), masked: maskWeight(track.bad, t), core: fadeAround(track.help, t), lost: track.lost.map(f => fadeAround(f, t)), onFace: track.onFace.map(f => fadeAround(f, t)), points: poseAt(track, t), held: Math.max(0, t - track.path.t.at(-1)!), at: other => poseAt(track, other) });
  return { hands, missing: missing.some(m => t >= m.from && t < m.to - TINY) };
}

/** The skin masks for the picture at t: the one of this very frame, or those on both sides. None when a frame with a hand has none. */
export function skinAt({ masks }: Prepared, t: number): { t: number; skin: SkinMask }[] {
  const i = lastBefore(masks.length, n => masks[n]!.t, t), sides = masks.slice(i, i + 2), own = sides.find(m => Math.abs(m.t - t) < SAME_SEC);
  const near = own ? [own] : sides.filter(m => Math.abs(m.t - t) <= GAP_SEC), found = near.flatMap(m => m.skin ? [{ t: m.t, skin: m.skin }] : []);
  return found.length === near.length ? found : [];
}

/** Share of the time from the first to the last hand with at least one hand, 0 to 1. */
export const trackedShare = (frames: readonly HandFrame[]): number => facts(frames, frames.at(-1)?.t ?? 0, false).handsSeen;

/** drawable: the clip's picture and hands good enough to cut out are here. work: what is still loading or read, 'failed' also when there is no clip. */
export const stageState = (drawable: boolean, work: 'running' | 'failed'): StageState => drawable ? 'ready' : work === 'running' ? 'drawing' : 'failed';
