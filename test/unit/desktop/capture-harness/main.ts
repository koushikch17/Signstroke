// Electron side of the capture harness: runs one part and quits. Start it with run.mjs, which gives every part its own folder.
// It plays the part of src/main with a few lines, uses Chromium's fake camera only, and never takes focus.
import { app, BrowserWindow, ipcMain, session } from 'electron';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Calls, Events, Notice, NoticeAction } from '../../../../contracts/ipc.ts';
import { LIMITS } from '../../../../contracts/limits.ts';
import type { CaptureError, Source, State, Trigger } from '../../../../contracts/types.ts';
import { WORDS } from '../../../../contracts/words.ts';
import { registerScheme, servePages, webPreferences } from '../../../../src/main/pages.ts';
import type { Timing } from './timed-hands.ts';

// No use-fake-ui-for-media-stream: it says yes before our permission handler is asked, so a refusal could not be tested.
// disable-accelerated-video-encode: Windows' hardware encoder needs 3 to 6 s to wake and loses the first pictures. src/main needs it too.
registerScheme();
const [part = '', temp = '', shots = ''] = process.argv.slice(-3);
// The fake camera makes 20 pictures a second. A real one makes 30, which fills the recorder's queue sooner, so first* uses 30.
app.commandLine.appendSwitch('use-fake-device-for-media-stream', part.startsWith('first') ? 'fps=30' : '');
for (const s of ['enable-unsafe-swiftshader', 'disable-accelerated-video-encode']) app.commandLine.appendSwitch(s);
app.setPath('userData', join(temp, 'profile'));

type Name = 'capture:live' | 'capture:autostop' | 'capture:done' | 'capture:failed' | 'notice:action';
type Seen = { [K in Name]: { name: K; at: number; data: Calls[K]['in'] } }[Name];
const EARLY_MS = 500; // loading holds the page once for about 0.3 s; a tap in that moment is answered right after it
const SETTLE_MS = 3000; // the app opens the pill page long before the first use
const seen: Seen[] = [], sleep = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));
let win: BrowserWindow, nextId = 0, allow = true, failures = 0, trigger: Trigger = 'win';

const say = (kind: string, data: object): void => { console.log(`${kind} ${JSON.stringify(data)}`); };
function check(name: string, ok: boolean, info: unknown = ''): void { if (!ok) failures++; say('CHECK', { name, ok, info }); }
const send = <K extends keyof Events>(name: K, data: Events[K]): void => win.webContents.send(name, data);
const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>;
const state = (s: State, notice?: Notice, label?: string): void => send('state', { state: s, ...(notice && { notice }), ...(label && { label }) });
const text = (): Promise<string> => js<string>(`document.querySelector('[role=status]').textContent`);
const hint = (): Promise<string> => js<string>(`document.querySelector('.detail').hidden ? '' : document.querySelector('.detail').textContent`);
/** The signer's own picture: the camera's stream itself, playing, in a plain video element. */
const mirrored = (): Promise<boolean> => js<boolean>(`(v => !v.hidden && !v.paused && v.videoWidth > 0 && v.srcObject === cams.at(-1))(document.querySelector('.mirror'))`);
const tracksEnded = (): Promise<boolean> => js<boolean>(`cams.length > 0 && cams.every(s => s.getTracks().every(t => t.readyState === 'ended'))`);
const forget = (): Promise<unknown> => js(`cams.length = 0; void 0`);

async function until<K extends Name>(name: K, id: number, ms = 6000): Promise<Extract<Seen, { name: K }>> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const hit = seen.find(e => e.name === name && 'id' in e.data && e.data.id === id);
    if (hit) return hit as Extract<Seen, { name: K }>;
    await sleep(10);
  }
  throw new Error(`no ${name} for ${id}. Got: ${seen.map(e => e.name).join(', ')}`);
}
const got = (name: Name, id: number): boolean => seen.some(e => e.name === name && 'id' in e.data && e.data.id === id);

