// Proves the whole app without a real key, camera, clipboard or focus: real runApp and pages, scripted keys.exe, Chromium's fake camera, fake server.
// node test/unit/desktop/shell-harness/run.mjs [all|<part> ...] [--shots=<folder>]
// clips: a computer-made signer as the webcam, real hand tracking. Not in "all": needs ffmpeg. --clips=ordinary,serious,coffee --times=3 --wait=10000. --api=<our server> asks the real Sign-Speak once a time and SPENDS CREDIT.
// Builds once. Each part has its own Electron, copy of dist, profile, server port and folder. Two at a time, and beside them the parts that mostly wait. Failures print last.
import { build } from 'esbuild';
import { execFileSync, spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, ServerResponse } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startFake } from '../../../../tools/fake-server.mjs';
import { fromIris } from '../../../../contracts/iris.ts';
import { CLIPS, film } from '../../../e2e/clips.mjs';

const AT_ONCE = 2, PART_MS = 90_000, QUIT_MS = 1_500; // the app gives itself 1 s, the rest is Windows ending the process
const WAITS = ['limit-own', 'limit-key', 'limit-held', 'backstop', 'slow', 'hung-stop', 'camera-question']; // real waiting time, hardly any work
const EXPECTED = { broken: /^review did not open: \w+\s*$/ }; // lines that the app has to write in this part
const PARTS = [...WAITS, 'hung', 'kill', 'broken', 'reloads', 'review', 'slow-review', 'review-enter', 'scenarios-typed', 'scenarios-review', 'practice', 'withdrawn', 'offline', 'stops', 'shipped-samples', 'samples', 'basics', 'first-run', 'start-again', 'smoke', 'real-tracker', 'quit-recording', 'quit-translating']; // longest first
const WORK_MS = { offline: 2_500, 'quit-translating': 20_000 }; // how long the server says "working". The others: 300 ms. Slow is always its real 12 s
const began = Date.now(), here = import.meta.dirname, args = process.argv.slice(2).filter(a => !a.startsWith('--')), shots = process.argv.find(a => a.startsWith('--shots='))?.slice(8);
const wanted = !args.length || args.includes('all') ? PARTS : args;
const flag = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3);
if (wanted.includes('shipped-samples') && (await readFile('samples/manifest.json', 'utf8')).trim() === '[]') { wanted.splice(wanted.indexOf('shipped-samples'), 1); console.log('SKIPPED shipped-samples: this copy has no sample clips'); }
for (const p of wanted) if (!PARTS.includes(p) && p !== 'clips') { console.error(`no part ${p}. Use: all, ${PARTS.join(', ')}`); process.exit(1); }

// ----- what must never leak -----
const fixture = async name => JSON.parse(await readFile(`contracts/fixtures/${name}.json`, 'utf8'));
const texts = ['The green car is by the tree.'], secrets = new Set();
for (const f of await readdir('contracts/fixtures')) { const t = JSON.parse(await readFile(join('contracts/fixtures', f), 'utf8')).text; if (t) texts.push(t); }
for (const f of (await readdir('samples')).filter(f => f.endsWith('.reply.json'))) texts.push(JSON.parse(await readFile(join('samples', f), 'utf8')).text);
const end = ServerResponse.prototype.end; // every token and handle the fake server gives out
ServerResponse.prototype.end = function (body, ...rest) {
  if (typeof body === 'string') try { const j = JSON.parse(body); for (const k of ['token', 'handle']) if (typeof j?.[k] === 'string') secrets.add(j[k]); } catch { /* not JSON */ }
  return end.call(this, body, ...rest);
};
const SCORES = /\b0?\.(86|31|91|93|74|82)\b|confidence/i;
const leaks = output => [...texts.filter(t => output.includes(t)).map(() => 'English'), ...[...secrets].filter(s => output.includes(s)).map(() => 'token or handle'), ...(SCORES.test(output) ? ['score'] : [])];
/** Looks into every file of the profile, Chromium's caches included. */
async function leftovers(dir) {
  const found = [], words = [...texts, ...secrets]; let files = 0;
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (!e.isFile()) continue;
    const b = await readFile(join(e.parentPath, e.name)), as = b.toString('latin1'); files++;
    if (/\.mp4$/i.test(e.name) || /\0\0\0[\x08-\x40]ftyp/.test(as)) found.push(`${e.name}: a clip`);
    if (words.some(w => as.includes(w) || b.includes(Buffer.from(w, 'utf16le')))) found.push(`${e.name}: text, token or handle`);
  }
  return { files, found };
}

