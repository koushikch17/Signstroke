// Tools for the shell harness: a scripted keys.exe, a desktop that nothing real is behind, and rules that must hold in every part.
// Reports go to run.mjs over HTTP, never to stdout: run.mjs searches the app's own output for text, tokens and scores.
import { app, BrowserWindow, powerMonitor, screen } from 'electron';
import { execFile } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { NoticeAction } from '../../../../contracts/ipc.ts';
import { LIMITS } from '../../../../contracts/limits.ts';
import type { InsertResult } from '../../../../contracts/types.ts';
import { WORDS } from '../../../../contracts/words.ts';
import { cleanText, decide } from '../../../../src/gate/index.ts';
import { runApp, type Parts, type Running } from '../../../../src/main/app.ts';
import { handleText, topCentre, type Page } from '../../../../src/main/guards.ts';
import { reviewSize } from '../../../../src/review/size.ts';
import type { HelperChild } from '../../../../src/main/helper.ts';

/** From run.mjs. */
export interface Plan { part: string; out: string; userData: string; control: string; api: string; clip?: ClipPlan }
/** A video file that Chromium shows as the webcam. real: our server with the real Sign-Speak answers. */
export interface ClipPlan { id: string; camera: string; meant: string; recordMs: number; times: number; real: boolean }
export const plan = JSON.parse(process.env.SIGNSTROKE_HARNESS ?? '{}') as Plan;
export const sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));
const SCORE = /\b0?\.(86|31|91|74|82)\b|\b(86|31|91|74|82) ?%/; // the scores in the fixtures

let last: Promise<unknown> = Promise.resolve();
export function report(kind: 'check' | 'page' | 'quit' | 'done', data: object = {}): Promise<unknown> {
  const body = JSON.stringify({ kind, ...data });
  return last = last.then(() => fetch(`${plan.control}/report`, { method: 'POST', body })).catch(() => { /* run.mjs sees a part that never says done */ });
}
export function check(name: string, ok: unknown, info: unknown = ''): void { void report('check', { name, ok: Boolean(ok), info }); }
export const control = async (path: string): Promise<void> => { const r = await fetch(`${plan.control}${path}`); if (!r.ok) throw new Error(`control ${path}`); };
export const scenario = async (name: string): Promise<void> => { const r = await fetch(`${plan.api}/__fake/${name}`); if (!r.ok) throw new Error(`no scenario ${name}`); };
export interface Arrived { route: string; scenario: string; key: string | null; bytes: number; h264: boolean | null; fragmented: boolean | null; repeated: boolean }
export const arrived = async (): Promise<Arrived[]> => await (await fetch(`${plan.api}/__fake/log`)).json() as Arrived[];

// ---------- keys.exe, scripted ----------

/** hang: no answer ever. wait: the answer comes with release(). */
type Answer = InsertResult | 'hang' | 'wait';
export interface Typed { cmd: 'insert' | 'return'; id: number; text: string; run: number; reviewOpen: boolean }

/** Holds and forgets like the real one: after "stop" it stays busy until "idle". So a missing idle shows up as a dead shortcut. */
export class FakeKeys {
  readonly typed: Typed[] = []; readonly fronts: string[] = []; readonly args: string[][] = [];
  /** The first word of every command. */
  readonly commands: string[] = [];
  answers: Answer[] = []; target = { hwnd: '7777', app: 'Notepad' }; endHangs = false;
  private child: { say(line: string): void; die(): void } | null = null;
  private id = 0; private rec = false; private busy = false; private open: number | null = null; private nowhere = false;
  onTyped: (t: Typed, answer: Answer) => void = () => {};

