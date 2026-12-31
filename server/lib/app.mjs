// Our server. It keeps no clip and no text, and logs one line per request: route, status, code, milliseconds.
import { randomUUID } from 'node:crypto';
import { setTimeout as pause } from 'node:timers/promises';
import { badClip, broken, busy, Failure, unauthorised } from './failure.mjs';
import { fromIris } from './iris.mjs';
import { createLimit, createMemory } from './memory.mjs';
import { clipSeconds } from './mp4.mjs';
import { open, sameText, seal, sha256, upstreamKey } from './seal.mjs';
import { readSettings } from './settings.mjs';
import { createSignSpeak } from './sign-speak.mjs';

export const MAX_BYTES = 4_200_000;
const MINUTE = 60_000, JOB_MS = 15 * MINUTE, USER_MS = 30 * 24 * 60 * MINUTE, JUDGE_UNTIL = Date.parse('2027-01-07T05:00:00Z');
const UPSTREAM_MS = 50_000; // Vercel stops us at 60 s; a last delete may take 3 s more
const NOT_READY_WAITS = [250, 250, 500, 1000, 2000, 3500]; // real files were ready after 0.5 to 1.6 s
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The path after /api/, in parts. Vercel may show us the rewritten address, /api?path=... */
function partsOf(address) {
  const url = new URL(address);
  let path = url.pathname;
  if (/^\/api(\/index(\.mjs)?)?\/?$/.test(path)) path = `/api/${url.searchParams.getAll('path').join('/')}`;
  if (!path.startsWith('/api/')) return [];
  try { return decodeURIComponent(path.slice(5)).replace(/\/+$/, '').split('/'); } catch { return []; }
}