async function open(page: string): Promise<void> {
  const old = win as BrowserWindow | undefined;
  win = new BrowserWindow({
    ...LIMITS.pillSize, x: -4000, y: -4000, show: false, frame: false, transparent: true, focusable: false, skipTaskbar: true, resizable: false, webPreferences,
  });
  win.webContents.on('console-message', e => { say('PAGE', { message: e.message }); });
  await win.loadURL(`app://ui/${page}/index.html`);
  win.showInactive();
  // Keeps every stream the page is given, so we can see that its tracks really ended.
  await js(`window.cams = []; window.realCam = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    window.useCam = f => { navigator.mediaDevices.getUserMedia = async c => { rec.asked = performance.now(); const s = await f(c); rec.opened = performance.now(); cams.push(s); return s; }; }; useCam(realCam);
    window.rec = {}; for (const k of ['start', 'stop']) { const f = MediaRecorder.prototype[k]; MediaRecorder.prototype[k] = function (...a) { rec[k] = performance.now(); if (k === 'start') this.addEventListener('start', () => { rec.lag = performance.now() - rec.start; }); return f.apply(this, a); }; } void 0`);
  old?.destroy();
}
async function shot(name: string): Promise<void> {
  await sleep(250);
  const image = await win.webContents.capturePage();
  check(`screenshot ${name} is not empty`, !image.isEmpty(), image.getSize());
  writeFileSync(join(shots, `pill-${name}.png`), image.toPNG());
}
function start(source: Source = { kind: 'camera' }): number {
  const id = ++nextId; state('preparing'); send('capture:start', { id, source }); return id;
}
async function live(source?: Source): Promise<number> { const id = start(source); await until('capture:live', id); state('recording'); return id; }
/** Seconds between the recorder's own start() and stop() calls: what the clip must hold. */
const recorded = (): Promise<number> => js<number>(`(rec.stop - rec.start) / 1000`);
/** camera: seconds from the first to the last picture that the camera gave, when watchCamera saw them. */
function keep(name: string, e: Extract<Seen, { name: 'capture:done' }>, wall: number | null, camera: number | null = null): void {
  const { bytes, ...clip } = e.data.clip, file = join(temp, `${name}.mp4`);
  writeFileSync(file, bytes);
  say('CLIP', { name, file, wall, camera, bytes: bytes.length, clip, facts: e.data.facts, frames: e.data.frames.length });
}
async function record(name: string, ms: number): Promise<Extract<Seen, { name: 'capture:done' }>> {
  await forget();
  const id = await live();
  await sleep(ms); send('capture:stop', { id }); state('translating');
  const done = await until('capture:done', id);
  keep(name, done, await recorded()); check(`${name}: ms until the recorder said start`, true, Math.round(await js<number>(`rec.lag`)));
  check(`${name}: tracks ended`, await tracksEnded());
  return done;
}
/** The page keeps a used tracker for 2 s, for a start that follows at once, and then closes it. */
async function closedOnce(what: string): Promise<boolean> {
  for (let i = 0; i < 400 && !await js<boolean>(`${what}.closed > 0`); i++) await sleep(10);
  return js<boolean>(`${what}.closed === 1`);
}
const failNotice = (code: CaptureError): Notice => ({ text: WORDS.captureErrors[code], actions: code === 'camera_blocked' ? ['open_camera_settings'] : [] });
async function expectFail(name: string, code: CaptureError, id: number): Promise<void> {
  const e = await until('capture:failed', id);
  state('notice', failNotice(e.data.code)); await sleep(50);
  check(`${name}: ${code}, words shown`, e.data.code === code && await text() === WORDS.captureErrors[code], [e.data.code, await text()]);
}

