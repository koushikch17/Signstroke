// The final zip, used as a judge would: opened with the download mark, first page, recording, typing in TextEdit, Safari and Chrome, review, a missing permission, second start, quit.
// node test/mac/zip.mjs <the zip> <the compiled desk.swift>
// ONLY for GitHub's Macs, which are thrown away afterwards: it takes the keyboard, answers macOS's questions and changes /etc/hosts.
// Our real server and Sign-Speak are never reached: its name is sent to this machine twice, in /etc/hosts and by a switch of Chromium, and the test stops when that did not work.
// NOT tested here: a finger on fn, a real camera, "Open Anyway" and switching the permissions on (both need a person's password), real translation.
import { execFileSync, spawn } from 'node:child_process';
import { lookup } from 'node:dns/promises';
import { existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:https';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { startFake } from '../../tools/fake-server.mjs';

if (process.env.GITHUB_ACTIONS !== 'true' || process.platform !== 'darwin') { console.error('Only for the Macs of GitHub Actions.'); process.exit(1); }
const zip = resolve(process.argv[2]), desk = resolve(process.argv[3]), HOST = 'signstroke-theta.vercel.app', temp = mkdtempSync(join(tmpdir(), 'signstroke-zip-'));
const home = join(homedir(), 'Desktop'), app = join(home, 'Signstroke.app'), binary = join(app, 'Contents/MacOS/Signstroke');
const run = (file, ...args) => execFileSync(file, args, { encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'] });
const quiet = (file, ...args) => { try { return run(file, ...args); } catch (e) { return `${e.stdout ?? ''}${e.stderr ?? ''}`; } };
const see = (...args) => { try { return JSON.parse(run(desk, ...args)); } catch { return null; } };
let bad = 0;
const shots = resolve('release/shots'); mkdirSync(shots, { recursive: true });
/** After a fault: everything that can explain it. The pictures are of GitHub's empty screen and of made-up sentences. */
const check = (name, ok, info) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info === undefined ? '' : `  ${JSON.stringify(info)}`}`); if (ok) return ok;
  bad++; quiet('screencapture', '-x', join(shots, `${bad}.png`)); console.log(`       picture ${bad}.png, in front ${JSON.stringify(see('front'))}, field ${JSON.stringify(see('text'))}, questions ${JSON.stringify(see('dialogs'))}`); return ok;
};
const tell = (name, info) => { console.log(`     ${name}  ${JSON.stringify(info)}`); };
async function until(what, test, ms = 15_000) { const end = Date.now() + ms; let last; do { last = await test(); if (last) return last; await sleep(150); } while (Date.now() < end); tell(`waited in vain for: ${what}`, last ?? null); return last; }
const processes = () => quiet('pgrep', '-f', `${app}/Contents/`).trim().split('\n').filter(Boolean).map(Number);
const main = () => quiet('pgrep', '-f', `^${binary}`).trim().split('\n').filter(Boolean).map(Number);
const { WORDS } = await (async () => { process.env.SIGNSTROKE_MAC = 'yes'; return import('../../contracts/words.ts'); })(), N = WORDS.notice, VERSION = JSON.parse(readFileSync('package.json', 'utf8')).version;
const quit = () => see('quit', 'app.signstroke.desktop');
const words = name => JSON.parse(readFileSync(`contracts/fixtures/${name}.json`, 'utf8')).text;
const count = (text, part) => text.split(part).length - 1;

// ----- the stand-in server, behind the real name -----
run('sudo', '-n', 'sh', '-c', `echo "127.0.0.1 ${HOST}" >> /etc/hosts && echo "::1 ${HOST}" >> /etc/hosts && dscacheutil -flushcache`);
const where = await lookup(HOST, { all: true });
if (!where.length || !where.every(a => ['127.0.0.1', '::1'].includes(a.address))) { console.error('The real server could be reached. Nothing was started.'); process.exit(1); }
run('openssl', 'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', `/CN=${HOST}`, '-keyout', join(temp, 'key.pem'), '-out', join(temp, 'cert.pem'));
const fake = await startFake({ port: 0, workMs: 800 }), fakePort = Number(new URL(fake.url).port);
const front = createServer({ key: readFileSync(join(temp, 'key.pem')), cert: readFileSync(join(temp, 'cert.pem')) }, (q, r) => {
  const onward = request({ host: '127.0.0.1', port: fakePort, path: q.url, method: q.method, headers: q.headers }, a => { r.writeHead(a.statusCode, a.headers); a.pipe(r); });
  onward.on('error', () => r.destroy()); q.pipe(onward);
});
await new Promise(done => front.listen(0, '127.0.0.1', done));
const scenario = name => fetch(`${fake.url}/__fake/${name}`), arrived = async () => (await (await fetch(`${fake.url}/__fake/log`)).json()).filter(l => l.route === 'POST /api/translate');
const switches = port => [`--remote-debugging-port=${port}`, `--host-resolver-rules=MAP ${HOST}:443 127.0.0.1:${front.address().port}`, '--ignore-certificate-errors',
  '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${resolve('test/mac/hand.mjpeg')}`];

// ----- our pages -----
let browser = null;
async function attach(port) { browser = await until('the pages of the app', () => chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 5_000 }).catch(() => null), 30_000); return Boolean(browser); }
const page = name => browser?.contexts().flatMap(c => c.pages()).find(p => p.url().includes(`/${name}/`)) ?? null;
const shows = async name => { const p = page(name); return p ? p.evaluate(() => document.visibilityState === 'visible' && (document.getElementById('root')?.shadowRoot ?? document.body).textContent).catch(() => '') : ''; };
/** The page is there a moment before its words are. */
const says = async (name, words) => { const t = await shows(name); return t && t.includes(words) ? t : ''; };
const bar = async () => await page('pill')?.evaluate(() => [...document.querySelectorAll('.pill:not([hidden]) :is(p.text, button)')].filter(e => !e.closest('[hidden]')).map(e => e.textContent).join(' | ')).catch(() => '') ?? '';
/** When the bar shows nothing: can the test still reach its page, and what does the app say about itself. */
async function whyNoBar() {
  const p = page('pill'), pages = browser?.contexts().flatMap(c => c.pages()).map(q => q.url().split('/')[3]) ?? [];
  const answer = p ? await Promise.race([p.evaluate(() => document.visibilityState), sleep(2_000, 'no answer in 2 s')]).catch(e => String(e.message).slice(0, 120)) : 'no page';
  tell('the page of the bar', { pages, answer, windows: main().flatMap(pid => see('windows', String(pid)) ?? []).map(w => `${w.Width}x${w.Height}`) });
  for (const f of ['first.txt', 'second.txt']) if (existsSync(join(temp, f))) tell(f, readFileSync(join(temp, f), 'utf8').split('\n').filter(l => /^(helper:|app |.*(failed|error|ended|crash))/i.test(l) && !/XPC/.test(l)).slice(-12));
}
const barSays = (what, ms) => until(`the bar: ${what}`, async () => { const b = await bar(); return b.includes(what) ? b : ''; }, ms);
/** What a person sees: the part of the screen where our big window is. A window that was never painted is white, ours are dark. */
function whitePart() {
  const b = main().flatMap(pid => see('windows', String(pid)) ?? []).find(w => w.Width >= 500 && w.Height >= 300); if (!b) return null;
  const png = join(temp, 'window.png'), bmp = join(temp, 'window.bmp');
  quiet('screencapture', '-x', `-R${b.X},${b.Y},${b.Width},${b.Height}`, png); quiet('sips', '-s', 'format', 'bmp', png, '--out', bmp);
  const d = readFileSync(bmp), at = d.readUInt32LE(10), step = d.readUInt16LE(28) / 8; let all = 0, white = 0;
  for (let i = at; i + 2 < d.length; i += step * 7) { all++; if (d[i] > 240 && d[i + 1] > 240 && d[i + 2] > 240) white++; }
  return white / all;
}
async function painted(name) { let part = null; const ok = await until(`${name}: painted`, () => { part = whitePart(); return part !== null && part < 0.5; }, 8_000); check(`${name}: the window is painted, not white`, ok === true, { white: part }); }
/** Presses "Allow" when macOS asks for the camera, and writes down each question once. */
const asked = new Set();
async function answerMac() {
  for (const d of see('dialogs') ?? []) {
    const key = JSON.stringify(d); if (!asked.has(key)) { asked.add(key); tell('macOS asks', d); }
    if (d.says.join(' ').toLowerCase().includes('camera')) for (const b of ['Allow', 'OK']) if (d.buttons.includes(b)) { tell(`pressed ${b}`, see('press', b)); break; }
  }
}
/** Starts, waits for "Sign now", signs for 2.5 s and stops, all with Control+Option+S. */
const heard = () => { const f = join(temp, 'second.txt'); return existsSync(f) ? count(readFileSync(f, 'utf8'), 'second shortcut: pressed') : 0; };
async function sign() {
  const before = heard(); see('shortcut');
  // Sometimes macOS does not pass the press of a program on to the app. The app's own log says so. Only then: press again, as a person would, and say it. A press that was heard gets no second chance.
  await until('the press to arrive', () => heard() > before, 4_000);
  if (heard() === before) { console.log('NOTE the press never reached the app, so it is pressed again'); see('shortcut'); await until('the second press to arrive', () => heard() > before, 4_000); }
  const live = await until('Sign now', async () => { await answerMac(); return (await bar()).includes('Sign now'); }, 25_000);
  if (!live) { tell('the bar says', await bar()); await whyNoBar(); return false; }
  await sleep(2_500); see('shortcut'); return true;
}
async function inFront(id, ms = 20_000) { return until(`${id} in front`, () => see('front') === id, ms); }
async function gone(ms = 5_000) { return until('every process ended', () => processes().length === 0, ms); }
async function textEdit(name) { const file = join(temp, name); writeFileSync(file, ''); run('open', '-a', 'TextEdit', file); await inFront('com.apple.TextEdit'); await until('a text field', () => see('text')?.role === 'AXTextArea'); await sleep(500); }

