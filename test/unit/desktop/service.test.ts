import assert from 'node:assert/strict';
import test from 'node:test';
import { LIMITS } from '../../../contracts/limits.ts';
import type { Clip, ServiceError } from '../../../contracts/types.ts';
import { createService, isAborted, ServiceFailure, type ServiceOptions, type TokenStore } from '../../../src/main/service.ts';

interface Fake { url: string; close(): Promise<void> }
const { startFake, SCENARIOS } = await import(new URL('../../../tools/fake-server.mjs', import.meta.url).href) as { startFake(o: object): Promise<Fake>; SCENARIOS: string[] };
const box = (type: string, ...inside: Buffer[]): Buffer => { const body = Buffer.concat(inside), head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
const MP4 = new Uint8Array(Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('moov', box('avc1')), box('mdat', Buffer.from('video'))]));
const clip = (bytes: Uint8Array<ArrayBuffer> = MP4): Clip => ({ bytes, mime: 'video/mp4', durationSec: 2, width: 640, height: 480, cutAtEnd: false, source: { kind: 'camera' } });
const memory = (value: string | null = null): TokenStore & { value: string | null } => ({ value, async get() { return this.value; }, async set(v) { this.value = v; }, async clear() { this.value = null; } });
const token = (o: { token?: string; tier?: 'user' | 'judge'; expires?: string } = {}): string => JSON.stringify({ token: 'tok', tier: 'user', expires: '2099-01-01T00:00:00Z', ...o });
const never = new AbortController().signal;

/** A clock that runs ahead: a wait takes 5 real ms. The time limits (15 s, 60 s) take `limit` real ms and are written down apart. */
function clock(limit = 5000) {
  const waits: number[] = [], limits: number[] = []; let ahead = 0; const from = Date.now(); // only our own waiting moves this clock, so a busy PC does not change the steps
  return { waits, limits, now: () => from + ahead, sleep: (ms: number, signal?: AbortSignal) => new Promise<void>((ok, no) => {
    if (signal?.aborted) return no(new Error('stopped'));
    const long = ms >= 10_000; (long ? limits : waits).push(ms);
    const t = setTimeout(() => { ahead += ms; ok(); }, long ? limit : 5);
    signal?.addEventListener('abort', () => { clearTimeout(t); no(new Error('stopped')); }, { once: true });
  }) };
}
const failure = async (p: Promise<unknown>, code: ServiceError, more: Partial<Pick<ServiceFailure, 'forgetHandle' | 'newKey' | 'needsCode'>> = {}): Promise<void> => {
  const e = await p.then(() => assert.fail(`expected ${code}`), (x: unknown) => x);
  assert.ok(e instanceof ServiceFailure, String(e)); assert.equal(e.message, code); assert.equal(isAborted(e), false);
  assert.deepEqual({ code: e.code, forgetHandle: e.forgetHandle, newKey: e.newKey, needsCode: e.needsCode }, { code, forgetHandle: false, newKey: false, needsCode: false, ...more });
};
type Reply = Response | Error | 'hang';
/** A server made of a list: each call takes the next reply. */
function stub(replies: Reply[], o: Partial<ServiceOptions> & { limit?: number } = {}) {
  const calls: { method: string; path: string; headers: Record<string, string> }[] = [], time = clock(o.limit), store = memory(token());
  const service = createService({ base: 'http://x', store, now: time.now, sleep: time.sleep, ...o, fetch: async (url, init) => {
    calls.push({ method: init.method ?? 'GET', path: url.slice(8), headers: init.headers as Record<string, string> });
    const r = replies.shift(); assert.ok(r, `no reply left for ${url}`);
    if (r === 'hang') return new Promise(() => {}); // it even ignores the signal
    if (r instanceof Error) throw r;
    return r;
  } });
  return { service, calls, store, waits: time.waits, limits: time.limits };
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status, headers });
const accepted = () => json(202, { handle: 'h1' }), working = (h = {}) => json(200, { status: 'working' }, h), done = (translation: unknown = { text: 'hi', confidence: 0.9, segments: [], model: 'm' }) => json(200, { status: 'done', translation });

