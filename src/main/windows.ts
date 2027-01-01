// The three windows. Each one only ever shows its own page. Main never focuses the pill.
import { BrowserWindow, screen, type BrowserWindowConstructorOptions, type IpcMainInvokeEvent } from 'electron';
import type { Events } from '../../contracts/ipc.ts';
import { LIMITS } from '../../contracts/limits.ts';
import { WORDS } from '../../contracts/words.ts';
import { reviewSize } from '../review/size.ts';
import { handleText, topCentre, type Page } from './guards.ts';
import { pageUrl, webPreferences } from './pages.ts';

/** front: an ordinary window the user asked for. inactive: on screen without taking the focus. */
export type Show = (w: BrowserWindow, how: 'front' | 'inactive') => void;
type Failed = (words: string, error: unknown) => void;

const open = new Map<Page, BrowserWindow>();
export const windowOf = (name: Page): BrowserWindow | null => open.get(name) ?? null;

/** Which of our pages sent this. null: not the main frame of that window, or not our page any more. */
export function pageOf(e: IpcMainInvokeEvent): Page | null {
  for (const [name, w] of open) {
    if (!w.isDestroyed() && w.webContents === e.sender) return e.senderFrame && e.senderFrame.parent === null && e.senderFrame.url === pageUrl(name) ? name : null;
  }
  return null;
}

export function create(name: Page, options: BrowserWindowConstructorOptions = {}): BrowserWindow {
  const w = new BrowserWindow({ title: WORDS.appName, show: false, ...options, webPreferences });
  open.set(name, w);
  w.on('closed', () => { if (open.get(name) === w) open.delete(name); });
  return w;
}
/** Gives the page exactly this size. On a screen whose scale is not the main screen's, Electron counts the frame wrong: 766x509 for 760x492. So ask, measure, and ask for that much less. */
function fit(w: BrowserWindow, size: { width: number; height: number }): void {
  w.setContentSize(size.width, size.height);
  const [width = size.width, height = size.height] = w.getContentSize();
  if (width !== size.width || height !== size.height) w.setContentSize(2 * size.width - width, 2 * size.height - height);
}
/**
 * A Mac can call a window covered when it has just opened, and Chromium then paints nothing: on GitHub's macOS 26 the first page stayed white.
 * Without background throttling a page always counts as visible. On again before show(), for the reason in createPill.
 */
function showPainted(show: Show, w: BrowserWindow, how: 'front' | 'inactive'): void {
  const mac = process.platform === 'darwin';
  if (mac) w.webContents.setBackgroundThrottling(true);
  show(w, how);
  if (mac) w.webContents.setBackgroundThrottling(false);
}
/** Loads the page and waits until its script says it is ready. */
export async function load(w: BrowserWindow, name: Page): Promise<void> {
  await w.loadURL(pageUrl(name));
  const ready: unknown = await w.webContents.executeJavaScript(`(async () => {
    for (let i = 0; i < 200 && document.documentElement.dataset.ready !== 'yes'; i++) await new Promise(r => setTimeout(r, 25));
    return document.documentElement.dataset.ready === 'yes';
  })()`);
  if (ready !== true) throw new Error('page is not ready');
}
/** Without native code we do not know the target window's screen. The screen with the mouse pointer is the best guess. */
const workArea = (): Electron.Rectangle => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;

// ---------- Pill ----------

