// Electron side of the run with the REAL keys.exe. Started only by run.mjs. It takes the keyboard and the focus: a person must have said yes.
// Two locks: guard.exe sends every key and looks at the front window right before each one; gate() lets keys.exe type, or move the focus, only when
// the front window and its target are windows this run opened. The first thing that is not as expected stops the run: stop().
import { app, screen, type BrowserWindow } from 'electron';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import normal from '../../../../contracts/fixtures/normal.json';
import serious from '../../../../contracts/fixtures/serious.json';
import type { NoticeAction } from '../../../../contracts/ipc.ts';
import { WORDS } from '../../../../contracts/words.ts';
import { cleanText } from '../../../../src/gate/index.ts';
import { realParts, runApp } from '../../../../src/main/app.ts';
import { handleText } from '../../../../src/main/guards.ts';
import type { HelperChild } from '../../../../src/main/helper.ts';
import { adopt, check, js, pillClick, pillSays, pillText, plan as base, report, reviewClick, reviewGone, reviewOpen, running, scenario, sleep, state, until } from '../shell-harness/kit.ts';

const plan = base as typeof base & { keys: string; desk: string; guard: string; reader: string; steps: number[]; ownNotepad: boolean; chrome: string };
const N = WORDS.notice, NORMAL = cleanText(normal.text), SERIOUS = cleanText(serious.text), b64 = (s: string): string => Buffer.from(s, 'utf8').toString('base64');
const tell = (kind: string, data: object): Promise<unknown> => fetch(`${plan.control}/report`, { method: 'POST', body: JSON.stringify({ kind, ...data }) }).catch(() => { /* run.mjs is gone: watchParent ends us */ });

// ---------- Stopping ----------

class Stopped extends Error {}
let why: string | null = null, halt: (e: Stopped) => void = () => {};
const halted = new Promise<never>((_ok, no) => { halt = no; }); halted.catch(() => { /* the steps see it too */ });
let helperNow: ChildProcessWithoutNullStreams | null = null;
/** Ends typing first: from here on gate() lets nothing through, and keys.exe is ended at once. */
function stop(reason: string): Stopped {
  const e = new Stopped(reason); if (why !== null) return e;
  why = reason; helperNow?.kill();
  try { running.dispatch({ type: 'cancel' }); } catch { /* the app had not started yet */ }
  halt(e); return e;
}
const alive = (): void => { if (why !== null) throw new Stopped(why); };
const step = <T>(p: Promise<T>): Promise<T> => Promise.race([p, halted]);

// ---------- Children that answer in lines ----------

class Lines {
  readonly child: ChildProcessWithoutNullStreams; private waiting: ((s: string | null) => void)[] = []; private unread: string[] = []; private dead = false;
  constructor(name: string, exe: string, args: string[], event: (line: string) => void = () => {}) {
    this.child = spawn(exe, args, { windowsHide: exe !== plan.desk }); // hide would also hide the first window of desk.exe
    void tell('pid', { name, pid: this.child.pid });
    let rest = ''; this.child.stdin.on('error', () => {});
    this.child.stdout.setEncoding('utf8').on('data', (d: string) => {
      rest += d; const lines = rest.split('\n'); rest = lines.pop() ?? '';
      for (const l of lines.map(x => x.trim()).filter(Boolean)) {
        if (l.startsWith('!')) { event(l.slice(1)); continue; }
        const f = this.waiting.shift(); if (f) f(l); else this.unread.push(l); // "ready" can come before anyone asks
      }
    });
    const gone = (): void => { this.dead = true; for (const f of this.waiting.splice(0)) f(null); if (!ending) stop(`${name} ended by itself`); };
    this.child.on('error', gone); this.child.on('close', gone);
  }
  /** The next line. ask() sends a command first. */
  next(ms = 5_000): Promise<string> {
    return new Promise((ok, no) => {
      const early = this.unread.shift(); if (early !== undefined) { ok(early); return; }
      if (this.dead) { no(new Error('a tool has ended')); return; }
      const t = setTimeout(() => { no(stop('a tool did not answer')); }, ms);
      this.waiting.push(s => { clearTimeout(t); if (s === null) no(new Error('a tool has ended')); else ok(s); });
    });
  }
  ask(s: string): Promise<string> { const p = this.next(); this.child.stdin.write(`${s}\n`); return p; }
}
let ending = false, guard: Lines, reader: Lines;
/** The answer without its first word. */
const g = async (s: string): Promise<string> => { const r = await guard.ask(s); return r.slice(r.indexOf(' ') + 1); };
/** For everything that must be true before a key or a text. A no stops the run. */
async function must(s: string, what: string): Promise<void> { alive(); const r = await g(s); if (r !== 'yes') throw stop(`${what}: ${r.replace(/^no /, '')}`); }