test('fake server', async t => {
  let fake = await startFake({ port: 0, workMs: 20, slowMs: 80 });
  t.after(() => fake.close());
  const made = (store = memory()) => { const time = clock(); return { store, waits: time.waits, service: createService({ base: 'http://fake', store, now: time.now, sleep: time.sleep, fetch: (url, init) => fetch(url.replace('http://fake', fake.url), init) }) }; };
  const log = async () => await (await fetch(`${fake.url}/__fake/log`)).json() as { route: string; key: string | null; bytes: number; h264: boolean | null; repeated: boolean }[];
  await t.test('all 12 scenarios', async () => {
    assert.equal(SCENARIOS.length, 12);
    const { service } = made(), text: Record<string, string> = {}, score: Record<string, number | null> = {};
    for (const s of SCENARIOS) {
      await fetch(`${fake.url}/__fake/${s}`);
      const handles: string[] = [], run = service.translate(clip(), crypto.randomUUID(), never, h => { handles.push(h); });
      if (s === 'busy' || s === 'no_credit') { await failure(run, s); assert.equal(handles.length, 0); continue; }
      if (s === 'failed') { await failure(run, 'server', { forgetHandle: true, newKey: true }); continue; }
      const r = await run; text[s] = r.text; score[s] = r.confidence; assert.equal(handles.length, 1, s);
    }
    assert.equal(text.normal, 'See you at lunch. Save me a seat.'); assert.equal(text.slow, text.normal); assert.equal(text.empty, ''); assert.equal(score.null_score, null); assert.equal(text.emergency, 'Please call an ambulance.');
  });
  await t.test('raw bytes, headers and the same key on a second try', async () => {
    await fetch(`${fake.url}/__fake/reset`);
    const { service } = made(), key = crypto.randomUUID();
    await service.translate(clip(), key, never, () => {}); await service.translate(clip(), key, never, () => {});
    const up = (await log()).filter(l => l.route === 'POST /api/translate');
    assert.deepEqual(up.map(l => [l.key, l.bytes, l.h264, l.repeated]), [[key, MP4.length, true, false], [key, MP4.length, true, true]]);
  });
  await t.test('resume and remove', async () => {
    const { service } = made(); let handle = '';
    await service.translate(clip(), crypto.randomUUID(), never, h => { handle = h; });
    assert.equal((await service.resume(handle, never)).text, 'See you at lunch. Save me a seat.');
    await service.remove(handle); await failure(service.resume(handle, never), 'unauthorised', { forgetHandle: true });
  });
  await t.test('judge code', async () => {
    const { service, store } = made(); await service.getToken(); const before = store.value;
    assert.equal(await service.judgeCode('wrong'), false); assert.equal(store.value, before);
    assert.equal(await service.judgeCode('judge'), true); assert.match(store.value ?? '', /"tier":"judge"/);
    assert.equal((await service.translate(clip(), crypto.randomUUID(), never, () => {})).model, 'iris.5.glance');
  });
  await t.test('server restarted: its tokens are gone', async () => {
    const user = made(), judge = made(); let handle = '';
    await user.service.translate(clip(), crypto.randomUUID(), never, h => { handle = h; }); await judge.service.judgeCode('judge');
    await fake.close(); await failure(user.service.resume(handle, never), 'offline');
    fake = await startFake({ port: 0, workMs: 20 });
    await failure(user.service.resume(handle, never), 'unauthorised', { forgetHandle: true }); // the job is gone too: Try again uploads with the same key
    const renewed = user.store.value; assert.equal((await user.service.translate(clip(), crypto.randomUUID(), never, () => {})).text, 'See you at lunch. Save me a seat.'); assert.equal(user.store.value, renewed);
    await failure(judge.service.translate(clip(), crypto.randomUUID(), never, () => {}), 'unauthorised', { forgetHandle: true, needsCode: true }); assert.equal(judge.store.value, null);
    await judge.service.translate(clip(), crypto.randomUUID(), never, () => {}); assert.match(judge.store.value ?? '', /"tier":"user"/);
  });
});

