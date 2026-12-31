import assert from 'node:assert/strict';
import test from 'node:test';
import { LIMITS } from '../../../contracts/limits.ts';
import type { Notice } from '../../../contracts/ipc.ts';
import type { Hand, HandFrame } from '../../../contracts/types.ts';
import { WORDS } from '../../../contracts/words.ts';
import {
  createFraming, createLimiter, createSpare, cutBy, cutReason, errorCode, honestFrames, judgePicture, measure, tooShort,
} from '../../../src/capture/rules.ts';
import { createRuns } from '../../../src/ui/pill/runs.ts';
import { view, type Model } from '../../../src/ui/pill/view.ts';

const rgba = (f: (i: number) => number, n = 64 * 48): Uint8ClampedArray => {
  const d = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) d.set([f(i), f(i), f(i), 255], i * 4);
  return d;
};
const hand = (x: number): Hand => ({ side: 'R', score: 1, points: Array.from({ length: 21 }, () => [x, 0.5, 0]) });
const frame = (t: number, hands: Hand[] = []): HandFrame => ({ t, hands });

test('picture gate: a bright, uneven, moving picture passes', () => {
  const a = measure(rgba(i => (i % 2 ? 40 : 160)), null);
  assert.equal(a.changed, 0);
  assert.equal(judgePicture(a), false, 'the first frame has nothing to compare with');
  const b = measure(rgba(i => (i % 2 ? 41 : 160)), a.luma);
  assert.ok(b.changed > 0);
  assert.equal(judgePicture(b), true);
});
test('picture gate: dark, flat and frozen pictures fail', () => {
  assert.equal(judgePicture({ brightness: 24.9, deviation: 30, changed: 9 }), false);
  assert.equal(judgePicture({ brightness: 90, deviation: 7.9, changed: 9 }), false);
  assert.equal(judgePicture({ brightness: 90, deviation: 30, changed: 0 }), false);
  assert.equal(judgePicture({ brightness: 25, deviation: 8, changed: 1 }), true);
  const flat = measure(rgba(() => 100), null);
  assert.ok(Math.abs(flat.brightness - 100) < 0.5 && flat.deviation < 0.5);
});
test('camera errors map by name', () => {
  const named = (name: string): Error => Object.assign(new Error('x'), { name });
  assert.equal(errorCode(named('NotFoundError')), 'no_camera');
  assert.equal(errorCode(named('NotAllowedError')), 'camera_blocked');
  assert.equal(errorCode(named('NotReadableError')), 'camera_in_use');
  assert.equal(errorCode(named('AbortError')), 'camera_in_use');
  assert.equal(errorCode('odd'), 'no_camera');
});
test('size and time stop', () => {
  assert.equal(cutReason(LIMITS.recordStopBytes - 1, LIMITS.maxSec - 0.1), null);
  assert.equal(cutReason(LIMITS.recordStopBytes, 3), 'size');
  assert.equal(cutReason(10, LIMITS.maxSec), 'time');
  assert.deepEqual((['key', 'hands_low', 'time', 'size'] as const).map(r => cutBy(r, 5, 10)), [false, false, true, true]);
});
test('a key press at the limit counts as time ran out: the review must open', () => {
  for (const [seconds, cut] of [[LIMITS.maxSec - 2, false], [LIMITS.maxSec - 0.6, false], [LIMITS.maxSec - 0.4, true], [LIMITS.maxSec, true], [LIMITS.maxSec + 0.3, true]] as const) assert.equal(cutBy('key', seconds, 10), cut, String(seconds));
  assert.equal(cutBy('key', 5, LIMITS.recordStopBytes), true, 'the size limit, with the key first');
  assert.equal(cutBy('hands_low', LIMITS.maxSec - 0.1, 10), false, 'hands down: he had finished');
});
test('too short', () => {
  assert.equal(tooShort(LIMITS.minSec - 0.01), true);
  assert.equal(tooShort(LIMITS.minSec), false);
});
test('limiter: never more than trackFps starts in one second', () => {
  const wait = createLimiter(LIMITS.trackFps);
  let now = 0, starts = 0;
  while (now < 10_000) { const w = wait(now); if (w > 0) now += w; else { starts++; now += 30; } }
  assert.ok(starts <= 80 && starts >= 75, String(starts));
  const slow = createLimiter(8);
  assert.equal(slow(0), 0);
  assert.ok(slow(400) > 0, 'a slow detect still leaves the page a rest');
});
test('framing: hands at the edge for a full second', () => {
  const f = createFraming();
  assert.equal(f(frame(0, [hand(0.999)])), false);
  assert.equal(f(frame(0.9, [hand(0.999)])), false);
  assert.equal(f(frame(1.0, [hand(1.02)])), true);
  assert.equal(f(frame(1.1, [hand(0.5)])), false);
  assert.equal(f(frame(1.2, [hand(0)])), false);
});
test('tracking is claimed only when it can be trusted', () => {
  const every = (from: number, to: number, hands: Hand[] = []): HandFrame[] => {
    const out: HandFrame[] = []; for (let t = from; t <= to; t += 0.125) out.push(frame(t, hands)); return out;
  };
  assert.equal(honestFrames([], 4), null, 'nothing came');
  assert.equal(honestFrames(every(3, 4), 4), null, 'loaded late and saw no hand');
  assert.equal(honestFrames([...every(0, 1), ...every(3, 4)], 4), null, 'a hole and no hand');
  assert.equal(honestFrames(every(0, 2), 4), null, 'stopped early and no hand');
  assert.equal(honestFrames(every(0.3, 4), 4)?.length, every(0.3, 4).length, 'covered: no hand is a real answer');
  assert.ok(honestFrames(every(1.4, 4), 4, 1.1), 'counted from when the user was told to sign');
  assert.ok(honestFrames(every(3, 4, [hand(0.5)]), 4), 'late, but hands were seen');
});
test('runs: old ids are ignored, a new start replaces the old one', () => {
  const r = createRuns<string>();
  assert.equal(r.start(1, 'a'), true);
  assert.equal(r.get(1), 'a');
  assert.equal(r.start(2, 'b'), true);
  assert.equal(r.get(1), undefined);
  assert.equal(r.start(1, 'late'), false);
  r.end(1);
  assert.equal(r.get(2), 'b');
  r.end(2);
  assert.equal(r.get(2), undefined);
  assert.equal(r.start(2, 'again'), false);
});
test('view: words for each state', () => {
  const base: Model = { state: 'idle', trigger: 'win', sample: false, secondsLeft: null, timeLeft: null, framing: false };
  const text = (m: Partial<Model>): string => view({ ...base, ...m }).text;
  assert.equal(text({ state: 'preparing' }), WORDS.pill.preparing);
  assert.equal(text({ state: 'recording' }), WORDS.pill.recording('win'));
  assert.equal(text({ state: 'recording', trigger: 'space' }), WORDS.pill.recording('space'));
  const both = (m: Partial<Model>): string[] => { const v = view({ ...base, state: 'recording', ...m }); return [v.text, v.detail]; }, how = WORDS.pill.recording('win');
  assert.deepEqual(both({}), [how, '']);
  assert.deepEqual(both({ framing: true }), [how, WORDS.pill.framing]);
  assert.deepEqual(both({ framing: true, timeLeft: 3 }), [how, '3 seconds left']); assert.deepEqual(both({ timeLeft: 1 }), [how, '1 second left']);
  assert.deepEqual(both({ timeLeft: 4, secondsLeft: 2 }), [how, WORDS.pill.stoppingIn(2)]);
  assert.deepEqual(both({ sample: true, framing: true }), [WORDS.pill.skip('win'), '']);
  assert.equal(text({ state: 'recording', sample: true, framing: true }), WORDS.pill.skip('win'));
  assert.equal(view({ ...base, state: 'recording', sample: true }).label, WORDS.labels.sample);
  assert.equal(text({ state: 'translating' }), WORDS.pill.translating);
  const notice: Notice = { text: WORDS.pill.slow, actions: ['cancel'] };
  const slow = view({ ...base, state: 'translating', notice });
  assert.deepEqual([slow.text, slow.actions, slow.sign], [WORDS.pill.slow, ['cancel'], 'busy']);
  assert.equal(view({ ...base, state: 'recording' }).sign, 'recording');
  assert.equal(view({ ...base, state: 'notice', notice: { text: 'x', detail: 'y', actions: ['copy'] } }).detail, 'y');
});
test('view: buttons that main offers show in every state, and our own live words stay', () => {
  const base: Model = { state: 'idle', trigger: 'win', sample: false, secondsLeft: null, timeLeft: null, framing: false };
  const notice: Notice = { text: 'from main', actions: ['cancel'] };
  for (const state of ['preparing', 'recording', 'translating', 'typing', 'notice'] as const) assert.deepEqual(view({ ...base, state, notice }).actions, ['cancel'], state);
  assert.equal(view({ ...base, state: 'preparing', notice }).text, WORDS.pill.preparing);
  const hinted = view({ ...base, state: 'recording', notice, secondsLeft: 1 }); assert.deepEqual([hinted.text, hinted.detail], ['from main', WORDS.pill.stoppingIn(1)]);
  assert.equal(view({ ...base, state: 'translating', notice }).text, 'from main');
  for (const sample of [false, true]) assert.equal(view({ ...base, state: 'recording', sample, notice }).text, 'from main'); // main knows the key that works now
  assert.equal(view({ ...base, state: 'recording', notice, timeLeft: 5 }).text, 'from main'); assert.equal(view({ ...base, state: 'recording', notice, framing: true }).text, 'from main'); // hints never hide how to stop
  assert.deepEqual(view({ ...base, state: 'preparing' }).actions, []);
});
test('spare: made ahead once, used once, and never made during a recording', async () => {
  let made = 0, broken = false; const closed: number[] = [];
  const spare = createSpare(async () => { if (broken) throw new Error('no WebGL'); return ++made; }, t => { closed.push(t); });
  await assert.rejects(spare.take(), 'nothing prepared: do not load now');
  await Promise.all([spare.prepare(), spare.prepare()]);
  assert.equal(made, 1);
  assert.equal(await spare.take(), 1);
  await assert.rejects(spare.take());
  broken = true; await spare.prepare(); // a failure is quiet here
  await assert.rejects(spare.take());
  broken = false; await spare.prepare();
  assert.equal(await spare.take(), 2, 'a failure is tried again for the next recording');
  spare.back(2); await spare.prepare();
  assert.equal(await spare.take(), 2, 'started again at once: the same one, no new load');
  spare.back(2); await spare.renew();
  assert.deepEqual([closed, made], [[2], 3], 'at rest: the used one is closed and a new one made');
  await spare.renew();
  assert.equal(made, 3, 'an unused one stays');
  spare.back(9);
  assert.deepEqual(closed, [2, 9], 'one is enough');
});
