import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fromIris as contract } from '../../contracts/iris.ts';
import { LIMITS } from '../../contracts/limits.ts';
import { MAX_BYTES } from '../lib/app.mjs';
import { fromIris } from '../lib/iris.mjs';
import { createLimit, createMemory } from '../lib/memory.mjs';
import { open, seal, upstreamKey } from '../lib/seal.mjs';
import { readSettings, SIGN_SPEAK } from '../lib/settings.mjs';

const FIXTURES = new URL('../../contracts/fixtures/', import.meta.url), SECRET = 'x'.repeat(32);

test('every fixture maps as in contracts/iris.ts', () => {
  const names = readdirSync(FIXTURES);
  assert.ok(names.length >= 8);
  for (const name of names) { const raw = JSON.parse(readFileSync(new URL(name, FIXTURES), 'utf8')); assert.deepEqual(fromIris(raw), contract(raw), name); }
});
test('odd bodies map as in contracts/iris.ts', () => {
  const done = { status: 'completed', text: 'a', model: 'm' };
  const odd = [null, undefined, 1, 'x', [], {}, { status: 'queued' }, { status: 'in_progress' }, { status: 'canceled' }, { status: 'new_word' }, { status: 'failed' },
    { status: 'failed', error: 'processing_failed' }, { status: 'failed', error: { code: 'processing_failed' } }, { status: 'canceled', error: { code: 'processing_failed' } },
    { status: 'completed' }, { ...done, text: 5, model: 5 }, ...[-1, 0, 1, 1.1, '0.5', NaN, null].map(confidence => ({ ...done, confidence })),
    { ...done, segments: 'x' }, { ...done, segments: [null, [], {}, { text: ' ', start: 0, end: 1 }, { text: 'a', start: '0', end: 1 }, { text: 'a', start: 2, end: 1 }, { text: 'a', start: 0, end: Infinity }, { text: 'a', start: NaN, end: 1 }, { text: 'a', start: 1, end: 1, id: 'dropped' }] }];
  for (const raw of odd) assert.deepEqual(fromIris(raw), contract(raw), JSON.stringify(raw));
});
test('the size limit is the one in contracts/limits.ts', () => assert.equal(MAX_BYTES, LIMITS.maxUploadBytes));

test('a seal opens only unchanged, in time and for its purpose', () => {
  const note = seal(SECRET, 'token', { install: 'a', exp: 100 }), [body, mac] = note.split('~');
  assert.match(note, /^[A-Za-z0-9_-]+~[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(open(SECRET, 'token', note, 99), { install: 'a', exp: 100 });
  const other = Buffer.from('{"install":"b","exp":100}').toString('base64url');
  for (const bad of [`${other}~${mac}`, `${body}~${mac.slice(1)}`, `${body}~${mac.slice(0, -1)}_`, `${body}~`, body, `${note}~`, '', '~', 'é~é', 'x'.repeat(5000), undefined]) assert.equal(open(SECRET, 'token', bad, 0), null);
  assert.equal(open(SECRET, 'job', note, 0), null);
  assert.equal(open(SECRET, 'token', note, 100), null);
  assert.equal(open('y'.repeat(32), 'token', note, 0), null);
  assert.equal(open(SECRET, 'token', seal(SECRET, 'token', { install: 'a' }), 0), null, 'no expiry');
});

test('the key at Sign-Speak depends on install, clip and client key', () => {
  const key = upstreamKey(SECRET, 'a', 'k', 'h');
  assert.equal(upstreamKey(SECRET, 'a', 'k', 'h'), key);
  for (const other of [['b', 'k', 'h'], ['a', 'l', 'h'], ['a', 'k', 'i']]) assert.notEqual(upstreamKey(SECRET, ...other), key);
});

test('settings: trimmed, all needed, and production ignores another address', () => {
  const env = { SIGN_SPEAK_KEY_USERS: ' u\n', SIGN_SPEAK_KEY_JUDGES: 'j', JUDGE_CODE: 'c ', SIGNSTROKE_SIGNING_SECRET: SECRET, SIGN_SPEAK_BASE_URL: 'http://127.0.0.1:1/v1/' };
  assert.deepEqual(readSettings(env), { keys: { user: 'u', judge: 'j' }, code: 'c', secret: SECRET, base: 'http://127.0.0.1:1/v1' });
  assert.equal(readSettings({ ...env, VERCEL_ENV: 'production' }).base, SIGN_SPEAK);
  for (const name of Object.keys(env).slice(0, 4)) assert.equal(readSettings({ ...env, [name]: ' ' }), null, name);
  assert.equal(readSettings({ ...env, SIGNSTROKE_SIGNING_SECRET: 'short' }), null);
});

test('memory forgets by time and by number; the limit frees again', () => {
  let at = 0;
  const m = createMemory({ now: () => at, ttl: 10, max: 2 });
  m.set('a', 1); m.set('b', 2); m.set('c', 3);
  assert.deepEqual([m.get('a'), m.get('b'), m.get('c')], [undefined, 2, 3]);
  at = 10; assert.equal(m.get('c'), undefined);
  const l = createLimit({ now: () => at, count: 2, ms: 5000 });
  assert.deepEqual([l.take('x'), l.take('x'), l.take('x'), l.take('y')], [0, 0, 5, 0]);
  at += 5000; assert.equal(l.take('x'), 0);
});

test('Vercel files: only the page folder is served, and nothing is installed', () => {
  const read = name => JSON.parse(readFileSync(new URL(`../${name}`, import.meta.url), 'utf8')), vercel = read('vercel.json'), pack = read('package.json');
  assert.equal(vercel.outputDirectory, 'public');
  assert.equal(vercel.functions['api/index.mjs'].maxDuration, 60);
  assert.equal(vercel.functions['api/index.mjs'].supportsCancellation, true); // else a cancelled clip is translated all the same
  assert.equal(pack.dependencies ?? pack.devDependencies ?? pack.scripts, undefined);
});
