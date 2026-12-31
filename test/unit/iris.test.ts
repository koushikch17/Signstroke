import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fromIris } from '../../contracts/iris.ts';

const load = (n: string): Record<string, unknown> => JSON.parse(readFileSync(new URL(`../../contracts/fixtures/${n}.json`, import.meta.url), 'utf8'));
const done = (raw: unknown) => { const r = fromIris(raw); assert.equal(r.status, 'done'); return r.status === 'done' ? r.translation : assert.fail(); };

test('every fixture reads as expected', () => {
  const expected: [string, number | null, number][] = [['normal', 0.86, 2], ['serious', 0.91, 2], ['emergency', 0.93, 1], ['low_score', 0.31, 1], ['null_score', null, 1], ['empty', null, 0], ['cut_off', 0.74, 1], ['one_block', 0.82, 1]];
  for (const [name, confidence, count] of expected) {
    const raw = load(name), t = done(raw);
    assert.equal(t.text, raw.text); assert.equal(t.confidence, confidence); assert.equal(t.segments.length, count); assert.equal(t.model, 'iris.5.glance');
  }
  assert.deepEqual(fromIris(load('failed')), { status: 'failed', code: 'server' });
});
test('waiting and failed states', () => {
  for (const status of ['queued', 'in_progress']) assert.deepEqual(fromIris({ status }), { status: 'working' });
  for (const raw of [null, 'x', [], {}, { status: 'canceled' }, { status: 'new_thing' }]) assert.deepEqual(fromIris(raw), { status: 'failed', code: 'server' });
  assert.deepEqual(fromIris({ status: 'failed', error: { code: 'processing_failed' } }), { status: 'failed', code: 'bad_clip' });
});
test('a bad score is null, never 0', () => {
  for (const confidence of [undefined, null, '0.9', NaN, -0.1, 1.1, Infinity]) assert.equal(done({ status: 'completed', text: 'a', confidence }).confidence, null);
  assert.equal(done({ status: 'completed', text: 'a', confidence: 0 }).confidence, 0);
});
test('broken segments are dropped, the text stays', () => {
  const segments = [{ start: 0, end: 1, text: 'ok', id: 's' }, { start: 2, end: 1, text: 'backwards' }, { start: 0, end: 1, text: ' ' }, { start: '0', end: 1, text: 'x' }, null];
  assert.deepEqual(done({ status: 'completed', text: 'full', confidence: 0.9, segments }).segments, [{ start: 0, end: 1, text: 'ok' }]);
});
