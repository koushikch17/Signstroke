// Asks Sign-Speak for one computer-made signer clip. Without --spend it only prints what it would send: no network, no key.
//   node samples/generate.mjs --id=ordinary                    dry run
//   node --env-file=<file> samples/generate.mjs --id=ordinary --spend [--avatar=default-female] [--out=<folder>] [--try=2] [--ledger=<file>]
//   ... --resume=<job id>                                      waits for a job that was already paid for
//   ... --usage                                                credits used today. Spends nothing, but calls Sign-Speak
// The key comes only from SIGN_SPEAK_API_KEY and is never printed. The clip is saved outside the repo: trim.mjs brings it in.
// Docs: https://docs.sign-speak.com/api-reference/sign/generate-a-signing-avatar-video.md
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkClip } from './mp4.mjs';
import { flags, ledgerPath, main, openRow, overLimit, readSpend, sampleId, SAMPLES, steadyUuid, Stop, tryNumber } from './shared.mjs';

const LIVE = 'https://api.sign-speak.com/v1', WAIT_MS = 240_000, POLL_MS = 5_000;
const LOCAL = /^http:\/\/127\.0\.0\.1:\d+(\/|$)/;

/** Only a test on this computer may change where the key goes. */
function baseUrl() {
  const other = process.env.SIGN_SPEAK_BASE_URL;
  if (other && !LOCAL.test(other)) throw new Stop('SIGN_SPEAK_BASE_URL may only be http://127.0.0.1:<port>');
  return other || LIVE;
}
function readKey() {
  const key = process.env.SIGN_SPEAK_API_KEY?.trim();
  if (!key) throw new Stop('SIGN_SPEAK_API_KEY is not set');
  if (!/^[\x21-\x7e]+$/.test(key)) throw new Stop('SIGN_SPEAK_API_KEY holds characters that no key has'); // fetch would put it in its error
  return key;
}
/** Their code, never their message: that can repeat what we sent. */
const codeOf = body => { const c = body?.error?.code; return typeof c === 'string' && /^[a-z_]{1,40}$/.test(c) ? c : 'unknown'; };