  get lastId(): number { return this.id; }
  private start(): void { this.rec = true; this.nowhere = false; this.say(`start ${++this.id} ${this.target.hwnd} ${this.target.app} normal`); }
  private say(line: string): void { const c = this.child; setTimeout(() => { if (c && this.child === c) c.say(line); }, 5); }
  /** Double-press Windows. */
  press(): void { if (this.busy) this.say('busy'); else if (!this.rec) this.start(); }
  tap(): void { if (this.rec) { this.rec = false; this.busy = true; this.say('stop'); } }
  esc(): void { if (this.rec) { this.rec = false; this.say('cancel'); } }
  /** The process dies without a word. */
  kill(): void { if (!this.child) throw new Error('no helper to kill'); this.child.die(); }
  release(answer: InsertResult): void { if (this.open === null) throw new Error('nothing waits'); this.say(`inserted ${this.open} ${answer}`); this.open = null; }

  readonly spawn: Parts['spawn'] = (_exe, args): HelperChild => {
    this.args.push(args); this.id = 0; this.rec = this.busy = this.nowhere = false; this.open = null;
    const closed: (() => void)[] = []; let data: (d: Buffer) => void = () => {}, alive = true;
    const note = (word: string): void => { if (this.endHangs) appendFileSync(join(plan.out, 'keys.txt'), `${word}\n`); };
    const die = (): void => {
      if (!alive) return;
      alive = false; stdin.writable = false; if (this.child === me) this.child = null;
      setImmediate(() => { for (const f of closed) f(); });
    };
    const me = { say: (line: string): void => { data(Buffer.from(`${line}\r\n`)); }, die }; this.child = me;
    const stdin = {
      writable: true, on: (): void => {},
      write: (s: string): void => { for (const line of s.split('\n')) if (line) this.read(line); },
      end: (): void => { note('end'); if (!this.endHangs) die(); },
    };
    this.say('ready');
    return { pid: 4242, stdin, stdout: { on: (_e, f) => { data = f; } }, on: (e, f) => { if (e === 'close') closed.push(f); }, kill: () => { note('kill'); die(); } };
  };
  private read(line: string): void {
    const [word, a = '', b = ''] = line.split(' ');
    this.commands.push(word ?? '');
    if (word === 'begin') { if (!this.rec) this.start(); }
    else if (word === 'listen') { if (!this.rec) { this.rec = this.nowhere = true; this.busy = false; this.say(`listening ${++this.id}`); } } // no target; silent when it records already
    else if (word === 'idle' || word === 'hold') { this.rec = false; this.busy = word === 'hold'; }
    else if (word === 'retarget') { if (Number(a) === this.id) { this.nowhere = false; this.say(`target ${a} ${this.target.hwnd} ${this.target.app} normal`); } }
    else if (word === 'front') { this.fronts.push(line); this.say('front ok'); }
    else if (word === 'insert' || word === 'return') {
      const answer = this.nowhere ? 'gone' : this.answers.shift() ?? 'ok';
      const t: Typed = { cmd: word, id: Number(a), text: Buffer.from(b, 'base64').toString('utf8'), run: running.ctx().run, reviewOpen: running.window('review') !== null };
      this.typed.push(t); this.onTyped(t, answer);
      if (answer === 'wait') this.open = t.id; else if (answer !== 'hang') this.say(`inserted ${a} ${answer}`);
    }
  }
}
export const keys = new FakeKeys();

// ---------- The desktop that nothing real is behind ----------

export const copied: string[] = [], openedLinks: string[] = [], fronted: string[] = [];
/** The texts he approved by pressing Type it. */
const approved: { run: number; text: string }[] = [];
export const desk = { welcomeFocus: false, press: (): void => {} };
const finished = new Set<number>();
export let running: Running;
/** For real-run, which starts the app with its own parts and then uses the tools below. */
export function adopt(r: Running): void { running = r; }
export const state = (): string => running.ctx().state;
/** Where the app put the pill, and whether that was right at that moment: the owner moves the pointer meanwhile. */
export const places: { at: Partial<Electron.Rectangle>; right: boolean }[] = [];

/** What Windows would have shown beside the clock. */
export const told: string[] = [];

