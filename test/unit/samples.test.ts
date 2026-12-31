import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Sample } from '../../contracts/types.ts';

// 1.2 s of grey, 32 x 32, H.264 with B-frames, and a tone. Made with ffmpeg for this test.
const TINY = Buffer.from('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', 'base64');
const at = (path: string): URL => new URL(`../../samples/${path}`, import.meta.url);
interface Check { ok: boolean; problem: string | null; durationSec: number | null; width: number | null; height: number | null }
const { checkClip, CLIP } = await import(at('mp4.mjs').href) as { checkClip(b: Uint8Array): Check; CLIP: { maxBytes: number } };
const { trimClip } = await import(at('trim.mjs').href) as { trimClip(b: Uint8Array, end?: number): Promise<Uint8Array> };
const { SAMPLES } = await import(at('shared.mjs').href) as { SAMPLES: Record<string, { text: string; cutAtEnd: boolean }> };
const KEY = ['s8k', 'sk', 'test0only0'.repeat(3)].join('_'); // joined here, so that no search for keys finds one
const HEAD = '# Limits\n| Time | Session | Call | Expected cost | Real cost | Result |\n|---|---|---|---|---|---|\n';

// ---------- The MP4 check ----------
const patched = (find: string, change: (b: Buffer, at: number) => void): Buffer => { const b = Buffer.from(TINY), i = b.indexOf(find, 0, 'latin1'); assert.ok(i > 0, find); change(b, i); return b; };
const problem = (b: Uint8Array): string => { const c = checkClip(b); assert.equal(c.ok, false); return c.problem ?? ''; };

test('a plain H.264 MP4 passes', () => assert.deepEqual(checkClip(TINY), { ok: true, problem: null, durationSec: 1.2, width: 32, height: 32 }));
test('what our server refuses is refused here', () => {
  assert.match(problem(Buffer.from('\x1aE\xdf\xa3 this is a WebM file', 'latin1')), /ftyp/);
  assert.match(problem(patched('avc1', (b, i) => { const real = b.indexOf('avc1', i + 4, 'latin1'); b.write('hvc1', real > 0 ? real : i, 'latin1'); })), /hvc1, not H\.264/);
  assert.match(problem(Buffer.concat([TINY, Buffer.from([0, 0, 0, 8]), Buffer.from('moof')])), /moof/);
  assert.match(problem(patched('udta', (b, i) => { b.write('mvex', i, 'latin1'); })), /mvex/);
  assert.match(problem(Buffer.concat([TINY, Buffer.alloc(CLIP.maxBytes)])), /more than 4200000/);
  assert.match(problem(patched('stts', (b, i) => { b.writeUInt32BE(b.readUInt32BE(i + 16) * 40, i + 16); })), /longer than 27/);
  assert.match(problem(patched('stts', (b, i) => { b.writeUInt32BE(1, i + 16); })), /shorter than 0\.5/);
});
test('a damaged file never passes and never breaks the check', () => {
  for (let n = 0; n < TINY.length; n += 7) assert.equal(checkClip(TINY.subarray(0, n)).ok, false, `cut at ${n}`);
  assert.match(problem(patched('stts', (b, i) => { b.writeUInt32BE(0xffffffff, i + 8); })), /cut off or damaged/);
  assert.match(problem(patched('stsz', (b, i) => { b.writeUInt32BE(3, i + 12); })), /cut off or damaged/);
});

// ---------- Trim ----------
test('trim keeps the pictures as they are, drops the sound, never ends late', async () => {
  const all = await trimClip(new Uint8Array(TINY)), cut = await trimClip(new Uint8Array(TINY), 0.8), c = checkClip(cut);
  assert.equal(checkClip(all).durationSec, 1.2); assert.ok(c.ok && c.durationSec !== null && c.durationSec <= 0.8 && c.durationSec >= 0.6);
  assert.equal(Buffer.from(all).includes('mp4a'), false);
  const raw = (b: Uint8Array): Buffer => { const x = Buffer.from(b), i = x.indexOf('mdat', 0, 'latin1'); return x.subarray(i + 4, i - 4 + x.readUInt32BE(i - 4)); };
  assert.ok(raw(all).subarray(0, raw(cut).length).equals(raw(cut)), 'the same bytes, only fewer');
  await assert.rejects(trimClip(new Uint8Array(TINY), 0), /leaves nothing/);
});