// ---------- keys.exe, the real one, behind a gate ----------

const said: string[] = [], handed: string[] = [], helperPids: number[] = [];
let target = '0';
const GATED = /^(insert|return|begin|retarget|front)\b/;
async function gate(line: string): Promise<boolean> {
  const word = line.split(' ')[0] ?? '';
  if (why !== null) return false;
  if (!GATED.test(line)) return true;
  await must('safe', `before "${word}"`);
  if ((word === 'insert' || word === 'return') && target !== '0') await must(`ours ${target}`, `the target of "${word}"`);
  if (word === 'insert' || word === 'return') handed.push(word);
  return true;
}
function spawnKeys(_exe: string, args: string[], options: { windowsHide: boolean }): HelperChild {
  if (why !== null) throw new Error('stopped');
  if (args[2] !== 'test') throw stop('keys.exe would ignore our keys, and Windows would open Start'); // --keys-test did not arrive
  const child = spawn(plan.keys, args, options); helperNow = child; let order: Promise<unknown> = Promise.resolve(), rest = '';
  if (child.pid !== undefined) { helperPids.push(child.pid); void tell('pid', { name: 'keys', pid: child.pid }); }
  child.stdout.on('data', (d: Buffer) => {
    rest += d.toString('utf8'); const lines = rest.split('\n'); rest = lines.pop() ?? '';
    for (const l of lines.map(x => x.trim())) { const [word = '', , hwnd] = l.split(' '); said.push(word); if (word === 'start' || word === 'target') target = hwnd ?? '0'; if (word === 'listening') target = '0'; }
  });
  child.stderr.resume();
  return {
    pid: child.pid, stdout: child.stdout, on: (e: 'error' | 'close', f: () => void) => child.on(e, f), kill: () => child.kill(),
    stdin: {
      get writable() { return child.stdin.writable; }, on: (e, f) => child.stdin.on(e, f),
      write: s => { for (const line of s.split('\n').filter(Boolean)) order = order.then(async () => { if (await gate(line)) child.stdin.write(`${line}\n`); }).catch(() => { /* stop() has the reason */ }); }, // in order, each after its check
      end: () => { order = order.then(() => { child.stdin.end(); }); },
    },
  };
}

// ---------- Windows of this run ----------

interface Desk { name: string; hwnd: string; box: Lines }
async function openDesk(name: string, ...more: string[]): Promise<Desk> {
  const title = `Signstroke test ${name}`, box = new Lines(`desk ${name}`, plan.desk, [title, ...more]);
  await must(`own ${box.child.pid}`, 'own'); if (await box.next(10_000) !== 'ready') throw new Error('desk.exe did not start');
  const hwnd = await g(`window ${box.child.pid}`); if (!/^[1-9]\d*$/.test(hwnd)) throw new Error('desk.exe has no window');
  return { name, hwnd, box };
}
const textOf = async (d: Desk): Promise<string> => Buffer.from((await d.box.ask('text')).slice(5), 'base64').toString('utf8');
const empty = (d: Desk): Promise<string> => d.box.ask('clear');
const raise = (hwnd: string, what: string): Promise<void> => must(`raise ${hwnd}`, `bring ${what} to the front`);
const hwndOf = (w: BrowserWindow | null): string => { const h = w ? handleText(w.getNativeWindowHandle()) : null; if (h === null) throw new Error('no window'); return h; };
const isFront = async (hwnd: string): Promise<boolean> => await g(`safe ${hwnd}`) === 'yes';

// ---------- What a person would do ----------

