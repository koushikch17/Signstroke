// The app with the REAL keys.exe. It TAKES THE KEYBOARD, THE MOUSE AND THE FOCUS for about 2 minutes. Ask the person at the laptop first.
//   node test/unit/desktop/real-run/run.mjs --dry                              compiles the tools, checks the files, prints the plan. Takes no key and no focus
//   node test/unit/desktop/real-run/run.mjs --owner-said-yes [--only=1,2,...]  the run. Without that flag nothing starts
//   --clip=ordinary|serious|coffee [--times=3] [--api=<our server>]   only step 11: a computer-made signer as the webcam, real hand tracking, into Notepad and Chrome.
//                              Its real reply comes 10 s late. With --api our server asks the real Sign-Speak, once for each message, and SPENDS CREDIT
//   --notepad-is-from-a-test   the open Notepad window was opened by one of our tests, so step 7 may add its page there
// Not a *.test.ts file, so npm test never runs it. Exit 0 only when every check passed. Real: keys.exe, focus, tray. Not real: camera, server, clipboard.
import { build } from 'esbuild';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startFake } from '../../../../tools/fake-server.mjs';
import { CLIPS, film } from '../../../e2e/clips.mjs';

const CHROME = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe');
const flag = name => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3), clipId = flag('clip'), api = flag('api'), times = Number(flag('times') ?? 1);
const LIMIT_MS = clipId ? 60_000 + times * 2 * 45_000 : 180_000, WORK_MS = 1_500, COUNT = 5; // WORK_MS: the reply comes after about 2 s, so step 3 has time to change the window
const STEPS = {
  1: 'double Windows, a letter meanwhile, one tap, exact text in desk; Start never opens', 2: 'serious reply: review takes the focus, Type it, text back in desk', 3: 'another window first: You moved, then Insert here by mouse',
  12: 'another window and a double press there before the answer: nothing typed in either', 4: 'password box: nothing typed', 5: 'practice box: listening, one tap, Esc; Start stays closed', 6: 'keys.exe killed while recording: comes back, text typed once',
  7: 'our own new Notepad page (skipped when a Notepad is already open)', 8: 'double Space mode', 10: 'a text box in our own new Chrome with an empty profile, text as key presses', 11: `the clip "${clipId}" as the webcam, real hand tracking, ${times} time(s) into our own Notepad page and ${times} into our own Chrome`, 9: 'quit: keys.exe gone, no key down, nothing left (always)',
};
const args = process.argv.slice(2), dry = args.includes('--dry'), yes = args.includes('--owner-said-yes'), ownNotepad = args.includes('--notepad-is-from-a-test'), only = args.find(a => a.startsWith('--only='))?.slice(7).split(',').map(Number);
const odd = args.filter(a => a !== '--dry' && a !== '--owner-said-yes' && a !== '--notepad-is-from-a-test' && !/^--(only|clip|api|times)=/.test(a));
const steps = Object.keys(STEPS).map(Number).filter(n => n !== 9 && (clipId ? n === 11 : n !== 11 && (!only || only.includes(n))));
if (clipId && !(clipId in CLIPS) || !(times >= 1 && times <= 3) || api && (!clipId || !/^http:\/\/127\.0\.0\.1:\d+$/.test(api))) { console.error('--clip=ordinary|serious|coffee, --times=1 to 3, --api=http://127.0.0.1:8790 only together with --clip'); process.exit(1); }
if (odd.length || only?.some(n => !(n in STEPS))) { console.error(`I do not know: ${odd.join(' ') || only.join()}. Use --dry, --owner-said-yes, --only=1,2,...`); process.exit(1); }
if (process.platform !== 'win32') { console.error('This runs only on Windows.'); process.exit(1); }
const root = resolve(import.meta.dirname, '../../../..'), here = import.meta.dirname, bin = n => join(root, 'native/bin', n); process.chdir(root);
const sleep = ms => new Promise(r => setTimeout(r, ms));

