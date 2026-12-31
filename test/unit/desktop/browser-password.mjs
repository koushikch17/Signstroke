// Real keys.exe on web pages: text goes into text boxes, never into a password box. Chrome and Edge, each with a new empty profile and a page from this computer.
//   node test/unit/desktop/browser-password.mjs [keys.exe] [--only=chrome|edge] [--starts=5] [--rounds=3] [--wait=0] [--first=password|text] [--via=insert|return]
// starts: fresh browser starts, each with a first try on the first box. wait: ms between the first question and the text (0 is harder than real use).
// via: insert is begin + insert. return is retarget + return, as "Insert here" does it: the browser was never asked before.
// It TAKES THE KEYBOARD FOCUS: ask the person at the laptop first. It types only into the browser windows it opened. guard.exe (real-run/guard.cs) looks right before every
// insert, and keys.exe is ended at once when a strange window comes to the front, a person touches keyboard or mouse, or the screen locks. Exit 0: all right, 1: failed, 3: stopped or locked.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), root = resolve(here, '../../..'), args = process.argv.slice(2);
const opt = (name, other) => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? other;
const keysExe = resolve(args.find(a => !a.startsWith('--')) ?? join(root, 'native/bin/keys.exe')), guardExe = join(root, 'native/bin/guard.exe');
const starts = Number(opt('starts', 5)), rounds = Number(opt('rounds', 3)), wait = Number(opt('wait', 0)), only = opt('only', ''), firstBox = opt('first', 'password'), via = opt('via', 'insert');
const browsers = [['chrome', 'C:/Program Files/Google/Chrome/Application/chrome.exe'], ['edge', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe']].filter(b => (!only || b[0] === only) && existsSync(b[1]));
if (process.platform !== 'win32' || !existsSync(keysExe) || !browsers.length) { console.error('Needs Windows, keys.exe and Chrome or Edge.'); process.exit(1); }
if (!existsSync(guardExe) && spawnSync(process.execPath, [join(root, 'tools/build-helper.mjs'), join(here, 'real-run/guard.cs'), guardExe], { stdio: 'inherit' }).status !== 0) process.exit(1);

const sleep = ms => new Promise(r => setTimeout(r, ms)), title = `signstroke-password-test-${process.pid}`;
const TEXT = 'See you at lunch. “Café” 👋 it’s OK. ', LONG = 'The quick brown fox jumps over the lazy dog, 12345! '.repeat(6);
let want = { n: 0, box: 'text', show: false }, page = {}, stopped = '', failed = 0;
const html = `<!doctype html><meta charset=utf-8><title>${title}</title><textarea id=text rows=5 cols=60></textarea><p><input id=password type=password><p><input id=again><p><input id=shown type=password><p><div id=rich contenteditable style="border:1px solid;min-height:2em"></div>
<script>let n=-1;const ids=['text','password','again','shown','rich'],el=i=>document.getElementById(i),val=i=>i==='rich'?el(i).textContent.replaceAll('\\u00a0',' '):el(i).value;
setInterval(async()=>{try{const w=await(await fetch('/s',{method:'POST',body:JSON.stringify({n,focus:document.hasFocus()?document.activeElement.id:'',values:Object.fromEntries(ids.map(i=>[i,val(i)]))})})).json();
if(w.n!==n){for(const i of ids)i==='rich'?el(i).textContent='':el(i).value='';el('shown').type=w.show?'text':'password';el(w.box).focus();n=w.n}}catch{}},50)</script>`;
const server = createServer((q, r) => { let d = ''; q.setEncoding('utf8').on('data', x => { d += x; }).on('end', () => { if (q.url === '/s') { page = JSON.parse(d); r.end(JSON.stringify(want)); } else { r.setHeader('content-type', 'text/html'); r.end(html); } }); });
await new Promise(ok => server.listen(0, '127.0.0.1', ok));

function talk(exe, argv, heard) {
  const child = spawn(exe, argv, { windowsHide: true }), lines = []; let rest = '';
  child.on('error', () => {}); child.stdin.on('error', () => {});
  child.stdout.setEncoding('utf8').on('data', d => { rest += d; const l = rest.split('\n'); rest = l.pop(); for (const x of l) { if (!heard?.(x.trim())) lines.push(x.trim()); } });
  return { child, send: s => { child.stdin.write(`${s}\n`); }, async next(re, ms = 8000) { for (const end = Date.now() + ms; Date.now() < end; await sleep(5)) { const i = lines.findIndex(l => re.test(l)); if (i >= 0) return lines.splice(i, 1)[0]; } return ''; } };
}
const reads = [];
const keys = talk(keysExe, ['win', String(process.pid)], l => { if (/^(read|eye|clear) /.test(l)) { reads.push(l); if (opt('show', '')) console.log(`     ${l}`); return true; } return false; }); // only a build made for measuring says these
const guard = talk(guardExe, [], l => { if (!l.startsWith('!')) return false; stop(l); return true; });
function stop(why) { if (!stopped) { stopped = why; keys.child.kill(); console.log(`STOPPED: ${why}. Nothing more is typed.`); } }
const ask = async s => { guard.send(s); return (await guard.next(new RegExp(`^${s.split(' ')[0]} `))).slice(s.split(' ')[0].length + 1); };
const need = async s => { const a = await ask(s); if (a !== 'yes') { stop(`${s}: ${a || 'no answer'}`); throw new Error('stopped'); } };
const say = (ok, name, info) => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${info}`); };

const times = {}, tally = {};
async function attempt(name, hwnd, box, text, { show = false, refuse = false, first = false } = {}) {
  if (stopped) throw new Error('stopped');
  want = { n: want.n + 1, box, show };
  for (let i = 0; i < 200 && !(page.n === want.n && page.focus === box && page.values[box] === ''); i++) await sleep(25);
  if (page.n !== want.n || page.focus !== box) { say(false, name, 'our box never got the focus, nothing was typed'); return; }
  await need(`safe ${hwnd}`);
  if (via === 'return') { keys.send('listen'); const own = (await keys.next(/^listening /)).split(' ')[1]; keys.send('hold'); keys.send(`retarget ${own}`); } else keys.send('begin'); // listen: an id without a target, so nobody was asked yet
  const [, id, target] = (await keys.next(via === 'return' ? /^target / : /^start /)).split(' ');
  if (target !== hwnd) { keys.send('idle'); say(false, name, 'the target is not our window, nothing was typed'); return; }
  keys.send('hold'); if (wait) await sleep(wait);
  await need(`safe ${hwnd}`); if (page.focus !== box) { keys.send('idle'); say(false, name, 'the box lost the focus, nothing was typed'); return; }
  const from = performance.now(); keys.send(`${via} ${id} ${Buffer.from(text).toString('base64')}`);
  const answer = (await keys.next(/^inserted /, 20_000)).split(' ')[2] ?? 'none', ms = performance.now() - from;
  await sleep(refuse ? 1000 : 400); const slow = performance.now(); // a browser that just started can show the text late: wait up to 3 s more, and say so
  while (!refuse && page.values[box] !== text && performance.now() - slow < 3000) await sleep(20);
  const late = performance.now() - slow, focus = page.focus; keys.send('idle');
  const got = page.values[box], elsewhere = Object.entries(page.values).some(([k, v]) => k !== box && v !== '');
  const ok = !elsewhere && (refuse ? answer === 'password' && got === '' : answer === 'ok' && got === text), kind = name.replace(/ \d+$/, '');
  (times[kind] ??= []).push(ms); tally[kind] ??= [0, 0]; tally[kind][1]++; if (ok) tally[kind][0]++;
  say(ok, name, `${answer}, ${got.length} of ${text.length} characters${elsewhere ? ', AND TEXT IN ANOTHER BOX' : ''}, ${ms.toFixed(0)} ms${first ? ', first try after the start' : ''}${late > 30 ? `, page looked at ${(late + 400).toFixed(0)} ms after the answer, focus then: ${focus || 'not in a box'}` : ''}`);
}

let browser = null, profile = '';
async function close() {
  if (!browser) return; await ask('disarm');
  spawnSync('taskkill', ['/PID', String(browser.pid), '/T', '/F'], { windowsHide: true }); browser = null; await sleep(500);
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 20, retryDelay: 300 }); } catch { console.log(`left behind: ${profile}`); }
}
async function open(exe) {
  page = {}; want = { n: want.n + 1, box: firstBox, show: false }; profile = mkdtempSync(join(tmpdir(), 'signstroke-browser-'));
  browser = spawn(exe, [`--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-background-networking', '--new-window', `http://127.0.0.1:${server.address().port}/`], { stdio: 'ignore' });
  browser.on('error', () => {}); await need(`own ${browser.pid}`);
  let hwnd = '0'; for (let i = 0; i < 150 && hwnd === '0'; i++) { await sleep(100); hwnd = await ask(`window ${browser.pid}`); }
  if (hwnd === '0') throw new Error('the browser opened no window');
  await need(`raise ${hwnd}`); await need('arm'); return hwnd;
}

const limit = setTimeout(() => { stop('over 280 s'); }, 280_000);
try {
  if (!await guard.next(/^ready/) || !await keys.next(/^ready/)) throw new Error('a helper is not ready');
  if (!(await ask('state')).startsWith('open')) { stop('the screen is locked'); throw new Error('stopped'); }
  await need('handsoff');
  for (const [name, exe] of browsers) {
    let hwnd = '';
    for (let i = 1; i <= starts; i++) { await close(); hwnd = await open(exe); await attempt(`${name}, ${via}, ${firstBox} after a fresh start ${i}`, hwnd, firstBox, TEXT, { refuse: firstBox === 'password', first: true }); }
    for (let i = 1; i <= rounds; i++) {
      if (!hwnd) hwnd = await open(exe);
      await attempt(`${name}, text box ${i}`, hwnd, 'text', LONG);
      await attempt(`${name}, password box ${i}`, hwnd, 'password', TEXT, { refuse: true });
      await attempt(`${name}, text box again ${i}`, hwnd, 'again', TEXT);
      await attempt(`${name}, show password: hidden ${i}`, hwnd, 'shown', TEXT, { refuse: true });
      await attempt(`${name}, show password: shown ${i}`, hwnd, 'shown', TEXT, { show: true });
      await attempt(`${name}, show password: hidden again ${i}`, hwnd, 'shown', TEXT, { refuse: true });
      await attempt(`${name}, editable part of a page ${i}`, hwnd, 'rich', TEXT);
    }
    await close();
  }
} catch (e) { if (!stopped) say(false, 'the test ran to its end', e.message); }
clearTimeout(limit); await close();
const mid = a => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
console.log('\nright/tries  insert median/worst ms'); for (const [k, [a, b]] of Object.entries(tally)) console.log(`${a}/${b}  ${mid(times[k]).toFixed(0)}/${Math.max(...times[k]).toFixed(0)}  ${k}`);
const r = reads.filter(l => l.startsWith('read ')).map(l => Number(l.split(' ')[1])); if (r.length) console.log(`password read: median ${mid(r)} ms, worst ${Math.max(...r)} ms, ${r.length} reads`);
const clear = reads.filter(l => l.startsWith('clear ')).map(l => Number(l.split(' ')[1])); if (clear.length) console.log(`first clear answer after the first question: median ${mid(clear)} ms, worst ${Math.max(...clear)} ms, all ${clear.join(' ')}`);
guard.send('release'); await sleep(100); for (const c of [keys, guard]) c.child.stdin.end(); await sleep(300); for (const c of [keys, guard]) c.child.kill();
server.closeAllConnections(); server.close();
console.log(stopped ? 'STOPPED' : failed ? `${failed} FAILED` : 'none failed'); process.exit(stopped ? 3 : failed ? 1 : 0);
