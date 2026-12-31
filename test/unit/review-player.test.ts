import assert from 'node:assert/strict';
import test from 'node:test';
import type { Hand, HandFrame, Point } from '../../contracts/types.ts';
import type { SkinMask, TrackedFrame } from '../../src/hands/messages.ts';
import { handsAt, MIN_SHARE, prepare, skinAt, stageState, trackedShare } from '../../src/review/player.ts';

const near = (a: number, b: number, by: number, what = ''): void => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not near ${b}`);
/** An upright right hand seen from the back, in 0..1 of a 4:3 picture: thumb on the left, wrist at x, y. */
const BACK_OF_RIGHT: [number, number][] = [[0, 0], [-.05, -.03], [-.09, -.08], [-.12, -.12], [-.15, -.16], [-.04, -.17], [-.05, -.25], [-.055, -.3], [-.06, -.34], [0, -.18], [0, -.27], [0, -.33], [0, -.38], [.035, -.17], [.04, -.25], [.042, -.3], [.045, -.35], [.07, -.14], [.08, -.2], [.085, -.24], [.09, -.27]];
const points = (x: number, y: number, o: { flip?: boolean; curl?: number[] } = {}): Point[] => {
  const p = BACK_OF_RIGHT.map(([a, b]): Point => [x + (o.flip ? -a : a), y + b, 0]);
  for (const f of o.curl ?? []) for (const [i, up] of [[1, 1], [2, .7], [3, .5]] as const) { const root = p[1 + f * 4]!; p[1 + f * 4 + i] = [x + (root[0] - x) * up, y + (root[1] - y) * (up + (i === 1 ? .3 : 0)), 0]; }
  return p;
};
const hand = (side: 'L' | 'R', x: number, y = 0.6, o: { flip?: boolean; score?: number } = {}): Hand => ({ side, score: o.score ?? 0.9, points: points(x, y, o) });
const film = (seconds: number, at: (t: number, i: number) => Hand[], fps = 10): HandFrame[] => Array.from({ length: Math.round(seconds * fps) + 1 }, (_, i) => ({ t: i / fps, hands: at(i / fps, i) }));
const wrists = (frames: HandFrame[], t: number): number[] => handsAt(prepare(frames), t).hands.map(h => h.points[0]![0]).sort((a, b) => a - b);

test('hands are linked by place, not by label', () => {
  const both = prepare(film(2, t => [hand('L', .25 + t * .02), hand('L', .75 - t * .02)]));
  assert.equal(both.tracks.length, 2);
  const shuffled = prepare(film(2, (_, i) => i % 2 ? [hand('L', .25), hand('R', .75)] : [hand('R', .75), hand('L', .25)]));
  assert.deepEqual(shuffled.tracks.map(k => k.side).sort(), ['L', 'R']);
  near(wrists(film(2, t => [hand('L', .25 + t * .02), hand('L', .75 - t * .02)]), .55)[0]!, .261, 1e-6);
});
test('crossing hands keep their own side', () => {
  const p = prepare(film(2, t => [hand('R', .2 + t * .3, .55), hand('L', .8 - t * .3, .75)])), { tracks } = p;
  assert.equal(tracks.length, 2);
  const end = handsAt(p, 2).hands;
  near(end.find(h => h.side === 'R')!.points[0]![0], .8, 1e-6); near(end.find(h => h.side === 'L')!.points[0]![0], .2, 1e-6);
});
test('a hand that goes on one side does not become the other', () => {
  const p = prepare(film(1, t => t < .45 ? [hand('L', .15)] : [hand('L', .85)]));
  assert.equal(p.tracks.length, 2);
  for (let t = 0; t <= 1; t += .02) for (const h of handsAt(p, t).hands) assert.ok([.15, .85].some(x => Math.abs(h.points[0]![0] - x) < 1e-6), 'nothing slides across');
});
test('side is the majority of the track', () => {
  const p = prepare(film(2, (_, i) => [hand(i % 5 === 0 ? 'L' : 'R', .5)]));
  assert.equal(p.tracks.length, 1);
  for (const t of [0, .5, .7, 1.4]) assert.equal(handsAt(p, t).hands[0]!.side, 'R');
});
test('another hand of a very different size starts its own track', () => {
  const small = (h: Hand): Hand => ({ ...h, points: h.points.map(([x, y, z]): Point => [.5 + (x - .5) * .4, .6 + (y - .6) * .4, z]) });
  assert.deepEqual(prepare(film(2, t => [t < 1.15 ? hand('L', .5) : small(hand('R', .5))])).tracks.map(k => k.side), ['L', 'R']);
});
test('a gap of 0.25 s is filled in, a longer one is empty', () => {
  const gap = (to: number): HandFrame[] => [0, .125, .25].map(t => ({ t, hands: [hand('R', .5)] })).concat([{ t: .3, hands: [] }, { t: to, hands: [hand('R', .6)] }, { t: to + .125, hands: [hand('R', .6)] }]);
  near(wrists(gap(.5), .375)[0]!, .55, 1e-6); assert.equal(handsAt(prepare(gap(.5)), .375).missing, false);
  const long = prepare(gap(.52));
  assert.deepEqual([handsAt(long, .4).hands.length, handsAt(long, .4).missing], [0, true]);
  near(handsAt(long, .52).hands[0]!.points[0]![0], .6, 1e-6); assert.equal(handsAt(long, .52).missing, false);
});
test('the notice: only for a hand that was there and comes back', () => {
  const says = (frames: HandFrame[], t: number): boolean => handsAt(prepare(frames), t).missing;
  const R = hand('R', .7), L = hand('L', .3);
  const one = film(4, t => t < 1 || t > 3 ? [] : [R]);
  assert.deepEqual([says(one, .5), says(one, 2), says(one, 3.5), says(one, 99)], [false, false, false, false]);
  const back = film(4, t => t > 1.05 && t < 2.95 ? [R] : [R, L]);
  assert.deepEqual([says(back, .5), says(back, 2), says(back, 3.5)], [false, true, false]); assert.equal(wrists(back, 2).length, 1);
  assert.equal(says(film(4, t => t > 1.05 ? [R] : [R, L]), 2), false, 'it never came back');
  assert.equal(says(film(4, t => t > 1.05 && t < 2.95 ? [] : [R]), 2), true);
  assert.equal(says(film(4, t => t < 2 ? [L] : [R]), 2.05), false, 'one hand takes over from the other');
  assert.equal(says(film(4, (_, i) => i === 20 ? [] : [R, L]), 2.05), false, 'one missed frame');
});
test('hands are never drawn before the first frame or long after the last', () => {
  const p = prepare(film(2, t => t < .5 ? [] : [hand('R', .5)]));
  assert.deepEqual([.2, .5, 2, 2.1, 2.5].map(t => handsAt(p, t).hands.length), [0, 1, 1, 1, 0]);
});
test('broken input is skipped', () => {
  const p = prepare([{ t: 0, hands: [hand('R', .5)] }, { t: .1, hands: [{ ...hand('R', .5), points: [[0, 0, 0]] }] }, { t: .1, hands: [hand('R', .1)] }, { t: .2, hands: [{ ...hand('R', .5), points: points(NaN, .5) }] }, { t: .05, hands: [hand('L', .5)] }, { t: .15, hands: [hand('L', .5)] }, { t: .25, hands: [hand('R', .5)] }]);
  assert.equal(p.tracks.length, 1); assert.deepEqual(handsAt(p, .1).hands.map(h => h.side), ['R']);
  assert.deepEqual(handsAt(prepare([]), 1), { hands: [], missing: false });
});
test('tracked share and what the stage says', () => {
  near(trackedShare(film(4, t => t < 1 || t > 3 ? [] : [hand('R', .5)])), 1, 1e-6);
  near(trackedShare(film(5, t => t > .95 && t < 4 ? [] : [hand('R', .5)])), .4, .05);
  assert.equal(trackedShare(film(2, () => [])), 0); assert.equal(MIN_SHARE, .6);
  assert.deepEqual([stageState(true, 'running'), stageState(true, 'failed'), stageState(false, 'running'), stageState(false, 'failed')], ['ready', 'ready', 'drawing', 'failed']);
});
test('a picture gets its own skin mask, or those on both sides', () => {
  const skin = (n: number): SkinMask => ({ width: 1, height: 1, data: Uint8Array.of(n), face: Uint8Array.of(0) });
  const frames = film(1, () => [hand('R', .5)]).map((f, i): TrackedFrame => i === 5 ? f : i === 7 ? { ...f, hands: [] } : { ...f, skin: skin(i) }), p = prepare(frames);
  const says = (t: number): number[] => skinAt(p, t).map(m => m.skin.data[0]!);
  assert.deepEqual([.2, .2001, .25, .3].map(says), [[2], [2], [2, 3], [3]]);
  assert.deepEqual([.45, .5, .55].map(says), [[], [], []], 'a hand without a mask: the narrow area'); assert.deepEqual([says(.65), says(.7)], [[6, 8], [6, 8]], 'the tracker missed the hand: the masks around it');
  assert.deepEqual([says(0), says(1), says(1.05)], [[0], [10], [10]]); assert.deepEqual(skinAt(prepare([]), 1), []);
});
test('each hand uses the masks only where they fit it', () => {
  const half = (w: number): SkinMask => ({ width: 2, height: 1, data: Uint8Array.of(255, w), face: Uint8Array.of(0, 0) }); // the left half is skin
  const p = prepare(film(2, () => [hand('L', .2), hand('R', .8)]).map((f, i): TrackedFrame => ({ ...f, skin: half(i > 9 ? 255 : 0) })));
  const at = (t: number): number[] => handsAt(p, t).hands.map(h => h.masked);
  assert.deepEqual([at(.5), at(1), at(1.5)], [[1, 0], [1, 0], [1, 1]]);
  const tips = prepare(film(1, () => [hand('R', .5)]).map((f): TrackedFrame => ({ ...f, skin: { width: 1, height: 10, data: Uint8Array.of(0, 0, 0, 255, 255, 255, 255, 255, 255, 255), face: new Uint8Array(10) } })));
  assert.deepEqual(handsAt(tips, .5).hands.map(h => [h.masked, h.lost]), [[1, [0, 0, 0, 0, 0]]], 'a slow hand: what the mask does not see is a wrong point');
  const noTips: SkinMask = { width: 1, height: 20, data: Uint8Array.from({ length: 20 }, (_, i) => i < 7 ? 0 : 255), face: new Uint8Array(20) };
  const quick = handsAt(prepare(film(.4, t => [hand('R', .05 + t * 2.6)], 15).map((f): TrackedFrame => ({ ...f, skin: noTips }))), .2).hands[0]!;
  assert.equal(quick.masked, 1); assert.ok(quick.core > .9 && quick.lost[2]! > .9 && quick.lost[0] === 0, 'a fast hand keeps the fingers that the mask does not see');
  assert.deepEqual(handsAt(prepare(film(1, () => [hand('R', .5)]).map((f): TrackedFrame => ({ ...f, skin: half(255) }))), .5).hands.map(h => [h.core, ...h.lost]), [[0, 0, 0, 0, 0, 0]], 'all on skin: the mask alone');
  assert.deepEqual(handsAt(prepare(film(1, () => [hand('R', .5)])), .5).hands.map(h => h.masked), [0], 'no masks at all');
});
