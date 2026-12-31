// Measures typing into Windows 11 Notepad. It TAKES THE FOCUS for up to a minute: ask the person at the laptop first.
//   node test/unit/desktop/notepad-measure.mjs [runs=3]     each run: 20 inserts of LINE. Then one run with all 660 characters in one insert.
//   node test/unit/desktop/notepad-measure.mjs --probe      one short insert, to learn what the text control supports
// Not a *.test.ts file, so npm test never runs it. Exit 0 only when every run is exact. Build keys.exe first: npm run build:helper
// It opens one new file in the temp folder and only ever adds text to that page. It clears, saves and closes nothing.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = resolve(HERE, '../../..');
const HELPER = join(ROOT, 'native/bin/keys.exe'), READER = join(ROOT, 'native/bin/reader.exe');
const LINE = 'Call me at 5. “Café” 👋 it’s OK. ', TIMES = 20, LIMIT_MS = 60_000;
const args = process.argv.slice(2), probe = args.includes('--probe');
const count = args.find(a => a !== '--probe') ?? '3', runs = Number(count);
const b64 = s => Buffer.from(s).toString('base64'), sleep = ms => new Promise(r => setTimeout(r, ms));

if (process.platform !== 'win32') { console.error('This runs only on Windows.'); process.exit(1); }
if (!Number.isInteger(runs) || runs < 1 || runs > 10) { console.error(`runs must be 1 to 10, not "${count}"`); process.exit(1); }
if (!existsSync(HELPER)) { console.error('native/bin/keys.exe is missing. Run: npm.cmd run build:helper'); process.exit(1); }
if (spawnSync(process.execPath, [join(ROOT, 'tools/build-helper.mjs'), join(HERE, 'notepad-reader.cs'), READER], { stdio: 'inherit' }).status !== 0) process.exit(1);

/** A child that answers in lines. next() gives the first unread line that starts with the word. */
function talk(name, exe, argv, show) {
  const child = spawn(exe, argv, { windowsHide: true }), lines = [];
  let buffer = '', wake = () => {}, dead = false;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', d => { buffer += d; for (let i; (i = buffer.indexOf('\n')) >= 0; buffer = buffer.slice(i + 1)) { const l = buffer.slice(0, i).trim(); if (l) { lines.push(l); if (show) console.log(`   ${name}: ${l}`); wake(); } } });
  const gone = () => { dead = true; wake(); };
  child.on('error', gone); child.on('exit', gone); child.stdin.on('error', () => {});
  return {
    child,
    send: s => { child.stdin.write(`${s}\n`); },
    async next(word, ms) {
      const end = Date.now() + ms;
      for (;;) {
        const i = lines.findIndex(l => !word || l.split(' ')[0] === word); if (i >= 0) return lines.splice(0, i + 1).at(-1);
        if (dead) throw new Error(`${name} stopped`);
        const left = end - Date.now(); if (left <= 0) throw new Error(`${name} did not answer "${word}" in ${ms} ms`);
        await Promise.race([new Promise(r => { wake = r; }), sleep(left)]);
      }
    },
  };
}

const stem = `signstroke-measure-${process.pid}-${Date.now().toString(36)}`, file = join(tmpdir(), `${stem}.txt`);
const keys = talk('helper', HELPER, ['win', String(process.pid)], true), reader = talk('reader', READER, [], false);
let opened = false, ending = false;
async function end(code) {
  if (ending) return; ending = true;
  for (const c of [keys, reader]) c.child.stdin.end();
  await sleep(500);
  for (const c of [keys, reader]) c.child.kill();
  if (opened) console.log(`\nThe Notepad page "${stem}" is left open, because its window may hold other tabs. Close that tab yourself and choose Don't save. File: ${file}`);
  process.exit(code);
}
const limit = setTimeout(() => { console.error(`\nABORTED: over ${LIMIT_MS / 1000} s`); void end(1); }, LIMIT_MS);
process.on('SIGINT', () => { console.error('\nStopped.'); void end(1); });

const ask = async (s, ms = 6000) => { reader.send(s); return reader.next('', ms); };
async function look() {
  const [word, front, focus, cls, style, title] = (await ask('look')).split(' ');
  if (word !== 'look') throw new Error('the reader could not look');
  return { front, focus, cls, style, title: title === '-' ? '' : Buffer.from(title, 'base64').toString('utf8') };
}
/** The text of our page, line ends as \n, or null when WM_GETTEXT fails. */
async function read(focus) {
  const r = await ask(`read ${focus}`); if (!r.startsWith('text ')) { console.log(`   reader: ${r}`); return null; }
  return r === 'text -' ? '' : Buffer.from(r.slice(5), 'base64').toString('utf8').replace(/\r\n?/g, '\n');
}
/** Reads until two reads agree, because key packets can arrive after "ok". */
async function settled(focus) {
  let last = await read(focus);
  for (let i = 0; i < 10; i++) { await sleep(300); const now = await read(focus); if (now === last) break; last = now; }
  return last;
}

