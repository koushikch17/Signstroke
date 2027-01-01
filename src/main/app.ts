// Joins the machine, the helper, our server and the windows. index.ts starts it; the test harness starts it with its own parts.
// Nothing here may log an event, an effect, text, a token, a handle or a clip. Use log(): our words and an error's name only.
import { app, BrowserWindow, clipboard, globalShortcut, ipcMain, Menu, nativeImage, net, powerMonitor, safeStorage, session, shell, systemPreferences, Tray } from 'electron';
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Calls } from '../../contracts/ipc.ts';
import type { SampleId } from '../../contracts/types.ts';
import { WORDS } from '../../contracts/words.ts';
import { cleanText, decide } from '../gate/index.ts';
import { loginItem, opensWindow } from './start.ts';
import { apiBase } from './api-base.ts';
import { createDispatcher, type Sent } from './dispatcher.ts';
import { createEffects, type Effects } from './effects.ts';
import { callId, CHANNELS, readCall, type Page, type Read } from './guards.ts';
import { createHelper, helperPath, type HelperEvent, type HelperOptions } from './helper.ts';
import { initial, type Ctx } from './machine.ts';
import { pageUrl, registerScheme, servePages } from './pages.ts';
import { loadManifest, loadReply } from './samples.ts';
import { createService } from './service.ts';
import { createSettingsFile, createTokenStore, parseSettings, type Safe } from './store.ts';
import { TRAY_PNG } from './icon.ts';
import { trayTemplate, type TrayEvent } from './tray.ts';
import { create, createPill, createReview, createWelcome, load, pageOf, windowOf, type Show } from './windows.ts';

const MAC = process.platform === 'darwin';
/** On a Mac the token stays in memory: for an unsigned app macOS would ask for the login password after each new version. A new token is free. */
const NO_KEYCHAIN: Safe = { isAsyncEncryptionAvailable: async () => false, encryptStringAsync: () => Promise.reject(new Error('unused')), decryptStringAsync: () => Promise.reject(new Error('unused')) };

