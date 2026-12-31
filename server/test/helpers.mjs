// Shared by the checks: hand-made MP4s and our server wired to the fake. Nothing here can reach the internet.
import { randomUUID } from 'node:crypto';
import { startSignSpeak } from '../fake/sign-speak.mjs';
import { createApp } from '../lib/app.mjs';

export const u32 = (...n) => { const b = Buffer.alloc(n.length * 4); n.forEach((v, i) => b.writeUInt32BE(v, i * 4)); return b; };
export const box = (type, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]); };
const FTYP = box('ftyp', Buffer.from('isom'), u32(0), Buffer.from('isomavc1'));

/** An edit list with these lengths, in thousandths of a second as in our mvhd. */
export const elst = (...ms) => box('elst', u32(0, ms.length, ...ms.flatMap(m => [m, 0, 0x10000])));
export function track({ seconds = 2, handler = 'vide', format = 'avc1', scale = 1000, fps = 10, claimed = seconds, stsz, stts, long, edits, inTrak = [], inMedia = [], inInfo = [], inTable = [], inFormat = [], formats } = {}) {
  const n = Math.round(seconds * fps);
  return box('trak', box('tkhd', Buffer.alloc(84)), ...(edits ? [box('edts', elst(...edits))] : []), ...inTrak, box('mdia',
    long ? box('mdhd', u32(0x01000000, 0, 0, 0, 0, scale, 0, Math.round(claimed * scale), 0)) : box('mdhd', u32(0, 0, 0, scale, Math.round(claimed * scale), 0)),
    box('hdlr', u32(0, 0), Buffer.from(handler), Buffer.alloc(13)),
    ...inMedia, box('minf', ...inInfo, box('stbl',
      box('stsd', u32(0, 1), ...(formats ?? [format]).map(f => box(f, Buffer.alloc(78), ...inFormat))),
      stts ?? box('stts', u32(0, 1, n, scale / fps)),
      box('stsz', u32(0, 100, stsz ?? n)), ...inTable))));
}
export function clip({ tracks, movie, extra = [], top = [], mdat = 400, moovLast = false, ...one } = {}) {
  const moov = box('moov', box('mvhd', u32(0, 0, 0, 1000, Math.round((movie ?? one.seconds ?? 2) * 1000)), Buffer.alloc(80)), ...(tracks ?? [track(one)]), ...extra);
  const data = box('mdat', Buffer.alloc(mdat));
  return Buffer.concat([FTYP, ...(moovLast ? [data, moov] : [moov, data]), ...top]);
}

export const START = Date.parse('2026-12-31T08:00:00Z');
export const SECRETS = { user: 's8k-test-user-key', judge: 's8k-test-judge-key', code: 'the-judge-code', secret: 'signing-secret-of-more-than-32-characters' };

/** Refuses everything but this laptop, so a mistake in a test cannot call the real service. */
export const localFetch = (address, init) => {
  if (new URL(address).hostname !== '127.0.0.1') throw new Error('a test tried to leave this laptop');
  return globalThis.fetch(address, init);
};

export async function setup(t, { env = {}, fetch = localFetch, ...fakeOptions } = {}) {
  const fake = await startSignSpeak({ keys: [SECRETS.user, SECRETS.judge], ...fakeOptions });
  t.after(() => fake.close());
  const clock = { at: START }, waits = [], lines = [];
  const app = createApp({
    env: { SIGN_SPEAK_KEY_USERS: SECRETS.user, SIGN_SPEAK_KEY_JUDGES: SECRETS.judge, JUDGE_CODE: SECRETS.code, SIGNSTROKE_SIGNING_SECRET: SECRETS.secret, SIGN_SPEAK_BASE_URL: fake.base, ...env },
    fetch, now: () => clock.at, log: line => lines.push(line),
    sleep: async ms => { waits.push(ms); clock.at += ms; },
  });
  async function ask(method, path, { token, body, headers = {} } = {}) {
    const r = await app.fetch(new Request(`https://test.invalid${path}`, { method, body, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } }));
    const text = await r.text();
    return { status: r.status, headers: r.headers, body: text ? JSON.parse(text) : null };
  }
  const token = async code => (await ask('POST', '/api/token', { body: JSON.stringify(code === undefined ? {} : { code }) })).body.token;
  const send = (tok, { body = clip(), key = randomUUID(), headers = {} } = {}) => ask('POST', '/api/translate', { token: tok, body, headers: { 'content-type': 'video/mp4', 'idempotency-key': key, ...headers } });
  const read = (tok, handle) => { clock.at += 1000; return ask('GET', `/api/translate/${handle}`, { token: tok }); };
  const count = on => fake.state.calls.filter(c => c.on === on).length;
  return { app, fake, state: fake.state, clock, waits, lines, ask, token, send, read, count };
}
