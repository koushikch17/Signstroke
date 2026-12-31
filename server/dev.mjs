// Runs our server on this laptop, on 127.0.0.1 only.
//   node server/dev.mjs                     with the fake Sign-Speak. The judge code is "judge".
//   node server/dev.mjs --reply=serious     with another reply from contracts/fixtures
//   node --env-file=<file> server/dev.mjs --real --max-translations=1
//                                           the REAL Sign-Speak. Spends credit. Needs SIGN_SPEAK_API_KEY. A person starts this.
// Then start the app with --api=http://127.0.0.1:8790 (or the port given with --port=).
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { createApp } from './lib/app.mjs';
import { withBudget } from './lib/budget.mjs';

const secret = () => randomBytes(32).toString('hex');

/** env is built here from nothing, so no other variable can change where the key goes. */
export function realApp({ key, max, fetch = globalThis.fetch, log = console.log }) {
  if (!key?.trim()) throw new Error('SIGN_SPEAK_API_KEY is not set');
  if (!Number.isInteger(max) || max < 1) throw new Error('--max-translations must be a whole number from 1');
  const env = { SIGN_SPEAK_KEY_USERS: key, SIGN_SPEAK_KEY_JUDGES: key, JUDGE_CODE: secret(), SIGNSTROKE_SIGNING_SECRET: secret() };
  return createApp({ env, log, fetch: withBudget({ fetch, max, say: log }) });
}
export async function fakeApp({ reply = 'normal', log = console.log } = {}) {
  const { fixture, startSignSpeak } = await import('./fake/sign-speak.mjs');
  const user = secret(), judge = secret(), fake = await startSignSpeak({ keys: [user, judge], reply: fixture(reply), pending: 1 });
  const env = { SIGN_SPEAK_KEY_USERS: user, SIGN_SPEAK_KEY_JUDGES: judge, JUDGE_CODE: 'judge', SIGNSTROKE_SIGNING_SECRET: secret(), SIGN_SPEAK_BASE_URL: fake.base };
  return { app: createApp({ env, log }), fake };
}

/** What Vercel does for us when deployed: Node's request in, the function's Response out. port 0 picks a free one. */
export async function listen(app, port) {
  const KEEP = 5_000_000; // a little over our limit, so that the function itself refuses a big clip
  const server = createServer(async (q, r) => {
    const gone = new AbortController();
    r.on('close', () => { if (!r.writableFinished) gone.abort(); }); // the app hung up
    try {
      const parts = [];
      let size = 0;
      for await (const part of q) { if (size <= KEEP) parts.push(part); size += part.length; }
      const body = q.method === 'GET' || q.method === 'HEAD' ? undefined : Buffer.concat(parts);
      const answer = await app.fetch(new Request(`http://127.0.0.1${q.url}`, { method: q.method, headers: q.headers, body, signal: gone.signal }));
      r.writeHead(answer.status, Object.fromEntries(answer.headers));
      r.end(Buffer.from(await answer.arrayBuffer()));
    } catch { if (!r.headersSent) r.writeHead(500); r.end(); }
  });
  await new Promise((ok, no) => { server.once('error', no); server.listen(port, '127.0.0.1', ok); });
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(done => { server.close(done); server.closeAllConnections(); }) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const flag = (name, other) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? other;
  try {
    const real = process.argv.includes('--real'), max = Number(flag('max-translations', '1'));
    const app = real ? realApp({ key: process.env.SIGN_SPEAK_API_KEY, max }) : (await fakeApp({ reply: flag('reply', 'normal') })).app;
    const { url } = await listen(app, Number(flag('port', '8790')));
    console.log(real ? `REAL Sign-Speak behind ${url}, at most ${max} translation(s), then busy` : `fake Sign-Speak behind ${url}`);
  } catch (e) { console.error(`did not start: ${e.code ?? e.message}`); process.exit(1); }
}
