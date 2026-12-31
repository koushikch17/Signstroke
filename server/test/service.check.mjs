import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { fromIris } from '../../contracts/iris.ts';
import { fixture } from '../fake/sign-speak.mjs';
import { seal } from '../lib/seal.mjs';
import { clip, localFetch, SECRETS, setup, START } from './helpers.mjs';

const is = (r, status, code) => assert.deepEqual([r.status, r.body?.code], [status, code]);

test('health: ready only with all settings, and it never says what is missing', async t => {
  const s = await setup(t), r = await s.ask('GET', '/api/health');
  assert.deepEqual([r.status, r.body], [200, { ok: true, ready: true }]);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal(r.headers.get('access-control-allow-origin'), null);
  const bare = await setup(t, { env: { JUDGE_CODE: '' } });
  assert.deepEqual((await bare.ask('GET', '/api/health')).body, { ok: true, ready: false });
  const refused = await bare.ask('POST', '/api/token', { body: '{}' });
  assert.deepEqual([refused.status, refused.body], [503, { code: 'server' }]);
});

test('token: user, judge, wrong code, bad JSON, too big', async t => {
  const s = await setup(t), ask = body => s.ask('POST', '/api/token', { body });
  const user = await ask('{}'), judge = await ask(JSON.stringify({ code: SECRETS.code }));
  assert.deepEqual([user.status, user.body.tier, user.body.expires], [200, 'user', '2027-01-30T08:00:00.000Z']);
  assert.deepEqual([judge.status, judge.body.tier, judge.body.expires], [200, 'judge', '2027-01-07T05:00:00.000Z']);
  assert.equal((await ask(undefined)).body.tier, 'user', 'no body');
  for (const code of ['wrong', '', null, 5]) is(await ask(JSON.stringify({ code })), 401, 'unauthorised');
  is(await ask('{'), 400, 'server');
  is(await ask(JSON.stringify({ x: 'a'.repeat(1100) })), 400, 'server');
  s.clock.at = Date.parse('2027-01-07T05:00:00Z');
  is(await ask(JSON.stringify({ code: SECRETS.code })), 401, 'unauthorised');
});

test('normal flow: right calls, right reply, file deleted', async t => {
  const s = await setup(t, { pending: 1 }), token = await s.token(), sent = await s.send(token);
  assert.equal(sent.status, 202);
  assert.deepEqual(Object.keys(sent.body), ['handle']);
  assert.equal(encodeURIComponent(sent.body.handle), sent.body.handle);
  assert.deepEqual((await s.read(token, sent.body.handle)).body, { status: 'working' });
  assert.equal(s.count('delete'), 0);
  assert.deepEqual((await s.read(token, sent.body.handle)).body, fromIris(fixture('normal')));
  assert.equal(s.state.files.size, 0);
  assert.deepEqual(s.state.calls.map(c => c.on), ['upload', 'create', 'read', 'read', 'delete']);
  assert.ok(s.state.calls.every(c => c.owner === SECRETS.user));
});

test('the rewritten address works the same, and other addresses do not', async t => {
  const s = await setup(t), token = await s.token(), { body: { handle } } = await s.send(token);
  assert.equal((await s.ask('GET', '/api?path=health')).body.ok, true);
  assert.equal((await s.ask('GET', `/api?path=translate/${handle}`, { token })).body.status, 'done');
  is(await s.ask('GET', `/api?path=translate/${handle}`), 401, 'unauthorised');
  is(await s.ask('POST', '/api?path=translate', { body: clip() }), 401, 'unauthorised');
  for (const path of ['/api', '/api/', '/api/nothing', '/api/translate/a/b', '/api?path=../lib/app.mjs', '/api/%', '/lib/app.mjs', '/api/token/constructor']) is(await s.ask('GET', path), 404, 'server');
  for (const [method, path] of [['GET', '/api/token'], ['GET', '/api/translate'], ['POST', '/api/health'], ['OPTIONS', '/api/translate'], ['PUT', `/api/translate/${handle}`]]) is(await s.ask(method, path), 405, 'server');
});

