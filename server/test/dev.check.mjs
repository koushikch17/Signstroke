// dev.mjs over real HTTP. The --real wiring is tested with a fetch that leads to the fake; it is never started for real here.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fakeApp, listen, realApp } from '../dev.mjs';
import { startSignSpeak } from '../fake/sign-speak.mjs';
import { SIGN_SPEAK } from '../lib/settings.mjs';
import { clip } from './helpers.mjs';

const KEY = 's8k-test-only';
async function client(t, app) {
  const server = await listen(app, 0);
  t.after(() => server.close());
  const { token } = await (await fetch(`${server.url}/api/token`, { method: 'POST', body: '{}' })).json(), headers = { authorization: `Bearer ${token}` };
  const call = async (method, path, more = {}) => { const r = await fetch(server.url + path, { method, ...more, headers: { ...headers, ...more.headers } }); return { status: r.status, body: r.status === 204 ? null : await r.json() }; };
  return { call, send: (body = clip(), key = randomUUID()) => call('POST', '/api/translate', { body, headers: { 'content-type': 'video/mp4', 'idempotency-key': key } }) };
}
async function real(t, max) {
  const fake = await startSignSpeak({ keys: [KEY] }), lines = [];
  t.after(() => fake.close());
  const app = realApp({ key: KEY, max, log: l => lines.push(l), fetch: (a, i) => { assert.ok(a.startsWith(`${SIGN_SPEAK}/`)); return fetch(a.replace(SIGN_SPEAK, fake.base), i); } });
  return { ...await client(t, app), state: fake.state, lines };
}

test('with the fake: the whole way over HTTP, and a clip that is too big', async t => {
  const { app, fake } = await fakeApp({ reply: 'serious', log: () => {} });
  t.after(() => fake.close());
  const { call, send } = await client(t, app), { status, body } = await send(), read = () => call('GET', `/api/translate/${body.handle}`);
  assert.equal(status, 202);
  assert.deepEqual((await read()).body, { status: 'working' });
  assert.equal((await read()).body.translation.model, 'iris.5.glance');
  assert.deepEqual(await send(Buffer.alloc(6_000_000)), { status: 413, body: { code: 'bad_clip' } });
});

test('--real: needs a key and a sane number', () => {
  for (const [key, max] of [[undefined, 1], [' ', 1], [KEY, 0], [KEY, NaN], [KEY, 1.5]]) assert.throws(() => realApp({ key, max }));
});

test('--real: after the budget it is busy and sends nothing, but the paid job can be read and deleted', async t => {
  const { call, send, state, lines } = await real(t, 1), key = randomUUID();
  state.notReady = 1; // a clear "not yet" does not use the budget
  const { status, body: { handle } } = await send(clip(), key), before = state.calls.length;
  assert.equal(status, 202);
  assert.deepEqual(await send(), { status: 503, body: { code: 'busy' } });
  assert.deepEqual((await send(clip(), key)).body, { handle }, 'the same clip again is the same job');
  assert.equal(state.calls.length, before);
  assert.equal((await call('GET', `/api/translate/${handle}`)).body.status, 'done');
  assert.equal(state.files.size, 0);
  assert.ok(lines.includes('budget: 1 of 1 translations used') && !lines.join().includes(KEY));
});

test('--real: "not ready" gives the count back, but not for ever', async t => {
  const { send, state } = await real(t, 1);
  state.notReady = 99;
  assert.equal((await send()).status, 502);
  const before = state.calls.length;
  assert.equal((await send()).body.code, 'busy');
  assert.deepEqual([state.calls.length, state.calls.filter(c => c.on === 'create').length], [before, 7]);
});

test('--real: a create without a clear answer counts', async t => {
  const { send, state } = await real(t, 1);
  state.fail.push({ on: 'create', status: 500, code: 'internal_error' });
  assert.equal((await send()).status, 502);
  assert.equal((await send()).body.code, 'busy');
  assert.deepEqual([state.files.size, state.calls.filter(c => c.on === 'create').length], [1, 1], 'the file stays: a job may be using it');
});

test('--real: many clips at once make one upload and one job', async t => {
  const { send, state } = await real(t, 1), all = await Promise.all(Array.from({ length: 12 }, () => send()));
  assert.deepEqual([all.filter(r => r.status === 202).length, all.filter(r => r.body.code === 'busy').length], [1, 11]);
  assert.deepEqual([state.calls.filter(c => c.on === 'upload').length, state.jobs.size], [1, 1]);
});

test('--real: a refused upload gives its count back, but not for ever', async t => {
  const { send, state } = await real(t, 1);
  for (let i = 0; i < 9; i++) state.fail.push({ on: 'upload', status: 500, code: 'internal_error' });
  for (let i = 0; i < 5; i++) assert.equal((await send()).status, 502);
  assert.equal((await send()).body.code, 'busy');
  assert.equal(state.calls.length, 5);
});

test('the app hangs up during the upload: no job, and the file is deleted', async t => {
  let hangUp;
  const fake = await startSignSpeak({ keys: [KEY] });
  t.after(() => fake.close());
  const app = realApp({ key: KEY, max: 1, log: () => {}, fetch: async (a, i) => {
    const answer = await fetch(a.replace(SIGN_SPEAK, fake.base), i);
    if (a.endsWith('/files')) { hangUp.abort(); await new Promise(done => setTimeout(done, 200)); }
    return answer;
  } });
  const server = await listen(app, 0);
  t.after(() => server.close());
  const { token } = await (await fetch(`${server.url}/api/token`, { method: 'POST', body: '{}' })).json();
  hangUp = new AbortController();
  await assert.rejects(fetch(`${server.url}/api/translate`, { method: 'POST', body: clip(), signal: hangUp.signal, headers: { authorization: `Bearer ${token}`, 'content-type': 'video/mp4', 'idempotency-key': randomUUID() } }));
  for (let i = 0; i < 40 && fake.state.calls.length < 2; i++) await new Promise(done => setTimeout(done, 50));
  assert.deepEqual([fake.state.calls.map(c => c.on), fake.state.jobs.size, fake.state.files.size], [['upload', 'delete'], 0, 0]);
});

for (const [name, fail] of Object.entries({ billing: { status: 402, code: 'insufficient_credits' }, quota: { status: 429, code: 'quota_exceeded' }, 'an unreadable 429': { status: 429, text: 'no' } })) {
  test(`--real: ${name} stops uploads and creates, and the file is still deleted`, async t => {
    const { send, state } = await real(t, 5);
    state.fail.push({ on: 'create', ...fail });
    await send();
    assert.equal(state.files.size, 0);
    const before = state.calls.length;
    assert.deepEqual(await send(), { status: 402, body: { code: 'no_credit' } });
    assert.equal(state.calls.length, before);
  });
}