let endedAt = 0;
/** Every key goes this way. Without keys.exe a Windows press would open Start. */
async function key(name: string, hwnd: string): Promise<void> {
  alive(); if (running.ctx().helper !== 'up' || helperNow === null || helperNow.exitCode !== null) throw stop('keys.exe is not running, so no key is sent');
  await must(`press ${name} ${hwnd}`, name);
}
/** Double press in this window, then wait for the recording. keys.exe ignores a double press for 1.5 s after a recording. */
async function start(hwnd: string, name: 'win2' | 'space2' = 'win2'): Promise<void> {
  await step(sleep(Math.max(0, endedAt + 1_700 - Date.now()))); await key(name, hwnd);
  await step(until('recording', () => state() === 'recording')); await step(sleep(900)); alive();
}
async function tap(hwnd: string, name: 'win1' | 'space1' | 'esc' = 'win1'): Promise<void> { await key(name, hwnd); endedAt = Date.now(); await step(until('the end of the recording', () => state() !== 'recording')); }
const says = (name: string, words: string, actions?: NoticeAction[]): Promise<void> => step(pillSays(name, words, actions, 12_000));
/** Since mark: was only this window in front? Start would be a window of StartMenuExperienceHost or SearchHost. */
async function onlyFront(name: string, ...hwnds: string[]): Promise<void> { const seen = (await g('seen')).split(','); check(name, seen.every(s => hwnds.includes(s.split('/')[0] ?? '')), seen.map(s => s.split('/').slice(1).join(' '))); }
const typedOnce = (name: string, from: number, word: 'insert' | 'return'): void => { check(name, handed.slice(from).join() === word, handed.slice(from)); };