const parts: Parts = {
  spawn: keys.spawn, tray: false, tell: (_tray, title, text) => { told.push(`${title}. ${text}`); },
  focused: w => desk.welcomeFocus && w === running.window('welcome'),
  hotkey: press => { desk.press = press; return true; },
  copy: async text => { copied.push(text); },
  openExternal: async url => { openedLinks.push(url); },
  show(w, how) {
    const name = /ui\/([\w-]+)\//.exec(w.webContents.getURL())?.[1] ?? '?';
    if (how === 'front') { fronted.push(name); if (name !== 'welcome' && name !== 'review') check(`RULE focus: ${name} was asked to come to the front`, false); }
    if (name === 'pill' && w.isFocusable()) check('RULE focus: the pill can be focused', false);
    if (!w.isVisible() && (name === 'review' || name === 'welcome')) { // only before our own move, which changes it
      const size = w.getContentSize(), want = name === 'welcome' ? LIMITS.welcomeSize : reviewSize(screen.getDisplayMatching(w.getBounds()).workArea);
      if (size[0] !== want.width || size[1] !== want.height) check(`RULE size: ${name} has the size its page was made for`, false, { size, want, scale: screen.getDisplayMatching(w.getBounds()).scaleFactor });
    }
    w.setPosition(-4000, -4000); w.showInactive();
  },
};

/** Every insert and return must have a reason, and a message that may have been typed is never sent again. */
keys.onTyped = (t, answer) => {
  const c = running.ctx(), gate = c.translation && c.facts && c.target ? decide(c.translation, c.facts, c.target).action === 'type' && cleanText(c.translation.text) === t.text : false;
  if (!gate && !approved.some(a => a.text === t.text && a.run === t.run)) check('RULE typing: the gate did not say type and nobody pressed Type it', false, { cmd: t.cmd, run: t.run });
  if (finished.has(t.run)) check('RULE typing: the same message was sent twice', false, { cmd: t.cmd, run: t.run });
  if (answer === 'ok' || answer === 'partial' || answer === 'hang') finished.add(t.run);
};

/** Every page process that ended, as Electron told it. */
export const ended: { page: string; reason: string }[] = [];
const pageName = (w: BrowserWindow): string => /ui\/([\w-]+)\//.exec(w.webContents.getURL())?.[1] ?? '?';
/**
 * Put into each page before main sends it anything, also after a reload.
 * pill: keeps every stream it is given, so we can see that its tracks really ended. camDelay holds the camera back. said: all words and buttons it showed.
 * review: what clip arrived with review:open, and two clicks on Type it or Close that must do nothing: one after 0.1 s, before anyone can have
 * read it (early), and one made at the start that a busy page gets late (held). openedAt: when it was first on the screen.
 */
const INSIDE: Record<string, string> = {
  pill: `window.cams = []; window.camDelay = 0; window.said = []; { const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async c => { const wait = camDelay; if (wait) await new Promise(r => setTimeout(r, wait)); const s = await real(c); cams.push(s); return s; };
    new MutationObserver(() => { const now = [...document.querySelectorAll('.pill:not([hidden]) :is(p.text, button)')].filter(e => !e.closest('[hidden]')).map(e => e.textContent).join(' | '); if (said.at(-1) !== now) said.push(now); }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true }); } void 0`,
  review: `window.signstroke.on('review:open', d => { const b = d.clip?.bytes, click = () => new MouseEvent('click', { bubbles: true, composed: true, cancelable: true, detail: 1 }), press = e => { document.getElementById('root').shadowRoot.querySelector('button.wide')?.dispatchEvent(e); }, first = click();
    window.gotClip = b ? { bytes: b.byteLength, mp4: String.fromCharCode(...b.slice(4, 8)) === 'ftyp', kind: d.clip.source.kind, sent: d.sent } : null;
    requestAnimationFrame(() => requestAnimationFrame(() => { window.openedAt = performance.now(); setTimeout(() => { press(first); window.held = true; }, 620); }));
    setTimeout(() => { if (performance.now() - window.openedAt > 500) return; window.early = true; press(click()); }, 100); }); void 0`,
};

