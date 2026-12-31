import assert from 'node:assert/strict';
import test from 'node:test';
import type { Point } from '../../contracts/types.ts';
import type { SkinMask } from '../../src/hands/messages.ts';
import { badSpans, blurred, doubt, fadeAround, fingerGaps, handArea, onFace, handSize, handSpeed, MARGIN, marginFor, maskWeight, moveOf, nearHead, place, reachSec, skinAlpha, skinShare, softEdge, sweep } from '../../src/review/cutout.ts';

const W = 640, H = 480, near = (a: number, b: number, by = 1e-6): void => assert.ok(Math.abs(a - b) <= by, `${a} is not near ${b}`);
/** Wrist at x, y and the middle knuckle 100 pixels above it, all fingers straight up. */
const hand = (x: number, y: number): Point[] => Array.from({ length: 21 }, (_, i): Point => {
  const f = Math.floor((i - 1) / 4), n = (i - 1) % 4;
  return i ? [(x + (f - 2) * 20) / W, (y - 100 - n * 25) / H, 0] : [x / W, y / H, 0];
});

test('the area has a palm, five fingers and a short wrist, in pixels', () => {
  const { palm, edge, lines } = handArea(hand(300, 400), W, H, 1), size = handSize(hand(300, 400).map(([x, y]) => [x * W, y * H]));
  near(size, Math.hypot(20, 100)); near(edge, .235 * size + 2 * softEdge(W)); assert.equal(softEdge(W), 2);
  assert.equal(palm.length, 6); assert.equal(lines.length, 6);
  near(lines[0]!.width, edge * 1.15); for (const f of [1, 2, 3, 4]) near(lines[f]!.width, edge);
  assert.deepEqual(lines[2]!.through.map(p => p.map(Math.round)), [[300, 300], [300, 275], [300, 250], [300, 225]]);
  assert.deepEqual(lines[5]!.through.map(p => p.map(Math.round)), [[300, 400], [300, 425]], 'a quarter of the palm below the wrist'); near(lines[5]!.width, size / 2);
});
test('a wider margin makes fingers wider and the wrist not longer', () => {
  const a = handArea(hand(300, 400), W, H, 1), b = handArea(hand(300, 400), W, H, 1.5);
  near((b.edge - 4) / (a.edge - 4), 1.5); assert.deepEqual(a.lines[5], b.lines[5]); near(handArea(hand(300, 400), W, H, 1, 0).edge, a.edge - 4);
});
test('narrow near the head, wide for live points', () => {
  const low = hand(320, 740), head = hand(320, 200), side = hand(80, 300);
  assert.equal(marginFor(low, 1 / 15), MARGIN.plain); assert.equal(marginFor(side, 1 / 8), MARGIN.coarse);
  assert.equal(marginFor(head, 1 / 15), MARGIN.tight); assert.equal(marginFor(head, 1 / 8), MARGIN.tight);
  assert.equal(nearHead([.5, .25]), 1); assert.equal(nearHead([.5, .95]), 0); assert.ok(nearHead([.76, .25]) > 0 && nearHead([.76, .25]) < 1, 'no sudden step');
});
test('live points are given more time before and after', () => {
  assert.ok(reachSec(1 / 8) > reachSec(1 / 15)); assert.ok(reachSec(1 / 15) >= 1 / 60 && reachSec(10) < .04);
});
test('a fast hand has no holes in its area', () => {
  const at = (speed: number) => (t: number): Point[] => hand(300 + speed * t, 400), slow = sweep(at(0), 1, .03, W), fast = sweep(at(1000), 1, .03, W);
  assert.equal(slow.length, 3); assert.equal(fast.length, 9);
  assert.deepEqual([fast[0]![0]![0] * W, fast[4]![0]![0] * W, fast[8]![0]![0] * W].map(Math.round), [1270, 1300, 1330]);
});
test('a mask moves along with the hand', () => {
  const from = hand(200, 300), angle = .4, to = from.map(([x, y, z]): Point => {
    const a = x * W - 200, b = y * H - 300; return [(230 + 1.1 * (a * Math.cos(angle) - b * Math.sin(angle))) / W, (310 + 1.1 * (a * Math.sin(angle) + b * Math.cos(angle))) / H, z];
  });
  const [a, b, c, d, e, f] = moveOf(from, to, W, H);
  from.forEach(([x, y], i) => { near(a * x * W + c * y * H + e, to[i]![0] * W, 1e-6); near(b * x * W + d * y * H + f, to[i]![1] * H, 1e-6); });
  moveOf(from, from, W, H).forEach((n, i) => near(n, [1, 0, 0, 1, 0, 0][i]!));
  const over = moveOf(from, from.map(([x, y, z]): Point => [(500 - x * W) / W, (600 - y * H) / H, z]), W, H); assert.deepEqual(over.slice(0, 4), [1, 0, -0, 1], 'fingers mixed up: only the shift');
  assert.ok(moveOf(Array(21).fill([0, 0, 0]), to, W, H).every(Number.isFinite));
});
test('the clip keeps its shape on the stage', () => {
  assert.deepEqual(place(704, 528, 640, 480), { x: 0, y: 0, width: 704, height: 528 });
  const wide = place(704, 528, 1280, 720); near(wide.y, 66); near(wide.height, 396); near(wide.width, 704); assert.deepEqual(place(704, 528, 480, 480), { x: 88, y: 0, width: 528, height: 528 });
});
test('points on skin or face count, points outside the picture do not', () => {
  const mask: SkinMask = { width: 4, height: 1, data: Uint8Array.of(255, 0, 100, 0), face: Uint8Array.of(0, 200, 28, 0) }, at = (...x: number[]): Point[] => x.map((n): Point => [n, .5, 0]);
  assert.equal(skinShare(at(.1, .3, .6, .9), mask), .75); assert.equal(skinShare(at(.1, 1.2, -.1), mask), 1); assert.equal(skinShare(at(2), mask), 0);
});
test('around a bad mask the hand area alone is used, and the change takes 0.1 s', () => {
  const shares = [1, 1, 1, .2, 1, 1, 1, 1, 1], spans = badSpans(shares.map((share, i) => ({ t: i / 10, share }))), w = (t: number): number => Math.round(maskWeight(spans, t) * 100) / 100;
  assert.deepEqual(spans, [{ from: .2, to: .4 }]);
  assert.deepEqual([0, .1, .15, .2, .3, .4, .45, .5, .8].map(w), [1, 1, .5, 0, 0, 0, .5, 1, 1]);
  assert.deepEqual(badSpans([0, .5, .1, 1].map((share, i) => ({ t: i, share }))), [{ from: 0, to: 3 }], 'spans that touch are one'); assert.equal(maskWeight([], 1), 1);
});
test('most points on skin: the mask alone decides. Fewer: help, for fingers only when the hand is fast', () => {
  const round = (n: number): number => Math.round(n * 100) / 100;
  assert.deepEqual([1, .85, .775, .7, .5].map(s => round(doubt(s))), [0, 0, .5, 1, 1]);
  assert.deepEqual([0, 3, 10, 12.5, 15, 30].map(s => round(blurred(s))), [0, 0, 0, .5, 1, 1]);
  const slow = hand(200, 300), moved = slow.map(([x, y, z], i): Point => [x + (i === 8 ? .5 : .03), y, z]);
  near(handSpeed(slow, moved, W / H, .1), .03 * W / H / handSize(slow.map(([x, y, z]): Point => [x * W / H, y, z])) / .1, .01); // one wrong point does not count
  assert.equal(handSpeed(slow, moved, W / H, 0), 0);
});
test('help comes and goes over 0.1 s, and is full at its own reading', () => {
  const at = (t: number): number => Math.round(fadeAround([{ t: 0, share: 0 }, { t: .5, share: 1 }, { t: .6, share: .4 }], t) * 100) / 100;
  assert.deepEqual([0, .4, .45, .5, .55, .6, .62, .7].map(at), [0, 0, .5, 1, .5, .4, .2, 0]); assert.equal(fadeAround([], 1), 0);
});
test('only the parts of a hand that lie on the face come back there', () => {
  const p = hand(300, 300), mask = (face: (x: number, y: number) => number): SkinMask => ({ width: 64, height: 48, data: new Uint8Array(64 * 48), face: Uint8Array.from({ length: 64 * 48 }, (_, i) => face((i % 64 + .5) / 64, (Math.floor(i / 64) + .5) / 48)) });
  assert.deepEqual(onFace(p, mask(() => 0)), [0, 0, 0, 0, 0, 0, 0]); assert.deepEqual(onFace(p, mask(() => 60)), [0, 0, 0, 0, 0, 0, 0], 'the face is next to it');
  assert.deepEqual(onFace(p, mask(() => 255)), [1, 1, 1, 1, 1, 1, 1]);
  const tip = p[8]!, one = onFace(p, mask((x, y) => Math.hypot(x - tip[0], y - tip[1]) < .02 ? 255 : 0)); assert.deepEqual(one, [0, 1, 0, 0, 0, 0, 0], 'one finger on the face, not the palm');
  const other = p[12]!; assert.deepEqual(onFace(p, mask((x, y) => [tip, other].some(q => Math.hypot(x - q[0], y - q[1]) < .02) ? 255 : 0)), [0, 1, 1, 0, 0, 0, 1], 'two fingers: the palm too');
  assert.deepEqual(onFace(p.map(([x, y, z]): Point => [x + 2, y, z]), mask(() => 255)), [0, 0, 0, 0, 0, 0, 0], 'outside the picture');
});
test('between closed fingers there is only hand, between open ones there may be a face', () => {
  const p = hand(300, 300), size = handSize(p.map(([x, y]) => [x * W, y * H])), place = (gap: number): Point[] => p.map(([x, y, z], i): Point => i < 5 ? [x, y, z] : [(300 + Math.floor((i - 5) / 4) * gap * size) / W, (300 - (i - 1) % 4 * 20) / H, z]);
  const closed = fingerGaps(place(.25), W, H); assert.deepEqual(closed.map(g => g.closed), [1, 1, 1]); assert.equal(closed[0]!.through.length, 8);
  const open = place(.25); open[20] = [open[20]![0] + size * .4 / W, open[20]![1], 0]; assert.deepEqual(fingerGaps(open, W, H).map(g => g.closed), [1, 1, 0]);
});
test('a mask becomes alpha only', () => {
  const into = new Uint8ClampedArray(8); skinAlpha(into, Uint8Array.of(7, 255)); assert.deepEqual([...into], [0, 0, 0, 7, 0, 0, 0, 255]);
  const face = Uint8Array.of(0, 0, 0, 128, 0, 0, 0, 16), wide = new Uint8ClampedArray(32), alpha = (): number[] => [...wide].filter((_, i) => i % 4 === 3);
  skinAlpha(wide, face, 4); assert.deepEqual(alpha(), [0, 0, 255, 255, 0, 0, 255, 255], 'what is probably face is all face, and so are the cells around it, but not across the edge of the picture');
});