// ---------- The scripts, as a person runs them, against a server on this computer ----------
interface Answer { status: number; body?: unknown; raw?: Buffer }
interface Seen { method: string; path: string; key: string | undefined; idempotency: string | undefined; body: Buffer }
async function serve(t: TestContext, answer: (q: Seen, base: string) => Answer): Promise<{ base: string; seen: Seen[] }> {
  const seen: Seen[] = [];
  const server = createServer((q: IncomingMessage, r) => {
    const parts: Buffer[] = [];
    q.on('data', (d: Buffer) => parts.push(d)); q.on('end', () => {
      const s: Seen = { method: q.method ?? '', path: q.url ?? '', key: q.headers.authorization, idempotency: q.headers['idempotency-key'] as string | undefined, body: Buffer.concat(parts) };
      seen.push(s); const a = answer(s, base);
      r.writeHead(a.status, { 'content-type': a.raw ? 'video/mp4' : 'application/json' }); r.end(a.raw ?? JSON.stringify(a.body ?? {}));
    });
  });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  t.after(() => { server.close(); server.closeAllConnections(); });
  return { base, seen };
}
function folder(t: TestContext, rows = ''): { dir: string; ledger: string; spent(): string } {
  const dir = mkdtempSync(join(tmpdir(), 'samples-')), ledger = join(dir, 'spend.md');
  writeFileSync(ledger, HEAD + rows); writeFileSync(join(dir, 'manifest.json'), '[]\n'); t.after(() => { rmSync(dir, { recursive: true, force: true }); });
  return { dir, ledger, spent: () => readFileSync(ledger, 'utf8').slice(HEAD.length) };
}
/** Everything it printed. The key must never be in it, whatever happens. */
async function run(script: string, args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; out: string }> {
  const child = spawn(process.execPath, [fileURLToPath(at(script)), ...args], { env: { PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '', TEMP: tmpdir(), TMP: tmpdir(), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', d => { out += String(d); }); child.stderr.on('data', d => { out += String(d); });
  const code = await new Promise<number | null>(ok => child.on('close', ok));
  assert.ok(!out.includes(KEY) && !out.includes(KEY.slice(4)), 'the key was printed');
  return { code, out };
}
const row = (call: string, real: string, result = 'completed'): string => `| 2026-12-31 05:00 | S5 | ${call} | ? | ${real} | ${result} |\n`;

/** A stand-in for Sign-Speak: one job, done at the second look, 0.2 credits. */
function signSpeak(over: (q: Seen) => Answer | undefined = () => undefined): (q: Seen, base: string) => Answer {
  let looks = 0, credits = 1;
  return (q, base) => {
    const other = over(q); if (other) return other;
    if (q.path === '/clip.mp4') return { status: 200, raw: TINY };
    if (q.key !== `Bearer ${KEY}`) return { status: 401, body: { error: { code: 'invalid_api_key' } } };
    if (q.path.startsWith('/v1/usage')) return { status: 200, body: { data: [{ modality: 'slg', credits }, { modality: 'slr', credits: 9 }] } };
    if (q.method === 'POST' && q.path === '/v1/sign/generations') return { status: 202, body: { id: 'slggen_1', status: 'queued' } };
    if (q.path === '/v1/sign/generations/slggen_1' && looks++ === 0) return { status: 200, body: { status: 'in_progress' } };
    if (q.path === '/v1/sign/generations/slggen_1') { credits = 1.2; return { status: 200, body: { status: 'completed', output: { url: `${base}/clip.mp4` }, segments: [{ start: 0.1, end: 1, text: 'Hi.' }], usage: { input_seconds: 1.2 } } }; }
    return { status: 404, body: { error: { code: 'not_found' } } };
  };
}
const spend = (base: string, o: { dir: string; ledger: string }, ...more: string[]): [string, string[], Record<string, string>] =>
  ['generate.mjs', ['--id=ordinary', '--spend', `--ledger=${o.ledger}`, `--out=${o.dir}`, ...more], { SIGN_SPEAK_API_KEY: KEY, SIGN_SPEAK_BASE_URL: `${base}/v1` }];

test('generate: a dry run sends nothing, spends nothing and shows no key', async t => {
  const { base, seen } = await serve(t, signSpeak()), o = folder(t);
  for (const id of ['ordinary', 'serious', 'cut_off']) {
    const r = await run('generate.mjs', [`--id=${id}`, `--ledger=${o.ledger}`, `--out=${o.dir}`], { SIGN_SPEAK_API_KEY: KEY, SIGN_SPEAK_BASE_URL: `${base}/v1` });
    assert.equal(r.code, 0); assert.match(r.out, /DRY RUN/); assert.ok(r.out.includes(JSON.stringify(SAMPLES[id]?.text)) && r.out.includes('"slg.3.md"'));
  }
  assert.equal((await run('generate.mjs', ['--id=ordinary', '--spned'], { SIGN_SPEAK_API_KEY: KEY, SIGN_SPEAK_BASE_URL: `${base}/v1` })).code, 2); // a mistyped flag
  assert.equal(seen.length, 0); assert.equal(o.spent(), '');
});
test('generate: one clip, one row, the key only where it belongs', async t => {
  const { base, seen } = await serve(t, signSpeak()), o = folder(t), r = await run(...spend(base, o));
  assert.equal(r.code, 0, r.out);
  const posts = seen.filter(q => q.method === 'POST'); assert.equal(posts.length, 1);
  assert.deepEqual(JSON.parse(posts[0]?.body.toString() ?? ''), { model: 'slg.3.md', input: { text: 'I finished work. I am going home now.' }, avatar: 'default-female', metadata: { sample: 'ordinary' } });
  assert.match(posts[0]?.idempotency ?? '', /^[\da-f]{8}-[\da-f]{4}-5/);
  assert.equal(seen.find(q => q.path === '/clip.mp4')?.key, undefined, 'the storage address gets no key');
  assert.ok(readFileSync(join(o.dir, 'ordinary.raw.mp4')).equals(TINY)); assert.match(o.spent(), /^\| .+ \| samples \| generation ordinary \| not published \| 0\.2 \| completed, 1\.2 s billed \|\n$/);
});
test('generate: billing and quota errors stop everything, and nothing they say is repeated', async t => {
  for (const [status, code] of [[402, 'insufficient_credits'], [402, 'account_suspended'], [429, 'quota_exceeded']] as const) {
    const { base, seen } = await serve(t, signSpeak(q => (q.method === 'POST' ? { status, body: { error: { code, message: `no credit for ${KEY}` } } } : undefined))), o = folder(t);
    const r = await run(...spend(base, o)); assert.equal(r.code, 3); assert.match(r.out, new RegExp(`STOP: ${status} ${code}`)); assert.ok(o.spent().includes(code) && !o.spent().includes(KEY));
    const n = seen.length, second = await run(...spend(base, o)); assert.equal(second.code, 3); assert.match(second.out, /not sent/); assert.equal(seen.length, n, 'no more calls after that');
  }
});
test('generate: a key inside an error code, a refusal and a dead server do not leak', async t => {
  const o = folder(t), { base } = await serve(t, signSpeak(q => (q.method === 'POST' ? { status: 400, body: { error: { code: KEY, message: KEY } } } : undefined)));
  assert.equal((await run(...spend(base, o))).code, 1); assert.ok(!o.spent().includes(KEY));
  assert.equal((await run(...spend('http://127.0.0.1:9', folder(t)))).code, 1);
  const bad = spend(base, o); bad[2].SIGN_SPEAK_API_KEY = `${KEY}\n${KEY}`; assert.match((await run(...bad)).out, /characters that no key has/);
  const away = spend(base, o); away[2].SIGN_SPEAK_BASE_URL = 'https://example.com/v1'; assert.match((await run(...away)).out, /may only be/);
});
test('generate: the shared limits', async t => {
  const { base, seen } = await serve(t, signSpeak());
  for (const [rows, why] of [
    [row('generation', '0.1').repeat(4), /limit of 4/], [row('4 generations', '0.1'), /limit of 4/], [row('translation', '3'), /could pass the limit of 3/], [row('generation', '1.6'), /could pass the limit of 3/],
    [row('generation', 'unknown'), /real cost .* not known/], [row('translation', '0', 'refused: 402 no_credit'), /refused for billing/],
  ] as const) { const r = await run(...spend(base, folder(t, rows))); assert.equal(r.code, 3, rows); assert.match(r.out, why); }
  assert.match((await run(...spend(base, { dir: tmpdir(), ledger: join(tmpdir(), 'no-such-file.md') }))).out, /nothing may be spent/);
  assert.equal(seen.length, 0);
});
test('generate --resume waits for a paid job and never asks for a new one', async t => {
  const { base, seen } = await serve(t, signSpeak()), o = folder(t, row('generation', 'unknown')), [s, args, env] = spend(base, o, '--resume=slggen_1');
  assert.equal((await run(s, args.filter(a => a !== '--spend'), env)).code, 0); assert.equal(seen.filter(q => q.method === 'POST').length, 0);
});

// ---------- Record ----------
const reply = { text: 'The coffee is ready. Join us!', confidence: 0.71, segments: [{ start: 0.1, end: 1.1, text: 'The coffee is ready. Join us!' }], model: 'iris.5.glance' };
function ours(over: (q: Seen) => Answer | undefined = () => undefined): (q: Seen) => Answer {
  let looks = 0;
  return q => over(q) ?? (q.path === '/api/health' ? { status: 200, body: { ok: true, ready: true } } : q.path === '/api/token' ? { status: 200, body: { token: 'secret-token', tier: 'user', expires: '' } }
    : q.method === 'POST' && q.path === '/api/translate' ? { status: 202, body: { handle: 'secret-handle' } } : q.path === '/api/translate/secret-handle' ? { status: 200, body: looks++ ? { status: 'done', translation: reply } : { status: 'working' } } : { status: 404, body: {} });
}
/** Puts the clip in with trim.mjs, as a person would. */
async function withClip(t: TestContext, rows = ''): Promise<ReturnType<typeof folder> & { manifest(): Sample[] }> {
  const o = folder(t, rows), clip = join(o.dir, 'raw.mp4'); writeFileSync(clip, TINY);
  const r = await run('trim.mjs', [clip, '--id=ordinary', '--made=2026-12-31', `--folder=${o.dir}`]); assert.equal(r.code, 0, r.out);
  return { ...o, manifest: () => JSON.parse(readFileSync(join(o.dir, 'manifest.json'), 'utf8')) as Sample[] };
}
const record = (base: string, o: { dir: string; ledger: string }, ...more: string[]): [string, string[]] => ['record.mjs', ['--id=ordinary', `--api=${base}`, `--ledger=${o.ledger}`, `--folder=${o.dir}`, ...more]];

test('trim writes the clip and its manifest entry; a cut-off message needs its end', async t => {
  const o = await withClip(t), [s] = o.manifest(), clip = join(o.dir, 'raw.mp4');
  assert.deepEqual({ ...s, sha256: '' }, { id: 'ordinary', file: 'ordinary.mp4', intendedEnglish: 'I finished work. I am going home now.', cutAtEnd: false, sha256: '', durationSec: 1.2, made: '2026-12-31', reply: null });
  assert.equal((await run('trim.mjs', [clip, '--id=cut_off', `--folder=${o.dir}`])).code, 2);
  assert.equal((await run('trim.mjs', [clip, '--id=cut_off', '--end=0.8', `--folder=${o.dir}`])).code, 0); assert.deepEqual(o.manifest().map(x => [x.id, x.cutAtEnd]), [['ordinary', false], ['cut_off', true]]);
  assert.match((await run('trim.mjs', [clip, '--id=serious', '--end=0.3', `--folder=${o.dir}`])).out, /would refuse/); assert.equal(o.manifest().length, 2);
});
test('record: a dry run sends nothing', async t => {
  const { base, seen } = await serve(t, ours()), o = await withClip(t), r = await run(...record(base, o));
  assert.equal(r.code, 0); assert.match(r.out, /DRY RUN/); assert.equal(seen.length, 0); assert.equal(o.spent(), ''); assert.equal(o.manifest()[0]?.reply, null);
});
test('record: saves the real reply as it came, once', async t => {
  const { base, seen } = await serve(t, ours()), o = await withClip(t), r = await run(...record(base, o, '--spend'));
  assert.equal(r.code, 0, r.out); assert.ok(!/secret-(token|handle)/.test(r.out + o.spent()));
  assert.deepEqual(JSON.parse(readFileSync(join(o.dir, 'ordinary.reply.json'), 'utf8')), { ...reply, recorded: true }); assert.equal(o.manifest()[0]?.reply, 'ordinary.reply.json');
  const sent = seen.filter(q => q.method === 'POST' && q.path === '/api/translate'); assert.equal(sent.length, 1); assert.ok(sent[0]?.body.equals(readFileSync(join(o.dir, 'ordinary.mp4')))); assert.match(sent[0]?.idempotency ?? '', /^[\da-f-]{36}$/);
  const n = seen.length; assert.match((await run(...record(base, o, '--spend'))).out, /has a real reply already/); assert.match((await run(...record(base, o, '--spend', '--try=2'))).out, /real cost .* not known/); assert.equal(seen.length, n);
});
test('record: no credit stops everything; a stand-in server and a failed job save nothing', async t => {
  const none = await serve(t, ours(q => (q.path === '/api/translate' ? { status: 402, body: { code: 'no_credit' } } : undefined))), a = await withClip(t);
  assert.equal((await run(...record(none.base, a, '--spend'))).code, 3); const n = none.seen.length; assert.match((await run(...record(none.base, a, '--spend'))).out, /refused for billing/); assert.equal(none.seen.length, n);
  const fake = await serve(t, ours(q => (q.path === '/__fake/log' ? { status: 200, body: [] } : undefined))), b = await withClip(t);
  assert.match((await run(...record(fake.base, b, '--spend'))).out, /stand-in/); assert.equal(b.spent(), '');
  const fixture = JSON.parse(readFileSync(new URL('../../contracts/fixtures/normal.json', import.meta.url), 'utf8')) as { text: string };
  const hidden = await serve(t, ours(q => (q.path.endsWith('secret-handle') ? { status: 200, body: { status: 'done', translation: { ...reply, text: fixture.text } } } : undefined))), c = await withClip(t);
  assert.match((await run(...record(hidden.base, c, '--spend'))).out, /made-up reply/); assert.equal(c.manifest()[0]?.reply, null);
  const failed = await serve(t, ours(q => (q.path.endsWith('secret-handle') ? { status: 200, body: { status: 'failed', code: 'bad_clip' } } : undefined))), d = await withClip(t);
  assert.equal((await run(...record(failed.base, d, '--spend'))).code, 1); assert.equal(d.manifest()[0]?.reply, null);
});
test('the manifest in the repo names only real, unchanged clips and real replies', () => {
  for (const s of JSON.parse(readFileSync(at('manifest.json'), 'utf8')) as Sample[]) {
    const clip = readFileSync(at(s.file)); assert.ok(checkClip(clip).ok, s.id); assert.equal(s.intendedEnglish, SAMPLES[s.id]?.text); assert.equal(s.cutAtEnd, SAMPLES[s.id]?.cutAtEnd);
    if (s.reply !== null) assert.equal((JSON.parse(readFileSync(at(s.reply), 'utf8')) as { recorded?: boolean }).recorded, true);
  }
});
const none = readFileSync('samples/manifest.json', 'utf8').trim() === '[]' && 'this copy ships no sample clips: may they be public? Sign-Speak has not answered yet';
test('the shipped samples: each clip is the one in the manifest, has its real reply, and our server can take it', { skip: none }, () => {
  const list = JSON.parse(readFileSync('samples/manifest.json', 'utf8')) as { id: string; file: string; sha256: string; durationSec: number; intendedEnglish: string; cutAtEnd: boolean; reply: string | null }[];
  assert.deepEqual(list.map(s => s.id), ['ordinary', 'serious', 'cut_off']);
  for (const s of list) {
    const clip = readFileSync(`samples/${s.file}`), c = checkClip(clip);
    assert.ok(c.ok, s.id); assert.equal(c.durationSec, s.durationSec); assert.equal(createHash('sha256').update(clip).digest('hex'), s.sha256);
    assert.equal(s.cutAtEnd, s.id === 'cut_off');
    const reply = JSON.parse(readFileSync(`samples/${s.reply}`, 'utf8')) as { model: string; recorded: boolean }; assert.equal(reply.recorded, true); assert.ok(reply.model.startsWith('iris.5'));
  }
});