export async function boot(o: { consent?: boolean; byPerson?: boolean } = {}): Promise<void> {
  mkdirSync(plan.userData, { recursive: true }); mkdirSync(plan.out, { recursive: true });
  if (o.consent !== false) writeFileSync(join(plan.userData, 'settings.json'), JSON.stringify({ trigger: 'win', consentAt: '2026-12-31T00:00:00.000Z', startAtLogin: false }));
  // Not use-fake-ui-for-media-stream: it answers before our own permission handlers do.
  app.commandLine.appendSwitch('use-fake-device-for-media-stream'); if (plan.clip) app.commandLine.appendSwitch('use-file-for-fake-video-capture', plan.clip.camera);
  app.on('browser-window-created', (_e, w) => {
    w.setSkipTaskbar(true);
    w.setBounds = b => { // stays off the screen: the owner is working
      const want = topCentre(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, LIMITS.pillSize);
      places.push({ at: b, right: JSON.stringify(b) === JSON.stringify(want) });
    };
    for (const f of ['show', 'focus', 'moveTop'] as const) w[f] = () => { check(`RULE focus: ${f}() was called on a window`, false); };
    w.webContents.on('dom-ready', () => { const code = INSIDE[pageName(w)]; if (code) void w.webContents.mainFrame.executeJavaScript(code); }); // not webContents.executeJavaScript: that waits for the load to end
    w.webContents.on('render-process-gone', (_g, d) => { ended.push({ page: pageName(w), reason: d.reason }); });
    w.webContents.on('console-message', e => { void report('page', { message: e.message }); });
  });
  running = await runApp({ argv: ['electron', '.', `--api=${plan.api}`, ...(o.byPerson ? [] : ['--at-login'])], parts, userData: plan.userData });
  if (!app.commandLine.hasSwitch('use-fake-device-for-media-stream')) throw new Error('refusing to touch a real camera');
  await until('the helper', () => running.ctx().helper === 'up');
}
export const tracksEnded = (): Promise<boolean> => js<boolean>('pill', `cams.length > 0 && cams.every(s => s.getTracks().every(t => t.readyState === 'ended'))`);

// ---------- Looking and pressing ----------