test('every final state deletes the file; processing_failed is a bad clip', async t => {
  const s = await setup(t), token = await s.token();
  for (const [reply, want] of [[fixture('normal'), 'done'], [fixture('empty'), 'done'], [fixture('failed'), 'server'], [{ status: 'failed', error: { code: 'processing_failed' } }, 'bad_clip'], [{ status: 'canceled' }, 'server']]) {
    s.state.reply = reply;
    const { body: { handle } } = await s.send(token), r = await s.read(token, handle);
    assert.equal(r.status, 200);
    assert.equal(r.body.code ?? r.body.status, want);
    assert.equal(s.state.files.size, 0);
  }
});

test('a failed or silent delete still gives the text', async t => {
  const s = await setup(t), token = await s.token();
  for (const how of ['fail', 'hang']) {
    const { body: { handle } } = await s.send(token), start = Date.now();
    if (how === 'fail') s.state.fail.push({ on: 'delete', status: 500, code: 'internal_error' }); else s.state.hang = 'delete';
    assert.equal((await s.read(token, handle)).body.translation.text, fixture('normal').text);
    assert.ok(Date.now() - start < 5000);
  }
});

test('refuses bad tokens and handles before any call', async t => {
  const s = await setup(t), token = await s.token(), other = await s.token(), { body: { handle } } = await s.send(token), before = s.state.calls.length;
  const changed = token.replace(/^./, c => (c === 'e' ? 'f' : 'e'));
  for (const bad of [undefined, '', 'x', changed, handle]) {
    is(await s.send(bad), 401, 'unauthorised');
    is(await s.read(bad, handle), 401, 'unauthorised');
    is(await s.ask('DELETE', `/api/translate/${handle}`, { token: bad }), 401, 'unauthorised');
  }
  for (const bad of [token, `${handle}x`, 'x', '~']) is(await s.read(token, bad), 401, 'unauthorised');
  is(await s.read(other, handle), 401, 'unauthorised');
  is(await s.ask('DELETE', `/api/translate/${handle}`, { token: other }), 401, 'unauthorised');
  s.clock.at = START + 16 * 60_000; is(await s.read(other, handle), 401, 'unauthorised');
  s.clock.at = START + 31 * 864e5; is(await s.send(token), 401, 'unauthorised');
  assert.equal(s.state.calls.length, before);
});

test('user and judge keys never stand in for each other', async t => {
  const s = await setup(t);
  for (const [code, key] of [[undefined, SECRETS.user], [SECRETS.code, SECRETS.judge]]) {
    s.state.calls.length = 0;
    const token = await s.token(code), { body: { handle } } = await s.send(token);
    assert.equal((await s.read(token, handle)).body.status, 'done');
    assert.ok(s.state.calls.length === 4 && s.state.calls.every(c => c.owner === key));
  }
  // the same install id in both tiers, which only we could seal
  const make = (purpose, tier, more = {}) => seal(SECRETS.secret, purpose, { install: 'same', tier, exp: START + 1e9, ...more });
  s.state.calls.length = 0;
  for (const [a, b] of [['user', 'judge'], ['judge', 'user']]) is(await s.read(make('token', a), make('job', b, { job: 'slrtx_1', file: 'file_1' })), 401, 'unauthorised');
  assert.equal(s.state.calls.length, 0);
});

test('bad clips never reach Sign-Speak', async t => {
  const s = await setup(t), token = await s.token();
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(500)]);
  for (const body of [webm, clip({ seconds: 60 }), clip({ extra: [Buffer.from('\0\0\0\x08mvex')] }), clip().subarray(0, -1), Buffer.alloc(0)]) is(await s.send(token, { body }), 422, 'bad_clip');
  is(await s.send(token, { headers: { 'content-type': 'video/webm' } }), 422, 'bad_clip');
  for (const key of ['', 'not-a-uuid']) is(await s.send(token, { key }), 422, 'bad_clip');
  is(await s.send(token, { body: clip({ mdat: 4_200_000 }) }), 413, 'bad_clip');
  is(await s.send(token, { headers: { 'content-length': '4200001' } }), 413, 'bad_clip');
  const endless = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1_000_000)); } }); // no length given
  const r = await s.app.fetch(new Request('https://test.invalid/api/translate', { method: 'POST', body: endless, duplex: 'half', headers: { authorization: `Bearer ${token}`, 'content-type': 'video/mp4', 'idempotency-key': randomUUID() } }));
  assert.equal(r.status, 413);
  assert.equal(s.state.calls.length, 0);
  assert.equal((await s.send(token, { body: clip({ mdat: 4_190_000 }) })).status, 202);
});