export interface Pill {
  /** Settles when the page first works. */
  ready: Promise<void>;
  state(show: boolean, data: Events['state']): void;
  send<K extends 'capture:start' | 'capture:stop' | 'capture:cancel'>(name: K, data: Events[K]): void;
  /** Ends the page's process, which frees the camera even when the page hangs, and loads it again. What is sent meanwhile waits. */
  reload(): void;
  /** Drops the last notice, which can hold text. */
  forget(): void;
}
/** ALIVE: a page that has not answered by then hangs. GONE: only in case Electron never says that the process ended. It needs up to 1.2 s on a busy PC, and a load before that fails. */
const ALIVE_MS = 2_000, GONE_MS = 5_000, LOAD_TRIES = 5;
/** Made hidden at the start and used again each time. crashed: the page is loading again; what it recorded is lost. */
export function createPill(o: { show: Show; crashed(): void; failed: Failed }): Pill {
  const w = create('pill', {
    ...LIMITS.pillSize, frame: false, transparent: true, focusable: false, skipTaskbar: true, resizable: false, maximizable: false, minimizable: false, fullscreenable: false, hasShadow: false,
  });
  w.setAlwaysOnTop(true, 'screen-saver');
  w.on('close', e => { e.preventDefault(); }); // only quitting ends it, and app.exit does not ask
  let works = false, ours = false, turn = 0, visible = false, latest: Events['state'] | null = null, queue: (() => void)[] = [];

  async function start(): Promise<void> {
    const mine = ++turn;
    try { await load(w, 'pill'); } catch (e) { if (mine === turn) throw e; }
    if (mine !== turn) return; // a newer load took over
    works = true;
    const waiting = queue; queue = [];
    for (const f of waiting) f();
    if (latest) w.webContents.send('state', latest); // last: capture:start sets the page back to "Get ready"
  }
  function loadAgain(tries = 1): void {
    const from = turn;
    setTimeout(() => {
      if (w.isDestroyed() || from !== turn) return;
      start().catch((e: unknown) => { if (tries < LOAD_TRIES) loadAgain(tries + 1); else o.failed('pill did not load again', e); });
    }, 300);
  }
  function gone(): void {
    const known = ours; ours = false; works = false; turn++;
    if (!known) queue = [];
    loadAgain(); if (!known) o.crashed(); // known: main has told him already, and a new run can be waiting in the queue
  }
  w.webContents.on('render-process-gone', gone);
  /** Ends the page's process, which frees the camera. reload() of Electron would wait for a page that hangs. */
  function end(known: boolean): void {
    works = false; ours = known; const mine = ++turn; // turn: a load that finishes just now must not count
    if (w.webContents.getOSProcessId() === 0) { gone(); return; } // still loading, no process yet: nothing to end, and Electron would say nothing
    w.webContents.forcefullyCrashRenderer();
    setTimeout(() => { if (mine === turn && !w.isDestroyed()) gone(); }, GONE_MS);
  }
  /** A page that hangs does not obey capture:cancel. Then it ends as in a crash: a new run that was already sent to it is lost too, and he is told. */
  function checkAlive(): void {
    const asked = turn; let answered = false; const yes = (): void => { answered = true; };
    w.webContents.executeJavaScript('0').then(yes, yes);
    setTimeout(() => { if (!answered && asked === turn && !w.isDestroyed()) end(false); }, ALIVE_MS);
  }
  return {
    ready: start(),
    state(show, data) {
      const fresh = show && (!visible || (data.state === 'preparing' && latest?.state !== 'preparing')); // a new run can be on another screen
      latest = data;
      if (works) w.webContents.send('state', data);
      if (!show && visible) w.hide();
      visible = show;
      if (!fresh) return;
      const place = topCentre(workArea(), LIMITS.pillSize);
      w.setBounds(place); w.setBounds(place); // twice: the first move to a screen with another scale changes the size
      // Chromium takes its mouse layer away when the window hides. With backgroundThrottling off it does not bring it back, and then every real click after the first hide is lost.
      w.webContents.setBackgroundThrottling(true); o.show(w, 'inactive'); w.webContents.setBackgroundThrottling(false);
    },
    send(name, data) { const f = (): void => { w.webContents.send(name, data); if (name === 'capture:cancel') checkAlive(); }; if (works) f(); else queue.push(f); },
    reload() {
      queue = []; works = false;
      if (w.isDestroyed() || w.webContents.isCrashed()) return; // gone already: it is loading again
      end(true);
    },
    forget() { latest = null; queue = []; },
  };
}