test('refused before anything is sent: no address, too big, empty', async () => {
  const none = stub([], { base: '' });
  await failure(none.service.translate(clip(), 'k', never, () => {}), 'server'); await failure(none.service.getToken('x'), 'server'); assert.equal(await none.service.judgeCode('x'), false); await none.service.remove('h');
  const big = stub([]); await failure(big.service.translate(clip(new Uint8Array(LIMITS.maxUploadBytes + 1)), 'k', never, () => {}), 'bad_clip'); await failure(big.service.translate(clip(new Uint8Array(0)), 'k', never, () => {}), 'bad_clip');
  assert.equal(none.calls.length + big.calls.length, 0);
});
test('Retry-After is honoured, as a header or in the body', async () => {
  const s = stub([accepted(), working({ 'retry-after': '3' }), json(429, { code: 'busy', retryAfter: 4 }), new Response('slow down', { status: 503, headers: { 'retry-after': '5' } }), done()]);
  assert.equal((await s.service.translate(clip(), 'k', never, () => {})).text, 'hi'); assert.deepEqual(s.waits, [600, 3000, 4000, 5000]);
  await failure(stub([accepted(), json(429, { code: 'busy', retryAfter: 600 })]).service.translate(clip(), 'k', never, () => {}), 'busy'); // longer than we may wait
});
test('every 0.6 s for 20 s, then every 2 s, and never past 90 s', async () => {
  const s = stub([accepted(), ...Array.from({ length: 200 }, () => working())]);
  await failure(s.service.translate(clip(), 'k', never, () => {}), 'server');
  assert.deepEqual(s.waits.slice(0, 33), Array(33).fill(600)); assert.ok(s.waits.slice(35).every(w => w === 2000)); const all = s.waits.reduce((a, b) => a + b, 0); assert.ok(all > 80_000 && all <= LIMITS.giveUpMs, String(all));
});
test('answers that are not JSON', async () => {
  for (const [status, code] of [[413, 'bad_clip'], [429, 'busy'], [500, 'server'], [402, 'no_credit'], [404, 'server'], [202, 'server']] as const) await failure(stub([new Response('<html>', { status })]).service.translate(clip(), 'k', never, () => {}), code);
});
test('three network failures in a row are offline, two are not', async () => {
  const down = () => new TypeError('fetch failed');
  const s = stub([down(), down(), accepted(), down(), down(), done()]); await s.service.translate(clip(), 'k', never, () => {});
  assert.ok(s.calls.filter(c => c.method === 'POST').every(c => c.headers['idempotency-key'] === 'k'));
  await failure(stub([down(), down(), down()]).service.translate(clip(), 'k', never, () => {}), 'offline');
  await failure(stub([accepted(), down(), down(), down()]).service.translate(clip(), 'k', never, () => {}), 'offline'); // the handle is kept: Try again resumes
});
test('401: one new token, one more try', async () => {
  const no = () => json(401, { code: 'unauthorised' }), fresh = (t: string) => new Response(token({ token: t }));
  const s = stub([no(), fresh('new'), accepted(), done()]); await s.service.translate(clip(), 'k', never, () => {});
  assert.deepEqual(s.calls.map(c => c.headers.authorization), ['Bearer tok', undefined, 'Bearer new', 'Bearer new']); assert.deepEqual([s.calls[0]?.headers['idempotency-key'], s.calls[2]?.headers['idempotency-key']], ['k', 'k']);
  await failure(stub([no(), fresh('new'), no()]).service.translate(clip(), 'k', never, () => {}), 'unauthorised', { forgetHandle: true });
});
test('one failed question about the job does not end it, three in a row do', async () => {
  const bad = (n: number) => json(n, { code: 'server' }), s = stub([accepted(), bad(502), working(), bad(500), bad(504), done()]);
  assert.equal((await s.service.translate(clip(), 'k', never, () => {})).text, 'hi');
  await failure(stub([accepted(), bad(502), bad(502), bad(502)]).service.translate(clip(), 'k', never, () => {}), 'server');
});
test("the judges' credit is used up: the message goes on with the public credit", async () => {
  const none = () => json(402, { code: 'no_credit' }), s = stub([none(), new Response(token({ token: 'new' })), accepted(), done()], { store: memory(token({ tier: 'judge' })) });
  assert.equal((await s.service.translate(clip(), 'k', never, () => {})).text, 'hi'); assert.deepEqual(s.calls.map(c => c.headers.authorization), ['Bearer tok', undefined, 'Bearer new', 'Bearer new']);
  await failure(stub([none()]).service.translate(clip(), 'k', never, () => {}), 'no_credit');
});
test('an older message that the judge code cannot read does not throw the code away', async () => {
  const store = memory(token({ tier: 'judge' })); await failure(stub([json(401, { code: 'unauthorised' })], { store }).service.resume('h1', never), 'unauthorised', { forgetHandle: true });
  assert.equal(store.value, token({ tier: 'judge' }));
});
test('stop: an abort is not an error, and nothing more is sent', async () => {
  for (const replies of [['hang'], [accepted(), 'hang']] as Reply[][]) {
    const s = stub(replies), stop = new AbortController(), run = s.service.translate(clip(), 'k', stop.signal, () => {}); setTimeout(() => stop.abort(), 30);
    const e = await run.then(() => null, (x: unknown) => x); assert.ok(isAborted(e)); assert.equal(e instanceof ServiceFailure, false);
  }
  const s = stub([]); assert.ok(isAborted(await s.service.translate(clip(), 'k', AbortSignal.abort(), () => {}).catch((x: unknown) => x))); assert.equal(s.calls.length, 0);
});
test('an upload that hangs stops after 60 s and is not sent again', async () => { const s = stub(['hang'], { limit: 20 }); await failure(s.service.translate(clip(), 'k', never, () => {}), 'offline'); assert.equal(s.calls.length, 1); assert.deepEqual(s.limits, [60_000]); });
test('the reply is checked', async () => {
  const s = stub([accepted(), done({ text: 'hi', confidence: 7, segments: [{ start: 0, end: 1, text: 'hi' }, { start: 2, end: 1, text: 'x' }, null, { text: 1 }], extra: 1, recorded: true })]);
  assert.deepEqual(await s.service.translate(clip(), 'k', never, () => {}), { text: 'hi', confidence: null, segments: [{ start: 0, end: 1, text: 'hi' }], model: '' });
  for (const bad of [json(200, { status: 'done', translation: { text: 5 } }), json(200, { status: 'done' }), json(200, []), json(200, { status: 'failed', code: 'made_up' })]) await failure(stub([accepted(), bad]).service.translate(clip(), 'k', never, () => {}), 'server', { forgetHandle: true, newKey: true });
  await failure(stub([json(202, { handle: '' })]).service.translate(clip(), 'k', never, () => {}), 'server');
  await failure(stub([json(200, { token: 'a b', tier: 'user', expires: '2099-01-01' })], { store: memory() }).service.getToken(), 'server');
});
test('tokens: kept, renewed when old, and a broken store does not stop us', async () => {
  assert.equal(await stub([]).service.getToken(), 'tok');
  assert.equal(await stub([new Response(token({ token: 'n' }))], { store: memory(token({ expires: '2020-01-01' })) }).service.getToken(), 'n');
  const judge = memory(token({ tier: 'judge', expires: '2020-01-01' })); await failure(stub([], { store: judge }).service.translate(clip(), 'k', never, () => {}), 'unauthorised', { forgetHandle: true, needsCode: true }); assert.equal(judge.value, null);
  const no = async () => { throw new Error('locked'); }; const b = stub([new Response(token({ token: 'n' }))], { store: { get: no, set: no, clear: no } }); assert.equal(await b.service.getToken(), 'n'); assert.equal(await b.service.getToken(), 'n');
  assert.equal(await stub([new Response(token({ token: 'n' }))], { store: memory('not json') }).service.getToken(), 'n');
});