test('one job per retry, also when both come at once; another clip under the same key is refused', async t => {
  const s = await setup(t), token = await s.token(), key = randomUUID();
  const [a, b] = await Promise.all([s.send(token, { key }), s.send(token, { key })]), c = await s.send(token, { key: key.toUpperCase() });
  assert.deepEqual([b.body, c.body], [a.body, a.body]);
  assert.deepEqual([s.count('upload'), s.count('create'), s.state.jobs.size], [1, 1, 1]);
  is(await s.send(token, { key, body: clip({ seconds: 3 }) }), 422, 'bad_clip');
  assert.equal((await s.send(await s.token(), { key })).status, 202, 'another install');
  assert.equal(s.state.jobs.size, 2);
});

test('a handle older than 15 minutes says failed, not 401, so the app keeps its token', async t => {
  const s = await setup(t);
  for (const code of [undefined, SECRETS.code]) {
    const token = await s.token(code), { body: { handle } } = await s.send(token);
    s.clock.at += 14 * 60_000; s.state.pending = 0;
    s.state.fail.push({ on: 'read', status: 500 }); is(await s.read(token, handle), 502, 'server'); // still alive at 14 minutes
    assert.equal((await s.send(token)).status, 202);
    s.clock.at += 60_000;
    const r = await s.read(token, handle);
    assert.deepEqual([r.status, r.body], [200, { status: 'failed', code: 'server' }]);
    assert.equal(s.state.files.size, 1, 'its file is deleted, the other one stays');
    s.state.files.clear();
    assert.equal((await s.send(token)).status, 202, 'the token still works');
    s.state.files.clear();
  }
  const token = await s.token(), { body: { handle } } = await s.send(token);
  s.clock.at += 16 * 60_000;
  assert.equal((await s.ask('DELETE', `/api/translate/${handle}`, { token })).status, 204);
  assert.equal(s.state.files.size, 0);
});

test('the same clip again 14 minutes later is still the same job', async t => {
  const s = await setup(t), token = await s.token(), key = randomUUID(), first = await s.send(token, { key });
  s.clock.at += 14 * 60_000;
  assert.deepEqual((await s.send(token, { key })).body, first.body);
  assert.equal(s.state.jobs.size, 1);
});

test('the answer to a create is lost: Try again finds that job and pays once', async t => {
  const s = await setup(t), token = await s.token(), key = randomUUID();
  s.state.lose = 'create';
  is(await s.send(token, { key }), 502, 'server');
  assert.deepEqual([s.state.jobs.size, s.state.files.size], [1, 1], 'the job runs and keeps its file');
  const { status, body: { handle } } = await s.send(token, { key });
  assert.equal(status, 202);
  assert.deepEqual([s.state.jobs.size, s.count('upload')], [1, 1]);
  assert.equal((await s.read(token, handle)).body.status, 'done');
  assert.equal(s.state.files.size, 0);
});

test('lost after a "not ready": Try again asks with the key that was used last', async t => {
  const s = await setup(t), token = await s.token(), key = randomUUID();
  s.state.notReady = 1;
  const lost = t.mock.method(s.state.jobs, 'set', function (...a) { s.state.lose = 'create'; return Map.prototype.set.apply(this, a); });
  is(await s.send(token, { key }), 502, 'server');
  lost.mock.restore();
  assert.equal((await s.send(token, { key })).status, 202);
  const [one, two, three] = s.state.calls.filter(c => c.on === 'create').map(c => c.idem);
  assert.ok(one !== two && two === three);
  assert.equal(s.state.jobs.size, 1);
});

test('a refusal after a lost answer does not touch the paid job', async t => {
  for (const [status, code, http, ours] of [[429, 'rate_limited', 503, 'busy'], [503, 'overloaded', 503, 'busy'], [402, 'insufficient_credits', 402, 'no_credit'], [401, 'invalid_api_key', 502, 'server'], [422, 'unsupported_media', 422, 'bad_clip'], [409, 'idempotency_conflict', 502, 'server']]) {
    const s = await setup(t), token = await s.token(), key = randomUUID();
    s.state.lose = 'create';
    is(await s.send(token, { key }), 502, 'server');
    s.state.fail.push({ on: 'create', status, code });
    is(await s.send(token, { key }), http, ours);
    const { status: last, body: { handle } } = await s.send(token, { key });
    assert.equal(last, 202);
    assert.deepEqual([s.state.jobs.size, s.count('upload'), s.count('delete')], [1, 1, 0], code);
    assert.equal((await s.read(token, handle)).body.status, 'done');
  }
});

