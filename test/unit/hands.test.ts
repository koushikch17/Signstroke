import assert from 'node:assert/strict';
import test from 'node:test';
import { LIMITS } from '../../contracts/limits.ts';
import type { Hand, HandFrame } from '../../contracts/types.ts';
import { createPace } from '../../src/hands/gpu.ts';
import { createStopper, facts } from '../../src/hands/index.ts';
import { addMissed } from '../../src/hands/missed.ts';

const hand = (y: number): Hand => ({ side: 'R', score: 0.9, points: Array.from({ length: 21 }, () => [0.5, y, 0]) });
const UP = 0.5, LOW = 0.9;
/** One frame per step. at(t) gives the palm heights in view. */
const film = (from: number, to: number, fps: number, at: (t: number) => number[]): HandFrame[] =>
  Array.from({ length: Math.round((to - from) * fps) }, (_, i) => from + i / fps).map(t => ({ t, hands: at(t).map(hand) }));
const near = (a: number, b: number, by: number, what = ''): void => assert.ok(Math.abs(a - b) <= by, `${what} ${a} is not near ${b}`);

test('facts: null is untracked, no hands is tracked with zeros', () => {
  assert.deepEqual(facts(null, 3, true), { durationSec: 3, signingSec: 0, handsSeen: 0, cutAtEnd: true, tracked: false });
  const none = { durationSec: 3, signingSec: 0, handsSeen: 0, cutAtEnd: false, tracked: true };
  assert.deepEqual(facts([], 3, false), none);
  assert.deepEqual(facts(film(0, 3, 8, () => []), 3, false), none);
});
test('facts: steady hands are all of the time, at any rate', () => {
  for (const fps of [3, 5, 8, 12, 30]) {
    const f = facts(film(0, 4, fps, () => [UP]), 4, false);
    near(f.handsSeen, 1, 1e-9, `${fps} fps`); near(f.signingSec, 4, 1e-6, `${fps} fps`);
  }
  let t = 0;
  const uneven = Array.from({ length: 40 }, (_, i) => ({ t: t += 0.1 + (i * 7 % 10) / 100, hands: [hand(UP)] }));
  const f = facts(uneven, t + 0.1, false);
  near(f.handsSeen, 1, 1e-9); near(f.signingSec, t + 0.1 - uneven[0]!.t, 0.05);
});
test('facts: every other frame missed is joined, a long gap is not', () => {
  let i = 0;
  near(facts(film(0, 4, 8, () => i++ % 2 ? [] : [UP]), 4, false).handsSeen, 1, 1e-9);
  i = 0;
  near(facts(film(0, 4, 8, () => i++ % 3 ? [] : [UP]), 4, false).handsSeen, 1, 1e-9, 'gaps of exactly 0.25 s');
  const f = facts(film(0, 6, 8, t => t < 2 || t >= 4 ? [UP] : []), 6, false);
  near(f.handsSeen, 4 / 6, 1e-9); near(f.signingSec, 4, 1e-6);
});
test('facts: time before the first hand and after the last one does not count', () => {
  const f = facts(film(0, 6, 8, t => t >= 1 && t < 5 ? [UP] : []), 6, true);
  near(f.handsSeen, 1, 1e-9); near(f.signingSec, 4, 1e-6);
  assert.equal(f.cutAtEnd, true);
});
test('facts: raised means a palm above 0.80', () => {
  const low = facts(film(0, 4, 8, () => [LOW]), 4, false);
  assert.equal(low.signingSec, 0); near(low.handsSeen, 1, 1e-9);
  assert.equal(facts(film(0, 4, 8, () => [0.8]), 4, false).signingSec, 0);
  near(facts(film(0, 4, 8, t => t < 3 ? [LOW, UP] : [LOW]), 4, false).signingSec, 3, 1e-6);
});
test('facts: one frame, bad times and a stalled tracker give sane numbers', () => {
  const one = facts([{ t: 1, hands: [hand(UP)] }], 3, false);
  assert.equal(one.handsSeen, 1); near(one.signingSec, 1 / LIMITS.trackFps, 1e-9);
  const same = facts([1, 1, 0.5, 1].map(t => ({ t, hands: [hand(UP)] })), 1, false);
  assert.ok(same.signingSec >= 0 && same.handsSeen >= 0 && same.handsSeen <= 1);
  assert.ok(facts([0, 5].map(t => ({ t, hands: [hand(UP)] })), 5.1, false).handsSeen < 0.7);
});