// ----- build -----
execFileSync(process.execPath, ['tools/build.mjs'], { stdio: ['ignore', 'ignore', 'inherit'] });
const temp = await mkdtemp(join(tmpdir(), 'signstroke-shell-')), base = join(temp, 'base');
for (const d of ['ui', 'preload', 'main']) await cp(join('dist', d), join(base, d), { recursive: true });
await build({ bundle: true, logLevel: 'warning', platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], entryPoints: [join(here, 'main.ts')], outfile: join(base, 'harness/main.cjs'), define: { BUILT_FOR_MAC: String(process.platform === 'darwin') } });
const hands = join(here, '../capture-harness/fake-hands.ts');
await build({ bundle: true, logLevel: 'warning', platform: 'browser', external: ['/fonts/*'], format: 'esm', target: 'chrome156', entryPoints: ['src/ui/pill/index.ts'], outdir: join(temp, 'pill'), define: { BUILT_FOR_MAC: String(process.platform === 'darwin') }, plugins: [{
  name: 'fake-hands', setup(b) { b.onResolve({ filter: /\/hands\/index\.ts$/ }, () => ({ path: hands })); },
}] });
if (shots) await mkdir(shots, { recursive: true });

// ----- one part -----
const electron = createRequire(import.meta.url)('electron'), env = { ...process.env }, failed = [], times = []; let checks = 0;
delete env.ELECTRON_RUN_AS_NODE;
function start(file, argv, o = {}) {
  const child = spawn(file, argv, { env, stdio: ['ignore', 'pipe', 'pipe'], ...o }); let output = '';
  for (const s of [child.stdout, child.stderr]) s.setEncoding('utf8').on('data', d => { output += d; });
  const limit = setTimeout(() => { output += '\n(stopped by the harness: too slow)'; child.kill(); }, o.limitMs ?? PART_MS);
  return new Promise(done => child.on('close', code => { clearTimeout(limit); done({ code, output, at: Date.now() }); }));
}
async function controls(part, report, replies) {
  const work = { workMs: replies ? Number(flag('wait') ?? 10_000) : WORK_MS[part] ?? 300, replies: replies ?? {} }; let fake = await startFake({ port: 0, ...work });
  const seen = { quit: 0, done: false, page: [] }, url = fake.url, port = Number(new URL(url).port);
  const server = createServer((q, r) => {
    const parts = []; q.on('data', d => parts.push(d));
    q.on('end', async () => {
      const body = Buffer.concat(parts);
      if (q.url === '/report') {
        const m = JSON.parse(body.toString());
        if (m.kind === 'check') report(m.name, m.ok, m.info); else if (m.kind === 'page') seen.page.push(m.message); else if (m.kind === 'quit') seen.quit = Date.now(); else seen.done = true;
      } else if (q.url === '/server/stop') await fake.close();
      else if (q.url === '/server/start') fake = await startFake({ port, ...work });
      else if (q.url === '/net/redirect') { r.writeHead(302, { location: '/net/echo' }); r.end(); return; }
      else if (q.url === '/net/echo') { r.writeHead(200); r.end(body); return; }
      else if (q.url === '/net/hang') return;
      r.end('ok');
    });
  });
  await new Promise(ok => server.listen(0, '127.0.0.1', ok));
  return { seen, url, control: `http://127.0.0.1:${server.address().port}`, async close() { server.closeAllConnections(); server.close(); await fake.close(); } };
}
async function app(part, name, dir, report, clip) {
  const c = await controls(part, report, clip?.replies), userData = join(dir, `${name}-profile`), out = join(dir, 'out'); await mkdir(out, { recursive: true });
  const e = await start(electron, [join(dir, 'dist/harness/main.cjs')], { limitMs: clip ? 240_000 : PART_MS, env: { ...env, SIGNSTROKE_HARNESS: JSON.stringify({ part: clip ? 'clip' : name, out, userData, control: c.control, api: clip?.real ? flag('api') : c.url, clip: clip?.plan }) } });
  const log = c.seen.quit ? await (await fetch(`${c.url}/__fake/log`)).json().catch(() => []) : []; await c.close();
  if (!c.seen.done) report(`${name}: the part ran to its end`, false, { code: e.code });
  if (c.seen.quit) {
    const own = Number(await readFile(join(out, `${clip ? 'clip' : name}-quit.txt`), 'utf8').catch(() => NaN));
    report(`${name}: quit ends the app in time, exit 0`, e.code === 0 && own <= QUIT_MS, { own, withWindows: e.at - c.seen.quit, code: e.code });
  }
  const all = e.output + c.seen.page.join('\n'), odd = leaks(all);
  report(`${name}: no English, token, handle or score in the output`, odd.length === 0, odd.length ? odd : { characters: all.length });
  const left = await leftovers(userData); report(`${name}: no clip, English or plain token on disk`, left.found.length === 0 && left.files > 0, left.found.length ? left.found : { files: left.files });
  const ours = e.output.split('\n').filter(l => /failed|unexpected|did not/.test(l) && !/ERROR:|WARNING:/.test(l) && !EXPECTED[part]?.test(l)); if (ours.length) report(`${name}: the app reported nothing wrong`, false, ours);
  return { log, out, output: e.output };
}
async function smoke(report, dir) {
  const LINES = ['pill ready', 'review ready', 'welcome ready', 'app ready'], good = e => e.code === 0 && LINES.every(l => e.output.split(/\r?\n/).includes(l));
  const direct = await start(electron, [join(dir, 'dist/main/index.cjs'), '--smoke', `--user-data-dir=${join(dir, 'smoke-profile')}`]); report('--smoke: four lines, exit 0', good(direct), good(direct) ? '' : direct);
  const viaStart = await start(process.execPath, ['tools/start.mjs', '--smoke', `--user-data-dir=${join(dir, 'smoke-start-profile')}`], { env: { ...env, ELECTRON_RUN_AS_NODE: '1' } }); report('tools/start.mjs --smoke with ELECTRON_RUN_AS_NODE=1: the same', good(viaStart), good(viaStart) ? '' : viaStart);
}
/** Our own icon, moving: the film that test/mac/zip.mjs uses, with these replies. --clips=hand,hand-serious needs no ffmpeg. */
const HAND = { hand: 'normal', 'hand-serious': 'serious' };
async function clips(report, dir) {
  const real = Boolean(flag('api')), times = Number(flag('times') ?? 1);
  for (const id of (flag('clips') ?? Object.keys(CLIPS).join()).split(',')) await app('clips', `clip-${id}`, dir, report, { real, ...(HAND[id] ? { replies: { [id]: await fixture(HAND[id]) }, plan: { id, camera: resolve('test/mac/hand.mjpeg'), meant: 'the hand of our icon', recordMs: 2_500, times, real } } : film(id, dir, { times, real })) });
}
async function run(part) {
  const from = Date.now(), dir = join(temp, part), lines = [];
  const report = (name, ok, info) => {
    const line = `${ok ? 'ok  ' : 'FAIL'} ${name}${info === undefined || info === '' ? '' : `  ${JSON.stringify(info)}`}`;
    checks++; lines.push(line); if (!ok) failed.push(`[${part}] ${line}`);
  };
  try {
    await cp(base, join(dir, 'dist'), { recursive: true });
    if (part === 'smoke') await smoke(report, dir);
    else {
      if (part !== 'real-tracker' && part !== 'shipped-samples' && part !== 'clips') for (const f of await readdir(join(temp, 'pill'))) await cp(join(temp, 'pill', f), join(dir, 'dist/ui/pill', f));
      if (part !== 'shipped-samples') await writeFile(join(dir, 'dist/ui/samples/manifest.json'), '[]'); // the other parts say what happens without samples
      if (part === 'samples') {
        const { out } = await app(part, 'samples-make', dir, report), ui = join(dir, 'dist/ui/samples'), one = { intendedEnglish: 'x', sha256: '', durationSec: 1.5, made: '', file: 'clip.mp4', cutAtEnd: false };
        await cp(join(out, 'clip.mp4'), join(ui, 'clip.mp4'));
        await writeFile(join(ui, 'reply.json'), JSON.stringify(fromIris(await fixture('one_block')).translation));
        await writeFile(join(ui, 'manifest.json'), JSON.stringify([{ ...one, id: 'ordinary', reply: null }, { ...one, id: 'serious', reply: 'reply.json' }]));
      }
      if (part === 'clips') { await clips(report, dir); if (shots) for (const f of (await readdir(join(dir, 'out'))).filter(f => f.endsWith('.png'))) await cp(join(dir, 'out', f), join(shots, f)); return; }
      const { log, out, output } = await app(part, part, dir, report);
      if (part === 'quit-translating') report('quit deletes the job on the server', log.some(a => a.route.startsWith('DELETE')), log.map(a => a.route));
      if (part === 'quit-recording') { const k = await readFile(join(out, 'keys.txt'), 'utf8').catch(() => ''); report('quit: a helper that hangs is asked to end, then killed', k === 'end\nkill\n', k); }
      if (shots) for (const f of (await readdir(out)).filter(f => f.endsWith('.png'))) await cp(join(out, f), join(shots, f));
      if (process.env.SHELL_HARNESS_OUTPUT) lines.push(output);
    }
  } catch (e) { report('the harness itself', false, String(e)); }
  finally { const s = ((Date.now() - from) / 1000).toFixed(1); times.push(`${part} ${s}`); console.log(`== ${part}, ${s} s\n${lines.join('\n')}`); }
}
const waits = wanted.filter(p => WAITS.includes(p)), work = wanted.filter(p => !WAITS.includes(p));
const lane = async list => { for (let p = list.shift(); p; p = list.shift()) await run(p); };
try { await Promise.all([lane(waits), ...Array.from({ length: AT_ONCE }, () => lane(work))]); }
finally { await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
console.log(`== seconds: ${times.join(', ')}\n== ${checks} checks, ${failed.length ? `${failed.length} FAILED` : 'all passed'}, ${((Date.now() - began) / 1000).toFixed(0)} s in all, build included`);
for (const f of failed) console.log(f);
process.exitCode = failed.length ? 1 : 0;