const cancelled: Notice = { text: WORDS.notice.cancelledRecording, actions: [] };
/** Every button is at least 44 px, everything is inside the window, and no words are cut off except the English, which ends in an ellipsis. */
const fits = (): Promise<{ sizes: number[]; inside: boolean; cut: boolean }> => js(`({
  sizes: [...document.querySelectorAll('button')].map(b => b.getBoundingClientRect()).map(r => Math.min(r.width, r.height)),
  inside: [...document.querySelectorAll('.pill, .pill *')].every(e => { const r = e.getBoundingClientRect(); return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }),
  cut: [...document.querySelectorAll('.text, .label, [data-sign="recording"] .detail, button')].some(e => e.scrollWidth > e.clientWidth || e.scrollHeight > e.clientHeight),
})`);
async function checkFits(name: string, buttons: number): Promise<void> {
  const f = await fits();
  check(`${name}: ${buttons} buttons of 44 px, all inside, nothing cut`, f.sizes.length === buttons && f.sizes.every(n => n >= 44) && f.inside && !f.cut, f);
}
const offer = (...actions: NoticeAction[]): Notice => ({ text: WORDS.pill.preparing, actions });

/** The 4 s clip, and everything before live. */
async function camera(): Promise<void> {
  await open('pill');
  check('data-ready is set', await js(`document.documentElement.dataset.ready === 'yes'`));
  check('the exact recorder type is supported', await js(`MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E01F')`));
  const four = await record('camera-4s', 4000);
  const { facts, clip, frames } = four.data;
  check('real tracker on a picture without hands: tracked, frames sent, no hand', facts.tracked && frames.length > 20 && frames.every(f => f.hands.length === 0) && !clip.cutAtEnd, frames.length);
  // A camera that is slow to open, cancelled while it opens
  await forget(); await js(`useCam(async c => { await new Promise(r => setTimeout(r, 900)); return realCam(c); }); void 0`);
  const id = ++nextId; state('preparing', offer('cancel')); send('capture:start', { id, source: { kind: 'camera' } }); await shot('preparing');
  check('preparing words', await text() === WORDS.pill.preparing); await checkFits('preparing keeps the Cancel that came before capture:start', 1);
  send('capture:cancel', { id }); state('notice', cancelled); await sleep(1300);
  check('cancel while the camera opens: late stream stopped, nothing answered', await tracksEnded() && !got('capture:live', id) && !got('capture:failed', id));
}
/** Every way a recording can end. */
async function endings(): Promise<void> {
  await open('pill');
  let id = await live(); await sleep(50);
  check('recording words', await text() === WORDS.pill.recording('win')); await sleep(300); check('own picture is live while recording', await mirrored()); await checkFits('recording', 0); await shot('recording');
  send('capture:cancel', { id }); state('notice', cancelled); await sleep(400);
  check('cancel while recording: tracks ended, nothing answered', await tracksEnded() && !got('capture:done', id) && !got('capture:failed', id));

  await forget(); id = await live(); send('capture:stop', { id });
  await expectFail('tap at once', 'no_signing', id); check('tap at once: tracks ended', await tracksEnded());

  await forget(); id = await live(); await sleep(700);
  await js(`cams[0].getVideoTracks()[0].stop(); cams[0].getVideoTracks()[0].dispatchEvent(new Event('ended')); void 0`);
  await expectFail('camera pulled out', 'no_camera', id);

  await forget(); const old = start(); id = start(); await until('capture:live', id); state('recording');
  send('capture:stop', { id: old }); send('capture:cancel', { id: old }); await sleep(800);
  check('a new start replaces the old one; late events of the old id do nothing', !got('capture:live', old) && !got('capture:failed', old) && !got('capture:done', id));
  send('capture:stop', { id }); await until('capture:done', id); check('both cameras ended', await tracksEnded());

  await forget(); await js(`window.realBuffer = Blob.prototype.arrayBuffer; Blob.prototype.arrayBuffer = async () => new Uint8Array(5000).buffer; void 0`);
  id = await live(); await sleep(800); send('capture:stop', { id });
  await expectFail('recording that cannot be remuxed', 'bad_clip', id); check('no remux: tracks ended', await tracksEnded());
  await js(`Blob.prototype.arrayBuffer = realBuffer; void 0`);

  trigger = 'space'; id = await live(); await sleep(50);
  check('Space words, read again at each start', await text() === WORDS.pill.recording('space')); send('capture:cancel', { id }); trigger = 'win';

  // Pretend every chunk is 20 times bigger, so the size limit is reached in seconds.
  await forget();
  await js(`window.realSize = Object.getOwnPropertyDescriptor(Blob.prototype, 'size'); Object.defineProperty(Blob.prototype, 'size', { configurable: true, get() { return realSize.get.call(this) * 20; } }); void 0`);
  id = await live(); const big = await until('capture:autostop', id, 12_000); state('translating');
  const cut = await until('capture:done', id); await js(`Object.defineProperty(Blob.prototype, 'size', realSize); void 0`);
  check('size limit stops by itself', big.data.reason === 'size' && cut.data.clip.cutAtEnd && await tracksEnded(), big.data.reason);
}
async function errors(): Promise<void> {
  await open('pill');
  for (const [name, code] of [['NotFoundError', 'no_camera'], ['NotReadableError', 'camera_in_use'], ['AbortError', 'camera_in_use']] as const) {
    await js(`useCam(async () => { throw new DOMException('x', '${name}'); }); void 0`);
    await expectFail(name, code, start());
  }
  await shot('error');
  await js(`useCam(realCam); void 0`); allow = false;
  await expectFail('permission refused by main', 'camera_blocked', start()); await shot('error-blocked'); allow = true;
  for (const [name, paint] of [['black', `p.fillStyle = '#000'`], ['frozen', `p.fillStyle = '#ccc'; p.fillRect(0, 0, 640, 480); p.fillStyle = '#333'; p.fillRect(0, 0, 320, 480); return`]]) {
    await forget();
    await js(`useCam(async () => { const c = document.createElement('canvas'); c.width = 640; c.height = 480; const p = c.getContext('2d');
      const draw = () => { ${paint}; p.fillRect(0, 0, 640, 480); }; draw(); setInterval(draw, 50); return c.captureStream(20); }); void 0`);
    await expectFail(`${name} picture`, 'camera_dark', start()); check(`${name} picture: tracks ended`, await tracksEnded());
  }
}
/** Plays a clip our own recorder made a moment ago. It lives in this part's own folder and is deleted with it. */
async function samples(): Promise<void> {
  await open('pill');
  const own = (await record('sample-source', 2000)).data.clip, folder = join(__dirname, '../ui/samples');
  const base = { intendedEnglish: 'x', sha256: '', durationSec: own.durationSec, made: '', reply: null };
  await forget();
  await expectFail('no such sample', 'bad_clip', start({ kind: 'sample', sample: 'serious' }));
  writeFileSync(join(folder, 'harness.mp4'), own.bytes);
  writeFileSync(join(folder, 'manifest.json'), JSON.stringify([
    { ...base, id: 'ordinary', file: 'harness.mp4', cutAtEnd: false }, { ...base, id: 'cut_off', file: 'harness.mp4', cutAtEnd: true }, { ...base, id: 'serious', file: 'gone.mp4', cutAtEnd: false },
  ]));
  await expectFail('sample file missing', 'bad_clip', start({ kind: 'sample', sample: 'serious' }));
  for (const [name, bytes] of [['broken', Buffer.alloc(5000, 7)], ['too big', Buffer.alloc(LIMITS.maxUploadBytes + 1)]] as const) {
    writeFileSync(join(folder, 'gone.mp4'), bytes);
    await expectFail(`sample file ${name}`, 'bad_clip', start({ kind: 'sample', sample: 'serious' }));
  }
  let id = await live({ kind: 'sample', sample: 'cut_off' }); await shot('sample');
  const ownEnd = await until('capture:autostop', id, 9000), whole = await until('capture:done', id); keep('sample-whole', whole, null);
  check('sample ends by itself, same bytes, cutAtEnd from the manifest', ownEnd.data.reason === 'time' && whole.data.clip.cutAtEnd
    && Buffer.from(whole.data.clip.bytes).equals(Buffer.from(own.bytes)));
  id = await live({ kind: 'sample', sample: 'ordinary' }); await sleep(500); send('capture:stop', { id });
  const skipped = await until('capture:done', id, 1500);
  check('tap skips ahead', !skipped.data.clip.cutAtEnd && skipped.data.clip.bytes.length === own.bytes.length);
  id = await live({ kind: 'sample', sample: 'ordinary' }); send('capture:cancel', { id }); await sleep(300);
  check('cancel ends a sample', !got('capture:done', id)); check('samples never open the camera', await js(`cams.length === 0`));
}
async function notices(): Promise<void> {
  await open('pill');
  state('translating'); await shot('translating');
  state('translating', { text: WORDS.pill.slow, actions: ['cancel'] }); await shot('slow'); await checkFits('slow', 1);
  state('notice', { text: WORDS.notice.moved, detail: 'Hello, this is an invented sentence that is long enough to be cut off at the end of the line.', actions: ['insert_here', 'copy', 'discard'] });
  await shot('notice'); await checkFits('notice with the English', 3);
  // New buttons ignore clicks for 0.6 s: such a click was meant for what stood there before
  state('notice', { text: WORDS.notice.moved, actions: ['copy', 'discard'] }); await js(`new Promise(r => requestAnimationFrame(() => { document.querySelectorAll('button')[1].click(); r(); }))`); await sleep(100);
  check('a click on a button that has only just come does nothing', !seen.some(e => e.name === 'notice:action'));
  state('notice', { text: WORDS.notice.moved, actions: ['insert_here', 'copy', 'discard'] }); await sleep(700);
  await js(`document.querySelectorAll('button')[1].click(); void 0`); await sleep(100);
  check('a button answers with its action', seen.some(e => e.name === 'notice:action' && e.data.action === 'copy'));
  state('notice', { text: WORDS.serviceErrors.offline, actions: ['try_again', 'recorded_sample', 'discard'] }); await shot('notice-wide'); await checkFits('widest notice', 3);
  state('notice', { text: WORDS.serviceErrors.no_credit, actions: ['try_again', 'recorded_sample', 'discard'] }); await shot('notice-longest'); await checkFits('longest notice', 3);
  state('notice', { text: WORDS.notice.noAccess, actions: ['restart_keys', 'discard'] }); await shot('notice-access'); await checkFits('what to allow on a Mac', 2);
  // Buttons in every state, also with the sample line under the words
  for (const s of ['preparing', 'recording', 'translating', 'typing', 'notice'] as const)
    for (const label of ['', WORDS.labels.sample]) { state(s, offer('cancel'), label); await sleep(30); await checkFits(`${s}${label && ' with a label'}`, 1); }
  state('preparing', offer('cancel'), WORDS.labels.sample); await shot('preparing-sample');
  check('no camera picture outside a recording', await js(`document.querySelectorAll('img').length === 0 && [...document.querySelectorAll('video')].every(v => v.hidden && !v.srcObject)`));
}
/** The same page with invented hands (fake-hands.ts). */
async function hands(): Promise<void> {
  await open('pill-hands');
  let id = await live(); await sleep(900); await shot('recording-hands'); send('capture:stop', { id });
  const tracked = await until('capture:done', id); check('hands: tracked, frames sent, tracker closed', tracked.data.facts.tracked && tracked.data.frames.length > 5 && await closedOnce(`fakeHands`), tracked.data.frames.length);
  const gaps = tracked.data.frames.slice(1).map((f, i) => f.t - (tracked.data.frames[i]?.t ?? 0));
  check('hands: at most 8 a second', gaps.every(g => g > 0.115), Math.min(...gaps));
  await js(`fakeHands.goneAt = 0.6; void 0`); id = await live(); state('recording', offer('cancel')); await sleep(1300);
  check('stopping words are a hint, how to stop stays', [1, 2].map(n => WORDS.pill.stoppingIn(n)).includes(await hint()) && await text() !== '', await hint());
  await checkFits('hands, countdown and a button together', 1); await shot('stopping');
  const lowStop = await until('capture:autostop', id); const lowDone = await until('capture:done', id);
  check('hands down: stops by itself, not cut', lowStop.data.reason === 'hands_low' && !lowDone.data.clip.cutAtEnd);
  await js(`window.fakeHands = { edge: true }; void 0`); id = await live(); await sleep(1500);
  check('framing words after a second at the edge', await hint() === WORDS.pill.framing && await text() === WORDS.pill.recording('win'), await hint()); await checkFits('framing', 0); await shot('framing'); send('capture:cancel', { id });
  await js(`window.fakeHands = { throwAt: 0.5 }; void 0`); id = await live(); await sleep(1200); send('capture:stop', { id });
  const broke = await until('capture:done', id);
  check('tracker breaks: recording survives, tracked false', !broke.data.facts.tracked && broke.data.frames.length === 0 && await js(`fakeHands.closed === 1`));
}