/** Before EVERY insert. Without it the helper can fall back to the last window, for example VS Code. */
async function guard(page) {
  const now = await look(), bad =
    page.exe.toLowerCase() !== 'notepad' ? `the helper's target is ${page.exe}, not notepad`
    : page.target !== page.hwnd ? 'the helper has another window as its target'
    : page.rights !== 'normal' ? 'Notepad runs as administrator'
    : now.front !== page.hwnd ? 'our Notepad window is not in front'
    : !now.title.includes(stem) ? 'another Notepad tab is open'
    : now.focus !== page.focus ? 'the cursor left our page' : '';
  if (bad) throw new Error(`GUARD: ${bad}. Nothing more is inserted.`);
}
async function insert(page, text) {
  await guard(page);
  keys.send(`insert ${page.id} ${b64(text)}`);
  return (await keys.next('inserted', 5000 + 40 * text.length)).split(' ').slice(2).join(' ');
}
async function measure(page, name, parts) {
  const before = await read(page.focus); if (before === null) throw new Error('WM_GETTEXT failed before the run');
  const from = Date.now(), want = parts.join(''); let answer = 'ok';
  for (const p of parts) { answer = await insert(page, p); if (answer !== 'ok') break; }
  const ms = Date.now() - from, after = await settled(page.focus);
  const kept = after !== null && after.startsWith(before), got = kept ? after.slice(before.length) : '';
  let at = 0; while (at < want.length && got[at] === want[at]) at++;
  const exact = kept && got === want && answer === 'ok';
  console.log(`${name}: exact ${exact ? 'YES' : 'NO'} | first wrong index ${got === want ? '-' : at} | length ${got.length} of ${want.length} | ${ms} ms | helper ${answer}${kept ? '' : ' | the page before our text changed or could not be read'}`);
  if (kept && got !== want) console.log(`   expected ${JSON.stringify(want.slice(at, at + 24))}\n   got      ${JSON.stringify(got.slice(at, at + 24))}`);
  return { exact, read: after !== null, landed: kept && got === want, answer };
}

try {
  await keys.next('ready', 10_000);
  writeFileSync(file, '', { flag: 'wx' });
  opened = true; const note = spawn('notepad.exe', [file], { detached: true, stdio: 'ignore' }); note.on('error', e => { console.error(e.message); void end(1); }); note.unref();
  let hwnd = null;
  for (let i = 0; i < 50 && !hwnd; i++) { await sleep(200); const r = await ask(`find ${b64(stem)}`); if (r.startsWith('hwnd ')) hwnd = r.slice(5); }
  if (!hwnd) throw new Error('our Notepad page did not open in 10 s');
  await sleep(500);
  keys.send(`front ${hwnd} force`);
  if (await keys.next('front', 3000) !== 'front ok') throw new Error('Notepad could not be brought to the front. Nothing was inserted.');
  let seen = await look();
  for (let i = 0; i < 20 && !(seen.front === hwnd && seen.title.includes(stem) && /edit/i.test(seen.cls)); i++) { await sleep(150); seen = await look(); }
  console.log(`focus class ${seen.cls}, style ${seen.style}`);
  if (seen.front !== hwnd || !seen.title.includes(stem)) throw new Error('GUARD: our page is not in front. Nothing was inserted.');
  if (!/edit/i.test(seen.cls)) throw new Error('GUARD: the cursor is not in a text page. Nothing was inserted.');
  keys.send('begin');
  const [, id, target, exe, rights] = (await keys.next('start', 5000)).split(' ');
  keys.send('hold'); await sleep(300);
  const page = { hwnd, focus: seen.focus, id, target, exe, rights };

  let good;
  if (probe) {
    const r = await measure(page, 'probe', [LINE]);
    console.log(`EM_REPLACESEL worked: ${r.landed ? 'yes' : r.answer === 'blocked' ? 'not sent' : 'no, or not confirmed'}`);
    console.log(`WM_GETTEXT by the reader: ${r.read ? 'works' : 'failed'}. By the helper: ${r.answer === 'ok' ? 'works' : r.answer === 'blocked' ? 'failed before the insert, or the page is read-only' : 'did not confirm the text'}`);
    good = r.exact;
  } else {
    const all = [];
    for (let i = 1; i <= runs; i++) all.push((await measure(page, `run ${i}, ${TIMES} inserts`, Array(TIMES).fill(LINE))).exact);
    all.push((await measure(page, 'one insert of everything', [LINE.repeat(TIMES)])).exact);
    good = all.every(Boolean); console.log(`${all.filter(Boolean).length} of ${all.length} runs exact`);
  }
  keys.send('idle'); clearTimeout(limit); await end(good ? 0 : 1);
} catch (e) {
  if (!ending) console.error(`\nABORTED: ${e.message}`);
  await end(1);
}
