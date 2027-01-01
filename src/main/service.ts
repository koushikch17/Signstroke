// The only file that calls our server. Main process only, and no Electron here: the shell passes net.fetch and a safeStorage store.
// Nothing here logs. An error's message is only its code, so no text, token or handle can leak through it.
//
// Try again: this file holds no job. The machine keeps the handle and the key, and each ServiceFailure says what to forget:
//   forgetHandle            upload again with the same key (a second 401: the job belongs to an old token)
//   forgetHandle + newKey   upload again with a new key (the job itself failed)
//   neither                 resume the handle if there is one, else upload with the same key
// Judge token no longer accepted: it is removed and this try fails with 'unauthorised' and needsCode. The next try uses an
// ordinary token, so the app keeps working. For the judge tier the code must be typed again.
import { setTimeout as wait } from 'node:timers/promises';
import { LIMITS } from '../../contracts/limits.ts';
import type { Clip, Segment, ServiceError, TokenReply, Translation } from '../../contracts/types.ts';

/** Holds one opaque string. The shell encrypts it. */
export interface TokenStore { get(): Promise<string | null>; set(value: string): Promise<void>; clear(): Promise<void> }
export interface ServiceOptions {
  /** From apiBase(). Empty: every call fails with 'server'. */
  base: string;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  store: TokenStore;
  now?: () => number;
  /** Must reject when the signal aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<unknown>;
}
export interface Service {
  /** The stored token, or a new one. With a code: a judge token, which replaces the stored one. */
  getToken(code?: string): Promise<string>;
  /** For judge:code. False for a wrong code and for any failure. The old token then stays. */
  judgeCode(code: string): Promise<boolean>;
  /** Uploads and waits. key: one UUID per clip. onHandle comes before the wait. */
  translate(clip: Clip, key: string, signal: AbortSignal, onHandle: (handle: string) => void): Promise<Translation>;
  resume(handle: string, signal: AbortSignal): Promise<Translation>;
  /** Best effort. Never throws. */
  remove(handle: string): Promise<void>;
}
export class ServiceFailure extends Error {
  readonly code: ServiceError; readonly forgetHandle: boolean; readonly newKey: boolean; readonly needsCode: boolean;
  constructor(code: ServiceError, o: { forgetHandle?: boolean; newKey?: boolean; needsCode?: boolean } = {}) {
    super(code); this.name = 'ServiceFailure'; this.code = code;
    this.forgetHandle = o.forgetHandle ?? false; this.newKey = o.newKey ?? false; this.needsCode = o.needsCode ?? false;
  }
}
/** We stopped it ourselves. Not an error: show nothing. */
export class ServiceAborted extends Error { constructor() { super('aborted'); this.name = 'AbortError'; } }
export const isAborted = (e: unknown): e is ServiceAborted => e instanceof ServiceAborted;

const UPLOAD_MS = 60_000, REQUEST_MS = 15_000, FAST_MS = 1_000, POLL_MS = 600, SLOW_MS = 2_000, FAST_FOR_MS = 20_000, TRIES = 3;
const CODES: readonly string[] = ['busy', 'no_credit', 'bad_clip', 'unauthorised', 'server'] satisfies ServiceError[]; // 'offline' is ours alone
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** No answer came. again: another try makes sense. */
class NoAnswer extends Error { readonly again: boolean; constructor(again: boolean) { super('no answer'); this.again = again; } }
interface Answer { status: number; body: unknown; retryMs: number }
interface Ask { method: 'GET' | 'POST' | 'DELETE'; path: string; headers?: Record<string, string>; body?: BodyInit; signal?: AbortSignal; limitMs?: number }

