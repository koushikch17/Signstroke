import assert from 'node:assert/strict';
import test from 'node:test';

const { startFake, SCENARIOS } = await import(new URL('../../tools/fake-server.mjs', import.meta.url).href);
const box = (type: string, ...inside: Buffer[]): Buffer => { const body = Buffer.concat(inside), head = Buffer.alloc(8); head.writeUInt32BE(body.length + 8); head.write(type, 4, 'latin1'); return Buffer.concat([head, body]); };
const mp4 = Buffer.concat([box('ftyp', Buffer.from('isom0000')), box('moov', box('avc1')), box('mdat', Buffer.from('moof is only video data'))]);
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

test('fake server', async t => {
  const fake = await startFake({ port: 0, workMs: 40, slowMs: 300 });
  t.after(() => fake.close());
  const at = (p: string, init?: RequestInit) => fetch(fake.url + p, init);
  const { token } = await (await at('/api/token', { method: 'POST' })).json() as { token: string };
  const auth = { authorization: `Bearer ${token}` };
  const upload = (body: Uint8Array<ArrayBuffer>, key = crypto.randomUUID() as string) => at('/api/translate', { method: 'POST', body, headers: { ...auth, 'content-type': 'video/mp4', 'idempotency-key': key } });
  const finish = async (handle: string) => { for (;;) { const r = await (await at(`/api/translate/${handle}`, { headers: auth })).json() as { status: string; code?: string; translation?: { text: string } }; if (r.status !== 'working') return r; await wait(20); } };
  const bytes = new Uint8Array(mp4);

  await t.test('tokens and judge code', async () => {
    assert.equal((await at('/api/translate', { method: 'POST', body: bytes })).status, 401);
    assert.equal((await at('/api/token', { method: 'POST', body: '{"code":"wrong"}' })).status, 401);
    assert.equal(((await (await at('/api/token', { method: 'POST', body: '{"code":"judge"}' })).json()) as { tier: string }).tier, 'judge');
  });
  await t.test('all eight replies', async () => {
    for (const s of SCENARIOS.slice(0, 8)) {
      await at(`/__fake/${s}`);
      const r = await upload(bytes); assert.equal(r.status, 202);
      assert.equal((await finish(((await r.json()) as { handle: string }).handle)).status, s === 'failed' ? 'failed' : 'done', s);
    }
  });
  await t.test('busy, no credit, slow', async () => {
    await at('/__fake/busy'); const b = await upload(bytes); assert.equal(b.status, 503); assert.equal(b.headers.get('retry-after'), '2');
    await at('/__fake/no_credit'); assert.equal((await upload(bytes)).status, 402);
    await at('/__fake/slow'); const { handle } = await (await upload(bytes)).json() as { handle: string }; await wait(80);
    assert.equal(((await (await at(`/api/translate/${handle}`, { headers: auth })).json()) as { status: string }).status, 'working');
  });
  await t.test('bad clips', async () => {
    assert.equal((await upload(new Uint8Array(100))).status, 422);
    assert.equal((await upload(new Uint8Array(4_200_001))).status, 413);
  });
  await t.test('one job per key, delete, log and reset', async () => {
    await at('/__fake/reset');
    const key = crypto.randomUUID(), one = await (await upload(bytes, key)).json() as { handle: string }, two = await (await upload(bytes, key)).json() as { handle: string };
    assert.equal(one.handle, two.handle);
    assert.equal((await at(`/api/translate/${one.handle}`, { method: 'DELETE', headers: auth })).status, 204);
    const log = await (await at('/__fake/log')).json() as Record<string, unknown>[];
    assert.deepEqual(log.map(l => l.repeated), [false, true, false]);
    assert.equal(log[0]?.key, key); assert.equal(log[0]?.h264, true); assert.equal(log[0]?.fragmented, false); assert.equal(log[0]?.bytes, mp4.length);
    await at('/__fake/reset'); assert.deepEqual(await (await at('/__fake/log')).json(), []);
  });
});