/** Notes every time the page could not answer for 30 ms or more: [when, how long]. */
const watchPage = (): Promise<unknown> => js(`window.stalls = []; let last = performance.now(); setInterval(() => { const n = performance.now(); if (n - last > 30) stalls.push([last, n - last]); last = n; }, 5); void 0`);
/** ms between two moments the page could not answer; the longest one. */
const longest = (stalls: [number, number][], from: number, to: number): number => Math.round(Math.max(0, ...stalls.filter(([at, ms]) => at + ms > from && at < to).map(([, ms]) => ms)));
/** The real tracker with a stopwatch (timed-hands.ts). The first recording is the first of this process. */
async function tracker(): Promise<void> {
  await open('pill-timed'); await watchPage(); await sleep(1500); // the app opens the pill page long before the first use
  for (const [i, name] of ['tracker-first', 'tracker-second'].entries()) {
    const done = await record(name, 2000);
    for (let n = 0; n < 600 && !await js<boolean>(`timed.length === ${i + 2} && timed[${i + 1}].made > 0`); n++) await sleep(10);
    const all = await js<Timing[]>(`timed`), t = all[i], stalls = await js<[number, number][]>(`stalls`), { start, stop } = await js<{ start: number; stop: number }>(`rec`);
    if (!t) throw new Error('no tracker was made');
    const ms = t.detects.map(d => d[1]).sort((a, b) => a - b), first = t.detects[0]?.[0] ?? Infinity;
    check(`${name}: loads from app://, tracks, is closed once, and the next one is made`, t.made > 0 && t.closed === 1 && done.data.facts.tracked && all.length === i + 2 && all[i + 1]?.closed === 0, {
      loadMs: Math.round(t.made - t.asked), firstDetectMsAfterStart: Math.round(first - start), detects: ms.length,
      detectMs: { median: ms[ms.length >> 1]?.toFixed(1), longest: ms.at(-1)?.toFixed(1) }, pageStuckMs: { loading: longest(stalls, t.asked, t.made), recording: longest(stalls, start, stop) },
    });
    check(`${name}: nothing is loaded during the recording`, all.every(l => l.made < start || l.asked > stop), all.map(l => [l.asked - start, l.made - start].map(Math.round)));
  }
}
/** The page has only just opened: the tracker is still loading when the user starts, and he ends it at once. */
async function trackerEarly(): Promise<void> {
  for (const how of ['capture:cancel', 'capture:stop'] as const) {
    await open('pill-timed');
    const id = start(), sentWhileLoading = await js<boolean>(`timed.length === 1 && !timed[0].made`), sent = Date.now(); send(how, { id });
    if (how === 'capture:stop') {
      const e = await until('capture:failed', id);
      check('capture:stop while the tracker loads: answers soon', e.data.code === 'no_signing' && e.at - sent < EARLY_MS, { reactMs: e.at - sent, sentWhileLoading });
    }
    await sleep(1500);
    check(`${how} while the tracker loads: camera ended, never live`, await tracksEnded() && !got('capture:live', id) && !got('capture:done', id), { sentWhileLoading });
    const next = await live(); await sleep(700); send('capture:stop', { id: next }); const done = await until('capture:done', next); await closedOnce(`timed[0]`);
    check(`${how} while the tracker loads: the next recording uses that same tracker`, done.data.facts.tracked && await js(`timed[0].closed === 1 && timed[0].detects.length > 0`));
  }
}