function readToken(v: unknown): TokenReply | null {
  if (!isObj(v) || typeof v.token !== 'string' || !/^[\x21-\x7e]+$/.test(v.token) || (v.tier !== 'user' && v.tier !== 'judge')) return null;
  return typeof v.expires === 'string' && Number.isFinite(Date.parse(v.expires)) ? { token: v.token, tier: v.tier, expires: v.expires } : null;
}
function readTranslation(v: unknown): Translation | null {
  if (!isObj(v) || typeof v.text !== 'string') return null;
  const segments: Segment[] = [], c = v.confidence;
  for (const s of Array.isArray(v.segments) ? v.segments as unknown[] : []) {
    if (isObj(s) && typeof s.text === 'string' && typeof s.start === 'number' && typeof s.end === 'number' && s.start >= 0 && s.end >= s.start && Number.isFinite(s.end)) segments.push({ start: s.start, end: s.end, text: s.text });
  }
  return { text: v.text, confidence: typeof c === 'number' && c >= 0 && c <= 1 ? c : null, segments, model: typeof v.model === 'string' ? v.model : '' };
}
function codeOf(a: Answer): ServiceError {
  if (a.status === 401) return 'unauthorised';
  if (isObj(a.body) && typeof a.body.code === 'string' && CODES.includes(a.body.code)) return a.body.code as ServiceError;
  return a.status === 413 ? 'bad_clip' : a.status === 429 ? 'busy' : a.status === 402 ? 'no_credit' : 'server';
}

