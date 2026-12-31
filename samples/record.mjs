// Sends one sample clip through OUR server and saves the real reply. Without --spend it only prints what it would do: no network.
//   node samples/record.mjs --id=ordinary                      dry run
//   node samples/record.mjs --id=ordinary --spend [--api=http://127.0.0.1:8790] [--try=2] [--ledger=<file>]
// It needs no key: the server has it. Start the server with the real Sign-Speak: node --env-file=<file> server/dev.mjs --real --max-translations=1
// The reply is saved as it came, right or wrong. It is never written or corrected by hand.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIMITS } from '../contracts/limits.ts';
import { checkClip } from './mp4.mjs';
import { flags, ledgerPath, main, openRow, overLimit, readManifest, readSpend, sampleId, saveSample, sha256, steadyUuid, Stop, tryNumber } from './shared.mjs';

const CODES = ['offline', 'busy', 'no_credit', 'bad_clip', 'unauthorised', 'server'];
const codeOf = body => CODES.find(c => c === body?.code) ?? 'unknown';

/** The replies of both stand-in servers. Saving one of these as a real reply would be a lie. */
function madeUp() {
  const folder = new URL('../contracts/fixtures/', import.meta.url), all = new Set();
  for (const f of readdirSync(folder)) { const text = JSON.parse(readFileSync(new URL(f, folder), 'utf8')).text; if (typeof text === 'string' && text.trim()) all.add(text.trim()); }
  return all;
}
/** Exactly a Translation, or null. */
function readReply(t) {
  const num = v => typeof v === 'number' && Number.isFinite(v);
  if (typeof t?.text !== 'string' || typeof t.model !== 'string' || !Array.isArray(t.segments) || !(t.confidence === null || (num(t.confidence) && t.confidence >= 0 && t.confidence <= 1))) return null;
  if (!t.segments.every(s => typeof s?.text === 'string' && num(s.start) && num(s.end) && s.end >= s.start)) return null;
  return { text: t.text, confidence: t.confidence, segments: t.segments.map(({ start, end, text }) => ({ start, end, text })), model: t.model, recorded: true };
}

await main(async () => {
  const f = flags(['id', 'spend', 'api', 'try', 'ledger', 'folder']), id = sampleId(f.id), again = tryNumber(f.try), folder = f.folder ?? dirname(fileURLToPath(import.meta.url));
  const api = String(f.api ?? 'http://127.0.0.1:8790').replace(/\/+$/, '');
  if (!/^(https:\/\/[\w.-]+|http:\/\/127\.0\.0\.1:\d+)$/.test(api)) throw new Stop('--api is https://<host> or http://127.0.0.1:<port>', 2);
  const sample = readManifest(folder).find(s => s.id === id);
  if (!sample) throw new Stop(`there is no ${id} clip yet. First: node samples/generate.mjs --id=${id}, then trim.mjs`);
  const clip = readFileSync(join(folder, `${id}.mp4`)), c = checkClip(clip), key = steadyUuid('record', again, sample.sha256);
  if (sha256(clip) !== sample.sha256) throw new Stop('the clip is not the one in the manifest. Run trim.mjs again.');
  if (!c.ok) throw new Stop(`our server would refuse it: ${c.problem}`);
  if (sample.reply && !f.try) throw new Stop('it has a real reply already. To ask again on purpose: --try=2');
  if (!f.spend) {
    console.log(`DRY RUN. Nothing was sent.\nPOST ${api}/api/token\nPOST ${api}/api/translate   video/mp4, ${clip.length} bytes, ${c.durationSec} s, Idempotency-Key: ${key}\nGET  ${api}/api/translate/<handle>   until it is done\nThe reply is saved as samples/${id}.reply.json with "recorded": true.\nCost: Sign-Speak bills the seconds of the clip. The documentation gives no price.\nAdd --spend to send it.`);
    return;
  }
  const call = async (method, path, o = {}) => {
    let r; try { r = await fetch(api + path, { method, redirect: 'error', signal: AbortSignal.timeout(60_000), ...o }); } catch { return { status: 0, body: null }; }
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const ledger = ledgerPath(f.ledger), no = overLimit(readSpend(ledger), 'translation');
  if (no) throw new Stop(`not sent: ${no}`, 3);
  if ((await call('GET', '/__fake/log')).status === 200) throw new Stop('this is the stand-in server. Its replies are made up, so there is nothing to record.');
  const health = await call('GET', '/api/health'); if (health.body?.ready !== true) throw new Stop('our server does not answer or is not ready');
  const t = await call('POST', '/api/token', { headers: { 'content-type': 'application/json' }, body: '{}' }), token = t.body?.token;
  if (t.status !== 200 || typeof token !== 'string') throw new Stop(`no token: ${t.status} ${codeOf(t.body)}`);
  const auth = { authorization: `Bearer ${token}` }, close = openRow(ledger, `translation ${id}`);
  const stop = (a, code) => { if (code !== 'no_credit') return; close(null, `refused: ${a.status} ${code}, billing or quota`); throw new Stop(`STOP: ${a.status} ${code}. Billing or quota. Make no more calls.`, 3); };
  const sent = await call('POST', '/api/translate', { headers: { ...auth, 'content-type': 'video/mp4', 'idempotency-key': key }, body: clip }), handle = sent.body?.handle;
  stop(sent, codeOf(sent.body));
  if (sent.status !== 202 || typeof handle !== 'string') { close(sent.status >= 400 && sent.status < 500 ? 0 : null, `refused: ${sent.status} ${codeOf(sent.body)}`); throw new Stop(`refused: ${sent.status || 'no answer'} ${codeOf(sent.body)}`); }
  close(null, 'accepted');
  const started = Date.now(); let reply = null;
  for (;;) {
    const a = await call('GET', `/api/translate/${encodeURIComponent(handle)}`, { headers: auth }), s = a.body?.status;
    stop(a, codeOf(a.body));
    if (a.status === 200 && s === 'done') { reply = readReply(a.body.translation); break; }
    if (a.status === 200 && s === 'failed') { close(null, `failed: ${codeOf(a.body)}`); throw new Stop(`the translation failed: ${codeOf(a.body)}. Nothing was saved.`); }
    if (a.status === 401 || Date.now() - started > LIMITS.giveUpMs) { close(null, 'no reply'); throw new Stop('no reply in time. Nothing was saved. The same command asks for the same job again.'); }
    await new Promise(ok => setTimeout(ok, 600));
  }
  close(null, `completed in ${((Date.now() - started) / 1000).toFixed(1)} s`);
  if (!reply) throw new Stop('the reply is not a Translation. Nothing was saved.');
  if (madeUp().has(reply.text.trim())) throw new Stop('this is a made-up reply from contracts/fixtures: the server uses a stand-in for Sign-Speak. Nothing was saved.');
  writeFileSync(join(folder, `${id}.reply.json`), `${JSON.stringify(reply, null, 2)}\n`);
  saveSample(folder, { ...sample, reply: `${id}.reply.json` });
  console.log(`saved samples/${id}.reply.json, as it came.\nasked to sign: ${sample.intendedEnglish}\ncame back:     ${reply.text || '(empty)'}\nNow write the real cost in its row in the record of spending.`);
});