let one: Desk, two: Desk;
/** Our own new Notepad page, with the cursor in it. null: skipped, because a Notepad that may be the owner's is open. */
async function openNotepad(): Promise<{ hwnd: string; read: () => Promise<string | null> } | null> {
  const stem = `signstroke-real-run-${process.pid}-${Date.now().toString(36)}`, file = join(tmpdir(), `${stem}.txt`), before = (await g('state')).split(' ')[1];
  if (before !== '0' && !plan.ownNotepad) { void tell('skip', { text: 'Notepad: skipped. A Notepad window is already open, and our page could open as a tab in it. Close Notepad and run this again' }); return null; }
  writeFileSync(file, '', { flag: 'wx' }); await must(`page ${b64(stem)}`, 'page');
  await must('disarm', 'disarm'); // while Notepad opens its window has no title yet. No key goes out, and gate() still checks by itself
  spawn('notepad.exe', [file], { detached: true, stdio: 'ignore' }).on('error', () => { /* the window never comes: told below */ }).unref(); void tell('skip', { text: `the Notepad page "${stem}" is left open: close that tab yourself, Don't save` });
  let hwnd = '0'; for (let i = 0; i < 40 && hwnd === '0'; i++) { await step(sleep(200)); const r = await reader.ask(`find ${b64(stem)}`); if (r.startsWith('hwnd ')) hwnd = r.slice(5); }
  if (hwnd === '0') throw stop('our Notepad page did not open in 8 s');
  await step(sleep(500)); await raise(hwnd, 'our Notepad page'); await must('arm', 'arm');
  const look = async (): Promise<{ front: string; focus: string; cls: string; title: string }> => { const [, front = '', focus = '', cls = '', , title = '-'] = (await reader.ask('look')).split(' '); return { front, focus, cls, title: Buffer.from(title, 'base64').toString('utf8') }; };
  await step(until('the cursor in our page', async () => { const l = await look(); return l.front === hwnd && l.title.includes(stem) && /edit/i.test(l.cls); }, 4_000)); const page = await look();
  const read = async (): Promise<string | null> => { const r = await reader.ask(`read ${page.focus}`); return r === 'text -' ? '' : r.startsWith('text ') ? Buffer.from(r.slice(5), 'base64').toString('utf8') : null; };
  if (await read() !== '') throw stop('our Notepad page is not empty');
  return { hwnd, read };
}
/** Our own new Chrome with an empty profile and one text box, with the cursor in it. */
async function openChrome() {
  const chrome = spawn(plan.chrome, [`--user-data-dir=${join(plan.userData, '..', 'chrome')}`, '--no-first-run', '--no-default-browser-check', '--disable-sync', '--window-size=700,500', `--app=${plan.control}/box`], { stdio: 'ignore' }); chrome.on('error', () => { /* no window: told below */ });
  void tell('pid', { name: 'chrome', pid: chrome.pid }); await must(`own ${chrome.pid}`, 'own'); await must('disarm', 'disarm');
  let hwnd = '0'; for (let i = 0; i < 60 && hwnd === '0'; i++) { await step(sleep(200)); hwnd = await g(`window ${chrome.pid}`); }
  if (hwnd === '0') throw stop('Chrome did not open in 12 s');
  const read = async (path = 'read'): Promise<{ text: string; focus: boolean; count: number }> => await (await fetch(`${plan.control}/box/${path}`)).json() as { text: string; focus: boolean; count: number };
  await step(sleep(800)); await raise(hwnd, 'Chrome'); await must('arm', 'arm'); await step(until('the cursor in the text box', async () => (await read()).focus, 6_000));
  const close = async (): Promise<void> => {
    await raise(one.hwnd, 'desk 1'); spawn('taskkill', ['/PID', String(chrome.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); await sleep(500); // our own Chrome, with its empty profile
  };
  return { hwnd, read, close };
}

const STEPS: Record<number, () => Promise<void>> = {
  async 1() {
    await scenario('normal'); await empty(one); await raise(one.hwnd, 'desk 1'); await g('mark'); const n = handed.length;
    await start(one.hwnd); check('1 double Windows: the pill is up, recording', running.window('pill')?.isVisible()); await key('k', one.hwnd); await sleep(150);
    check('1 a letter typed meanwhile arrives', await textOf(one) === 'k'); await tap(one.hwnd); await says('1 one Windows tap stops, then the words', N.sentTo('desk'), ['check_last']);
    await sleep(300); check('1 the reply is in desk, exact and once', await textOf(one) === `k${NORMAL}`); typedOnce('1 handed over once', n, 'insert'); await onlyFront('1 desk kept the focus, Start never opened', one.hwnd);
  },
  async 2() {
    await scenario('serious'); await empty(one); await raise(one.hwnd, 'desk 1'); const n = handed.length; await start(one.hwnd); await tap(one.hwnd); await step(reviewOpen());
    const review = hwndOf(running.window('review')); await step(until('the review in front', () => isFront(review), 3_000)); check('2 the review opened and has the focus', true); check('2 nothing typed before Type it', await textOf(one) === '' && handed.length === n);
    await js('review', 'window.openedAt = performance.now(); void 0'); // the other harness sets it by itself. The review ignores clicks for a moment after it opens
    await reviewClick(WORDS.review.type); await says('2 Type it: words', N.sentTo('desk'), ['check_last']); await step(reviewGone()); await sleep(300);
    check('2 the text went back into desk, once', await textOf(one) === SERIOUS); typedOnce('2 handed over once', n, 'return'); check('2 the review is closed, desk is in front', await isFront(one.hwnd));
  },
  async 3() {
    // The pill hides once first: clicks were lost only after that.
    await raise(one.hwnd, 'desk 1'); await start(one.hwnd); await tap(one.hwnd, 'esc'); await step(until('the pill to hide', () => !running.window('pill')?.isVisible()));
    await scenario('normal'); await empty(one); await empty(two); await raise(one.hwnd, 'desk 1'); const n = handed.length; await start(one.hwnd); await tap(one.hwnd); await raise(two.hwnd, 'desk 2');
    await says('3 another window: You moved', N.moved, ['insert_here', 'copy', 'discard']); check('3 with the English', (await pillText()).includes(NORMAL)); check('3 nothing typed in either', await textOf(one) === '' && await textOf(two) === '');
    const w = running.window('pill') as BrowserWindow, inside = w.getContentBounds();
    const r = await js<{ x: number; y: number }>('pill', `(() => { const r = [...document.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(WORDS.actions.insert_here)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await js('pill', `window.hits = []; for (const t of ['pointerdown', 'pointerup', 'click']) addEventListener(t, e => hits.push([t, Math.round(e.clientX), Math.round(e.clientY), e.target.tagName, e.isTrusted]), true); void 0`);
    const at = screen.dipToScreenPoint({ x: Math.round(inside.x + r.x), y: Math.round(inside.y + r.y) }); alive();
    const click = await g(`click ${Math.round(at.x)} ${Math.round(at.y)} ${process.pid}`); if (click !== 'yes') { alive(); await pillClick('insert_here'); }
    await sleep(200); const hits = await js<unknown[]>('pill', 'hits');
    check('3 the click reached the page', click !== 'yes' || hits.length === 3, { hits, want: [Math.round(r.x), Math.round(r.y)], inside, at, scale: screen.getDisplayMatching(inside).scaleFactor, displays: screen.getAllDisplays().map(d => [d.bounds, d.scaleFactor]) });
    check(`3 Insert here was pressed ${click === 'yes' ? 'by a real mouse click' : `by script, not by mouse: ${click}`}`, true);
    await says('3 Insert here: words', N.sentTo('desk'), ['check_last']); await sleep(300); check('3 typed in the second window only', await textOf(two) === NORMAL && await textOf(one) === ''); check('3 asked first, refused because the window changed, then handed over once', handed.slice(n).join() === 'insert,return', handed.slice(n)); // the text checks above show that only the second one typed check('3 the pill never took the focus', await isFront(two.hwnd));
  },
  async 12() {
    await scenario('slow'); await empty(one); await empty(two); await raise(one.hwnd, 'desk 1'); const n = handed.length; await start(one.hwnd); await tap(one.hwnd); await raise(two.hwnd, 'desk 2');
    await step(sleep(1_800)); await key('win2', two.hwnd); await says('12 a double press in another window: tells so', WORDS.pill.slow, ['cancel']); // the helper ignores presses for 1.5 s after a stop
    await says('12 then the answer: You moved', N.moved, ['insert_here', 'copy', 'discard']); check('12 nothing typed in either window', await textOf(one) === '' && await textOf(two) === ''); typedOnce('12 asked once', n, 'insert');
    await pillClick('discard'); await step(until('a quiet app', () => state() === 'idle')); await scenario('normal'); await raise(one.hwnd, 'desk 1');
  },
  async 4() {
    const secret = await openDesk('password', 'password'); await scenario('normal'); await raise(secret.hwnd, 'the password window'); await start(secret.hwnd); await tap(secret.hwnd);
    await says('4 password box: words', N.password, ['insert_here', 'copy', 'discard']); await sleep(300); check('4 nothing typed in the password box', await textOf(secret) === ''); await pillClick('discard');
  },
  async 5() {
    await scenario('normal'); await empty(one); running.openWelcome(); await step(until('welcome', () => running.window('welcome')?.isVisible())); const w = running.window('welcome') as BrowserWindow, hwnd = hwndOf(w);
    await raise(hwnd, 'welcome'); await step(until('welcome to have the focus', () => w.isFocused(), 3_000)); await js('welcome', `window.got = []; window.signstroke.on('practice:insert', e => got.push(e.text)); void 0`);
    await g('mark'); const n = said.length, h = handed.length; await step(sleep(Math.max(0, endedAt + 1_700 - Date.now()))); await must(`safe ${hwnd}`, 'before the practice run'); running.press();
    await step(until('recording', () => state() === 'recording')); await step(until('"listening" from keys.exe', () => said.slice(n).includes('listening'), 3_000)); check('5 practice: keys.exe is listening', true); await step(sleep(900));
    await tap(hwnd); await says('5 one Windows tap stops the practice run', N.sentToPractice, ['check_last']); check('5 the practice:insert event came once (the event is checked, not a box on the page)', (await js<string[]>('welcome', 'got')).join('|') === NORMAL);
    await step(sleep(1_700)); running.press(); await step(until('recording', () => state() === 'recording')); await step(sleep(900)); await tap(hwnd, 'esc'); await says('5 Esc cancels the practice run', N.cancelledRecording);
    check('5 keys.exe typed nothing', handed.length === h && await textOf(one) === ''); await sleep(500); await onlyFront('5 welcome kept the focus, Start stayed closed', hwnd);
    await raise(one.hwnd, 'desk 1'); w.close();
  },
  async 6() {
    await scenario('normal'); await empty(one); await raise(one.hwnd, 'desk 1'); await start(one.hwnd); const before = helperPids.length, n = handed.length; helperNow?.kill();
    await step(until('a new keys.exe with our window', () => helperPids.length > before && running.ctx().helper === 'up' && running.ctx().helperId !== null)); check('6 keys.exe was killed while recording and is back, same window', running.ctx().target?.hwnd === one.hwnd && !running.ctx().targetLost);
    await step(sleep(700)); await tap(one.hwnd); await says('6 the words after that', N.sentTo('desk'), ['check_last']); await sleep(300); check('6 the text is in desk, once', await textOf(one) === NORMAL); typedOnce('6 handed over once', n, 'insert');
  },
  async 7() {
    await scenario('normal'); const page = await openNotepad(); if (!page) return; const n = handed.length;
    await start(page.hwnd); await tap(page.hwnd); await says('7 Notepad: words', N.sentTo('Notepad'), ['check_last']); await sleep(400); check('7 the reply is in our Notepad page, exact and once', await page.read() === NORMAL); typedOnce('7 handed over once', n, 'insert');
    await raise(one.hwnd, 'desk 1');
  },
  async 8() {
    running.dispatch({ type: 'settings:set', patch: { trigger: 'space' } }); await scenario('normal'); await empty(one); await raise(one.hwnd, 'desk 1'); await step(sleep(500)); const n = handed.length;
    await start(one.hwnd, 'space2'); check('8 double Space: recording', true); await tap(one.hwnd, 'space1'); await says('8 one Space stops, then the words', N.sentTo('desk'), ['check_last']); await sleep(300);
    check('8 desk has one space, then the reply once', await textOf(one) === ` ${NORMAL}`); typedOnce('8 handed over once', n, 'insert'); // the first Space belongs to the app in front, the others are swallowed
    running.dispatch({ type: 'settings:set', patch: { trigger: 'win' } });
  },
  async 10() {
    const { hwnd, read, close } = await openChrome();
    for (const [name, reply] of [['normal', NORMAL], ['serious', SERIOUS], ['normal', NORMAL], ['normal', NORMAL]] as const) {
      await read('clear'); await step(sleep(500)); await scenario(name); const n = handed.length; await start(hwnd); await tap(hwnd);
      if (name === 'serious') { await step(reviewOpen()); check('10 serious: nothing in Chrome before Type it', (await read()).text === ''); await js('review', 'window.openedAt = performance.now(); void 0'); await reviewClick(WORDS.review.type); }
      await step(until('the text in Chrome', async () => (await read()).text.length >= reply.length, 12_000)).catch(() => { /* told by the check */ }); await sleep(500);
      const got = await read(); check(`10 Chrome text box: ${name} reply, exact and once`, got.text === reply, { length: got.text.length, of: reply.length, events: got.count }); check(`10 ${name}: handed over once`, handed.length === n + 1, handed.slice(n)); check(`10 ${name}: Chrome kept the focus`, await isFront(hwnd));
    }
    await close();
  },
  /** What Koushik asked for: double Windows opens the camera, a second press stops it, and the English lands in Notepad and in Chrome. */
  async 11() {
    const c = plan.clip; if (!c) throw new Error('no clip'); if (!c.real) await scenario(c.id);
    const go = async (where: string, hwnd: string, read: () => Promise<string | null>, clear: () => Promise<unknown>): Promise<void> => {
      for (let i = 1; i <= c.times; i++) {
        const name = `11 ${where} ${i}`, before = await read(), n = handed.length; await start(hwnd); check(`${name}: double Windows opened the camera`, true); await step(sleep(c.recordMs - 900)); await tap(hwnd); const from = Date.now();
        await step(until('the answer', () => ['review', 'notice'].includes(state()), 60_000)); const t = running.ctx().translation ?? running.ctx().last?.translation, text = cleanText(t?.text ?? ''), waitedMs = Date.now() - from;
        check(`${name}: meant "${c.meant}", came back "${text}"`, text !== '', { waitedMs });
        if (state() === 'review') {
          await step(reviewOpen()); check(`${name}: review, nothing typed before Type it`, await read() === before && handed.length === n); await js('review', 'window.openedAt = performance.now(); void 0');
          await step(until("the signer's hands", () => js<boolean>('review', `(() => { const c = document.getElementById('root').shadowRoot.querySelector('canvas'); return !c.hidden && c.width > 0 && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((x, i) => i % 4 !== 3 && x > 60); })()`), 25_000)); check(`${name}: real hands on screen`, true);
          await reviewClick(WORDS.review.type); await step(reviewGone());
        }
        await step(until('the text', async () => (await read()) === `${before}${text}`, 12_000)).catch(() => { /* told by the check */ }); await sleep(500); const got = await read();
        check(`${name}: typed exact and once`, got === `${before}${text}` && handed.length === n + 1, { length: got?.length, of: text.length }); await clear();
      }
    };
    const page = await openNotepad(); if (page) await go('Notepad', page.hwnd, page.read, async () => {}); // the texts stand one after the other
    const chrome = await openChrome(); await go('Chrome', chrome.hwnd, async () => (await chrome.read()).text, async () => { await chrome.read('clear'); await step(sleep(500)); }); await chrome.close();
  },
};

// ---------- The run ----------

/** After a step that failed without danger: back to a quiet pill, or the end. */
async function recover(): Promise<void> {
  running.dispatch({ type: 'cancel' }); running.window('review')?.close();
  await step(until('a quiet app after the failed step', () => state() === 'idle' || state() === 'notice', 4_000)).catch(() => { throw stop('the app did not become quiet after a failed step'); });
  endedAt = Date.now(); await raise(one.hwnd, 'desk 1');
}
async function run(): Promise<void> {
  mkdirSync(plan.userData, { recursive: true }); writeFileSync(join(plan.userData, 'settings.json'), JSON.stringify({ trigger: 'win', consentAt: '2026-12-31T00:00:00.000Z', startAtLogin: false }));
  app.commandLine.appendSwitch('use-fake-device-for-media-stream'); if (plan.clip) app.commandLine.appendSwitch('use-file-for-fake-video-capture', plan.clip.camera); // never the real camera
  const child: { [k: string]: string } = { touched: 'a person used the keyboard or mouse', locked: 'the screen was locked' };
  guard = new Lines('guard', plan.guard, [], l => { const [word = '', ...more] = l.split(' '); if (!ending) stop(`${child[word] ?? 'a window that is not ours came to the front'} (${more.join(' ') || word})`); });
  reader = new Lines('reader', plan.reader, []);
  const watching = guard.next(); // asked first, so its answer cannot go to someone else
  // Before the first await: the app has to register its pages before Electron is ready.
  // Stand-ins only for the clipboard, the settings link and the second shortcut. Spawn, show, focus and tray are the real ones.
  const starting = runApp({ argv: ['electron', '.', `--api=${plan.api}`, '--keys-test', '--at-login'], userData: plan.userData, parts: { ...realParts, spawn: spawnKeys, copy: async () => {}, openExternal: async () => {}, hotkey: () => true } }); starting.catch(() => { /* told below */ });
  if (await watching !== 'ready') throw stop('guard.exe has no hooks'); await must('handsoff', 'hands off'); await must(`own ${process.pid}`, 'own');
  adopt(await step(starting));
  await step(until('keys.exe', () => running.ctx().helper === 'up'));
  one = await openDesk('1'); two = await openDesk('2'); await raise(one.hwnd, 'desk 1'); await must('arm', 'arm');
  for (const n of plan.steps) {
    alive(); await tell('step', { n });
    try { await step(STEPS[n]?.() ?? Promise.resolve()); } catch (e) { if (e instanceof Stopped || why !== null) throw e; check(`${n} the step ran to its end`, false, e instanceof Error ? e.message : 'unknown'); await recover(); }
  }
  await g('disarm');
}
/** If run.mjs is gone, nobody watches the time any more. */
const watchParent = setInterval(() => { fetch(`${plan.control}/alive`).catch(() => { clearInterval(watchParent); stop('run.mjs has ended'); app.exit(1); }); }, 500);
async function finish(): Promise<void> {
  ending = true; const down = await g('release').catch(() => 'unknown'); if (down !== 'none') check('a key was still down and was let go', false, down);
  if (why !== null) { await report('page'); await tell('stop', { reason: why }); app.exit(1); return; } // guard and the desks end when their stdin closes
  await report('done'); await report('quit'); app.quit();
}
run().catch((e: unknown) => { if (!(e instanceof Stopped)) stop(e instanceof Error ? e.message : 'unknown error'); }).finally(() => { void finish(); });
