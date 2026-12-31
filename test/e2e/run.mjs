// npm run e2e: the whole app, tested from the shortcut to the typed text, on this PC.
//   node test/e2e/run.mjs                 no key, no focus, no real camera: you can go on working. About 5 minutes
//   node test/e2e/run.mjs --with-keys     then also the REAL keyboard helper. TAKES THE KEYBOARD AND MOUSE for about 2 minutes. Ask the person at the PC first
//   node test/e2e/run.mjs --only-keys     only the REAL keyboard helper, then also with two computer-made signers as the webcam. TAKES THE KEYBOARD AND MOUSE for about 10 minutes
//   node test/e2e/run.mjs --with-clips    also the computer-made clips as the webcam. Needs ffmpeg
// It only starts the test runs and adds up their results. Each of them stops what it started. Exit 0 only when all passed.
import { spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';

const known = ['--with-keys', '--only-keys', '--with-clips'], args = process.argv.slice(2), root = resolve(import.meta.dirname, '../..'), desktop = join(root, 'test/unit/desktop');
const odd = args.filter(a => !known.includes(a)); if (odd.length) { console.error(`I do not know ${odd.join(' ')}. Use ${known.join(', ')}`); process.exit(1); }
const onlyKeys = args.includes('--only-keys'), real = (name, ...more) => ({ name, file: 'real-run/run.mjs', args: ['--owner-said-yes', ...more] });
if (onlyKeys) { // looks first. A Notepad that is open now may hold someone's work, so the tests must not add pages to it
  const dry = spawnSync(process.execPath, [join(desktop, 'real-run/run.mjs'), '--dry'], { cwd: root, encoding: 'utf8' }), open = Number(/Notepad windows (\d+)/.exec(dry.stdout)?.[1] ?? 0);
  if (dry.status !== 0) { console.error(`${dry.stdout}${dry.stderr}\nNot started.`); process.exit(1); }
  if (open) { console.error('Not started: Notepad is open. Save your work, close every Notepad window, then run this again.'); process.exit(1); }
}
const RUNS = onlyKeys ? [
  real('Whole app with the real keyboard helper, in windows this run opens'),
  real('Everyday message, computer-made signer as the webcam: typed in Notepad and Chrome, three times each', '--clip=ordinary', '--times=3', '--notepad-is-from-a-test'),
  real('Private message, computer-made signer as the webcam: review first, three times each', '--clip=serious', '--times=3', '--notepad-is-from-a-test'),
] : [
  { name: 'Recording: camera picture, H.264 file, length, faults, camera off afterwards', file: 'capture-harness/run.mjs' },
  { name: 'Whole app: consent, typing, review, moved window, Cancel, offline, busy, samples, crashes, quit, nothing left on disk', file: 'shell-harness/run.mjs' },
  ...(args.includes('--with-clips') ? [{ name: 'Whole app with computer-made signers as the webcam', file: 'shell-harness/run.mjs', args: ['clips', '--times=1'] }] : []),
  ...(args.includes('--with-keys') ? [real('Whole app with the real keyboard helper, in windows this run opens')] : []),
];
const results = [];
for (const r of RUNS) {
  console.log(`\n===== ${r.name}`); const from = Date.now(), { status } = spawnSync(process.execPath, [join(desktop, r.file), ...(r.args ?? [])], { cwd: root, stdio: 'inherit' });
  results.push({ ...r, ok: status === 0, sec: Math.round((Date.now() - from) / 1000) });
}
console.log('\n===== Results'); for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  (${r.sec} s)`);
if (!onlyKeys && !args.includes('--with-keys')) console.log('SKIPPED  the real keyboard helper: run with --with-keys when nobody uses the PC');
process.exit(results.every(r => r.ok) ? 0 : 1);
