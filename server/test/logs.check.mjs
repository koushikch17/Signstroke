// Runs the real log path and catches what the process writes, so a stray console.log would be found too.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fixture, startSignSpeak } from '../fake/sign-speak.mjs';
import { createApp } from '../lib/app.mjs';
import { clip, localFetch, SECRETS } from './helpers.mjs';

test('one line per request, and nothing private in it', async t => {
  const fake = await startSignSpeak({ keys: [SECRETS.user, SECRETS.judge] });
  t.after(() => fake.close());
  let broken = false;
  const app = createApp({
    env: { SIGN_SPEAK_KEY_USERS: SECRETS.user, SIGN_SPEAK_KEY_JUDGES: SECRETS.judge, JUDGE_CODE: SECRETS.code, SIGNSTROKE_SIGNING_SECRET: SECRETS.secret, SIGN_SPEAK_BASE_URL: fake.base },
    fetch: (a, i) => { if (broken) throw new Error(`${a} ${i.headers.authorization}`); return localFetch(a, i); },
  });
  const out = [], real = [process.stdout.write, process.stderr.write];
  const secrets = [SECRETS.user, SECRETS.judge, SECRETS.code, SECRETS.secret, fixture('normal').text, 'See you', 'private upstream words', '203.0.113.9', 'file_', 'slrtx_', fake.base];
  const ask = async (method, path, token, body, headers = {}) => {
    const r = await app.fetch(new Request(`https://test.invalid${path}`, { method, body, headers: { 'x-forwarded-for': '203.0.113.9', authorization: `Bearer ${token}`, ...headers } }));
    return r.status === 204 ? null : r.json();
  };
  process.stdout.write = process.stderr.write = text => { out.push(String(text)); return true; };
  try {
    const { token } = await ask('POST', '/api/token', 'x', JSON.stringify({ code: SECRETS.code })), key = randomUUID();
    const send = (k = randomUUID()) => ask('POST', '/api/translate', token, clip(), { 'content-type': 'video/mp4', 'idempotency-key': k });
    const { handle } = await send(key);
    secrets.push(token, handle, key);
    await ask('GET', `/api/translate/${handle}`, token);
    await ask('DELETE', `/api/translate/${handle}`, token);
    fake.state.fail.push({ on: 'upload', status: 500, code: 'internal_error' });
    await send();
    broken = true; await send();
    await ask('GET', `/api/${handle}`, token);
  } finally { [process.stdout.write, process.stderr.write] = real; }
  const text = out.join(''); // the test runner writes here too, so lines are taken write by write
  for (const s of secrets) assert.ok(!text.includes(s), 'something private was logged');
  const lines = out.map(l => l.trim()).filter(l => /^(health|token|translate|status|remove|unknown) /.test(l));
  assert.deepEqual(lines.map(l => l.replace(/\d+ms$/, 'ms')), ['token 200 - ms', 'translate 202 - ms', 'status 200 - ms', 'remove 204 - ms', 'translate 502 server ms', 'translate 502 server ms', 'unknown 404 server ms']);
});