/** What touches the user's desktop. */
export interface Parts {
  spawn: HelperOptions['spawn'];
  show: Show;
  focused(w: BrowserWindow): boolean;
  /** False: Windows did not give us the shortcut. The tray still works. */
  hotkey(press: () => void): boolean;
  copy(text: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  tray: boolean;
  /** macOS asks its own question about the camera, once. Not used on Windows. */
  askCamera(): Promise<boolean>;
  mac: boolean;
  /** A small message from Windows beside the clock. A Mac has none. */
  tell(tray: Tray | null, title: string, text: string): void;
}
export const realParts: Parts = {
  spawn: (exe, args, options) => (MAC ? spawn(exe, args, { stdio: ['pipe', 'pipe', 'inherit'] }) : spawn(exe, args, options)), // the Mac helper says fixed words on its error output, for the test log
  show: (w, how) => { if (how === 'inactive') w.showInactive(); else { w.show(); w.focus(); } },
  focused: w => w.isFocused(),
  hotkey: press => globalShortcut.register('Control+Alt+S', press),
  copy: async text => { await clipboard.writeText(text); },
  openExternal: url => shell.openExternal(url),
  tray: true,
  askCamera: () => systemPreferences.askForMediaAccess('camera'), mac: MAC,
  tell: (tray, title, content) => { if (!MAC) tray?.displayBalloon({ title, content, iconType: 'info', noSound: true }); },
};
export interface AppOptions { argv: readonly string[]; parts: Parts; /** Another folder for settings and token. */ userData?: string }
/** For the harness. index.ts does not use it. */
export interface Running { ctx(): Ctx; dispatch(e: Sent): void; press(): void; window(name: Page): BrowserWindow | null; tray(): Electron.MenuItemConstructorOptions[]; openWelcome(): void }

const CAMERA_SETTINGS = MAC ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera' : 'ms-settings:privacy-webcam', REPEAT_MS = 700, QUIT_MS = 1_000;

/** An error's code or name, never its message. */
export function nameOf(e: unknown): string {
  const code: unknown = e instanceof Error && 'code' in e ? e.code : undefined;
  return [code, e instanceof Error ? e.name : undefined].find((s): s is string => typeof s === 'string' && /^\w{1,40}$/.test(s)) ?? 'unknown';
}
const log = (words: string, e: unknown): void => { console.error(`${words}: ${nameOf(e)}`); };

function fromHelper(e: HelperEvent, welcomeFront: boolean): Sent {
  switch (e.type) {
    case 'ready': return { type: 'helper:ready' };
    case 'stop': return { type: 'helper:stop' };
    case 'cancel': return { type: 'helper:cancel' };
    case 'busy': return { type: 'helper:busy' };
    case 'start': return { type: 'helper:start', id: e.id, hwnd: e.hwnd, app: e.app, elevated: e.elevated, welcomeFront };
    case 'listening': return { type: 'helper:listening', id: e.id };
    case 'target': return { type: 'helper:target', id: e.id, hwnd: e.hwnd, app: e.app, elevated: e.elevated };
    case 'error': return { type: 'helper:error', why: e.why };
    case 'exit': return { type: 'helper:exit', gaveUp: e.gaveUp };
  }
}

/** Call before Electron is ready. */
export async function runApp({ argv, parts, userData }: AppOptions): Promise<Running> {
  const smoke = argv.includes('--smoke'), base = apiBase(argv, app.isPackaged);
  if (userData !== undefined) app.setPath('userData', userData);
  registerScheme();
  app.commandLine.appendSwitch('enable-unsafe-swiftshader'); // hand tracking needs WebGL, even on a PC without a graphics chip
  app.commandLine.appendSwitch('disable-accelerated-video-encode'); // Windows' hardware encoder needs seconds to wake and loses the first pictures
  // No reload or developer tools keys. A Mac needs the Edit menu for Cmd+C and Cmd+V.
  Menu.setApplicationMenu(MAC ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]) : null);
  process.on('uncaughtException', e => { log('unexpected error', e); }); // Electron's own box would show the message
  process.on('unhandledRejection', e => { log('unexpected error', e); });
  app.on('window-all-closed', () => { /* the tray keeps the app alive */ });
  app.on('web-contents-created', (_event, page) => {
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.on('will-navigate', e => { e.preventDefault(); });
    page.on('will-frame-navigate', e => { e.preventDefault(); });
    page.on('will-attach-webview', e => { e.preventDefault(); });
  });
  await app.whenReady();
  servePages();

  // ----- parts -----
  const dir = app.getPath('userData'), samplesDir = join(__dirname, '..', 'ui', 'samples');
  mkdirSync(dir, { recursive: true });
  const file = createSettingsFile(join(dir, 'settings.json')), settings = smoke ? parseSettings('') : file.load();
  const samples = loadManifest(samplesDir), ids: SampleId[] = samples.map(s => s.id);
  const helper = smoke ? null : createHelper({
    spawn: parts.spawn, exe: helperPath(app.isPackaged, process.resourcesPath, app.getAppPath()), trigger: settings.trigger, pid: process.pid, keysTest: !app.isPackaged && argv.includes('--keys-test'),
  });
  const service = smoke ? null : createService({ base, fetch: (url, init) => net.fetch(url, init), store: createTokenStore(join(dir, 'token'), MAC ? NO_KEYCHAIN : safeStorage) });

  let effects: Effects, tray: Tray | null = null, shownMenu = '', atLogin = settings.startAtLogin, hadConsent = settings.consentAt !== null, quitting = false, pressedAt = 0, agreedNow = false;
  const { dispatch, ctx } = createDispatcher({
    ctx: initial({ settings, recorded: samples.filter(s => s.reply !== null).map(s => s.id) }),
    deps: { decide, cleanText },
    run: e => { effects.run(e); },
    failed: (kind, e) => { log(`${kind} failed`, e); },
    done: c => {
      // The machine says review:close when it ends a review. If the page said Discard while its text was being typed, it does not: close the window here.
      const open = review?.run() ?? null;
      if (open !== null && c.state !== 'review' && !(c.state === 'typing' && c.fromReview)) { effects.reviewGone(open); review?.close(open); }
      showTray();
    },
  });
  if (smoke) { serveCalls(); allowCamera(); await smokeTest(); }

  const pill = createPill({ show: parts.show, failed: log, crashed: () => { dispatch({ type: 'capture:failed', run: ctx().run, code: 'bad_clip' }); } });
  const review = createReview({ show: parts.show, failed: log, closed: run => { effects.reviewGone(run); dispatch({ type: 'review:discard', run }); }, broke: run => { effects.reviewGone(run); dispatch({ type: 'review:failed', run }); } });
  const welcome = createWelcome({
    show: parts.show, focused: parts.focused, failed: log,
    closed: () => { // once, after the first "I agree": without a word it would look as if the app had ended
      if (!agreedNow || quitting || ctx().settings.consentAt === null) return;
      agreedNow = false; parts.tell(tray, WORDS.welcome.stillRunning, WORDS.welcome.stillRunningHow(ctx().settings.trigger));
    },
  });
  /** macOS asks once, right after the consent, or at the first recording. Afterwards the answer comes at once. */
  let question: Promise<boolean> | null = null;
  const askCamera = (): Promise<boolean> => question ??= parts.askCamera().catch(() => false).finally(() => { question = null; });
  effects = createEffects({
    cameraQuestion: () => (parts.mac && ctx().source.kind === 'camera' ? askCamera() : null),
    helper, service, pill, review, dispatch, mac: MAC,
    later: (f, ms) => { setTimeout(f, ms); },
    welcome: { open: () => { welcome.open(); }, practice: text => welcome.practice(text) },
    copy: text => { parts.copy(text).catch((e: unknown) => { log('copy failed', e); }); },
    cameraSettings: () => { parts.openExternal(CAMERA_SETTINGS).catch((e: unknown) => { log('settings did not open', e); }); },
    save: s => {
      if (app.isPackaged && s.startAtLogin !== atLogin) app.setLoginItemSettings(loginItem(s.startAtLogin));
      if (s.consentAt !== null && !hadConsent) { agreedNow = true; if (parts.mac) void askCamera(); }
      hadConsent = s.consentAt !== null; atLogin = s.startAtLogin; file.save(s);
    },
    reply: id => loadReply(samplesDir, samples.find(s => s.id === id)),
    wipe: what => { if (what === 'all') pill.forget(); },
  });
  serveCalls(); allowCamera();

  // ----- calls from the windows -----
  function serveCalls(): void {
    const answers: { [K in keyof Calls]: (d: Read[K]) => Calls[K]['out'] | Promise<Calls[K]['out']> } = {
      'capture:live': d => { dispatch({ type: 'capture:live', run: d.id }); },
      'capture:autostop': d => { dispatch({ type: 'capture:autostop', run: d.id, reason: d.reason }); },
      'capture:done': d => { dispatch({ type: 'capture:done', run: d.id, clip: d.clip, facts: d.facts, frames: d.frames, uuid: crypto.randomUUID() }); },
      'capture:hands': d => { dispatch({ type: 'capture:hands', run: d.id, frames: d.frames, last: d.last }); },
      'capture:failed': d => { dispatch({ type: 'capture:failed', run: d.id, code: d.code }); },
      'notice:action': d => { dispatch({ type: 'action', action: d.action, welcomeFront: welcome.front() }); },
      'review:type': d => effects.typeCall(d.id, d.text),
      'review:copy': d => { dispatch({ type: 'review:copy', run: d.id, text: d.text }); },
      'review:again': d => { dispatch({ type: 'review:again', run: d.id }); },
      'review:discard': d => { dispatch({ type: 'review:discard', run: d.id }); },
      'sample:start': d => { dispatch({ type: 'sample', sample: d.sample, from: 'welcome', welcomeFront: welcome.front() }); },
      'judge:code': d => service?.judgeCode(d.code) ?? false,
      'welcome:close': () => { welcome.close(); },
      'settings:get': () => ctx().settings,
      'settings:set': patch => { if (Object.keys(patch).length) dispatch({ type: 'settings:set', patch }); return ctx().settings; },
    };
    /** A refused call changes nothing and says nothing. */
    const refused = (name: keyof Calls, from: Page | null): unknown => (name === 'review:type' ? 'error' : name === 'judge:code' ? false : name.startsWith('settings:') ? from ? ctx().settings : parseSettings('') : undefined);
    const serve = <K extends keyof Calls>(name: K): void => {
      ipcMain.handle(name, (event, raw: unknown) => {
        const from = pageOf(event), data = from && readCall(name, raw, from, Date.now());
        if (data) return answers[name](data);
        const id = name === 'capture:done' && from === 'pill' ? callId(raw) : null;
        if (id !== null) dispatch({ type: 'capture:failed', run: id, code: 'bad_clip' }); // else he would wait 90 s for a clip we threw away
        return refused(name, from);
      });
    };
    for (const name of CHANNELS) serve(name);
  }

  /** The camera, picture only, for the pill page, and only with consent. Nothing else. */
  function allowCamera(): void {
    const pillPage = (page: Electron.WebContents | null, d: { isMainFrame: boolean; requestingUrl?: string }): boolean =>
      page !== null && page === windowOf('pill')?.webContents && d.isMainFrame && (d.requestingUrl === undefined || d.requestingUrl === pageUrl('pill')) && ctx().settings.consentAt !== null;
    session.defaultSession.setPermissionRequestHandler((page, permission, answer, d) => {
      const types = 'mediaTypes' in d ? d.mediaTypes ?? [] : [];
      const ours = permission === 'media' && types.length > 0 && types.every(t => t === 'video') && pillPage(page, d);
      if (ours && parts.mac) askCamera().then(answer, () => { answer(false); }); else answer(ours); // macOS asks its own question, once
    });
    session.defaultSession.setPermissionCheckHandler((page, permission, _origin, d) => permission === 'media' && d.mediaType === 'video' && pillPage(page, d));
    session.defaultSession.setDevicePermissionHandler(() => false);
  }

  // ----- smoke -----
  async function smokeTest(): Promise<never> {
    for (const name of ['pill', 'review', 'welcome'] as const) {
      const w = create(name); await load(w, name);
      const trigger: unknown = await w.webContents.executeJavaScript(`window.signstroke.call('settings:get').then(s => s.trigger)`);
      if (trigger !== settings.trigger) throw new Error(`${name} page did not start`);
      console.log(`${name} ready`);
    }
    console.log('app ready'); app.exit(0);
    return new Promise(() => { /* the app is ending */ });
  }

  // ----- tray -----
  function send(e: TrayEvent): void {
    const welcomeFront = welcome.front();
    if (e.type === 'hotkey') dispatch({ type: 'hotkey', welcomeFront });
    else if (e.type === 'sample') dispatch({ type: 'sample', sample: e.sample, from: 'tray', welcomeFront });
    else if (e.type === 'tray') dispatch({ type: 'tray', item: e.item, welcomeFront });
    else dispatch(e);
  }
  const template = (): Electron.MenuItemConstructorOptions[] => trayTemplate({ ctx: ctx(), samples: ids, send, open: () => { welcome.open(); }, quit: () => { app.quit(); } });
  function showTray(): void {
    if (!tray || quitting) return;
    const items = template(), key = JSON.stringify(items);
    if (key !== shownMenu) { shownMenu = key; tray.setContextMenu(Menu.buildFromTemplate(items)); } // only when it changed: a new menu closes an open one
  }
  if (parts.tray) {
    const icon = nativeImage.createEmpty();
    for (const { scaleFactor, png } of TRAY_PNG) icon.addRepresentation({ scaleFactor, dataURL: `data:image/png;base64,${png}` });
    tray = new Tray(icon); tray.setToolTip(WORDS.appName);
    tray.on('click', () => { tray?.popUpContextMenu(); });
    showTray();
  }

  // ----- shortcut, helper, power, second start, end -----
  /** A held key repeats: only the first press counts. */
  function press(): void {
    const now = Date.now(), again = now - pressedAt < REPEAT_MS; pressedAt = now;
    if (MAC && !again) console.log('second shortcut: pressed'); // for the test of the finished zip: did macOS pass the press on to us
    if (!again) dispatch({ type: 'hotkey', welcomeFront: welcome.front() });
  }
  try { if (!parts.hotkey(press)) console.error('the second shortcut is taken by another app'); } catch (e) { log('the second shortcut failed', e); }
  helper?.on(e => { dispatch(fromHelper(e, welcome.front())); });
  powerMonitor.on('suspend', () => { dispatch({ type: 'away' }); });
  powerMonitor.on('lock-screen', () => { dispatch({ type: 'away' }); });
  app.on('second-instance', (_e, second) => { if (opensWindow(second, ctx().settings.consentAt !== null)) welcome.open(); });
  app.on('activate', () => { welcome.open(); }); // a Mac: started again by a person while it runs
  app.on('before-quit', e => {
    e.preventDefault(); if (quitting) return;
    quitting = true; dispatch({ type: 'quit' });
    void Promise.race([effects.ended(), new Promise(r => setTimeout(r, QUIT_MS))]).then(() => { tray?.destroy(); globalShortcut.unregisterAll(); app.exit(0); });
  });

  await pill.ready;
  helper?.start();
  if (opensWindow(argv, settings.consentAt !== null)) welcome.open();
  // Version 0.1.0 set the start at login without our word. True only for that old entry, and only while it is switched on in Windows.
  if (app.isPackaged && settings.startAtLogin) { const old = app.getLoginItemSettings(); if (old.openAtLogin && old.executableWillLaunchAtLogin) app.setLoginItemSettings(loginItem(true)); }
  console.log('app ready');
  return { ctx, dispatch, press, window: windowOf, tray: template, openWelcome: () => { welcome.open(); } };
}
