// The key test. A person runs it: npm.cmd run proof      Some steps only: npm.cmd run proof -- "--only=1,2,6"
// It saves pass or fail for each step in status/keys-proof.json. It types only invented text.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { resolve } from 'node:path';

const HELPER = resolve('native/bin/keys.exe'), RESULT = resolve('status/keys-proof.json');
const LINE = 'Call me at 5. “Café” 👋 it’s OK. ', TEXT = LINE.repeat(20);
const picked = process.argv.slice(2).join(' ').match(/\d+/g)?.map(Number); // PowerShell may split 1,2,6 into three arguments
const sleep = ms => new Promise(r => setTimeout(r, ms));
if (!existsSync(HELPER)) { console.error('native/bin/keys.exe is missing. Run: npm run build:helper'); process.exit(1); }

const windows = process.platform === 'win32';
const child = windows ? spawn(HELPER, ['win', String(process.pid)], { windowsHide: true }) : spawn('wine', [HELPER, 'win', '0']);
const lines = []; let buffer = '', wake = () => {};
child.stdout.setEncoding('utf8');
child.stdout.on('data', d => { buffer += d; for (let i; (i = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(i + 1)) { const l = buffer.slice(0, i).trim(); if (l) { lines.push(l); console.log(`   helper: ${l}`); wake(); } } });
child.on('error', e => { console.error(`The helper could not start: ${e.message}`); process.exit(1); });
let leaving = false;
child.on('exit', code => { if (!leaving) { console.error(`The helper stopped by itself (code ${code}). Copy this message to the chat.`); process.exit(1); } });
const send = s => child.stdin.write(`${s}\n`);
const forget = () => { lines.length = 0; };
/** First unread line that starts with the word, or null when time runs out. */
async function until(word, ms = 60_000) {
  const end = Date.now() + ms;
  for (;;) {
    const i = lines.findIndex(l => l.split(' ')[0] === word); if (i >= 0) return lines.splice(0, i + 1).at(-1);
    const left = end - Date.now(); if (left <= 0) return null;
    await Promise.race([new Promise(r => { wake = r; }), sleep(left)]);
  }
}
/** The helper ignores a new press for 1.5 s after a recording ends. */
const rest = async () => { send('idle'); await sleep(1700); forget(); };

const io = createInterface({ input: process.stdin, output: process.stdout });
const leave = code => { leaving = true; child.stdin.end(); io.close(); setTimeout(() => { child.kill(); process.exit(code); }, 500); };
io.on('SIGINT', () => { console.log('\nStopped.'); leave(1); });
const yes = async q => { for (;;) { const a = (await io.question(`   ${q} (y or n) `)).trim().toLowerCase(); if (a === 'y' || a === 'n') return a === 'y'; } };
function clipboard() {
  if (!windows) return null;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', '[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string](Get-Clipboard -Raw)))'], { encoding: 'utf8', windowsHide: true });
  return Buffer.from((r.stdout ?? '').trim(), 'base64').toString('utf8');
}

async function insertInto(where) {
  console.log(`   Click in an EMPTY ${where}. Then double-press Windows and wait. Do not click anything else.`);
  const start = await until('start'); if (!start) return 'no start';
  const id = start.split(' ')[1]; send('hold'); await sleep(300);
  for (let i = 0; i < 20; i++) {
    send(`insert ${id} ${Buffer.from(LINE).toString('base64')}`);
    const r = await until('inserted', 10_000);
    if (r !== `inserted ${id} ok`) { await rest(); return r ?? 'no answer from the helper'; }
  }
  await rest();
  console.log('   The text is in. In that box press Ctrl+A, then Ctrl+C.');
  await io.question('   Then come back here and press Enter. ');
  const got = clipboard(); if (got === null) return 'clipboard check runs only on Windows';
  if (got.trim() === TEXT.trim()) return true;
  let at = 0; while (at < got.length && got[at] === TEXT[at]) at++;
  return `text differs at character ${at}: got ${got.length} characters, expected ${TEXT.length}`;
}

const steps = [
  [1, 'Double Windows', async () => {
    console.log('   Click in Notepad. Then press the Windows key twice, fast.');
    const ok = await until('start') !== null; await rest();
    return ok ? await yes('Did the Start menu stay closed?') || 'Start opened' : 'no start';
  }],
  [2, 'One tap', async () => {
    console.log('   Press the Windows key once.');
    await sleep(5000);
    return lines.some(l => l.startsWith('start')) ? 'start came from one tap' : await yes('Did the Start menu open?') || 'Start did not open';
  }],
  [3, 'Windows + D', async () => {
    console.log('   Press Windows + D. Then press it again. You have 8 seconds.');
    await sleep(8000);
    return lines.some(l => l.startsWith('start')) ? 'start came from Windows + D' : await yes('Did the desktop show, then your windows come back?') || 'Windows + D failed';
  }],
  [4, 'After the lock screen', async () => {
    console.log('   Press Windows + L. Unlock. Click in Notepad. Double-press Windows. You have 2 minutes.');
    const ok = await until('start', 120_000) !== null; await rest(); return ok || 'no start after unlock';
  }],
  [5, 'Windows, then typing', async () => {
    console.log('   Press Windows once and at once type: notepad');
    await sleep(8000);
    return await yes('Did the search show the whole word, "notepad"? Press Esc to close it.') || 'letters were lost';
  }],
  [6, 'Stop', async () => {
    console.log('   Click in Notepad. Double-press Windows. Count "one, two". Then press Windows twice.');
    if (!await until('start')) return 'no start';
    if (!await until('stop', 20_000)) { await rest(); return 'no stop'; }
    await sleep(2000);
    const extra = lines.filter(l => l === 'stop' || l.startsWith('start')).length; await rest();
    return extra ? 'more than one stop' : await yes('Did the Start menu stay closed?') || 'Start opened';
  }],
  [7, 'Typing in Notepad', () => insertInto('Notepad page')],
  [8, 'Typing in Chrome', () => insertInto('text box in Chrome, such as the search box on a new tab')],
  [9, 'Double Space', async () => {
    send('mode space'); await sleep(300); forget();
    console.log('   Click in Notepad. Wait a second. Then press Space twice, fast.');
    const ok = await until('start') !== null; await rest(); send('mode win'); return ok || 'no start';
  }],
];

mkdirSync(resolve('status'), { recursive: true });
const saved = existsSync(RESULT) ? JSON.parse(readFileSync(RESULT, 'utf8')) : {};
console.log('Open Notepad and Chrome first.');
if (await until('ready', 15_000) === null) { console.error('The helper did not say ready.'); leave(1); }
else {
  for (const [n, name, run] of steps) {
    if (picked && !picked.includes(n)) continue;
    console.log(`\nStep ${n}. ${name}`); forget();
    const r = await run();
    saved[n] = { name, pass: r === true, ...(r === true ? {} : { note: r }) };
    writeFileSync(RESULT, `${JSON.stringify(saved, null, 2)}\n`); // after every step, so stopping early keeps the results
    console.log(r === true ? '   PASS' : `   FAIL: ${r}`);
  }
  console.log('\nfinished. Go back to the chat and say: finished');
  leave(0);
}