/** Capture times of the camera's pictures, read off a copy of the track outside the page's thread. Shows whether the start or the end of a clip is missing. */
const watchCamera = (): Promise<unknown> => js(`{
  const real = MediaRecorder.prototype.start; window.pictures = [];
  MediaRecorder.prototype.start = function (...a) {
    const p = new MediaStreamTrackProcessor({ track: this.stream.getVideoTracks()[0], maxBufferSize: 60 }), r = p.readable.getReader(); window.pictures = [];
    (async () => { for (;;) { const { done, value } = await r.read(); if (done) return; pictures.push(value.timestamp / 1e6); value.close(); } })();
    this.addEventListener('stop', () => { rec.flushed = performance.now(); });
    return real.apply(this, a);
  }; void 0 }`);
const taken = (): Promise<number> => js<number>(`pictures.at(-1) - pictures[0]`);
/** The first recording of a fresh app, 3 s. All times are seconds from the recorder's start(), like the times in the clip. */
async function firstRecording(page: string, name: string, blockMs = 0, settleMs = SETTLE_MS): Promise<void> {
  await open(page); await watchPage(); await watchCamera(); await sleep(settleMs);
  const mb = app.getAppMetrics().find(m => m.pid === win.webContents.getOSProcessId())?.memory.privateBytes ?? 0, idleMB = Math.round(mb / 1024);
  await forget(); const asked = Date.now(), id = await live(), ready = (await until('capture:live', id)).at - asked;
  if (blockMs) { await sleep(50); void js(`{ const end = performance.now() + ${blockMs}; while (performance.now() < end); }; void 0`); }
  await sleep(3000); send('capture:stop', { id }); const done = await until('capture:done', id);
  const { start, stop, asked: cameraAsked, opened, pictures, lag, stalls, timed } = await js<{ asked: number; opened: number; start: number; stop: number; pictures: number[]; lag: number; stalls: [number, number][]; timed: Timing | null }>(`({ start: rec.start, stop: rec.stop, asked: rec.asked, opened: rec.opened, pictures, lag: rec.lag, stalls, timed: window.timed?.[0] ?? null })`);
  const s = (at: number): number => Number(((at - start) / 1000).toFixed(2));
  keep(name, done, await recorded(), await taken());
  if (timed && settleMs >= SETTLE_MS) check(`${name}: the slow first look for hands comes before the recording, not in it`, (timed.detects[0]?.[0] ?? Infinity) < start && timed.detects.length > 1, timed.detects.slice(0, 2).map(([at, ms]) => ({ at: s(at), ms: Math.round(ms) })));
  const pid = win.webContents.getOSProcessId(), memory = app.getAppMetrics().find(m => m.pid === pid)?.memory;
  // At once again, as after a slip: is the user made to wait?
  const again = Date.now(), second = await live(), msAgain = (await until('capture:live', second)).at - again; send('capture:cancel', { id: second });
  check(`${name}: where the time goes`, true, {
    camera: { pictures: pictures.length, seconds: Number(((pictures.at(-1) ?? 0) - (pictures[0] ?? 0)).toFixed(3)), first10: pictures.slice(0, 10).map(p => Number((p - (pictures[0] ?? 0)).toFixed(3))), last10: pictures.slice(-10).map(p => Number((p - (pictures[0] ?? 0)).toFixed(3))) },
    stuckAtStop: Math.round(longest(stalls, stop - 40, stop + 5)), msToSignNow: ready, steps: { cameraOpens: Math.round(opened - cameraAsked), pictureAndHands: Math.round(start - opened), recorderStarts: Math.round(lag) }, msAgain, idleMB, afterMB: Math.round((memory?.privateBytes ?? 0) / 1024), liveAt: Number((lag / 1000).toFixed(2)), tracker: timed && { from: s(timed.asked), to: s(timed.made), firstDetects: timed.detects.slice(0, 3).map(([at, ms]) => ({ at: s(at), ms: Math.round(ms) })) },
    pageStuck: stalls.filter(([at, ms]) => ms > 100 && at + ms > start && at < start + 3000).map(([at, ms]) => ({ from: s(at), to: s(at + ms) })),
  });
}
async function repeat(): Promise<void> { await open('pill'); await sleep(1000); for (let i = 1; i <= 4; i++) await record(`repeat-${i}`, 2000); }
/** How long the page needs from capture:stop to capture:done after a full-length recording. Main ends the page after 10 s without a clip (machine.ts, timer clip). */
async function stopTime(): Promise<void> {
  await open('pill'); const took: number[] = [];
  for (let i = 1; i <= 3; i++) {
    await forget(); const id = await live(); await sleep(LIMITS.maxSec * 1000 - 500); const from = Date.now(); send('capture:stop', { id }); state('translating');
    const done = await until('capture:done', id, 30_000); took.push(done.at - from); keep(`long-${i}`, done, await recorded());
  }
  check('ms from capture:stop to capture:done, far below 10 s', Math.max(...took) < 3_000, { took, worst: Math.max(...took) });
}
async function limit(): Promise<void> {
  await open('pill'); await watchCamera(); await forget();
  const id = await live(), from = (await until('capture:live', id)).at;
  await sleep(LIMITS.warnSec * 1000 + 300); check('time left, and how to stop stays', await hint() === WORDS.pill.nearLimit(5) && await text() === WORDS.pill.recording('win'), await hint()); await checkFits('time left', 0); await shot('near-limit');
  const stop = await until('capture:autostop', id, 8000), done = await until('capture:done', id);
  keep('camera-limit', done, await recorded(), await taken());
  check('time limit stops by itself, cutAtEnd', stop.data.reason === 'time' && done.data.clip.cutAtEnd && done.data.facts.cutAtEnd && await tracksEnded(), (stop.at - from) / 1000);
}