export async function until(what: string, test: () => unknown, ms = 9_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (await (async () => test())().catch(() => false)) return; // a page that loads again after a crash cannot answer
  const pill = await pillText().catch(() => '?');
  throw new Error(`waited ${ms} ms for ${what}. State ${running.ctx().state}, helper ${running.ctx().helper}, pill "${pill}"`);
}
export async function js<T>(name: Page, code: string): Promise<T> {
  const w = running.window(name); if (!w) throw new Error(`${name} is not open`);
  const page = w.webContents; if (page.isCrashed()) throw new Error(`${name} is loading again`);
  let timer: ReturnType<typeof setTimeout> | undefined, gone = (): void => {}; // a page that hangs or ends never answers
  const late = new Promise<never>((_ok, no) => { gone = () => { no(new Error(`${name} does not answer`)); }; timer = setTimeout(gone, 5_000); page.once('render-process-gone', gone); });
  try { return await Promise.race([page.executeJavaScript(code) as Promise<T>, late]); } finally { clearTimeout(timer); if (!w.isDestroyed()) page.off('render-process-gone', gone); }
}
function noScore(text: string): string { if (SCORE.test(text)) check('RULE score: a score is on the screen', false, text); return text; }
export const pillText = async (): Promise<string> => noScore(await js<string>('pill', `[...document.querySelectorAll('.pill:not([hidden]) p:not([hidden])')].map(e => e.textContent).filter(Boolean).join(' | ')`));
export const pillButtons = (): Promise<string[]> => js<string[]>('pill', `[...document.querySelectorAll('.pill:not([hidden]) button')].filter(b => !b.closest('[hidden]')).map(b => b.textContent)`);
/** Waits for these words, and for exactly these buttons when they are given. */
export async function pillSays(name: string, words: string, actions?: NoticeAction[], ms?: number): Promise<void> {
  await until(`"${words}"`, async () => (await pillText()).split(' | ').includes(words), ms);
  if (!actions) { check(name, true, words); return; }
  const have = await pillButtons(), want = actions.map(a => WORDS.actions[a]);
  check(name, have.join() === want.join(), { words, buttons: have, ...(have.join() === want.join() ? {} : { want }) });
}
export async function pillClick(action: NoticeAction): Promise<void> {
  const label = JSON.stringify(WORDS.actions[action]); if (action !== 'cancel') await sleep(620); // a new button ignores clicks at first
  if (!await js<boolean>('pill', `(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent === ${label} && !b.closest('[hidden]')); b?.click(); return Boolean(b); })()`)) throw new Error(`the pill has no button ${label}`);
}
export const reviewJs = <T>(code: string): Promise<T> => js<T>('review', `(root => { ${code} })(document.getElementById('root').shadowRoot)`);
export async function reviewOpen(): Promise<void> {
  await until('the review', async () => state() === 'review' && running.window('review')?.isVisible() && await reviewJs<boolean>(`return Boolean(root?.querySelector('h1'))`)).catch(async (e: unknown) => {
    const w = running.window('review'); let page = 'none'; if (w) page = await Promise.race([w.webContents.executeJavaScript('JSON.stringify([document.readyState, document.documentElement.dataset.ready, Math.round(performance.now())])').then(String, x => `error ${String(x)}`), sleep(3_000).then(() => 'no answer')]);
    throw new Error(`${(e as Error).message} window ${w ? `yes, shown ${w.isVisible()}, loading ${w.webContents.isLoading()}, process ${w.webContents.getOSProcessId()}, page ${page}` : 'no'}`);
  });
  noScore(await reviewJs<string>(`return root.textContent`));
}
export const reviewGone = (): Promise<void> => until('the review to close', () => running.window('review') === null);
/** The English that Type it would type now. */
export const reviewEnglish = (): Promise<string> => reviewJs<string>(`const e = root.querySelector('textarea'); return e.hidden ? root.querySelector('div.english').textContent : e.value`);
export const reviewHas = (label: string): Promise<boolean> => reviewJs<boolean>(`return [...root.querySelectorAll('button')].some(b => b.textContent === ${JSON.stringify(label)} && !b.closest('[hidden]'))`);
export function approve(text: string): void { approved.push({ run: running.ctx().run, text: cleanText(text) }); }
/** A mouse click (detail 1): the page ignores keyboard clicks in its first 600 ms. times: more clicks in one go. */
export async function reviewClick(label: string, times = 1): Promise<void> {
  if (label === WORDS.review.type) approve(await reviewEnglish());
  await js('review', `(async () => { const wait = ms => new Promise(r => setTimeout(r, ms)); while (!window.openedAt) await wait(10); await wait(Math.max(0, 650 - (performance.now() - openedAt))); })()`); // a person has to look first. Earlier clicks are blocked, see INSIDE
  const found = await reviewJs<boolean>(`const b = [...root.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(label)} && !b.closest('[hidden]') && !b.disabled);
    for (let i = 0; i < ${times}; i++) b?.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, cancelable: true, detail: 1 })); return Boolean(b)`);
  if (!found) throw new Error(`the review has no button "${label}" to press`);
}
export const reviewResult = (): Promise<string> => reviewJs<string>(`const e = root.querySelector('#result'); return e.closest('[hidden]') ? '' : e.textContent`);
export const reviewSays = (words: string): Promise<void> => until(`the review to say "${words}"`, async () => (await reviewResult()).includes(words));
export async function edit(text: string): Promise<void> {
  await reviewClick(WORDS.review.edit);
  await reviewJs(`const e = root.querySelector('textarea'); e.value = ${JSON.stringify(text)}; e.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }))`);
}
export function trayClick(label: string, inside?: string): void {
  const all = running.tray(), menu = inside ? all.find(i => i.label === inside)?.submenu : all, i = Array.isArray(menu) ? menu.find(x => x.label === label) : undefined;
  if (!i?.click || i.enabled === false) throw new Error(`the tray does not offer "${label}"`);
  (i.click as () => void)();
}
export async function shot(name: Page, file: string): Promise<void> {
  await js(name, `new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 250))))`); // what was just written is painted now
  const image = await running.window(name)?.webContents.capturePage();
  check(`picture ${file}`, image && !image.isEmpty(), image?.getSize());
  if (image) writeFileSync(join(plan.out, `${file}.png`), image.toPNG());
}