test('a 503 without "overloaded" can come after the job was made', async t => {
  const s = await setup(t), token = await s.token(), key = randomUUID();
  s.state.fail.push({ on: 'create', status: 503, text: '<html>' });
  is(await s.send(token, { key }), 503, 'busy');
  assert.equal(s.state.files.size, 1);
  assert.equal((await s.send(token, { key })).status, 202);
  const [one, two] = s.state.calls.filter(c => c.on === 'create').map(c => c.idem);
  assert.equal(one, two);
});

test('"not ready" after a lost answer means there was no job: it waits and goes on', async t => {
  const s = await setup(t), token = await s.token(), key = randomUUID();
  s.state.fail.push({ on: 'create', status: 500, code: 'internal_error' });
  is(await s.send(token, { key }), 502, 'server');
  s.state.notReady = 1;
  assert.equal((await s.send(token, { key })).status, 202);
  assert.deepEqual([s.waits, s.state.jobs.size, s.count('upload')], [[250], 1, 1]);
});

test('a repeat that hangs up leaves the file of a paid job', async t => {
  const s = await setup(t), token = await s.token(), key = randomUUID();
  s.state.lose = 'create';
  is(await s.send(token, { key }), 502, 'server');
  const stop = new AbortController();
  stop.abort();
  const request = new Request('https://test.invalid/api/translate', { method: 'POST', body: clip(), headers: { authorization: `Bearer ${token}`, 'content-type': 'video/mp4', 'idempotency-key': key } });
  Object.defineProperty(request, 'signal', { value: stop.signal });
  assert.equal((await s.app.fetch(request)).status, 502);
  assert.equal(s.state.files.size, 1);
  assert.equal((await s.send(token, { key })).status, 202);
  assert.equal(s.state.jobs.size, 1);
});

test('a lost start tried again after 15 minutes: the app is told to take a new key, not left with "server" for ever', async t => {
  const s = await setup(t), token = await s.token(), key = randomUUID();
  s.state.lose = 'create';
  is(await s.send(token, { key }), 502, 'server');
  s.clock.at += 16 * 60_000;
  const { status, body: { handle } } = await s.send(token, { key });
  assert.equal(status, 202);
  assert.deepEqual((await s.read(token, handle)).body, { status: 'failed', code: 'server' });
  assert.equal(s.state.files.size, 1, 'the second file is deleted');
  assert.equal((await s.send(token)).status, 202, 'a new key works');
});

test('a clear refusal: file deleted, and Try again starts fresh', async t => {
  const s = await setup(t), token = await s.token(), key = randomUUID();
  s.state.fail.push({ on: 'create', status: 429, code: 'rate_limited' });
  is(await s.send(token, { key }), 503, 'busy');
  assert.equal(s.state.files.size, 0);
  assert.equal((await s.send(token, { key })).status, 202);
  const [one, two] = s.state.calls.filter(c => c.on === 'create').map(c => c.idem);
  assert.notEqual(one, two);
  assert.deepEqual([s.count('upload'), s.state.jobs.size], [2, 1]);
});

test('cancelled during the upload: no job. A repeat that still waits gets one', async t => {
  let during = () => {};
  const s = await setup(t, { fetch: async (a, i) => { const r = await localFetch(a, i); if (a.endsWith('/files')) await during(); return r; } }), token = await s.token(), key = randomUUID();
  const post = signal => s.app.fetch(new Request('https://test.invalid/api/translate', { method: 'POST', body: clip(), signal, headers: { authorization: `Bearer ${token}`, 'content-type': 'video/mp4', 'idempotency-key': key } }));
  let stop = new AbortController();
  during = () => stop.abort();
  assert.equal((await post(stop.signal)).status, 502);
  assert.deepEqual([s.count('create'), s.state.files.size], [0, 0]);
  stop = new AbortController();
  let second;
  during = async () => { second = post(new AbortController().signal); await new Promise(done => setTimeout(done, 50)); stop.abort(); };
  await post(stop.signal);
  assert.equal((await second).status, 202);
  assert.deepEqual([s.count('create'), s.state.jobs.size], [1, 1]);
});