/** The first stop, and every number shown on the way. */
const run = (frames: HandFrame[]): { stopAt: number | null; shown: number[] } => {
  const s = createStopper(), shown: number[] = [];
  for (const f of frames) {
    const r = s.push(f);
    assert.equal(r.low || r.stop, r.low);
    if (r.stop) return { stopAt: f.t, shown };
    assert.equal(r.secondsLeft > 0, r.low);
    if (r.secondsLeft !== shown.at(-1)) shown.push(r.secondsLeft);
  }
  return { stopAt: null, shown };
};
test('stopper: raised, then low for 2 s, counts 2, 1 and stops', () => {
  for (const fps of [4, 8, 12, 30]) {
    const r = run(film(0, 6, fps, t => t < 2 ? [UP] : [LOW]));
    near(r.stopAt!, 2 + LIMITS.handsLowSec, 1 / fps + 1e-6, `${fps} fps`);
    assert.deepEqual(r.shown, [0, 2, 1]);
  }
});
test('stopper: needs 1 s of raised hands first', () => {
  assert.deepEqual(run(film(0, 6, 8, () => [LOW])), { stopAt: null, shown: [0] });
  assert.equal(run(film(0, 6, 8, t => t < 0.6 ? [UP] : [LOW])).stopAt, null);
});
test('stopper: a raised hand cancels and the count starts again', () => {
  const r = run(film(0, 8, 8, t => t < 2 || (t >= 3.5 && t < 3.6) ? [UP, LOW] : [LOW]));
  near(r.stopAt!, 5.625, 1e-6); assert.deepEqual(r.shown, [0, 2, 1, 0, 2, 1]);
});
test('stopper: lost tracking never stops', () => {
  assert.equal(run(film(0, 9, 8, t => t < 2 ? [UP] : [])).stopAt, null);
  assert.equal(run(film(0, 9, 8, t => t < 2 ? [UP] : t < 3.5 ? [LOW] : [])).stopAt, null);
  near(run(film(0, 9, 8, t => t < 2 ? [UP] : t >= 3 && t < 3.25 ? [] : [LOW])).stopAt!, 4, 1e-6, 'a short miss is allowed');
  near(run(film(0, 9, 8, t => t < 2 ? [UP] : t >= 3 && t < 3.5 ? [] : [LOW])).stopAt!, 5.5, 1e-6, 'a long miss starts again');
});
test('stopper: a jump in time counts for nothing', () => {
  const s = createStopper();
  for (const f of film(0, 2, 8, () => [UP])) s.push(f);
  assert.deepEqual(s.push({ t: 2, hands: [hand(LOW)] }), { low: true, secondsLeft: 2, stop: false });
  assert.deepEqual(s.push({ t: 9, hands: [hand(LOW)] }), { low: true, secondsLeft: 2, stop: false });
  const u = createStopper();
  u.push({ t: 0, hands: [hand(UP)] }); u.push({ t: 5, hands: [hand(UP)] });
  assert.equal(u.push({ t: 5.1, hands: [hand(LOW)] }).low, false);
});

test('worker: a clip that stops decoding early is a failure, a bad patch in the middle is not', async () => {
  Object.assign(globalThis, { self: {} }); // the file starts itself as a worker
  const { endsEarly } = await import('../../src/hands/worker.ts');
  assert.equal(endsEarly(31 / 12, 4), true, '31 of 48 frames');
  assert.equal(endsEarly(-Infinity, 4), true, 'no frame at all');
  assert.equal(endsEarly(NaN, 4), true);
  assert.equal(endsEarly(47 / 12, 4), false, 'the last frame came, whatever was missed before it');
  assert.equal(endsEarly(3, 4), false, 'exactly 1 s');
  assert.equal(endsEarly(2.99, 4), true);
  assert.equal(endsEarly(0, 0.5), false, 'a very short clip');
});

test('skin masks: a busy moment does not stop them, three failures in a row do', () => {
  const pace = createPace(6000);
  for (let i = 0; i < 10; i++) assert.equal(pace(900, true), true, 'slow, but within the total');
  assert.deepEqual([false, false, true, false, false].map(ok => pace(5, ok)), [true, true, true, true, true]);
  assert.equal(pace(5, false), false);
});
test('skin masks stop when their total time passes three times the clip length', () => {
  const pace = createPace(1000);
  assert.deepEqual([1000, 2000, 1].map(ms => pace(ms, true)), [true, true, false]);
  const failing = createPace(1000);
  assert.equal(failing(3001, false), false, 'failed ones cost time too');
});
test('second look: adds a lost hand, never the same hand twice, never a third', () => {
  const at = (x: number, size = 0.1): Hand => ({ side: 'L', score: 0.9, points: Array.from({ length: 21 }, (_, i) => [x, 0.5 + (i === 0 ? size : 0), 0]) });
  const a = at(0.2), b = at(0.6), c = at(0.9);
  assert.deepEqual(addMissed([a], [at(0.22), b]), [a, b]);
  assert.deepEqual(addMissed([], [a, b]), [a, b]);
  assert.deepEqual(addMissed([a], [b, c]), [a, b]);
  assert.deepEqual(addMissed([a, b], [c]), [a, b]);
  const big = at(0.3, 0.5);
  assert.deepEqual(addMissed([big], [at(0.45, 0.5)]), [big], 'a big hand near the camera, found a little to the side');
});