/** The clip that the review page really received. It must be the one of this run, or of the last message. */
export async function clipShown(name: string, kind: 'camera' | 'sample', sent = false): Promise<void> {
  const c = running.ctx(), have = await js<{ bytes: number; mp4: boolean; kind: string; sent: boolean } | null>('review', `window.gotClip ?? null`), want = (sent ? c.last?.clip : c.clip)?.bytes.byteLength;
  check(`clip in the review: ${name}`, have?.mp4 && have.bytes === want && have.kind === kind && have.sent === sent, have ?? 'no clip');
}
/** What the X in the title bar sends: a real WM_SYSCOMMAND from another process, to our own window. Takes no focus and presses no key. */
export async function titleBarClose(name: Page): Promise<void> {
  const h = running.window(name)?.getNativeWindowHandle(); if (!h) throw new Error(`${name} is not open`);
  const code = `$t = Add-Type -PassThru -Name U -Namespace H -MemberDefinition '[DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'; if (-not $t::PostMessage([IntPtr]${handleText(h)}, 0x112, [IntPtr]0xF060, [IntPtr]0)) { exit 1 }`;
  await promisify(execFile)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', code], { windowsHide: true });
}

// ---------- Pages that hang or are gone ----------

export const pidOf = (name: Page): number => { const w = running.window(name); if (!w) throw new Error(`${name} is not open`); return w.webContents.getOSProcessId(); };
export const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } }; // signal 0 only asks
/** Blocks the pill's thread for ever, with the camera on. Returns its process id: the only thing that can still be seen from outside. */
export async function hang(): Promise<number> {
  const pid = pidOf('pill'); if (await tracksEnded()) throw new Error('the camera should be on');
  await js('pill', `setTimeout(() => { for (;;); }, 0); void 0`); await sleep(50);
  const answer: unknown = await Promise.race([running.window('pill')?.webContents.executeJavaScript('1'), sleep(300)]);
  check('the pill really hangs, camera on', answer === undefined && alive(pid)); return pid;
}
/** Its process had the camera. When that has ended, the camera is free, whatever the page would say. */
export async function cameraFreed(name: string, pid: number, from: number, ms: number): Promise<void> {
  await until(`${name}: the end of the page that hangs`, () => !alive(pid), ms + 3_000); const took = Date.now() - from;
  check(`${name}: the camera is off in time, its process is gone`, took <= ms, took);
}
export const pageBack = (old: number): Promise<void> => until('the pill page to be back', async () => pidOf('pill') !== old && await js<boolean>('pill', `document.documentElement.dataset.ready === 'yes' && Array.isArray(window.cams)`));
export function crash(name: Page): void { running.window(name)?.webContents.forcefullyCrashRenderer(); }

// ---------- Steps ----------

export async function record(ms = 800): Promise<void> { keys.press(); await until('recording', () => state() === 'recording'); await sleep(ms); }
export async function sign(ms?: number): Promise<void> { await record(ms); keys.tap(); await until('the end of the recording', () => state() !== 'recording'); }
/** The app must be free again: a start reaches the camera, and Esc ends it. */
export async function readyAgain(after: string): Promise<void> {
  keys.press(); await until(`a new start after ${after}`, () => state() === 'recording');
  keys.esc(); await until('cancelled', () => state() === 'notice'); check(`ready again after ${after}`, true);
}
export const lock = (): void => { powerMonitor.emit('lock-screen'); };

/** The real way out. run.mjs measures the time from here to the end of the process. */
export async function quit(): Promise<void> {
  if (BrowserWindow.getFocusedWindow()) check('RULE focus: one of our windows has the focus', false);
  await report('done'); await report('quit');
  const from = Date.now(); app.on('quit', () => { writeFileSync(join(plan.out, `${plan.part}-quit.txt`), String(Date.now() - from)); }); // our own share, without Windows ending the process
  app.quit();
}