test('every call has a time limit and follows no redirect; every answer says no-store', async t => {
  const limits = new Map(), seen = [], timeout = AbortSignal.timeout;
  t.mock.method(AbortSignal, 'timeout', ms => { const signal = timeout.call(AbortSignal, ms); limits.set(signal, ms); return signal; });
  const s = await setup(t, { fetch: (a, i) => { seen.push([i.method, limits.get(i.signal), i.redirect]); return localFetch(a, i); } }), token = await s.token(), sent = await s.send(token), done = await s.read(token, sent.body.handle);
  assert.deepEqual(seen, [['POST', 30_000, 'error'], ['POST', 15_000, 'error'], ['GET', 10_000, 'error'], ['DELETE', 3_000, 'error']]);
  for (const r of [sent, done, await s.read(token, 'x'), await s.ask('GET', '/api/none'), await s.ask('POST', '/api/token', { body: '{}' })]) assert.equal(r.headers.get('cache-control'), 'no-store');
});

test('a redirect is not followed, so the key stays at one address', async t => {
  let visits = 0;
  const other = createServer((_q, r) => { visits++; r.end('{"id":"x"}'); }), first = createServer((_q, r) => { r.writeHead(307, { location: `http://127.0.0.1:${other.address().port}/` }); r.end(); });
  for (const server of [other, first]) { await new Promise(ok => server.listen(0, '127.0.0.1', ok)); t.after(() => { server.close(); server.closeAllConnections(); }); }
  const s = await setup(t, { env: { SIGN_SPEAK_BASE_URL: `http://127.0.0.1:${first.address().port}` } });
  is(await s.send(await s.token()), 502, 'server');
  assert.equal(visits, 0);
});

test('an unclear start keeps the file, and the key at Sign-Speak stays the same', async t => {
  const s = await setup(t), token = await s.token(), key = randomUUID();
  s.state.fail.push({ on: 'create', status: 500, code: 'internal_error' });
  is(await s.send(token, { key }), 502, 'server');
  assert.equal(s.state.files.size, 1, 'a job may be using it');
  assert.equal((await s.send(token, { key })).status, 202);
  const [one, two] = s.state.calls.filter(c => c.on === 'create').map(c => c.idem);
  assert.equal(one, two);
  assert.match(one, /^[0-9a-f]{64}$/);
  assert.equal(s.count('upload'), 1);
});

test('file_not_ready: waits longer and longer, 7.5 s in all, with a new key each time, then gives up', async t => {
  const s = await setup(t), token = await s.token();
  s.state.notReady = 6;
  assert.equal((await s.send(token)).status, 202);
  assert.deepEqual(s.waits, [250, 250, 500, 1000, 2000, 3500]);
  assert.equal(new Set(s.state.calls.filter(c => c.on === 'create').map(c => c.idem)).size, 7);
  s.state.notReady = 7;
  const key = randomUUID();
  is(await s.send(token, { key }), 502, 'server');
  assert.deepEqual([s.count('create'), s.state.jobs.size, s.state.files.size], [14, 1, 2]);
  assert.equal((await s.send(token, { key })).status, 202, 'Try again uses the file that is ready now');
  assert.deepEqual([s.count('upload'), new Set(s.state.calls.filter(c => c.on === 'create').map(c => c.idem)).size], [2, 15]);
});

test('all calls of one request share one deadline', async t => {
  let s, delay = 0;
  s = await setup(t, { fetch: (a, i) => { s.clock.at += delay; return localFetch(a, i); } });
  const token = await s.token();
  s.state.notReady = 5; delay = 26_000; // upload and one create use it up
  is(await s.send(token), 502, 'server');
  assert.deepEqual([s.count('upload'), s.count('create'), s.count('delete'), s.waits], [1, 1, 0, []]);
});