const parts: Record<string, () => Promise<void>> = { camera, endings, errors, samples, notices, hands, tracker, 'tracker-early': trackerEarly, repeat, limit, 'stop-time': stopTime,
  first: () => firstRecording('pill-timed', 'first'), 'first-now': () => firstRecording('pill-timed', 'first-now', 0, 0), 'first-nohands': () => firstRecording('pill-hands', 'first-nohands'), 'first-block': () => firstRecording('pill-hands', 'first-block', 1000) };
app.on('window-all-closed', () => { /* the harness decides when to quit */ });
setTimeout(() => { console.log('CHECK {"name":"watchdog","ok":false}'); app.exit(1); }, part.startsWith('stop-time') ? 120_000 : 60_000);
void app.whenReady().then(async () => {
  if (!app.commandLine.hasSwitch('use-fake-device-for-media-stream')) throw new Error('refusing to touch a real camera');
  mkdirSync(shots, { recursive: true }); servePages();
  session.defaultSession.setPermissionRequestHandler((_page, permission, answer) => answer(allow && permission === 'media'));
  session.defaultSession.setPermissionCheckHandler((_page, permission) => allow && permission === 'media');
  ipcMain.handle('settings:get', () => ({ trigger, consentAt: null, startAtLogin: false }));
  for (const name of ['capture:live', 'capture:autostop', 'capture:done', 'capture:failed', 'notice:action'] as const)
    ipcMain.handle(name, (_e, data) => { seen.push({ name, at: Date.now(), data } as Seen); });
  const run = parts[part.replace(/-\d+$/, '')]; // limit-2 is a second copy of limit
  if (!run) throw new Error(`no part ${part}`);
  await run(); say('DONE', { part });
  app.exit(failures ? 1 : 0);
}).catch(e => { console.log(`CHECK ${JSON.stringify({ name: 'harness', ok: false, info: String(e) })}`); app.exit(1); });