export function createService(options: ServiceOptions): Service {
  const { base, store } = options, now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number, signal?: AbortSignal) => wait(ms, undefined, { signal }));
  let kept: TokenReply | null = null;

  const pause = async (ms: number, signal?: AbortSignal): Promise<void> => {
    try { await sleep(ms, signal); } catch (e) { if (signal?.aborted) throw new ServiceAborted(); throw e; }
  };

  /** One request with a time limit. The limit covers the body too. */
  async function once(q: Ask): Promise<Answer> {
    const limit = new AbortController(), finished = new AbortController(), { signal } = q;
    let timedOut = false;
    const stopped = new Promise<never>((_ok, no) => {
      const stop = (): void => { limit.abort(); no(new Error('stopped')); };
      signal?.addEventListener('abort', stop, { once: true, signal: finished.signal });
      sleep(q.limitMs ?? REQUEST_MS, finished.signal).then(() => { timedOut = true; stop(); }, () => {});
    });
    const work = async (): Promise<Answer> => {
      const r = await options.fetch(base + q.path, { method: q.method, headers: q.headers ?? {}, ...(q.body === undefined ? {} : { body: q.body }), signal: limit.signal, redirect: 'error', cache: 'no-store' });
      const text = await r.text(); let body: unknown;
      try { body = JSON.parse(text); } catch { body = undefined; }
      const seconds = Number(r.headers.get('retry-after') ?? (isObj(body) ? body.retryAfter : 0));
      return { status: r.status, body, retryMs: Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : 0 };
    };
    try { return await Promise.race([work(), stopped]); }
    catch { if (signal?.aborted) throw new ServiceAborted(); throw new NoAnswer(!timedOut || q.limitMs === undefined); }
    finally { finished.abort(); }
  }
  /** Three network failures in a row are 'offline'. The key makes a second upload safe. An upload that took its whole limit is not repeated. */
  async function ask(q: Ask): Promise<Answer> {
    if (!base) throw new ServiceFailure('server');
    if (q.signal?.aborted) throw new ServiceAborted();
    for (let n = 1; ; n++) {
      try { return await once(q); }
      catch (e) { if (!(e instanceof NoAnswer)) throw e; if (n >= TRIES || !e.again) throw new ServiceFailure('offline'); }
      await pause(FAST_MS, q.signal);
    }
  }

  // ----- tokens -----
  async function stored(): Promise<TokenReply | null> {
    if (kept) return kept;
    try { kept = readToken(JSON.parse(await store.get() ?? 'null')); } catch { kept = null; }
    return kept;
  }
  async function forget(): Promise<void> { kept = null; try { await store.clear(); } catch { /* the next set replaces it */ } }
  async function request(code?: string, signal?: AbortSignal): Promise<TokenReply> {
    const a = await ask({ method: 'POST', path: '/api/token', headers: { 'content-type': 'application/json' }, body: JSON.stringify(code === undefined ? {} : { code }), ...(signal ? { signal } : {}) });
    const t = a.status === 200 ? readToken(a.body) : null;
    if (!t || (code !== undefined && t.tier !== 'judge')) throw new ServiceFailure(a.status === 200 ? 'server' : codeOf(a));
    kept = t; try { await store.set(JSON.stringify(t)); } catch { /* it still works until the app closes */ }
    return t;
  }
  async function dropJudge(): Promise<never> { await forget(); throw new ServiceFailure('unauthorised', { forgetHandle: true, needsCode: true }); }
  async function current(signal?: AbortSignal): Promise<TokenReply> {
    const t = await stored();
    if (t && Date.parse(t.expires) > now()) return t;
    if (t?.tier === 'judge') return dropJudge();
    return request(undefined, signal);
  }
  /** After a 401. */
  async function renew(old: TokenReply, signal: AbortSignal): Promise<TokenReply> {
    const t = await stored();
    if (t && t.token !== old.token) return t; // it was swapped meanwhile, for example by a judge code
    if (old.tier === 'judge') return dropJudge();
    await forget(); return request(undefined, signal);
  }
  /** Asks with the token. One 401 brings a new token and one more try. */
  function signedIn(signal: AbortSignal): (q: Ask) => Promise<Answer> {
    let t: TokenReply | null = null, renewed = false;
    return async q => {
      for (;;) {
        t ??= await current(signal);
        const a = await ask({ ...q, signal, headers: { ...q.headers, authorization: `Bearer ${t.token}` } });
        if (a.status === 402 && t.tier === 'judge' && q.method === 'POST') { await forget(); t = await request(undefined, signal); continue; } // the judges' credit is used up: go on with the public credit
        if (a.status !== 401) return a;
        if (t.tier === 'judge' && q.method === 'GET') throw new ServiceFailure('unauthorised', { forgetHandle: true }); // an older message under a new judge code: the code stays
        if (renewed) throw new ServiceFailure('unauthorised', { forgetHandle: true });
        renewed = true; t = await renew(t, signal);
      }
    };
  }

  // ----- jobs -----
  async function follow(handle: string, send: (q: Ask) => Promise<Answer>, signal: AbortSignal, until: number, first: number): Promise<Translation> {
    const began = now(); let next = first, bad = 0;
    for (;;) {
      if (next) { if (now() + next > until) throw new ServiceFailure('server'); await pause(next, signal); }
      const a = await send({ method: 'GET', path: `/api/translate/${encodeURIComponent(handle)}` });
      next = Math.max(a.retryMs, now() - began < FAST_FOR_MS ? POLL_MS : SLOW_MS);
      if (a.status === 429 || a.status === 503) { if (now() + next > until) throw new ServiceFailure('busy'); continue; } // the job still runs: only our question was too much
      if (a.status >= 500 && ++bad < 3 && now() + next <= until) continue; // one failed question does not end the job
      if (a.status !== 200) throw new ServiceFailure(codeOf(a));
      bad = 0; const b = a.body;
      if (isObj(b) && b.status === 'working') continue;
      const translation = isObj(b) && b.status === 'done' ? readTranslation(b.translation) : null;
      if (translation) return translation;
      throw new ServiceFailure(isObj(b) && b.status === 'failed' ? codeOf({ ...a, status: 0 }) : 'server', { forgetHandle: true, newKey: true }); // failed, or a reply nobody can read
    }
  }

  return {
    getToken: async code => (code === undefined ? await current() : await request(code)).token,
    judgeCode: async code => { try { await request(code); return true; } catch { return false; } },
    async translate(clip, key, signal, onHandle) {
      const size = clip.bytes.byteLength, until = now() + LIMITS.giveUpMs;
      if (size === 0 || size > LIMITS.maxUploadBytes) throw new ServiceFailure('bad_clip');
      const send = signedIn(signal);
      const a = await send({ method: 'POST', path: '/api/translate', headers: { 'content-type': clip.mime, 'idempotency-key': key }, body: clip.bytes, limitMs: UPLOAD_MS });
      if (a.status !== 202 && a.status !== 200) throw new ServiceFailure(codeOf(a));
      const handle = isObj(a.body) ? a.body.handle : null;
      if (typeof handle !== 'string' || !handle) throw new ServiceFailure('server');
      if (signal.aborted) throw new ServiceAborted();
      onHandle(handle);
      return follow(handle, send, signal, until, POLL_MS);
    },
    resume: (handle, signal) => follow(handle, signedIn(signal), signal, now() + LIMITS.giveUpMs, 0),
    async remove(handle) {
      try {
        const t = await stored(); if (!t || !base) return;
        await once({ method: 'DELETE', path: `/api/translate/${encodeURIComponent(handle)}`, headers: { authorization: `Bearer ${t.token}` } });
      } catch { /* the server forgets it by itself */ }
    },
  };
}
