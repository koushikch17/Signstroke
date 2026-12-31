import type { Point } from '../../contracts/types.ts';
import type { SkinMask } from '../hands/messages.ts';

/** Which part of the clip's picture is hand. Only geometry: stage.ts draws it. All results are in pixels of the clip's picture. */
type Spot = [x: number, y: number];
/** Fill the palm and stroke its edge, then stroke the lines, all with round ends and joins. */
export interface Area { palm: Spot[]; edge: number; lines: { through: Spot[]; width: number }[] }

/** A finger is this share of the hand's size. */
const FINGER = 0.235, THUMB = 1.15, WRIST_LONG = 0.25, WRIST_WIDE = 0.5, PALM = [0, 1, 5, 9, 13, 17];
/**
 * How much wider than a finger the area is. skin: a skin mask takes the sleeve, face and background away, so there is room.
 * plain: without one. coarse: the points come from live tracking, 6 to 8 a second, so they are less exact. tight: near the face.
 * face: a finger on the face itself, where everything around it would be face.
 * core: the inside of the palm and wrist, which is hand for certain.
 */
export const MARGIN = { skin: 1.5, plain: 1.15, coarse: 1.4, tight: 1, face: 0.75, core: 0.7 } as const;
/** Readings further apart than this are live ones. */
export const COARSE_SEC = 0.1;

const far = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!);
/** Wants the same unit on both axes. */
export const handSize = (p: readonly (readonly number[])[]): number => Math.max(far(p[0]!, p[9]!), far(p[5]!, p[17]!) * 1.15, far(p[0]!, p[5]!));

/** The soft edge, as the blur's own number. */
export const softEdge = (width: number): number => width / 320;
/**
 * The area covers the hand a little before and after the moment, in seconds each way: half a camera frame of motion blur, and what
 * the tracking may be off in time. A fast hand gets a wide area in the direction it moves, a hand at rest gets no more than before.
 */
export const reachSec = (step: number): number => 1 / 60 + Math.min(0.02, step * 0.15);

/** The poses from a little before to a little after t, near enough to each other that a fast hand has no holes in its area. width: of the picture. */
export function sweep(at: (t: number) => readonly Point[], t: number, reach: number, width: number): (readonly Point[])[] {
  const first = at(t - reach), last = at(t + reach), way = Math.max(...first.map((p, i) => far(p, last[i]!))) * width, count = Math.min(9, Math.max(3, 1 + Math.ceil(way / (width / 80))));
  return Array.from({ length: count }, (_, i) => i === 0 ? first : i === count - 1 ? last : at(t - reach + 2 * reach * i / (count - 1)));
}

/** Where a head usually is, as shares of the picture. A guess, for when no mask tells where the face really is. full: up to here it is all head. */
export const HEAD = { x: 0.5, y: 0.25, wide: 0.32, tall: 0.48, full: 0.625 } as const;
/** 1 in the middle of that place, falling to 0 at its edge. */
export function nearHead([x, y]: readonly number[]): number {
  return Math.min(1, Math.max(0, (1 - Math.hypot((x! - HEAD.x) / HEAD.wide, (y! - HEAD.y) / HEAD.tall)) / (1 - HEAD.full)));
}
/** Whether a hand is as high as a head can be, 0 to 1. For when nothing tells where the face is, as people also sit beside the middle. */
export const raised = (points: readonly Point[]): number => 1 - ramp(0.6, 0.7, (points[0]![1] + points[9]![1]) / 2);
/** The margin for a hand without a skin mask. It changes gradually, so the edge does not jump. */
export function marginFor(points: readonly Point[], step: number): number {
  const open = step > COARSE_SEC ? MARGIN.coarse : MARGIN.plain, middle = [(points[0]![0] + points[9]![0]) / 2, (points[0]![1] + points[9]![1]) / 2];
  return open + (MARGIN.tight - open) * Math.max(nearHead(middle), nearHead(points[12]!));
}