/** null when it is too big. Stops reading there, whatever Content-Length said. */
async function readBody(request, max) {
  const declared = request.headers.get('content-length');
  if (declared !== null && !(Number(declared) <= max)) return null;
  const parts = [];
  let size = 0;
  for await (const part of request.body ?? []) {
    size += part.byteLength;
    if (size > max) return null;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

export function createApp({ env, fetch = globalThis.fetch, sleep = ms => pause(ms), now = Date.now, log = console.log }) {
  const jobs = createMemory({ now, ttl: JOB_MS }), gone = createMemory({ now, ttl: JOB_MS });
  const clips = createLimit({ now, count: 20, ms: 10 * MINUTE }), reads = createLimit({ now, count: 2, ms: 1000 });
  const signSpeak = (settings, tier) => createSignSpeak({ base: settings.base, key: settings.keys[tier], fetch, now, until: now() + UPSTREAM_MS });

  function whoIs(request, settings) {
    const token = /^Bearer (\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    const who = open(settings.secret, 'token', token, now());
    if (!who) throw unauthorised();
    return who;
  }
  function jobOf(who, handle, settings) {
    const job = open(settings.secret, 'job', handle, 0);
    if (!job || job.install !== who.install || job.tier !== who.tier || gone.get(job.job)) throw unauthorised();
    return { ...job, old: job.exp <= now() };
  }

  async function token(request, settings) {
    const body = await readBody(request, 1024);
    let code;
    try { code = JSON.parse(body.toString() || '{}').code; } catch { throw new Failure(400, 'server'); }
    let tier = 'user', exp = now() + USER_MS;
    if (code !== undefined) {
      if (typeof code !== 'string' || !sameText(code.trim(), settings.code) || now() >= JUDGE_UNTIL) throw unauthorised();
      tier = 'judge'; exp = JUDGE_UNTIL;
    }
    return [200, { token: seal(settings.secret, 'token', { install: randomUUID(), tier, exp }), tier, expires: new Date(exp).toISOString() }];
  }

  async function translate(request, settings) {
    const who = whoIs(request, settings), key = (request.headers.get('idempotency-key') ?? '').toLowerCase();
    if ((request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() !== 'video/mp4') throw badClip();
    const bytes = await readBody(request, MAX_BYTES);
    if (!bytes) throw badClip(413);
    if (!UUID.test(key) || clipSeconds(bytes) === null) throw badClip();

    // One start for each clip. file and n outlive a failed try; handle is a promise, so a repeat during the upload waits for the same job.
    const slot = `${who.install} ${key}`, hash = sha256(bytes), start = jobs.get(slot) ?? { hash, file: null, n: 0, maybe: false, handle: null, asking: [] };
    if (start.hash !== hash) throw badClip();
    start.asking.push(request.signal);
    if (!start.handle) {
      const seconds = clips.take(who.install);
      if (seconds) throw busy(seconds);
      start.asking = [request.signal];
      start.handle = startJob(who, settings, bytes, start, upstreamKey(settings.secret, who.install, key, hash));
      jobs.set(slot, start);
      start.handle.catch(() => { start.handle = null; });
    }
    return [202, { handle: await start.handle }];
  }

  /**
   * start.n is part of the key at Sign-Speak. It changes only when no job was made: the same key again gives the same job, not a second bill.
   * start.maybe: an answer was lost, so there may be a paid job that needs this file. A later "no" is about the later request only.
   */
  async function startJob(who, settings, bytes, start, key) {
    const api = signSpeak(settings, who.tier), until = now() + UPSTREAM_MS;
    const drop = async () => { const { file } = start; start.file = null; await signSpeak(settings, who.tier).remove(file); };
    start.file ??= await api.upload(bytes);
    for (let tries = 0; ; tries++) {
      if (start.asking.every(signal => signal.aborted)) { if (!start.maybe) await drop(); throw broken(); } // cancelled: make no job
      try {
        const job = await api.create(start.file, start.n ? `${key}-${start.n}` : key);
        return seal(settings.secret, 'job', { job, file: start.file, install: who.install, tier: who.tier, exp: now() + JOB_MS });
      } catch (e) {
        // Used before for a file we no longer know, after 15 minutes or in another copy of this function. This key can never work again,
        // so give a handle that is already too old: the app reads "failed" and takes a new key when the person tries again.
        if (e.conflict && !start.maybe) return seal(settings.secret, 'job', { job: randomUUID(), file: start.file, install: who.install, tier: who.tier, exp: 1 });
        if (e.unclear) start.maybe = true;
        if (e.notReady) start.maybe = false;
        if (start.maybe) throw e; // "Try again" asks with the same file and key
        start.n++;
        if (!e.notReady) { await drop(); throw e; }
        const wait = NOT_READY_WAITS[tries];
        if (wait === undefined || now() + wait >= until) throw e; // the file may be ready at the next "Try again"
        await sleep(wait);
      }
    }
  }

  async function status(request, settings, handle) {
    const who = whoIs(request, settings), job = jobOf(who, handle, settings), seconds = reads.take(who.install);
    if (seconds) throw busy(seconds);
    const api = signSpeak(settings, job.tier);
    // Not 401: the app would throw away its good token, and a judge would need the code again.
    if (job.old) { await api.remove(job.file); return [200, { status: 'failed', code: 'server' }]; }
    const reply = fromIris(await api.read(job.job));
    if (reply.status !== 'working') await api.remove(job.file);
    return [200, reply];
  }

  async function remove(request, settings, handle) {
    const job = jobOf(whoIs(request, settings), handle, settings);
    gone.set(job.job, true);
    await signSpeak(settings, job.tier).remove(job.file);
    return [204];
  }

  function find(method, parts) {
    const [name, handle] = parts;
    if (parts.length === 1 && name === 'health') return { route: 'health', methods: { GET: (_r, s) => [200, { ok: true, ready: s !== null }] }, open: true };
    if (parts.length === 1 && name === 'token') return { route: 'token', methods: { POST: token } };
    if (parts.length === 1 && name === 'translate') return { route: 'translate', methods: { POST: translate } };
    if (parts.length === 2 && name === 'translate' && handle) return { route: method === 'DELETE' ? 'remove' : 'status', methods: { GET: status, DELETE: remove } };
    return { route: 'unknown', methods: null };
  }

  async function answer(request) {
    const start = now(), parts = partsOf(request.url), { route, methods, open: always } = find(request.method, parts);
    let http, body, retryAfter;
    try {
      if (!methods) throw new Failure(404, 'server');
      const run = Object.hasOwn(methods, request.method) ? methods[request.method] : null;
      if (!run) throw new Failure(405, 'server');
      const settings = readSettings(env);
      if (!settings && !always) throw new Failure(503, 'server');
      [http, body] = await run(request, settings, parts[1]);
    } catch (e) {
      const failure = e instanceof Failure ? e : broken(); // an unknown error may hold an address or text: drop it
      http = failure.http; retryAfter = failure.retryAfter;
      body = { code: failure.code, ...(retryAfter ? { retryAfter } : {}) };
    }
    log(`${route} ${http} ${body?.code ?? '-'} ${now() - start}ms`);
    const headers = { 'cache-control': 'no-store', ...(body ? { 'content-type': 'application/json' } : {}), ...(retryAfter ? { 'retry-after': String(retryAfter) } : {}) };
    return new Response(body ? JSON.stringify(body) : null, { status: http, headers });
  }

  return { fetch: answer };
}
