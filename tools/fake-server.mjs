// A stand-in for our server. 127.0.0.1 only. It never stores a clip and never calls Sign-Speak.
// npm run fake                      start with the normal reply
// npm run fake -- --scenario=slow   start with another one
// GET /__fake/<scenario>            switch while it runs
// GET /__fake/log                   what arrived: [{ at, route, scenario, key, bytes, h264, fragmented, repeated }]
// GET /__fake/reset                 clear the log and jobs, back to normal
// The judge code here is "judge". Tokens live in memory, so a restart makes old ones answer 401.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { fromIris } from '../contracts/iris.ts';
import { LIMITS } from '../contracts/limits.ts';

const FIXTURES = ['normal', 'serious', 'emergency', 'low_score', 'null_score', 'empty', 'cut_off', 'one_block', 'failed'];
export const SCENARIOS = [...FIXTURES, 'slow', 'busy', 'no_credit'];
const fixture = name => JSON.parse(readFileSync(new URL(`../contracts/fixtures/${name}.json`, import.meta.url), 'utf8'));

/** Reads top-level MP4 boxes only, so bytes inside the video cannot fool it. */
export function inspectMp4(b) {
  let h264 = false, fragmented = false, at = 0;
  if (b.length < 16 || b.toString('latin1', 4, 8) !== 'ftyp') return null;
  while (at + 8 <= b.length) {
    const type = b.toString('latin1', at + 4, at + 8); let size = b.readUInt32BE(at);
    if (size === 1 && at + 16 <= b.length) size = Number(b.readBigUInt64BE(at + 8)); else if (size === 0) size = b.length - at;
    if (size < 8) break;
    const end = Math.min(at + size, b.length);
    if (type === 'moov') { const m = b.toString('latin1', at, end); h264 = m.includes('avc1'); fragmented ||= m.includes('mvex'); }
    if (type === 'moof') fragmented = true;
    at = end;
  }
  return { h264, fragmented };
}

/** Starts the server. port 0 picks a free one. replies: more scenarios for a test, name to IRIS reply. */
export function startFake({ port = LIMITS.fakePort, scenario = 'normal', workMs = 1500, slowMs = 12_000, replies = {} } = {}) {
  let current = scenario, log = [];
  const tokens = new Map(), jobs = new Map(), keys = new Map();
  const server = createServer((q, r) => {
    const path = new URL(q.url, 'http://x').pathname, parts = [];
    let bytes = 0;
    const send = (code, body, headers = {}) => { r.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }); r.end(body === undefined ? undefined : JSON.stringify(body)); };
    const note = extra => log.push({ at: new Date().toISOString(), route: `${q.method} ${path.replace(/^(\/api\/translate\/).+/, '$1:handle')}`, scenario: current, key: null, bytes, h264: null, fragmented: null, repeated: false, ...extra });
    q.on('data', d => { bytes += d.length; if (bytes <= LIMITS.maxUploadBytes) parts.push(d); });
    q.on('end', () => {
      const body = Buffer.concat(parts), token = /^Bearer (.+)$/.exec(q.headers.authorization ?? '')?.[1];
      if (path.startsWith('/__fake/')) {
        const name = path.slice(8);
        if (name === 'log') return send(200, log);
        if (name === 'reset') { log = []; jobs.clear(); keys.clear(); current = 'normal'; return send(200, { scenario: current }); }
        if (!SCENARIOS.includes(name) && !Object.hasOwn(replies, name)) return send(404, { scenarios: SCENARIOS });
        current = name; return send(200, { scenario: current });
      }
      if (q.method === 'GET' && path === '/api/health') return send(200, { ok: true, ready: true });
      if (q.method === 'POST' && path === '/api/token') {
        note();
        let code; try { code = JSON.parse(body.toString() || '{}').code; } catch { return send(400, { code: 'server' }); }
        if (code !== undefined && code !== 'judge') return send(401, { code: 'unauthorised' });
        const t = randomUUID(), tier = code ? 'judge' : 'user'; tokens.set(t, tier);
        return send(200, { token: t, tier, expires: new Date(Date.now() + 30 * 864e5).toISOString() });
      }
      if (!path.startsWith('/api/translate')) return send(404, { code: 'server' });
      if (!token || !tokens.has(token)) { note(); return send(401, { code: 'unauthorised' }); }
      if (q.method === 'POST' && path === '/api/translate') {
        const key = q.headers['idempotency-key'] ?? null, mp4 = inspectMp4(body), again = key !== null && keys.has(key);
        note({ key, h264: mp4?.h264 ?? false, fragmented: mp4?.fragmented ?? false, repeated: again });
        if (bytes > LIMITS.maxUploadBytes) return send(413, { code: 'bad_clip' });
        if (!key || !mp4 || q.headers['content-type'] !== 'video/mp4') return send(422, { code: 'bad_clip' });
        if (current === 'busy') return send(503, { code: 'busy', retryAfter: 2 }, { 'retry-after': '2' });
        if (current === 'no_credit') return send(402, { code: 'no_credit' });
        if (again) return send(202, { handle: keys.get(key) });
        const handle = randomUUID(); keys.set(key, handle);
        jobs.set(handle, { token, readyAt: Date.now() + (current === 'slow' ? slowMs : workMs), name: current === 'slow' ? 'normal' : current });
        return send(202, { handle });
      }
      const job = jobs.get(path.slice('/api/translate/'.length));
      if (!job || job.token !== token) return send(401, { code: 'unauthorised' });
      if (q.method === 'DELETE') { note(); jobs.delete(path.slice('/api/translate/'.length)); return send(204); }
      if (q.method === 'GET') return send(200, Date.now() < job.readyAt ? { status: 'working' } : fromIris(replies[job.name] ?? fixture(job.name)));
      return send(405, { code: 'server' });
    });
  });
  return new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(d => { server.close(d); server.closeAllConnections(); }) })); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const scenario = process.argv.find(a => a.startsWith('--scenario='))?.slice(11) ?? 'normal';
  if (!SCENARIOS.includes(scenario)) { console.error(`unknown scenario. Use one of: ${SCENARIOS.join(', ')}`); process.exit(1); }
  void startFake({ scenario }).then(({ url }) => { console.log(`fake server on ${url}, scenario ${scenario}`); }); // no await here: the Mac test app holds this file as CommonJS
}