/** The area of one pose. points are 0..1 of the unmirrored picture. extra: pixels more, because the blur eats into the edge. 0 keeps the blur inside. */
export function handArea(points: readonly Point[], width: number, height: number, margin: number, extra = 2 * softEdge(width)): Area {
  const p = points.map(([x, y]): Spot => [x * width, y * height]), size = handSize(p), wide = FINGER * size * margin + extra;
  const [wrist, middle] = [p[0]!, p[9]!];
  return {
    palm: PALM.map(i => p[i]!), edge: wide,
    lines: [
      ...[0, 1, 2, 3, 4].map(f => ({ through: [1, 2, 3, 4].map(i => p[f * 4 + i]!), width: f ? wide : wide * THUMB })),
      { through: [wrist, [wrist[0] + (wrist[0] - middle[0]) * WRIST_LONG, wrist[1] + (wrist[1] - middle[1]) * WRIST_LONG]], width: WRIST_WIDE * size * Math.min(1, margin) },
    ],
  };
}

/** Where the clip's picture goes on the stage: all of it, in its own shape, in the middle. */
export function place(stageWidth: number, stageHeight: number, width: number, height: number): { x: number; y: number; width: number; height: number } {
  const k = Math.min(stageWidth / width, stageHeight / height);
  return { x: (stageWidth - width * k) / 2, y: (stageHeight - height * k) / 2, width: width * k, height: height * k };
}
const MOST_TURN = 0.8; // radians
/**
 * How the hand moved from one pose to another, as numbers for setTransform, in pixels of the picture: the shift, turn and growth
 * that fit all 21 points best. A single finger that moves by itself is not in it. A hand does not turn over or double between two readings:
 * then the tracker mixed up its fingers, and only the shift is real.
 */
export function moveOf(from: readonly Point[], to: readonly Point[], width: number, height: number): [number, number, number, number, number, number] {
  const n = from.length;
  let fx = 0, fy = 0, tx = 0, ty = 0, same = 0, across = 0, all = 0;
  for (let i = 0; i < n; i++) { fx += from[i]![0] * width / n; fy += from[i]![1] * height / n; tx += to[i]![0] * width / n; ty += to[i]![1] * height / n; }
  for (let i = 0; i < n; i++) {
    const ax = from[i]![0] * width - fx, ay = from[i]![1] * height - fy, bx = to[i]![0] * width - tx, by = to[i]![1] * height - ty;
    same += ax * bx + ay * by; across += ax * by - ay * bx; all += ax * ax + ay * ay;
  }
  let a = all ? same / all : 1, b = all ? across / all : 0;
  const growth = Math.hypot(a, b);
  if (growth < 0.7 || growth > 1.4 || Math.abs(Math.atan2(b, a)) > MOST_TURN) { a = 1; b = 0; }
  return [a, b, -b, a, tx - a * fx + b * fy, ty - b * fx - a * fy];
}
/** The mask is trusted for a hand when at least this share of its points lies on skin. A fast, blurred hand is often not seen as skin. The same goes for one finger. */
const GOOD_SHARE = 0.4;
/** From the hand area alone to the mask, or back, takes this long. */
const BLEND_SEC = 0.1;
/** The share of a hand's points on skin. Face counts too: fingers in front of a face are often called face. points are of the mask's own frame. */
export function skinShare(points: readonly Point[], { width, height, data, face }: SkinMask): number {
  let inside = 0, on = 0;
  for (const [x, y] of points) {
    if (x < 0 || y < 0 || x >= 1 || y >= 1) continue;
    const i = Math.floor(y * height) * width + Math.floor(x * width);
    inside++; if (data[i]! + face[i]! >= 128) on++;
  }
  return inside ? on / inside : 0;
}
/**
 * When a hand cannot use its masks: from the reading before a bad or missing one to the reading after it, because the frames between
 * two readings use both. share: of every reading, 0 without a mask.
 */
export function badSpans(readings: readonly { t: number; share: number }[]): { from: number; to: number }[] {
  const spans: { from: number; to: number }[] = [];
  readings.forEach(({ t, share }, i) => {
    if (share >= GOOD_SHARE) return;
    const from = readings[i - 1]?.t ?? t, to = readings[i + 1]?.t ?? t, last = spans.at(-1);
    if (last && from <= last.to) last.to = to; else spans.push({ from, to });
  });
  return spans;
}
/** How much of the masked hand shows at t, 0 to 1. The rest is the hand area alone. It is already 0 where the masks are bad. */
export function maskWeight(spans: readonly { from: number; to: number }[], t: number): number {
  return Math.min(1, ...spans.map(s => Math.max(0, s.from - t, t - s.to) / BLEND_SEC));
}
/**
 * Which parts of a hand lie on what the mask calls face, 0 to 1: five fingers, wrist, palm. The mask often calls fingers in front of a
 * face `face`. With two fingers there the palm counts too, so that no line opens at the knuckles. A hand beside or under the face has none, so all the face near it can go.
 */