/** null: no such process. Else its program name, so a number that Windows used again is never killed. */
function programOf(pid) { const r = spawnSync('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true }); return /^"([^"]+)","(\d+)"/m.exec(r.stdout)?.[1]?.toLowerCase() ?? null; }
const running = name => (spawnSync('tasklist', ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH'], { encoding: 'utf8', windowsHide: true }).stdout.match(/^"/gm) ?? []).length;
/** guard.exe without hooks. look: only looks. last: may also let go of a key that is down. */
function ask(mode, command) {
  const r = spawnSync(bin('guard.exe'), [mode], { input: `${command}\n`, encoding: 'utf8', timeout: 10_000, windowsHide: true });
  const line = r.stdout?.split(/\r?\n/).find(l => l.startsWith(`${command} `)); if (!line) throw new Error('guard.exe did not answer'); return line.slice(command.length + 1);
}
function look() { const [screen, notepads, ...down] = ask('look', 'state').split(' '); return { locked: screen !== 'open', notepads: Number(notepads), down: down.join(' ') }; }

// ----- files and tools: also in --dry -----
const problems = [];
for (const [src, out] of [['test/e2e/desk.cs', 'desk.exe'], [join(here, 'guard.cs'), 'guard.exe'], ['test/unit/desktop/notepad-reader.cs', 'reader.exe']]) {
  if (!existsSync(src)) problems.push(`${src} is missing`);
  else if (spawnSync(process.execPath, ['tools/build-helper.mjs', src, bin(out)], { stdio: 'inherit' }).status !== 0) problems.push(`${out} was not built`);
}
for (const f of ['src/main/app.ts', 'src/ui/pill/index.ts', 'test/unit/desktop/shell-harness/kit.ts', 'test/unit/desktop/capture-harness/fake-hands.ts', 'contracts/fixtures/normal.json', 'contracts/fixtures/serious.json']) if (!existsSync(f)) problems.push(`${f} is missing`);
if (!existsSync(bin('keys.exe'))) problems.push('keys.exe is missing. Run: npm.cmd run build:helper');
else if (statSync(bin('keys.exe')).mtimeMs < statSync('native/keys.cs').mtimeMs) problems.push('keys.exe is older than native/keys.cs. Run: npm.cmd run build:helper');
if (!problems.length) {
  const now = look();
  if (now.locked) problems.push('the screen is locked'); if (now.down !== 'none') problems.push(`a key is down: ${now.down}`);
  if (running('keys.exe')) problems.push('another keys.exe is running. Quit Signstroke first: both would answer the same key press');
  console.log(`now: screen ${now.locked ? 'locked' : 'open'}, Notepad windows ${now.notepads}${now.notepads && steps.includes(7) && !ownNotepad ? ' (step 7 will be skipped)' : ''}, keys down ${now.down}`);
}
console.log(`plan, at most ${LIMIT_MS / 1000} s from the countdown:\n${[...steps, 9].map(n => `  ${n}. ${STEPS[n]}`).join('\n')}`);
for (const p of problems) console.error(`PROBLEM: ${p}`);
if (dry) { console.log(problems.length ? 'dry: not ready' : 'dry: ready. No app was started, no key was sent, no window was opened'); process.exit(problems.length ? 1 : 0); }
if (problems.length) process.exit(1);
if (!yes) { console.error('Nothing was started. This run takes the keyboard and the focus. When the owner has said yes, add --owner-said-yes'); process.exit(1); }

// ----- build, before the countdown -----
execFileSync(process.execPath, ['tools/build.mjs'], { stdio: ['ignore', 'ignore', 'inherit'] });
const temp = await mkdtemp(join(tmpdir(), 'signstroke-real-')), dist = join(temp, 'dist');
for (const d of ['ui', 'preload']) await cp(join('dist', d), join(dist, d), { recursive: true });
await build({ bundle: true, logLevel: 'warning', platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], entryPoints: [join(here, 'main.ts')], outfile: join(dist, 'real/main.cjs') });
const hands = resolve('test/unit/desktop/capture-harness/fake-hands.ts');
if (!clipId) await build({ bundle: true, logLevel: 'warning', platform: 'browser', external: ['/fonts/*'], format: 'esm', target: 'chrome156', entryPoints: ['src/ui/pill/index.ts'], outdir: join(dist, 'ui/pill'), plugins: [{ name: 'fake-hands', setup(b) { b.onResolve({ filter: /\/hands\/index\.ts$/ }, () => ({ path: hands })); } }] });
await mkdir(join(temp, 'out'), { recursive: true });

// ----- the run -----
const shot = clipId ? film(clipId, temp, { times, real: Boolean(api) }) : null;
const fake = await startFake({ port: 0, workMs: shot ? 10_000 : WORK_MS, slowMs: 8_000, replies: shot?.replies }), tools = [], failed = [], notes = []; let checks = 0, reason = null, done = false, quitAt = 0, child = null, cleaned = false;
const report = (name, ok, info) => { const line = `${ok ? 'ok  ' : 'FAIL'} ${name}${info === undefined || info === '' ? '' : `  ${JSON.stringify(info)}`}`; checks++; console.log(line); if (!ok) failed.push(line); };
let box = { text: '', focus: false, count: 0, wipe: 0 }; // the Chrome page tells its text and focus, and clears itself when told
const BOX = `<!doctype html><title>Signstroke test Chrome</title><textarea autofocus style="width:95%;height:300px"></textarea><script>const t = document.querySelector('textarea'); let count = 0, wipe = 0; t.addEventListener('input', () => count++);
setInterval(async () => { const r = await (await fetch('/box/typed', { method: 'POST', body: JSON.stringify({ text: t.value, focus: document.hasFocus() && document.activeElement === t, count }) })).json(); if (r.wipe !== wipe) { wipe = r.wipe; t.value = ''; count = 0; } }, 100);</script>`;
const server = createServer((q, r) => {
  let body = ''; q.setEncoding('utf8').on('data', d => { body += d; });
  q.on('end', () => {
    if (q.url === '/report') {
      const m = JSON.parse(body);
      if (m.kind === 'check') report(m.name, m.ok, m.info); else if (m.kind === 'pid') tools.push(m); else if (m.kind === 'step') console.log(`-- step ${m.n}`); else if (m.kind === 'skip') notes.push(m.text);
      else if (m.kind === 'stop') reason ??= m.reason; else if (m.kind === 'done') done = true; else if (m.kind === 'quit') quitAt = Date.now();
    }
    if (q.url === '/box') { r.setHeader('content-type', 'text/html; charset=utf-8'); r.end(BOX); return; }
    if (q.url === '/box/typed') box = { ...JSON.parse(body), wipe: box.wipe };
    if (q.url === '/box/clear') { box = { text: '', focus: box.focus, count: 0, wipe: box.wipe + 1 }; }
    if (q.url?.startsWith('/box/')) { r.setHeader('content-type', 'application/json'); r.end(JSON.stringify(box)); return; }
    r.end('ok');
  });
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
/** Ends the app first: keys.exe, guard and the desks end by themselves when their input closes. What is still there after that is ended by its number. */
async function clean() {
  if (cleaned) return; cleaned = true;
  if (child?.pid && child.exitCode === null && programOf(child.pid) === 'electron.exe') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
  await sleep(700);
  const left = tools.filter(t => programOf(t.pid) === `${t.name.split(' ')[0]}.exe`); for (const t of left) spawnSync('taskkill', ['/PID', String(t.pid), '/F'], { windowsHide: true });
  if (quitAt && !reason) report('9 quit: keys.exe and every tool of this run have ended', left.length === 0, left.map(t => t.name)); await sleep(100);
  const down = ask('last', 'release'); report('9 no Windows, Shift, Ctrl or Alt key is left down', down === 'none', down);
  server.closeAllConnections(); server.close(); await fake.close(); await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => { notes.push(`left behind: ${temp}`); });
}
async function finish() {
  await clean().catch(e => { reason ??= `the clean-up failed: ${e.message}`; });
  for (const n of notes) console.log(`note: ${n}`);
  if (reason) console.log(`\nSTOPPED: ${reason}`); console.log(`== ${checks} checks, ${failed.length ? `${failed.length} FAILED` : 'none failed'}, ${((Date.now() - began) / 1000).toFixed(0)} s`); for (const f of failed) console.log(f);
  console.log('\nTHE KEYBOARD AND MOUSE ARE YOURS AGAIN.'); process.exit(reason || failed.length ? 1 : 0);
}
const began = Date.now();
process.on('SIGINT', () => { reason ??= 'Ctrl+C'; void finish(); });
setTimeout(() => { reason ??= `over ${LIMIT_MS / 1000} s`; void finish(); }, LIMIT_MS);
for (let i = COUNT; i > 0; i--) { console.log(`HANDS OFF THE KEYBOARD AND MOUSE. Starting in ${i}. Touching either one stops the run.`); await sleep(1000); }
const env = { ...process.env, SIGNSTROKE_HARNESS: JSON.stringify({
  part: 'real', out: join(temp, 'out'), userData: join(temp, 'profile'), control: `http://127.0.0.1:${server.address().port}`, api: api ?? fake.url, clip: shot?.plan, steps, keys: bin('keys.exe'), desk: bin('desk.exe'), guard: bin('guard.exe'), reader: bin('reader.exe'), ownNotepad, chrome: CHROME,
}) };
delete env.ELECTRON_RUN_AS_NODE;
child = spawn(createRequire(import.meta.url)('electron'), [join(dist, 'real/main.cjs')], { env, stdio: ['ignore', 'ignore', 'pipe'] });
child.stderr.setEncoding('utf8').on('data', d => { for (const l of d.split('\n')) if (/ failed: | did not |unexpected error/.test(l) && !/ERROR:/.test(l)) notes.push(`the app said: ${l.trim()}`); });
child.on('exit', code => { // not 'close': the Notepad of step 7 can keep the pipe open
  if (cleaned) return;
  if (!done) reason ??= `the app ended by itself, exit ${code}`; else report('9 quit: the app ended by itself in 3 s, exit 0', code === 0 && Date.now() - quitAt < 3_000, { ms: Date.now() - quitAt, code });
  void finish();
});