async function call(key, method, path, { body, headers } = {}) {
  const base = baseUrl(); let r; // outside the try: a wrong address must stop the script
  try { r = await fetch(base + path, { method, redirect: 'error', signal: AbortSignal.timeout(30_000), headers: { authorization: `Bearer ${key}`, ...(body && { 'content-type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) }); } catch { return { status: 0, body: null }; }
  return { status: r.status, body: await r.json().catch(() => null) };
}
const refused = a => a.status === 402 || (a.status === 429 && codeOf(a.body) !== 'rate_limited');

/** Credits of this key today, by kind: { slg: 0.4 }. null: not known. */
async function credits(key) {
  const day = new Date(); day.setUTCHours(0, 0, 0, 0);
  const a = await call(key, 'GET', `/usage?start_time=${day / 1000}&group_by=modality`);
  if (a.status !== 200 || !Array.isArray(a.body?.data)) return null;
  const sum = {};
  for (const d of a.body.data) if (typeof d?.credits === 'number') { const k = String(d.modality ?? d.line ?? 'other').replace(/\W/g, ''); sum[k] = Math.round(((sum[k] ?? 0) + d.credits) * 1000) / 1000; }
  return sum;
}

async function download(url, file) {
  if (typeof url !== 'string' || !(url.startsWith('https://') || (LOCAL.test(url) && LOCAL.test(baseUrl())))) throw new Stop('the finished job has no safe address for its video');
  let bytes; try { const r = await fetch(url, { signal: AbortSignal.timeout(60_000) }); if (!r.ok) throw new Error(); bytes = new Uint8Array(await r.arrayBuffer()); } catch { throw new Stop('the video could not be downloaded. Run again with --resume: that costs nothing.'); } // no key here: the address is enough
  writeFileSync(file, bytes);
  return bytes;
}

await main(async () => {
  const f = flags(['id', 'spend', 'avatar', 'out', 'try', 'ledger', 'resume', 'usage']); baseUrl();
  if (f.usage) { const c = await credits(readKey()); if (!c) throw new Stop('the usage could not be read'); console.log(`credits used today (UTC), by kind: ${JSON.stringify(c)}`); return; }
  const id = sampleId(f.id), avatar = f.avatar ?? 'default-female', again = tryNumber(f.try);
  if (!/^[\w-]{1,60}$/.test(avatar)) throw new Stop('--avatar is an id such as default-female', 2);
  if (f.resume !== undefined && !/^slggen_\w{1,80}$/.test(f.resume)) throw new Stop('--resume needs a job id such as slggen_123', 2);
  const body = { model: 'slg.3.md', input: { text: SAMPLES[id].text }, avatar, metadata: { sample: id } };
  const idempotency = steadyUuid('generate', again, JSON.stringify(body)), folder = typeof f.out === 'string' ? f.out : join(tmpdir(), 'signstroke-samples'), file = join(folder, `${id}.raw.mp4`);
  if (!f.spend && !f.resume) {
    console.log(`DRY RUN. Nothing was sent.\nPOST ${LIVE}/sign/generations\nAuthorization: Bearer <SIGN_SPEAK_API_KEY>\nIdempotency-Key: ${idempotency}\n${JSON.stringify(body, null, 2)}\nThen GET /sign/generations/<id> every ${POLL_MS / 1000} s, and the MP4 is saved as ${file}\nCost: billed by the seconds of video made. The documentation gives no price.\nAdd --spend to send it.`);
    return;
  }
  const key = readKey(); let job = f.resume, close = () => {}, before = null;
  if (!job) {
    const ledger = ledgerPath(f.ledger), no = overLimit(readSpend(ledger), 'generation');
    if (no) throw new Stop(`not sent: ${no}`, 3);
    before = await credits(key);
    close = openRow(ledger, `generation ${id}`);
    const a = await call(key, 'POST', '/sign/generations', { body, headers: { 'idempotency-key': idempotency } });
    if (refused(a)) { close(0, `refused: ${a.status} ${codeOf(a.body)}, billing or quota`); throw new Stop(`STOP: ${a.status} ${codeOf(a.body)}. Billing or quota. Make no more calls.`, 3); }
    if (a.status === 0) { close(null, 'no answer'); throw new Stop('no answer. It may have been made: look in the portal before another call.'); }
    if (a.status !== 202 || typeof a.body?.id !== 'string' || !/^\w{1,90}$/.test(a.body.id)) { close(a.status >= 400 && a.status < 500 ? 0 : null, `refused: ${a.status} ${codeOf(a.body)}`); throw new Stop(`refused: ${a.status} ${codeOf(a.body)}`); }
    job = a.body.id; close(null, `accepted ${job}`); console.log(`accepted: ${job}`);
  }
  const until = Date.now() + WAIT_MS, poll = LOCAL.test(baseUrl()) ? 20 : POLL_MS; let done = null;
  for (;;) {
    const a = await call(key, 'GET', `/sign/generations/${job}`), s = a.body?.status;
    if (refused(a)) { close(null, `${a.status} ${codeOf(a.body)}, billing or quota`); throw new Stop(`STOP: ${a.status} ${codeOf(a.body)}. Billing or quota. Make no more calls.`, 3); }
    if (a.status === 200 && s === 'completed') { done = a.body; break; }
    if (a.status === 200 && (s === 'failed' || s === 'canceled')) { close(null, `${s}: ${codeOf(a.body)}`); throw new Stop(`the job ended as ${s}: ${codeOf(a.body)}`); }
    if ([401, 403, 404].includes(a.status)) throw new Stop(`cannot read the job: ${a.status} ${codeOf(a.body)}`);
    if (Date.now() > until) throw new Stop(`still running. Go on waiting with --id=${id} --resume=${job}`);
    await new Promise(ok => setTimeout(ok, poll));
  }
  const after = before && await credits(key), cost = after ? Math.round(((after.slg ?? 0) - (before.slg ?? 0)) * 1000) / 1000 : null, sec = done.usage?.input_seconds;
  const known = cost !== null && cost > 0 ? cost : null; // 0 right after the job can mean "not counted yet"
  close(known, `completed, ${typeof sec === 'number' ? `${sec} s billed` : 'seconds not given'}`);
  console.log(`completed. Billed seconds: ${typeof sec === 'number' ? sec : 'not given'}. Credits: ${known ?? 'not known yet, see --usage'}`);
  for (const s of Array.isArray(done.segments) ? done.segments : []) if (typeof s?.start === 'number' && typeof s.end === 'number') console.log(`  ${s.start} to ${s.end} s: ${JSON.stringify(s.text)}`);
  mkdirSync(folder, { recursive: true });
  const c = checkClip(await download(done.output?.url, file));
  console.log(`saved: ${file}\n${c.ok ? `our server can take it: ${c.durationSec} s, ${c.width} x ${c.height}` : `our server would refuse it: ${c.problem}`}`);
  if (!c.ok) console.log(`Convert it here, then look at it:\n  ffmpeg -i "${file}" -an -vf "scale=-2:480,fps=30" -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -movflags +faststart "${join(folder, `${id}.mp4`)}"`);
  console.log(`Next: node samples/trim.mjs "<the clip>" --id=${id}${SAMPLES[id].cutAtEnd ? ' --end=<second just before "not">' : ''}`);
});