try {
  // ----- 1. As it comes from a download -----
  run('ditto', '-x', '-k', zip, home);
  check('the zip holds the app, and its signature is whole', existsSync(binary) && !/invalid|not signed|modified/i.test(quiet('codesign', '--verify', '--deep', '--strict', '--verbose=2', app)));
  const inPlist = name => quiet('/usr/libexec/PlistBuddy', '-c', `Print ${name}`, join(app, 'Contents/Info.plist')).trim();
  check('the version is right', inPlist('CFBundleShortVersionString') === VERSION, inPlist('CFBundleShortVersionString'));
  const icns = join(app, 'Contents/Resources', inPlist('CFBundleIconFile').replace(/(\.icns)?$/, '.icns')); quiet('sips', '-s', 'format', 'png', '-z', '256', '256', icns, '--out', join(shots, 'icon.png'));
  check('the icon is ours, not that of Electron', existsSync(icns) && !readFileSync(icns).equals(readFileSync('node_modules/electron/dist/Electron.app/Contents/Resources/electron.icns')), readdirSync(join(app, 'Contents/Resources')).filter(f => f.endsWith('.icns')));
  run('xattr', '-r', '-w', 'com.apple.quarantine', `0083;${Math.floor(Date.now() / 1000).toString(16)};Safari;`, app);
  const guard = quiet('spctl', '--status').trim(), guarded = /assessments enabled/.test(guard); tell('macOS checks downloads here', guard); tell('what it thinks of the app', quiet('spctl', '-a', '-vv', '-t', 'exec', app).trim());
  quiet('open', app);
  const warning = !guarded ? null : await until("macOS's warning", () => (see('dialogs') ?? []).find(d => d.says.join(' ').includes('Signstroke')), 40_000);
  if (guarded) check('with the download mark: macOS warns first and nothing runs', Boolean(warning) && main().length === 0, warning ?? see('dialogs')); else console.log("SKIPPED macOS's warning: the check of downloads is switched off on this machine");
  if (warning) for (const b of ['Done', 'Cancel', 'OK']) if (warning.buttons.includes(b)) { see('press', b); break; }
  await sleep(1_000); for (const pid of main()) process.kill(pid); await gone();
  run('xattr', '-r', '-d', 'com.apple.quarantine', app); // stands for "Open Anyway", which needs a person's password. A person never does it this way

  // ----- 2. First start, as a double-click does it. The app is then on its own, so it has no permission yet -----
  const log = join(temp, 'first.txt'); writeFileSync(log, '');
  run('open', '--stderr', log, app, '--args', ...switches(9331));
  if (!check('first start: the app runs', await attach(9331))) throw new Error('no app');
  check('first start: the first page asks for consent', /I agree/.test(await until('the first page', () => says('welcome', 'I agree')) ?? ''));
  await painted('first start');
  check('before consent the shortcut starts no recording', (see('shortcut'), await sleep(1_500), !/Sign now|Get ready/.test(await bar())), await bar());
  await page('welcome').getByRole('button', { name: 'I agree' }).click();
  check('I agree: the page says that it is ready', /Signstroke is ready/.test(await until('ready', async () => { const t = await shows('welcome'); return t.includes('is ready') ? t : ''; }) ?? ''));
  const pageText = await shows('welcome'); await sleep(2_000); await answerMac(); // macOS asks for the camera right after the consent
  check('permission missing: the helper says so, and the app goes on', readFileSync(log, 'utf8').includes('helper: no permission') && main().length === 1, readFileSync(log, 'utf8').split('\n').filter(l => l.startsWith('helper:')));
  tell('permission missing: the bar says', await bar());
  await textEdit('missing.txt'); await scenario('normal'); see('shortcut');
  const said = await barSays(N.noAccess, 6_000); await sleep(3_000);
  check('permission missing: the shortcut says what to allow, and records nothing', Boolean(said) && see('text')?.text === '' && (await arrived()).length === 0, { said, field: see('text') });
  check('the first page speaks of fn and this Mac, not of Windows', /double-press fn/.test(pageText) && /on this Mac/.test(pageText) && !/Windows|\bPC\b|Ctrl|near the clock/.test(pageText));
  check('the first page says what to allow, and what to do about fn', WORDS.welcome.macSteps.length > 0 && WORDS.welcome.macSteps.every(s => pageText.includes(s)), pageText.slice(0, 900));
  quit();
  check('quit: every process ends, the helper too', await gone(), processes());
  await browser.close().catch(() => {}); browser = null;

  // ----- 3. With the permissions. Started from here it has those of this test -----
  const out = openSync(join(temp, 'second.txt'), 'w'), child = spawn(binary, switches(9332), { stdio: ['ignore', out, out], cwd: temp });
  if (!check('second start: the app runs', await attach(9332))) throw new Error('no app');
  check('started by a person: its window opens and it still knows the consent', /Signstroke is ready/.test(await until('the window', () => says('welcome', 'Signstroke is ready')) ?? ''));
  await painted('second start');
  check('the helper hears the keyboard', Boolean(await until('keyboard on', () => readFileSync(join(temp, 'second.txt'), 'utf8').includes('helper: keyboard on'))));

  const normal = words('normal'), serious = words('serious');
  await textEdit('page.txt'); const before = (await arrived()).length;
  check('TextEdit: it records', await sign());
  check('TextEdit: the bar says where it went', Boolean(await barSays('Sent to TextEdit', 20_000)), await bar());
  await until('the text', () => see('text')?.text.includes(normal), 5_000);
  check('TextEdit: the English is there once', count(see('text')?.text ?? '', normal) === 1, see('text'));
  const clips = (await arrived()).slice(before); check('one clip arrived: H.264, not in fragments', clips.length === 1 && clips[0].h264 === true && clips[0].fragmented === false, clips.map(c => ({ bytes: c.bytes, h264: c.h264, fragmented: c.fragmented })));

  await scenario('serious');
  check('review: it records', await sign());
  const review = await until('the review', () => page('review'), 20_000);
  if (check('review: it opens', Boolean(review))) {
    const type = review.getByRole('button', { name: 'Type it', exact: true }); await type.waitFor({ timeout: 10_000 });
    check('review: nothing is typed yet', see('text', 'com.apple.TextEdit')?.role === 'AXTextArea' && !see('text', 'com.apple.TextEdit').text.includes(serious));
    await sleep(2_000); tell('review: the hands', await review.evaluate(() => { const r = document.getElementById('root').shadowRoot, c = r.querySelector('canvas'); return { picture: c ? [c.width, c.height] : null, failed: r.textContent.includes("We couldn't show your hands") }; }));
    await painted('review'); await type.click();
    check('review, Type it: TextEdit is back in front', await inFront('com.apple.TextEdit', 8_000));
    await until('the text', () => see('text')?.text.includes(serious), 8_000);
    check('review, Type it: the English is there once', count(see('text')?.text ?? '', serious) === 1 && count(see('text')?.text ?? '', normal) === 1, see('text'));
  }

  await scenario('normal');
  const BOXES = { input: '<input id=box size=60 autofocus>', textarea: '<textarea id=box rows=8 cols=60 autofocus></textarea>', editable: '<div id=box contenteditable autofocus style="border:1px solid;min-height:80px"></div>' };
  const boxPage = kind => { const f = join(temp, `${kind}.html`); writeFileSync(f, `<!doctype html><meta charset=utf-8><title>Box</title>${BOXES[kind]}<script>const b=document.getElementById("box");b.focus();onfocus=()=>b.focus()</script>`); return f; };
  quiet('sudo', '-n', 'xattr', '-r', '-d', 'com.apple.quarantine', '/Applications/Google Chrome.app'); // GitHub's own copy of Chrome still asks "Are you sure you want to open it?"
  const chrome = f => ['-na', 'Google Chrome', '--args', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${join(temp, 'chrome')}`, `file://${f}`];
  for (const [name, id, ...start] of [...Object.keys(BOXES).map(k => [`Safari, ${k}`, 'com.apple.Safari', '-a', 'Safari', boxPage(k)]), ['Google Chrome, textarea', 'com.google.Chrome', ...chrome(boxPage('textarea'))]]) {
    if (!existsSync(`/Applications/${name.split(',')[0]}.app`)) { console.log(`SKIPPED ${name}: not on this Mac`); continue; }
    run('open', ...start); await inFront(id, 40_000); await sleep(4_000); tell(`${name}: the field before`, see('text'));
    if (!check(`${name}: it records`, await sign())) continue;
    const said = await until('an end', async () => { const b = await bar(); return b && !/Get ready|Sign now|Translating/.test(b) ? b : ''; }, 20_000); await sleep(500);
    check(`${name}: the English is in the box once`, /Sent to/.test(said ?? '') && count(see('text')?.text ?? '', normal) === 1, { said, field: see('text') });
  }

  // ----- 4. Second start while it runs, and the end -----
  await page('welcome')?.evaluate(() => window.signstroke.call('welcome:close', undefined)).catch(() => {});
  await until('the window closed', async () => !(await shows('welcome')), 5_000);
  run('open', app);
  check('started again while it runs: its window opens, and there is still one app', /Signstroke is ready/.test(await until('the window', () => says('welcome', 'Signstroke is ready')) ?? '') && main().length === 1, main()); await painted('started again');
  quit();
  check('quit: every process ends, the helper too', await gone(), processes());
  const lines = readFileSync(join(temp, 'second.txt'), 'utf8'), secret = [normal, serious].some(t => lines.includes(t));
  check('the log holds no English', !secret); if (!secret) tell('the log, our lines', lines.split('\n').filter(l => /^(helper:|app ready|.*(failed|error))/.test(l)).slice(0, 30));
  void child;
} catch (e) { check('the test ran to its end', false, e instanceof Error ? e.message.slice(0, 400) : 'unknown'); }
finally {
  await browser?.close().catch(() => {});
  for (const pid of processes()) try { process.kill(pid, 'SIGKILL'); } catch { /* it has ended */ }
  front.close(); front.closeAllConnections(); await fake.close();
}

console.log(bad ? `zip: ${bad} FAILED` : 'zip: all ok'); process.exit(bad ? 1 : 0);