test('every error row, for upload, create and read', async t => {
  const s = await setup(t);
  const rows = [[402, 'insufficient_credits', 402, 'no_credit'], [429, 'quota_exceeded', 402, 'no_credit'], [429, 'rate_limited', 503, 'busy'], [503, 'overloaded', 503, 'busy'],
    [413, 'payload_too_large', 413, 'bad_clip'], [422, 'unsupported_media', 422, 'bad_clip'], [401, 'invalid_api_key', 502, 'server'], [403, 'wrong_key_type', 502, 'server'],
    [404, 'not_found', 502, 'server'], [409, 'idempotency_conflict', 502, 'server'], [500, 'internal_error', 502, 'server']];
  for (const on of ['upload', 'create', 'read']) for (const [status, code, http, ours] of rows) {
    const token = await s.token(), handle = on === 'read' ? (await s.send(token)).body.handle : null;
    s.state.files.clear();
    s.state.fail.push({ on, status, code, retryAfter: '7' });
    const r = handle ? await s.read(token, handle) : await s.send(token);
    if (on === 'create' && status === 409) { assert.equal(r.status, 202); continue; } // this key is used up, see above
    is(r, http, ours);
    const waits = ours === 'busy' ? 7 : undefined;
    assert.deepEqual(r.body, waits ? { code: ours, retryAfter: 7 } : { code: ours });
    assert.equal(r.headers.get('retry-after'), waits ? '7' : null);
    const unclear = on === 'create' && status === 500; // there may be a job that needs it
    assert.equal(s.state.files.size, unclear ? 1 : 0, `${on} ${status}`);
    assert.equal(s.state.fail.length, 0);
  }
  assert.deepEqual(s.waits, [], 'nothing is tried again');
});

test('odd answers: a date in Retry-After, HTML, no id, a dead line', async t => {
  let dead = false;
  const s = await setup(t, { fetch: (a, i) => { if (dead) throw new Error(`no route to ${a}`); return localFetch(a, i); } }), token = await s.token();
  s.state.fail.push({ on: 'upload', status: 503, code: 'overloaded', retryAfter: 'Fri, 01 Jan 2027 00:00:00 GMT' });
  assert.deepEqual((await s.send(token)).body, { code: 'busy' });
  s.state.fail.push({ on: 'upload', status: 200, text: '<html>' }); is(await s.send(token), 502, 'server');
  s.state.fail.push({ on: 'upload', status: 200, text: '{"id":"../../admin"}' }); is(await s.send(token), 502, 'server');
  s.state.fail.push({ on: 'upload', status: 429, text: 'slow down' }); is(await s.send(token), 503, 'busy');
  const { body: { handle } } = await s.send(token);
  s.state.fail.push({ on: 'read', status: 200, text: '<html>' }); is(await s.read(token, handle), 502, 'server');
  assert.equal(s.state.files.size, 1, 'unreadable is not final');
  dead = true;
  is(await s.send(token), 502, 'server');
  is(await s.read(token, handle), 502, 'server');
});

test('DELETE: 204, file gone, handle dead', async t => {
  const s = await setup(t), token = await s.token(), { body: { handle } } = await s.send(token), del = () => s.ask('DELETE', `/api/translate/${handle}`, { token });
  s.state.fail.push({ on: 'delete', status: 500 });
  const r = await del();
  assert.deepEqual([r.status, r.body], [204, null]);
  is(await s.read(token, handle), 401, 'unauthorised');
  is(await del(), 401, 'unauthorised');
  const next = (await s.send(token)).body.handle;
  await s.ask('DELETE', `/api/translate/${next}`, { token });
  assert.equal(s.state.files.size, 1, 'only the one whose delete failed');
});

test('limits: 20 clips in 10 minutes, two reads a second, per install', async t => {
  const s = await setup(t), token = await s.token();
  let handle;
  for (let i = 0; i < 20; i++) ({ body: { handle } } = await s.send(token));
  const r = await s.send(token);
  assert.deepEqual([r.status, r.body, r.headers.get('retry-after')], [503, { code: 'busy', retryAfter: 600 }, '600']);
  assert.equal((await s.send(await s.token())).status, 202);
  const read = () => s.ask('GET', `/api/translate/${handle}`, { token });
  assert.deepEqual([(await read()).status, (await read()).status], [200, 200]);
  assert.deepEqual((await read()).body, { code: 'busy', retryAfter: 1 });
  s.clock.at += 900; assert.equal((await read()).status, 503);
  s.clock.at += 100; assert.equal((await read()).status, 200);
});