export function onFace(points: readonly Point[], { width, height, face }: SkinMask): number[] {
  const at = points.map(([x, y]) => x < 0 || y < 0 || x >= 1 || y >= 1 ? 0 : face[Math.floor(y * height) * width + Math.floor(x * width)]!);
  const fingers = [0, 1, 2, 3, 4].map(f => Math.max(...at.slice(f * 4 + 1, f * 4 + 5))), second = (values: number[]): number => values.sort((a, b) => b - a)[1]!; // one alone is the edge of the face
  return [...fingers, at[0]!, Math.max(second([5, 9, 13, 17].map(i => at[i]!)), second([...fingers]))].map(v => ramp(64, 128, v));
}
/** The spaces between two fingers next to each other, without the thumb. closed: 1 when they lie together, so that nothing behind the hand can be seen there. */
export function fingerGaps(points: readonly Point[], width: number, height: number): { through: Spot[]; closed: number }[] {
  const p = points.map(([x, y]): Spot => [x * width, y * height]), size = handSize(p);
  return [1, 2, 3].map(f => {
    const a = p.slice(f * 4 + 1, f * 4 + 5), b = p.slice(f * 4 + 5, f * 4 + 9);
    return { through: [...a, ...b.toReversed()], closed: 1 - ramp(0.38, 0.5, Math.max(...a.map((s, i) => far(s, b[i]!))) / size) };
  });
}
const ramp = (from: number, to: number, x: number): number => Math.max(0, Math.min(1, (x - from) / (to - from)));
/**
 * How far a usable mask still needs help, 0 to 1. With nearly all points on skin, the mask alone decides: what it does not see is a wrong
 * point then, and helping would bring in clothes and wall.
 */
export const doubt = (share: number): number => 1 - ramp(0.7, 0.85, share);
/** How likely the hand is blurred, 0 to 1, by its speed. Only then a finger that the mask does not see is really there. */
export const blurred = (speed: number): number => ramp(10, 15, speed);
/** The speed of a hand in hand sizes per second. The middle one of all points, so a few wrong ones do not count. */
export function handSpeed(before: readonly Point[], after: readonly Point[], aspect: number, seconds: number): number {
  const size = handSize(before.map(([x, y, z]): Point => [x * aspect, y, z])), ways = before.map(([x, y], i) => Math.hypot((after[i]![0] - x) * aspect, after[i]![1] - y)).sort((a, b) => a - b);
  return seconds > 0 && size > 0 ? ways[ways.length >> 1]! / size / seconds : 0;
}
/** The help at t: full at its own reading, and gone 0.1 s before and after it, so nothing pops. */
export const fadeAround = (readings: readonly { t: number; share: number }[], t: number): number => Math.max(0, ...readings.map(r => r.share - Math.abs(r.t - t) / BLEND_SEC));
/**
 * A mask as the alpha of a picture. growWidth is for a face, and is the width of the mask: what is probably face counts in full, and
 * so do the cells around it. A mask is coarser than the picture, and its edge would let a line of the face through.
 */
export function skinAlpha(into: Uint8ClampedArray, mask: Uint8Array, growWidth = 0): void {
  if (!growWidth) { for (let i = 0; i < mask.length; i++) into[i * 4 + 3] = mask[i]!; return; }
  const last = growWidth - 1, sideways = mask.map((v, i) => Math.max(v, i % growWidth ? mask[i - 1]! : 0, i % growWidth < last ? mask[i + 1]! : 0));
  for (let i = 0; i < mask.length; i++) into[i * 4 + 3] = (Math.max(sideways[i]!, sideways[i - growWidth] ?? 0, sideways[i + growWidth] ?? 0) - 16) * 4;
}