// ---------- Review ----------

export interface Review {
  open(run: number, data: Events['review:open']): void;
  shown(run: number): Promise<boolean>;
  handle(): string | null; focus(): void; close(run: number): void;
  /** The run of the window that is open now. */
  run(): number | null;
}
/** closed: he used the title bar. broke: its page did not load, or crashed. Neither is called for close(). */
export function createReview(o: { show: Show; closed(run: number): void; broke(run: number): void; failed: Failed }): Review {
  interface Slot { run: number; w: BrowserWindow; shown: Promise<boolean> }
  let slot: Slot | null = null;
  function close(run: number): void { const s = slot; if (s?.run !== run) return; slot = null; if (!s.w.isDestroyed()) s.w.destroy(); }
  return {
    close,
    run: () => slot?.run ?? null,
    shown: async run => (slot?.run === run ? slot.shown : false),
    handle: () => (slot && !slot.w.isDestroyed() ? handleText(slot.w.getNativeWindowHandle()) : null),
    focus() { if (slot && !slot.w.isDestroyed()) showPainted(o.show, slot.w, 'front'); },
    open(run, data) {
      if (slot) close(slot.run);
      const area = workArea(), size = reviewSize(area);
      const w = create('review', {
        ...size, useContentSize: true, x: Math.round(area.x + (area.width - size.width) / 2), y: Math.round(area.y + Math.max(0, area.height - size.height - 32) / 2), minimizable: false, maximizable: false, fullscreenable: false,
      });
      fit(w, size);
      const mine = (): boolean => slot?.w === w;
      let broken = false;
      const gone = new Promise<false>(done => { w.on('closed', () => { done(false); if (mine()) { slot = null; if (broken) o.broke(run); else o.closed(run); } }); });
      const loaded = load(w, 'review').then(() => {
        if (!mine() || w.isDestroyed()) return false;
        w.webContents.send('review:open', data); showPainted(o.show, w, 'inactive'); return true;
      }).catch((e: unknown) => { if (mine()) { o.failed('review did not open', e); broken = true; w.destroy(); } return false; });
      w.webContents.on('render-process-gone', (_e, d) => { if (d.reason === 'clean-exit') return; broken = true; setImmediate(() => { if (!w.isDestroyed()) w.destroy(); }); }); // nothing is typed, and the message stays
      slot = { run, w, shown: Promise.race([loaded, gone]) };
    },
  };
}

// ---------- Welcome ----------

export interface Welcome { open(): void; close(): void; front(): boolean; practice(text: string): boolean }
/** closed: also when the app ends. */
export function createWelcome(o: { show: Show; focused(w: BrowserWindow): boolean; closed(): void; failed: Failed }): Welcome {
  let works = false;
  const now = (): BrowserWindow | null => { const w = windowOf('welcome'); return w && !w.isDestroyed() ? w : null; };
  return {
    open() {
      const old = now();
      if (old) { if (old.isMinimized()) old.restore(); if (works) showPainted(o.show, old, 'front'); return; }
      works = false;
      const w = create('welcome', { ...LIMITS.welcomeSize, useContentSize: true, fullscreenable: false });
      fit(w, LIMITS.welcomeSize);
      const begin = (): void => {
        load(w, 'welcome').then(() => { works = true; showPainted(o.show, w, 'front'); }).catch((e: unknown) => { if (!w.isDestroyed()) { o.failed('welcome did not open', e); w.destroy(); } });
      };
      w.webContents.on('render-process-gone', () => { setImmediate(() => { if (!w.isDestroyed()) w.destroy(); }); });
      w.on('closed', () => { works = false; o.closed(); });
      begin();
    },
    close() { now()?.close(); },
    front: () => { const w = now(); return w !== null && works && o.focused(w); },
    practice(text) { const w = now(); if (!w || !works) return false; w.webContents.send('practice:insert', { text }); return true; },
  };
}
