// Electron side of the shell harness: the real runApp and pages, a scripted keys.exe, Chromium's fake camera, tools/fake-server.mjs.
// Run it with run.mjs. Each part has its own process, profile, server and folder.
import { app, Menu, nativeImage, net, type WebContents } from 'electron';
import { readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NoticeAction } from '../../../../contracts/ipc.ts';
import type { CaptureFacts, JobReply } from '../../../../contracts/types.ts';
import { WORDS } from '../../../../contracts/words.ts';
import { LIMITS } from '../../../../contracts/limits.ts';
import { fromIris } from '../../../../contracts/iris.ts';
import normal from '../../../../contracts/fixtures/normal.json';
import serious from '../../../../contracts/fixtures/serious.json';
import lowScore from '../../../../contracts/fixtures/low_score.json';
import nullScore from '../../../../contracts/fixtures/null_score.json';
import cutOff from '../../../../contracts/fixtures/cut_off.json';
import oneBlock from '../../../../contracts/fixtures/one_block.json';
import { cleanText, decide } from '../../../../src/gate/index.ts';
import { handleText } from '../../../../src/main/guards.ts';
import { loadManifest, loadReply } from '../../../../src/main/samples.ts';
import { TRAY_PNG } from '../../../../src/main/icon.ts';
import {
  alive, approve, arrived, boot, macCamera, cameraFreed, check, clipShown, control, copied, crash, desk, edit, ended, fronted, hang, js, keys, lock, openedLinks, pageBack, pidOf, pillButtons, pillClick, pillSays, pillText, places, plan, quit, readyAgain, record, report,
  reviewClick, reviewEnglish, reviewGone, reviewHas, reviewJs, reviewOpen, reviewSays, running, scenario, shot, sign, sleep, state, titleBarClose, tracksEnded, trayClick, until, told,
} from './kit.ts';

const N = WORDS.notice, P = WORDS.pill, R = WORDS.review, S = WORDS.serviceErrors, SENT = N.sentTo('Notepad');
const FACTS: CaptureFacts = { durationSec: 3, signingSec: 2, handsSeen: 9, cutAtEnd: false, tracked: true }, NOTEPAD = { id: 1, hwnd: '7777', app: 'Notepad', elevated: false };
const EDITED = 'The green car is by the tree.';
const words = (raw: unknown): { text: string; action: string; line: string } => {
  const r: JobReply = fromIris(raw); if (r.status !== 'done') throw new Error('not a finished fixture');
  const d = decide(r.translation, FACTS, NOTEPAD); return { text: cleanText(r.translation.text), action: d.action, line: d.line };
};
const posts = async (): Promise<number> => (await arrived()).filter(a => a.route === 'POST /api/translate').length;
/** What the helper was told to type since the last look. */
let seen = 0;
const typed = (): string[] => { const t = keys.typed.slice(seen).map(x => `${x.cmd}: ${x.text}`); seen = keys.typed.length; return t; };
const typedExactly = (name: string, ...want: string[]): void => { const have = typed(); check(name, have.join('\n') === want.join('\n'), have.length ? { times: have.length } : 'nothing typed'); };

/** Gate says type: no review, the text goes in once. */
async function typesIt(name: string, raw: unknown): Promise<void> {
  const w = words(raw); await scenario(name); await sign();
  await pillSays(`${name}: words`, SENT, ['check_last']); check(`${name}: the gate said type`, w.action === 'type');
  typedExactly(`${name}: typed once`, `insert: ${w.text}`); check(`${name}: no review`, running.window('review') === null);
}
/** Gate says review: nothing is typed until Type it. */
async function reviewsIt(name: string, raw: unknown): Promise<void> {
  const w = words(raw); await scenario(name); await sign(); await reviewOpen(); await sleep(150);
  check(`${name}: the gate said review, nothing typed yet`, w.action === 'review' && typed().length === 0);
  const page = await reviewJs<string[]>(`return [root.querySelector('#why').textContent, root.querySelector('div.english').textContent, root.querySelector('.target b').textContent]`);
  check(`${name}: words, English and app in the review`, page[0] === w.line && page[1] === w.text && page[2] === 'Notepad', page[0] === w.line ? w.line : page);
  check(`${name}: the pill is away while the review is open`, !running.window('pill')?.isVisible());
  await reviewClick(R.type); await pillSays(`${name}: words after Type it`, SENT, ['check_last']); await reviewGone();
  typedExactly(`${name}: typed once, from the review`, `return: ${w.text}`);
}

/** All our processes together, in MB. */
const memory = (): number => Math.round(app.getAppMetrics().reduce((sum, p) => sum + (p.memory.privateBytes ?? 0), 0) / 1024);
/** The pill reads the hands from the clip while the answer is awaited. Nobody sees that, Cancel ends it, and nothing of it stays. */
async function cancelledReading(id: string, recordMs: number): Promise<void> {
  await js('pill', `window.readers = 0; { const W = Worker; window.Worker = class extends W { constructor(...a) { super(...a); readers++; } terminate() { if (!this.over) { this.over = true; readers--; } super.terminate(); } }; } void 0`);
  await sleep(5_000); const before = memory(); let most = before;
  for (const how of ['Cancel', 'lock, then Cancel', 'Cancel, then a new start at once'] as const) {
    keys.press(); await until('recording', () => state() === 'recording', 20_000); await sleep(recordMs); keys.tap();
    await until('hands read from the clip', () => running.ctx().read.length > 8, 20_000); most = Math.max(most, memory());
    const words = await pillText(); check(`${id}, reading ahead: only the pill is there, with its usual words`, state() === 'translating' && running.window('review') === null && [P.translating, P.slow].some(w => words.includes(w)) && await js('pill', `readers`) === 1 && await js('pill', `document.querySelectorAll('img').length === 0 && [...document.querySelectorAll('video')].every(v => v.hidden && !v.srcObject && !v.src)`) === true);
    if (how.startsWith('lock')) lock();
    trayClick(WORDS.tray.cancel); await until('cancelled', () => state() === 'notice'); if (how.endsWith('at once')) keys.press();
    const ctx = running.ctx(); check(`${id}, ${how}: main has no clip and no hands any more`, ctx.clip === null && ctx.read.length === 0 && !ctx.readAll && ctx.frames.length === 0);
    await sleep(300); check(`${id}, ${how}: the reading has ended`, await js('pill', `readers`) === 0 && running.ctx().read.length === 0);
    if (how.endsWith('at once')) { await until('recording again', () => state() === 'recording', 20_000); await sleep(500); trayClick(WORDS.tray.cancel); await until('cancelled', () => state() === 'notice'); }
    await sleep(1_000);
  }
  await sleep(6_000); const after = memory(); check(`${id}: memory is back, within 80 MB`, after - before < 80, { before, most, after }); typedExactly(`${id}: nothing typed by all that`);
}

/**
 * The end of the longest recording, 25 seconds. When time ran out, part of the message may be missing: the review must open, whoever was first, the timer or the key.
 * early: the key is pressed that long before the limit. held: the page is busy for that long around the limit, as with a slow look at the hands, and the key comes meanwhile.
 */
async function atLimit(name: string, o: { early?: number; held?: number }, want: 'review' | 'type'): Promise<void> {
  await scenario('normal'); keys.press(); await until('recording', () => state() === 'recording'); const from = performance.now(), end = LIMITS.maxSec * 1000;
  if (o.held !== undefined) { await sleep(end - 300 - (performance.now() - from)); void js('pill', `{ const t = performance.now() + ${o.held}; while (performance.now() < t); } void 0`); await sleep(100); keys.tap(); }
  else if (o.early !== undefined) { await sleep(end - o.early - (performance.now() - from)); keys.tap(); }
  await until('the answer', () => ['review', 'notice'].includes(state()), 40_000); await sleep(300);
  const { clip, last } = running.ctx(), c = clip ?? last?.clip, got = state() === 'review' ? 'review' : 'type', have = typed();
  check(`${name}: ${want}`, got === want && (got === 'type') === (have.length === 1) && (got === 'review') === (have.length === 0), { got, typed: have.length, clipSec: c?.durationSec, cutAtEnd: c?.cutAtEnd });
  if (got === 'review') { await reviewOpen(); await reviewClick(R.discard); await reviewGone(); }
}

const MAC = process.platform === 'darwin';
const PARTS: Record<string, () => Promise<void>> = {
  async 'limit-own'() { await boot(); await atLimit('nobody presses, the app stops by itself', {}, 'review'); await atLimit('the key 1 s before the limit', { early: 1_000 }, 'type'); },
  async 'limit-key'() { await boot(); for (const early of [300, 60]) await atLimit(`the key ${early} ms before the limit`, { early }, 'review'); },
  async 'limit-held'() { await boot(); await atLimit('the page is busy at the limit, and the key comes first', { held: 600 }, 'review'); },
  async 'scenarios-typed'() {
    await boot();
    await typesIt('normal', normal); await typesIt('one_block', oneBlock);
    await shot('pill', 'pill-sent'); check('one upload each, H.264, one piece', (await arrived()).filter(a => a.route === 'POST /api/translate').every(a => a.h264 && !a.fragmented && a.key && !a.repeated) && await posts() === 2);
    const quiet = async (name: string, says: string, actions: NoticeAction[]): Promise<void> => {
      await scenario(name); await sign(); await pillSays(`${name}: words`, says, actions); typedExactly(`${name}: nothing typed`); check(`${name}: no review`, running.window('review') === null);
      if (actions.includes('discard')) { await pillClick('discard'); await until('idle', () => state() === 'idle'); check(`${name}: Discard closes the pill`, !running.window('pill')?.isVisible()); }
    };
    await quiet('empty', N.noEnglish, []);
    await quiet('failed', S.server, ['try_again', 'discard']);
    await quiet('busy', S.busy, ['try_again', 'discard']);
    await quiet('no_credit', S.no_credit, ['try_again', 'discard']);
    keys.answers = ['password']; await scenario('normal'); await sign(); await pillSays('a password box: refused, and the message is kept', N.password, ['insert_here', 'copy', 'discard']); typed(); await pillClick('discard'); await until('idle', () => state() === 'idle'); check('a password box, then Discard: the text is gone', running.ctx().text === null);
    await scenario('normal'); await readyAgain('all of them'); // each one before this also began with a start
  },
  async 'scenarios-review'() {
    await boot();
    await reviewsIt('serious', serious); await reviewsIt('low_score', lowScore); await reviewsIt('null_score', nullScore); await reviewsIt('cut_off', cutOff);
    await scenario('emergency'); await sign(); await reviewOpen(); await sleep(150);
    check('emergency: the review says we contact nobody', await reviewJs<string>(`return root.querySelector('#why').textContent`) === WORDS.why.emergency); await shot('review', 'review-emergency');
    await reviewClick(R.discard); await pillSays('emergency: discarded', N.discarded, []); await reviewGone(); typedExactly('emergency: nothing typed');
    await scenario('normal'); await readyAgain('all of them');
  },
  /** A PC so busy that building the page takes longer than the time in which clicks are ignored. In 0.1.1 the early click typed the message. */
  async 'slow-review'() {
    await boot(); app.on('browser-window-created', (_e, w) => { w.webContents.once('dom-ready', () => { if (!w.webContents.getURL().includes('/review/')) return; w.webContents.debugger.attach('1.3'); void w.webContents.debugger.sendCommand('Emulation.setCPUThrottlingRate', { rate: 4 }); }); });
    for (const n of [1, 2, 3]) {
      await scenario('serious'); await sign(); await reviewOpen(); await until('both clicks', () => js<boolean>('review', 'window.early === true && window.held === true'));
      check(`slow page ${n}: a click before it was seen, and one that came late, do nothing`, state() === 'review'); typedExactly(`slow page ${n}: nothing typed`);
      await reviewClick(R.type); await pillSays(`slow page ${n}: Type it works`, SENT, ['check_last']); await reviewGone(); typedExactly(`slow page ${n}: typed once`, `return: ${words(serious).text}`);
    }
  },
  /** Enter held on a button must not go on in his app, so it presses when it comes up. */
  async 'review-enter'() {
    await boot(); await scenario('serious'); await sign(); await reviewOpen(); await sleep(1_300); const key = (type: string, repeat = false): Promise<void> => reviewJs(`const b = [...root.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(R.type)}); b.focus(); b.dispatchEvent(new KeyboardEvent('${type}', { key: 'Enter', repeat: ${repeat}, bubbles: true, composed: true, cancelable: true }))`);
    await key('keydown'); await sleep(200); await key('keydown', true); await sleep(200); check('Enter held on Type it: nothing yet', state() === 'review'); typedExactly('Enter held: nothing typed');
    approve(await reviewEnglish()); await key('keyup'); await pillSays('Enter let go: typed', SENT, ['check_last']); await reviewGone(); typedExactly('Enter let go: typed once', `return: ${words(serious).text}`);
  },
  async slow() {
    await boot(); await scenario('slow'); await sign(); const from = Date.now();
    await pillSays('slow: first words, with Cancel', P.translating, ['cancel']);
    await sleep(1500); keys.press(); await pillSays('a press while it works: tells so, with Cancel', P.slow, ['cancel']);
    await sleep(3200); await pillSays('after 3 s back to the first words', P.translating, ['cancel']);
    await until('the slow words', async () => (await pillText()).includes(P.slow)); const at = Date.now() - from;
    check('slow: Still translating comes at 8 s', at > 7_500 && at < 9_000, at); check('slow: with Cancel', (await pillButtons()).join() === WORDS.actions.cancel); await shot('pill', 'pill-slow');
    await pillSays('slow: words at the end', SENT, ['check_last'], 12_000); typedExactly('slow: typed once', `insert: ${words(normal).text}`);
    await sign(); await until('the job', () => running.ctx().handle !== null); trayClick(WORDS.tray.cancel);
    await pillSays('Cancel while translating', N.cancelledTranslating, []);
    await until('the DELETE', async () => (await arrived()).some(a => a.route.startsWith('DELETE'))); check('Cancel deletes the job on the server', true);
    typedExactly('Cancel: nothing typed');
    // Another window, and a double press there before the answer: the message still belongs to the first window
    const id = keys.lastId; await sleep(500); await sign(); const own = keys.target; keys.target = { hwnd: '8888', app: 'Word' }; keys.answers = ['moved'];
    await sleep(1500); keys.press(); await pillSays('a double press in another window: tells so', P.slow, ['cancel']);
    await pillSays('then the answer: You moved', N.moved, ['insert_here', 'copy', 'discard'], 15_000);
    check('no second recording, and the insert was for the first window', keys.lastId === id + 1 && keys.typed.at(-1)?.id === id + 1, { from: id, now: keys.lastId, insert: keys.typed.at(-1)?.id }); typed();
    await pillClick('insert_here'); await pillSays('Insert here: words', N.sentTo('Word'), ['check_last']); typedExactly('Insert here: typed once', `return: ${words(normal).text}`); keys.target = own;
    await scenario('normal'); await readyAgain('Cancel');
  },
  async review() {
    await boot(); await scenario('low_score'); keys.answers = ['moved', 'ok'];
    await sign(1500); await reviewOpen(); const w = words(lowScore);
    const handle = running.window('review')?.getNativeWindowHandle(); check('front got the handle of the review', handle && keys.fronts.at(-1) === `front ${handleText(handle)}`, keys.fronts.length);
    await clipShown('camera, first opening', 'camera'); await sleep(900); await shot('review', 'review-hands');
    check('a click 0.1 s after it opened does nothing', await js('review', `window.early === true`) && state() === 'review' && keys.typed.length === 0);
    const from = Date.now(), handsShown = (): Promise<boolean> => reviewJs<boolean>(`const c = root.querySelector('canvas'); return !c.hidden && c.width > 0 && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((x, i) => i % 4 !== 3 && x > 60)`);
    await until("the signer's hands", handsShown, 25_000); check("the signer's hands are on screen, after the face mask or 20 s", true, { ms: Date.now() - from }); // src/review/stage.ts, FACE_WAIT_MS. The text can be typed meanwhile
    await edit(EDITED); await reviewClick(R.type); await reviewSays(N.moved);
    check('moved is told inside the review, which stays', state() === 'review' && await reviewEnglish() === EDITED); await shot('review', 'review-moved');
    await reviewClick(R.copy); check('Copy in the review copies the edited text', copied.at(-1) === EDITED && copied.length === 1);
    await reviewClick(R.type, 3); await pillSays('Type it again: sent', SENT, ['check_last']); await reviewGone();
    check('the review was still open at every return', keys.typed.slice(seen).every(t => t.reviewOpen)); typedExactly('edited text, sent again only after "nothing was typed"; three clicks type once', `return: ${EDITED}`, `return: ${EDITED}`);

    await pillClick('check_last'); await until('the sent message', async () => state() === 'review' && running.window('review')?.isVisible());
    await until('its words', () => reviewJs<boolean>(`return root?.querySelector('h1')?.textContent === ${JSON.stringify(R.sentHeading)}`)); check('Check last: no Type it', !await reviewHas(R.type)); await clipShown('Check last', 'camera', true); await reviewClick(R.close); await reviewGone(); typedExactly('Check last types nothing');

    await sign(); await reviewOpen(); await reviewClick(R.again); await reviewGone(); await until('recording again', () => state() === 'recording');
    check('Sign again: the camera is on again', true); await sleep(700); keys.tap(); await reviewOpen(); await reviewClick(R.discard);
    await pillSays('Discard', N.discarded, []); await reviewGone(); typedExactly('Sign again, then Discard: nothing typed');
    await until('the DELETE', async () => (await arrived()).some(a => a.route.startsWith('DELETE'))); check('Discard deletes the job on the server', true);

    await sign(); await reviewOpen(); await titleBarClose('review'); await pillSays('a real title bar close is Discard', N.discarded, []); await reviewGone(); typedExactly('title bar: nothing typed'); check('title bar: the message is not kept', running.ctx().text === null && running.ctx().clip === null, ended.filter(x => x.page === 'review'));

    keys.answers = ['wait', 'wait'];
    await sign(); await reviewOpen(); await reviewClick(R.type); await until('typing', () => state() === 'typing'); running.window('review')?.close(); await sleep(100); keys.release('ok');
    await pillSays('closed while typing, then ok', SENT, ['check_last']); typedExactly('typed once', `return: ${w.text}`);
    await sign(); await reviewOpen(); await reviewClick(R.type); await until('typing', () => state() === 'typing');
    await js('review', `window.signstroke.call('review:discard', { id: ${running.ctx().run} })`); keys.release('moved');
    await pillSays('Discard while typing, then moved', N.moved, ['insert_here', 'copy', 'discard']); await reviewGone(); check('the app closed the review itself', true); typed();
    await pillClick('discard'); await until('idle', () => state() === 'idle');

    await readyAgain('all of them');
  },
  async kill() {
    await boot(); await scenario('normal'); const text = words(normal).text;
    const reset = async (): Promise<void> => { // the tray's Restart also forgets the last exit, or the second one within 60 s would stop the helper
      if (state() === 'notice' && (await pillButtons()).includes(WORDS.actions.discard)) { await pillClick('discard'); await until('idle', () => state() === 'idle'); }
      const n = keys.args.length; trayClick(WORDS.tray.restart); await until('the helper after Restart', () => keys.args.length > n && running.ctx().helper === 'up');
    };
    const die = async (): Promise<void> => { const n = keys.args.length, from = Date.now(); keys.kill(); await until('a new helper', () => keys.args.length > n && running.ctx().helper === 'up'); check('it comes back after 300 ms', Date.now() - from >= 295, Date.now() - from); };
    check('started with the trigger and our process id only', keys.args[0]?.join() === `win,${process.pid}`);

    await die(); check('killed in idle: still idle', state() === 'idle'); await readyAgain('a kill in idle'); await reset();

    await js('pill', `camDelay = 1200; void 0`); keys.press(); await until('preparing', () => state() === 'preparing'); await die(); await js('pill', `camDelay = 0; void 0`);
    await until('recording', () => state() === 'recording'); await sleep(700); keys.tap(); await pillSays('killed in preparing', SENT, ['check_last']);
    check('typed with the id of the new helper', keys.typed.at(-1)?.id === keys.lastId); typedExactly('killed in preparing: typed once', `insert: ${text}`); await reset();

    await record(300); await js('pill', `said = []; void 0`); await die(); await sleep(400);
    const said = await js<string[]>('pill', `said`); check('killed in recording: the words name the key that works now, with Cancel, then change back', said.join('\n') === [`${WORDS.pill.recordingNoKey} | ${WORDS.actions.cancel}`, P.recording('win')].join('\n'), said);
    keys.tap(); await pillSays('killed in recording', SENT, ['check_last']); typedExactly('killed in recording: typed once', `insert: ${text}`); await reset();

    await record(300); keys.target = { hwnd: '8888', app: 'Word' }; await die(); await sleep(400); keys.tap(); await pillSays('killed in recording, another window after that', N.moved, ['insert_here', 'copy', 'discard']);
    typedExactly('other window: nothing typed by itself'); await pillClick('insert_here'); await pillSays('Insert here', N.sentTo('Word'), ['check_last']); typedExactly('Insert here: typed once', `return: ${text}`); keys.target = { hwnd: '7777', app: 'Notepad' }; await reset();

    await sign(); await die(); await pillSays('killed in translating', SENT, ['check_last']); typedExactly('killed in translating: typed once', `insert: ${text}`); await reset();

    keys.answers = ['hang']; await sign(); await until('typing', () => state() === 'typing'); await die();
    await pillSays('killed in typing: perhaps a part of it', N.partial, ['copy', 'discard']); typedExactly('killed in typing: never sent again', `insert: ${text}`); await reset();

    await sign(); await pillSays('before a kill in notice', SENT); await die(); check('killed in notice: the notice stays', (await pillText()).includes(SENT)); typed(); await reset();

    await scenario('serious'); await sign(); await reviewOpen(); await die(); approve(await reviewEnglish()); await reviewClick(R.type); await reviewSays(N.moved); check('killed in review: Type it says moved', state() === 'review');
    typedExactly('killed in review: nothing typed'); await reviewClick(R.discard); await reviewGone(); await reset();

    keys.answers = ['hang']; await sign(); await reviewOpen(); await reviewClick(R.type); await until('typing', () => state() === 'typing'); await die(); await reviewSays(N.partial);
    check('killed while typing from the review: Type it is gone', !await reviewHas(R.type)); typedExactly('sent once', `return: ${words(serious).text}`); await reviewClick(R.discard); await reviewGone(); await reset();

    await scenario('normal'); await die(); keys.kill(); await pillSays('the second kill within 60 s', N.shortcutStopped, ['restart_keys']); const n = keys.args.length; await sleep(700); check('nothing starts by itself any more', keys.args.length === n);
    desk.press(); await until('recording by the other shortcut', () => state() === 'recording'); await sleep(700); desk.press(); await pillSays('without a helper: Copy only', N.notTyped, ['copy', 'discard']);
    await pillClick('copy'); await pillSays('Copy', N.copied); check('the text is on the clipboard', copied.at(-1) === text); typedExactly('without a helper: nothing typed');
    await reset(); await readyAgain('Restart');
  },
  async offline() {
    await boot(); await sign(); await pillSays('online first', SENT); typed();
    await control('/server/stop'); const from = Date.now(); await sign();
    await pillSays('offline: words', S.offline, ['try_again', 'discard']); check('offline: three tries, not one', Date.now() - from > 2_000, Date.now() - from); typedExactly('offline: nothing typed'); const key = running.ctx().key;
    await control('/server/start'); await pillClick('try_again'); await pillSays('Try again after a server restart', SENT, ['check_last']); typedExactly('typed once', `insert: ${words(normal).text}`);
    const log = await arrived(); check('the old token got a 401, then a new token and the same key', log.map(a => a.route).join() === 'POST /api/translate,POST /api/token,POST /api/translate' && log[2]?.key === key && key !== null, log.map(a => a.route));

    await sign(); await until('the job', () => running.ctx().handle !== null); const second = running.ctx().key; await control('/server/stop'); await pillSays('offline while waiting', S.offline, ['try_again', 'discard']);
    await control('/server/start'); await pillClick('try_again'); await pillSays('the job is unknown now', S.unauthorised, ['try_again', 'discard']);
    await pillClick('try_again'); await pillSays('uploaded again', SENT, ['check_last']); typedExactly('typed once in the end', `insert: ${words(normal).text}`);
    check('the second upload has the same key', (await arrived()).findLast(a => a.route === 'POST /api/translate')?.key === second); await readyAgain('offline');
  },
  async stops() {
    await boot(); await record(400); check('recording: words', (await pillText()).includes(P.recording('win')), await pillText()); lock();
    await pillSays('lock while recording', N.cancelledRecording, []); check('lock: the camera is off', await tracksEnded());
    await record(300); keys.esc(); await pillSays('Esc while recording', N.cancelledRecording, []); check('Esc: the camera is off', await tracksEnded());
    await js('pill', `camDelay = 1000; void 0`); keys.press(); await until('preparing', () => state() === 'preparing'); await pillSays('preparing: words and Cancel', P.preparing, ['cancel']); await pillClick('cancel');
    await pillSays('Cancel while preparing', N.cancelledRecording, []); await sleep(1300); check('the late camera is switched off too', await tracksEnded()); await js('pill', `camDelay = 0; void 0`);

    await record(300); running.window('pill')?.webContents.forcefullyCrashRenderer();
    await pillSays('the pill crashes while recording', WORDS.captureErrors.bad_clip, []); await readyAgain('a pill crash');

    await scenario('slow'); await sign(); await until('the job', () => running.ctx().handle !== null); running.window('pill')?.webContents.forcefullyCrashRenderer();
    await sleep(900); await pillSays('the pill crashes while translating: it shows the same again', P.translating, ['cancel']); trayClick(WORDS.tray.cancel); await pillSays('and Cancel still works', N.cancelledTranslating); await scenario('normal');

    const before = await posts(); await record(300); trayClick(WORDS.tray.withdraw); await pillSays('consent withdrawn while recording', N.cancelledRecording, []); check('withdrawn: the camera is off, nothing sent', await tracksEnded() && await posts() === before);
    check('withdrawn: saved', (JSON.parse(readFileSync(join(plan.userData, 'settings.json'), 'utf8')) as { consentAt: unknown }).consentAt === null);
    keys.press(); await until('welcome', () => running.window('welcome')?.isVisible()); check('the next start opens welcome, no camera', state() === 'idle' && fronted.at(-1) === 'welcome' && await tracksEnded());
    check('without consent the camera is refused', await js('pill', `navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'open', e => e.name)`) === 'NotAllowedError'); typedExactly('nothing typed in this part');
  },
  /** A page that hangs obeys nothing: only the end of its process frees the camera. */
  async hung() {
    await boot(); await scenario('normal'); const BAD = WORDS.captureErrors.bad_clip, before = await posts();
    await record(400); let pid = await hang(), from = Date.now(); trayClick(WORDS.tray.cancel); await cameraFreed('hung, then Cancel', pid, from, 3_000); await pillSays('its words stay', N.cancelledRecording, []); await readyAgain('Cancel');
    await record(400); pid = await hang(); from = Date.now(); lock(); await cameraFreed('hung, then lock', pid, from, 3_000); await pillSays('its words stay', N.cancelledRecording, []); await readyAgain('a lock');

    await record(400); pid = await hang(); from = Date.now(); trayClick(WORDS.tray.cancel); keys.press(); await until('preparing', () => state() === 'preparing'); await cameraFreed('hung, Cancel, a new start at once', pid, from, 3_000);
    await pillSays('the new start is told soon, and no dark camera is blamed', BAD, []); check('soon: not after 10 s', Date.now() - from < 5_000, Date.now() - from); await readyAgain('that');

    await record(400); pid = await hang(); from = Date.now(); trayClick(WORDS.tray.cancel); keys.press(); await until('preparing', () => state() === 'preparing'); await sleep(300); trayClick(WORDS.tray.cancel);
    await cameraFreed('hung, Cancel, start, Cancel', pid, from, 3_000); await pageBack(pid); await sleep(700); check('a start he cancelled meanwhile never opens the camera', await js('pill', `cams.length`) === 0 && state() === 'notice', state()); await readyAgain('that');

    await record(400); pid = await hang(); from = Date.now(); trayClick(WORDS.tray.withdraw); await cameraFreed('hung, then consent withdrawn', pid, from, 3_000); await pageBack(pid); await sleep(500);
    check('withdrawn: the camera stays off', await js('pill', `cams.length`) === 0); check('nothing of the hung recordings was sent', await posts() === before); typedExactly('nor typed');
  },
  async 'hung-stop'() {
    await boot(); await scenario('normal'); await record(800); const pid = await hang(), from = Date.now(); keys.tap(); await until('translating', () => state() === 'translating');
    await cameraFreed('hung, then one tap', pid, from, 12_000); await pillSays('its words', WORDS.captureErrors.bad_clip, []); check('nothing was sent', await posts() === 0); typedExactly('nothing typed');
    await sign(); await pillSays('a new run works', SENT, ['check_last']); typedExactly('typed once', `insert: ${words(normal).text}`);
  },
  /** Main ends the page again while it is still loading. Uses the machine's own timer event, so nobody waits 10 s for it. */
  async reloads() {
    await boot(); await scenario('normal'); const page = running.window('pill')?.webContents as WebContents, told = (): number => ended.filter(e => e.page === 'pill').length;
    const reload = async (): Promise<void> => { const { run, timers } = running.ctx(); if (timers.live === undefined) throw new Error('not preparing'); running.dispatch({ type: 'timer', name: 'live', run, seq: timers.live }); await sleep(0); };
    const begin = async (): Promise<void> => { keys.press(); await until('preparing', () => state() === 'preparing'); };
    for (const wait of [0, 5, 20, 60, 150]) {
      const from = told(), loading = new Promise<void>(ok => { page.once('did-start-loading', () => { ok(); }); });
      await begin(); await reload(); await loading; await sleep(wait); await begin(); const was = { process: page.getOSProcessId() !== 0, crashed: page.isCrashed() }; await reload(); keys.press(); // a third start waits while the page is away
      await until('recording', () => state() === 'recording'); check(`ended again ${wait} ms into loading: the start that waited works`, true, { ...was, toldByElectron: told() - from }); keys.esc(); await pillSays('Esc', N.cancelledRecording, []);
      await record(300); crash('pill'); await pillSays('a real crash right after that is still reported', WORDS.captureErrors.bad_clip, []); await readyAgain(`${wait} ms`);
    }
    await sign(); await pillSays('a message after all that', SENT); typedExactly('typed once', `insert: ${words(normal).text}`);
  },
  /** Nobody presses anything: main ends it 30 s after the camera went on. */
  async backstop() {
    await boot(); await scenario('normal'); running.openWelcome(); await until('welcome', () => running.window('welcome')?.isVisible()); const welcome = pidOf('welcome');
    keys.press(); await until('recording', () => state() === 'recording'); const from = Date.now(); await sleep(300); const pid = await hang();
    await sleep(28_000); check('28 s: it is still given its time', state() === 'recording' && alive(pid)); await cameraFreed('hung for 30 s', pid, from, 32_000);
    await pillSays('its words', WORDS.captureErrors.bad_clip, []); await sign(); await pillSays('a new run right after works', SENT, ['check_last']); typedExactly('typed once', `insert: ${words(normal).text}`);
    check('welcome lives in its own process and is untouched', pidOf('welcome') === welcome && alive(welcome) && await js('welcome', `document.documentElement.dataset.ready`) === 'yes');
  },
  /** The review page crashes, or does not load. He did not discard anything. */
  async broken() {
    await boot(); await scenario('low_score'); const text = words(lowScore).text, KEPT: NoticeAction[] = ['insert_here', 'copy', 'discard'];
    const html = join(__dirname, '../ui/review/index.html'), away = (): void => { renameSync(html, `${html}.away`); }, home = (): void => { renameSync(`${html}.away`, html); }; // this part's own copy of dist
    const sentPage = (): Promise<void> => until('the sent message', async () => state() === 'review' && running.window('review')?.isVisible() && await reviewJs<boolean>(`return root?.querySelector('h1')?.textContent === ${JSON.stringify(R.sentHeading)}`));

    await sign(); await reviewOpen(); crash('review'); await pillSays('the review crashes: the message is kept', N.notTyped, KEPT); await reviewGone(); typedExactly('crash: nothing typed'); check('Electron told us', ended.at(-1)?.page === 'review', ended.at(-1));
    check('the English is in the notice', (await pillText()).includes(text)); await pillClick('insert_here'); await reviewOpen(); await clipShown('after Insert here', 'camera'); await reviewClick(R.type); await pillSays('Insert here asks again, then Type it', SENT, ['check_last']); await reviewGone(); typedExactly('typed once', `return: ${text}`);

    await pillClick('check_last'); await sentPage(); crash('review'); await until('idle', () => state() === 'idle'); check('Check last crashes, nothing waited: the pill goes away', !running.window('pill')?.isVisible() && running.window('review') === null);

    away(); await sign(); await pillSays('the review does not load: the message is kept', N.notTyped, KEPT, 15_000); await reviewGone(); typedExactly('not loaded: nothing typed');
    trayClick(WORDS.tray.checkLast); await until('review', () => state() === 'review'); await until('its end', () => state() === 'notice', 15_000); await pillSays('Check last does not load: back to the message', N.notTyped, KEPT); home();
    trayClick(WORDS.tray.checkLast); await sentPage(); crash('review'); await until('its end', () => state() === 'notice'); await pillSays('Check last crashes: back to the message', N.notTyped, KEPT);
    trayClick(WORDS.tray.checkLast); await sentPage(); await titleBarClose('review'); await until('its end', () => state() === 'notice'); await pillSays('Check last, title bar: back to the message', N.notTyped, KEPT);
    await pillClick('copy'); await pillSays('Copy', N.copied); check('Copy gives this message', copied.at(-1) === text);

    await sign(); await reviewOpen(); crash('review'); await pillSays('crash again', N.notTyped, KEPT); await pillClick('discard'); await until('idle', () => state() === 'idle'); check('Discard: the clip and the English are gone', running.ctx().text === null && running.ctx().clip === null);

    running.openWelcome(); await until('welcome', () => running.window('welcome')?.isVisible()); await sign(); await reviewOpen(); const pids = [pidOf('review'), pidOf('welcome')], pill = pidOf('pill');
    crash('pill'); await until('its end', () => !alive(pill)); await pageBack(pill); check('the pill crashes: review and welcome keep their pages', pidOf('review') === pids[0] && pidOf('welcome') === pids[1] && state() === 'review' && await js('welcome', `document.documentElement.dataset.ready`) === 'yes');
    typedExactly('nothing typed so far'); await reviewClick(R.type); await pillSays('Type it still works', SENT, ['check_last']); await reviewGone(); typedExactly('typed once', `return: ${text}`);
  },
  /** Our own practice box has the focus. The helper only listens: no target, no window comes forward. */
  async practice() {
    await boot(); await scenario('normal'); running.openWelcome(); await until('welcome', () => running.window('welcome')?.isVisible()); desk.welcomeFocus = true;
    await js('welcome', `window.got = []; window.signstroke.on('practice:insert', e => got.push(e.text)); void 0`); const at = keys.commands.length, begin = async (): Promise<void> => { await sleep(750); desk.press(); await until('recording', () => state() === 'recording'); await sleep(700); };
    await begin(); check('the shortcut: the helper is asked to listen', keys.commands.slice(at).includes('listen'), keys.commands.slice(at)); keys.tap(); await until('the end of the recording', () => state() !== 'recording'); check('one tap ends it', state() === 'translating', state());
    await pillSays('words', N.sentToPractice, ['check_last']); check('the box got the text once', (await js<string[]>('welcome', `got`)).join() === words(normal).text); check('the camera is off', await tracksEnded());
    await begin(); keys.esc(); await pillSays('Esc', N.cancelledRecording, []); check('Esc: the camera is off', await tracksEnded());
    await begin(); const n = keys.args.length; keys.kill(); await until('a new helper', () => keys.args.length > n && running.ctx().helper === 'up'); await sleep(100); keys.tap(); await pillSays('the helper died meanwhile: a tap still ends it', N.sentToPractice, ['check_last']);
    check('the box got two texts in all', (await js<string[]>('welcome', `got`)).length === 2); const said = keys.commands.slice(at); check('the helper was never told to begin, insert or return', !said.some(c => ['begin', 'insert', 'return', 'front', 'retarget'].includes(c)), said);
    desk.welcomeFocus = false; await readyAgain('practice');
  },
  async withdrawn() {
    await boot(); await sign(); await pillSays('a message that was sent', SENT); typed(); await scenario('busy'); await sign(); await pillSays('a clip waits', S.busy, ['try_again', 'discard']); check('it is there', running.ctx().clip);
    trayClick(WORDS.tray.checkLast); await reviewOpen(); await scenario('normal'); const before = await posts(); trayClick(WORDS.tray.withdraw); await sleep(100); check('withdrawn: the sent message stays open', state() === 'review'); check('the waiting clip is gone', running.ctx().clip === null);
    await reviewClick(R.close); await reviewGone(); await sleep(800); check('after Close: no upload, nothing offered', await posts() === before && state() === 'idle' && !running.window('pill')?.isVisible(), state()); typedExactly('nothing typed');
  },
  /** macOS asks its own question about the camera right after the consent, and he needs 12 s to answer. The camera has 10 s to start, and they begin after the answer. */
  async 'camera-question'() {
    macCamera.on = true; macCamera.waitMs = 12_000; await boot({ consent: false }); await until('welcome', () => running.window('welcome')?.isVisible());
    await js('welcome', `[...document.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(WORDS.welcome.agree)}).click(); void 0`); await until('consent', () => running.ctx().settings.consentAt !== null);
    const from = Date.now(); keys.press(); await until('get ready', () => state() === 'preparing'); await sleep(11_000); check('the question is still open: it waits, and says nothing wrong', state() === 'preparing' && macCamera.asked === 0, await pillText());
    await until('recording', () => state() === 'recording', 9_000); check('answered after 12 s: it records, and macOS was asked before the first recording', macCamera.asked >= 1, { ms: Date.now() - from, asked: macCamera.asked });
    await sleep(900); keys.tap(); await pillSays('and the message is sent', SENT, ['check_last']);
  },
  async 'first-run'() {
    await boot({ consent: false }); await until('welcome', () => running.window('welcome')?.isVisible()); check('first run: welcome opens by itself, in front', fronted.join() === 'welcome');
    keys.press(); await sleep(400); check('a start before consent does nothing', state() === 'idle' && await js('pill', `cams.length`) === 0);
    const agree = `[...document.querySelectorAll('button')].find(b => b.textContent === ${JSON.stringify(WORDS.welcome.agree)}).click(); void 0`;
    const ready = `(() => { const r = document.querySelector('.ready'); return r.hidden ? '' : r.textContent; })()`; check('before I agree: it does not say ready', await js('welcome', ready) === '');
    const before = Date.now(); await js('welcome', agree); await until('ready', async () => await js('welcome', ready) !== ''); check('I agree: the window stays and says what comes next', running.window('welcome')?.isVisible() === true && await js('welcome', ready) === WORDS.welcome.readyHeading + WORDS.welcome.ready('win') + WORDS.welcome.macSteps.join('') && told.length === 0);
    check('I agree: the focus is on the new words, not on a button', await js('welcome', `document.activeElement.textContent`) === WORDS.welcome.readyHeading);
    const at = running.ctx().settings.consentAt, given = at === null ? NaN : Date.parse(at), after = Date.now(); check('I agree: there is a time', Number.isFinite(given)); check('I agree: the time is ours, from this click', given >= before && given <= after, { msAfterClick: given - before, msUntilLooked: after - before });
    await js('welcome', `window.signstroke.call('settings:set', { trigger: 'space' }).then(() => { window.dispatchEvent(new Event('focus')); })`); await until('the other key', async () => await js('welcome', ready) === WORDS.welcome.readyHeading + WORDS.welcome.ready('space') + WORDS.welcome.macSteps.join('')); check('the ready words follow the shortcut', true);
    running.window('welcome')?.close(); await until('welcome to close', () => running.window('welcome') === null); check('closed: Windows says once that it still runs', told.join() === `${WORDS.welcome.stillRunning}. ${WORDS.welcome.stillRunningHow('space')}`, told);
    running.openWelcome(); await until('welcome again', () => running.window('welcome')?.isVisible()); check('opened again: still ready', await js('welcome', ready) !== ''); await js('welcome', `window.signstroke.call('settings:set', { trigger: 'win' })`); running.window('welcome')?.close(); await until('welcome to close again', () => running.window('welcome') === null); check('closed again: no second message', told.length === 1);
    const saved = (JSON.parse(readFileSync(join(plan.userData, 'settings.json'), 'utf8')) as { consentAt: unknown }).consentAt; check('I agree: it is in the file, the same time, after the window was closed twice', at !== null && saved === at, { inFile: typeof saved === 'string' ? 'yes' : 'no', msApart: typeof saved === 'string' ? Date.parse(saved) - given : null });
    app.emit('second-instance', {}, ['--at-login'], ''); await sleep(300); check('a second start at login stays quiet', running.window('welcome') === null); app.emit('second-instance', {}, [], ''); await until('welcome', () => running.window('welcome')?.isVisible()); check('a second start opens welcome', true);
    check('judge code: wrong, then right', await js('welcome', `window.signstroke.call('judge:code', { code: 'nope' })`) === false && await js('welcome', `window.signstroke.call('judge:code', { code: 'judge' })`) === true);

    await js('welcome', `window.got = []; window.signstroke.on('practice:insert', e => got.push(e.text)); void 0`); desk.welcomeFocus = true; await sign(); desk.welcomeFocus = false;
    await pillSays('practice box: words', N.sentToPractice, ['check_last']); check('practice box: got the text once', (await js<string[]>('welcome', `got`)).join() === words(normal).text); typedExactly('practice box: the helper types nothing');
    desk.welcomeFocus = true; await record(); desk.welcomeFocus = false; running.window('welcome')?.close(); keys.tap(); await pillSays('practice box closed meanwhile', N.moved, ['insert_here', 'copy', 'discard']); typedExactly('closed: nothing typed');
    await pillClick('discard'); await readyAgain('practice');
  },
  /** After an update, or from the Start menu: consent is there already. Without a window it looked as if nothing had opened. */
  async 'start-again'() {
    await boot({ byPerson: true }); await until('welcome', () => running.window('welcome')?.isVisible()); const ready = `(() => { const r = document.querySelector('.ready'); return r.hidden ? '' : r.textContent; })()`;
    await until('ready', async () => await js('welcome', ready) !== ''); check('started by a person: the window opens, in front, and says ready', fronted.join() === 'welcome' && await js('welcome', ready) === WORDS.welcome.readyHeading + WORDS.welcome.ready('win') + WORDS.welcome.macSteps.join(''), { fronted, text: await js('welcome', ready) });
    running.window('welcome')?.close(); await until('welcome to close', () => running.window('welcome') === null); check('closed: nothing is said again', told.length === 0); await sign(); await pillSays('and the app works', SENT, ['check_last']); typed();
  },
  async basics() {
    await boot(); check('started at login: no window', running.window('welcome') === null);
    // net.fetch, as service.ts uses it
    const init = (o: RequestInit): RequestInit => ({ redirect: 'error', cache: 'no-store', ...o }), outcome = (p: Promise<Response>): Promise<string> => p.then(r => String(r.status), () => 'refused');
    check('net.fetch: a redirect is refused', await outcome(net.fetch(`${plan.control}/net/redirect`, init({}))) === 'refused');
    const bytes = new Uint8Array(3_000_000).map((_, i) => i * 7), echo = await net.fetch(`${plan.control}/net/echo`, init({ method: 'POST', body: bytes, headers: { 'content-type': 'video/mp4' } }));
    check('net.fetch: 3 MB arrive unchanged', Buffer.from(await echo.arrayBuffer()).equals(Buffer.from(bytes)));
    const stop = new AbortController(), from = Date.now(); setTimeout(() => { stop.abort(); }, 200); check('net.fetch: abort ends a request that hangs', await outcome(net.fetch(`${plan.control}/net/hang`, init({ signal: stop.signal }))) === 'refused' && Date.now() - from < 1_000, Date.now() - from);

    // permissions and pages
    const ask = (what: string): string => `navigator.mediaDevices.getUserMedia(${what}).then(s => { s.getTracks().forEach(t => t.stop()); return 'open'; }, e => e.name)`;
    check('pill: the picture is allowed', await js('pill', ask('{ video: true }')) === 'open'); check('pill: sound is refused', await js('pill', ask('{ audio: true }')) === 'NotAllowedError'); check('pill: picture with sound is refused', await js('pill', ask('{ video: true, audio: true }')) === 'NotAllowedError');
    running.openWelcome(); await until('welcome', () => running.window('welcome')?.isVisible()); check('welcome: the camera is refused', await js('welcome', ask('{ video: true }')) === 'NotAllowedError');
    check('a page cannot open a window', await js('welcome', `window.open('https://example.invalid') === null`)); await js('welcome', `location.href = 'https://example.invalid/'; void 0`); await sleep(300); check('a page cannot go elsewhere', running.window('welcome')?.webContents.getURL() === 'app://ui/welcome/index.html');
    const run = running.ctx().run; await js('welcome', `Promise.all([window.signstroke.call('capture:live', { id: ${run} }), window.signstroke.call('notice:action', { action: 'copy' }), window.signstroke.call('review:discard', { id: ${run} })])`);
    check('calls from the wrong window do nothing', state() === 'idle' && await js('pill', `window.signstroke.call('review:type', { id: ${run}, text: 'x' })`) === 'error' && await js('pill', `window.signstroke.call('settings:set', { consentAt: 'x' })`) !== null);

    // token, tray, pill
    await sign(); await pillSays('a normal message', SENT, ['check_last']); if (!MAC) { await until('the token file', () => readdirSync(plan.userData).includes('token')); check('the token is on disk, encrypted', !readFileSync(join(plan.userData, 'token'), 'utf8').includes('expires')); }
    const menu = Menu.buildFromTemplate(running.tray()); check('the tray menu builds without samples', menu.items.length > 10 && menu.items.find(i => i.label === WORDS.tray.sample)?.visible === false);
    const icon = nativeImage.createFromDataURL(`data:image/png;base64,${TRAY_PNG.at(-1)?.png ?? ''}`); check('the tray icon is a picture', !icon.isEmpty() && icon.getSize().width === 32); writeFileSync(join(plan.out, 'tray-icon.png'), icon.resize({ width: 128 }).toPNG());
    check('the pill is put at the top centre of the screen with the pointer', places.length > 0 && places.every(p => p.right), places.at(-1));
    check('the pill cannot take the focus', running.window('pill')?.isFocusable() === false);
    await pillSays('its notice is on', SENT); await sleep(700); /* a new button ignores clicks for 0.6 s */ const spot = await js<{ x: number; y: number }>('pill', `(() => { const r = document.querySelector('button').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
    const page = running.window('pill')?.webContents as WebContents; for (const type of ['mouseDown', 'mouseUp'] as const) page.sendInputEvent({ type, ...spot, button: 'left', clickCount: 1 });
    await until('Check last after a mouse click', () => state() === 'review'); check('a mouse click reaches a pill button', true); await until('its page', () => reviewJs<boolean>(`return Boolean(root?.querySelector('h1'))`)); await reviewClick(R.close); await reviewGone();

    // A held key repeats all the time, while the camera opens and into the recording. One repeat after a slow start would be a real press.
    desk.press(); const held = setInterval(() => { desk.press(); }, 100); await until('recording', () => state() === 'recording'); await sleep(450); clearInterval(held); check('the second shortcut: a held key that repeats is one press', state() === 'recording'); await sleep(750); desk.press(); await pillSays('the second shortcut: start and stop', SENT);
    await js('pill', `navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('x', 'NotAllowedError'); }; void 0`); keys.press(); await pillSays('camera blocked', WORDS.captureErrors.camera_blocked, ['open_camera_settings']);
    await pillClick('open_camera_settings'); await sleep(100); check('Open settings opens only the camera page', openedLinks.join() === (MAC ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Camera' : 'ms-settings:privacy-webcam'));
    { const asked = (await arrived()).map(a => a.route); check('one token for both messages', asked.filter(r => r === 'POST /api/token').length === 1 && asked.filter(r => r === 'POST /api/translate').length === 2, asked); }
    if (MAC) check('Mac: the token was never written to a file, see app.ts', !readdirSync(plan.userData).some(f => f.startsWith('token')));
  },
  async 'real-tracker'() {
    await boot(); const pid = pidOf('pill'), busy: number[] = [];
    for (const wait of [100, 300, 600, 1_000]) { keys.press(); await until('recording', () => state() === 'recording'); await sleep(wait); keys.esc(); const from = Date.now(); await js('pill', '1'); busy.push(Date.now() - from); await sleep(2_300); }
    check('Esc while the hand tracking loads: a busy page is not taken for one that hangs', pidOf('pill') === pid && ended.length === 0, { answeredAfter: busy });
    await record(4_000); keys.tap(); await pillSays('real tracker, no hands: words', WORDS.captureErrors.no_signing, [], 15_000); check('no hands: nothing was uploaded', await posts() === 0); typedExactly('no hands: nothing typed'); await readyAgain('no hands');
  },
  /** Makes the clip that the next part plays as a sample. */
  async 'samples-make'() {
    await boot(); await sign(1_500); await until('the clip', () => running.ctx().clip !== null || state() === 'notice'); const clip = running.ctx().clip ?? running.ctx().last?.clip;
    if (clip) writeFileSync(join(plan.out, 'clip.mp4'), clip.bytes); check('a clip to play', clip); await pillSays('and it was sent', SENT); typed();
  },
  async samples() {
    await boot({ consent: false }); await until('welcome', () => running.window('welcome')?.isVisible()); const before = await posts();
    check('the tray offers the installed samples', running.tray().find(i => i.label === WORDS.tray.sample)?.visible === true);
    trayClick(WORDS.welcome.samples.ordinary, WORDS.tray.sample); await until('the sample to play', () => state() === 'recording'); await pillSays('sample: label', WORDS.labels.sample); check('sample: skip words', (await pillText()).includes(P.skip('win'))); keys.tap();
    await pillSays('sample from the tray: sent, without consent or camera', SENT, ['check_last']); typedExactly('sample: typed once', `insert: ${words(normal).text}`); check('sample: the camera stayed off, one upload', await js('pill', `cams.length`) === 0 && await posts() === before + 1);
    await js('welcome', `window.got = []; window.signstroke.on('practice:insert', e => got.push(e.text)); window.signstroke.call('sample:start', { sample: 'ordinary' })`); await pillSays('sample from welcome plays to its end: practice box', N.sentToPractice, ['check_last'], 12_000); check('sample: the practice box got it', (await js<string[]>('welcome', `got`)).length === 1);
    desk.welcomeFocus = true; const at = keys.commands.length, play = async (): Promise<void> => { await js('welcome', `window.signstroke.call('sample:start', { sample: 'ordinary' })`); await until('the sample to play', () => state() === 'recording'); await sleep(200); };
    await play(); keys.tap(); await until('its end', () => state() !== 'recording'); check('sample, practice box: one tap ends it', state() === 'translating', state()); await pillSays('and it arrives', N.sentToPractice, ['check_last']);
    await play(); keys.esc(); await pillSays('sample, practice box: Esc', N.cancelledRecording, []); const told = keys.commands.slice(at); check('sample, practice box: the helper only listened', told.filter(c => c === 'listen').length === 2 && !told.some(c => ['begin', 'insert', 'return', 'front'].includes(c)), told); desk.welcomeFocus = false; typed();
    await scenario('serious'); trayClick(WORDS.welcome.samples.ordinary, WORDS.tray.sample); await until('the sample to play', () => state() === 'recording'); await sleep(200); keys.tap(); await reviewOpen(); await clipShown('sample, first opening', 'sample'); await reviewClick(R.type); await pillSays('a serious sample', SENT, ['check_last']); await reviewGone();
    await pillClick('check_last'); await reviewOpen(); await clipShown('sample, Check last', 'sample', true); await reviewClick(R.close); await reviewGone(); typed();
    await scenario('busy'); trayClick(WORDS.welcome.samples.serious, WORDS.tray.sample); await until('the sample to play', () => state() === 'recording'); await sleep(200); keys.tap(); await pillSays('server busy: the recorded sample is offered', S.busy, ['try_again', 'recorded_sample', 'discard']); typed();
    const uploads = await posts(); await pillClick('recorded_sample'); await until('the recorded reply', () => ['review', 'notice'].includes(state()) && running.ctx().label === WORDS.labels.recordedReply);
    await pillSays('recorded reply: label', WORDS.labels.recordedReply); check('recorded reply: no upload', await posts() === uploads); typedExactly('recorded reply: typed once', `insert: ${words(oneBlock).text}`);
    await pillClick('check_last'); await reviewOpen(); await clipShown('recorded reply, Check last', 'sample', true); await reviewClick(R.close); await reviewGone();
  },
  /** The clips and replies that the app ships, as they are. The server is busy, so the saved reply is used. Real hand tracking in both windows. */
  async 'shipped-samples'() {
    await boot({ consent: false }); await until('welcome', () => running.window('welcome')?.isVisible()); await scenario('busy');
    const folder = join(__dirname, '../ui/samples'), all = loadManifest(folder).filter(s => s.reply); check('samples with a real reply', all.length > 0, all.map(s => s.id));
    for (const s of all) {
      const reply = await loadReply(folder, s); if (!reply) throw new Error(`${s.id} cannot be read`);
      const { translation, facts, clip } = reply, want = decide(translation, facts, { id: 1, hwnd: '1', app: 'notepad', elevated: false }), text = cleanText(translation.text), before = await posts();
      check(`${s.id}: picture size read from the clip`, clip.width !== 640 && clip.height >= 480, { width: clip.width, height: clip.height });
      trayClick(WORDS.welcome.samples[s.id], WORDS.tray.sample); await until('the sample to play', () => state() === 'recording', 15_000); await pillSays(`${s.id}: plays to its end`, S.busy, ['try_again', 'recorded_sample', 'discard'], 25_000);
      check(`${s.id}: sent to our server first`, await posts() > before); typedExactly(`${s.id}: nothing typed yet`);
      await pillClick('recorded_sample');
      if (want.action === 'type') { await pillSays(`${s.id}: typed at once`, SENT); typedExactly(`${s.id}: typed once`, `insert: ${text}`); continue; }
      await reviewOpen(); await clipShown(s.id, 'sample'); check(`${s.id}: the review shows the whole reply and its reason`, await reviewEnglish() === text && (await reviewJs<string>(`return root.textContent`)).includes(want.line), want.reasons);
      await until("the signer's hands", () => reviewJs<boolean>(`const c = root.querySelector('canvas'); return !c.hidden && c.width > 0 && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((x, i) => i % 4 !== 3 && x > 60)`), 25_000);
      await shot('review', `shipped-${s.id}`); typedExactly(`${s.id}: still nothing typed`);
      await reviewClick(R.type); await pillSays(`${s.id}: typed after Type it`, WORDS.labels.recordedReply); await reviewGone(); typedExactly(`${s.id}: typed once`, `return: ${text}`);
    }
  },
  /** A computer-made signer in front of the "webcam". Recording, hand tracking, check and review are the real ones. Only the keys and the text field are scripted. */
  async clip() {
    const c = plan.clip; if (!c) throw new Error('no clip'); await boot(); if (!c.real) await scenario(c.id);
    for (let n = 1; n <= c.times; n++) {
      const name = `${c.id} ${n}`; keys.press(); await until('recording', () => state() === 'recording', 20_000); await sleep(c.recordMs); if (state() === 'recording') keys.tap();
      const from = Date.now(); await until('the answer', () => ['review', 'notice'].includes(state()), 60_000); const ctx = running.ctx(), t = ctx.translation ?? ctx.last?.translation ?? null, waited = Date.now() - from;
      if (!t) { check(`${name}: a translation came`, false, { pill: await pillText(), waited }); continue; }
      const text = cleanText(t.text), facts = ctx.facts; check(`${name}: meant "${c.meant}", came back "${text}"`, true, { waitedMs: waited, signingSec: facts?.signingSec, handsSeen: facts?.handsSeen, tracked: facts?.tracked });
      if (state() === 'review') {
        await reviewOpen(); const opened = Date.now(); typedExactly(`${name}: review, nothing typed`); check(`${name}: the review shows the whole reply`, await reviewEnglish() === text);
        await until("the signer's hands", () => reviewJs<boolean>(`const c = root.querySelector('canvas'); return !c.hidden && c.width > 0 && c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((x, i) => i % 4 !== 3 && x > 60)`), 25_000); check(`${name}: real hands on screen`, true, { ms: Date.now() - opened });
        await sleep(600); await shot('review', `clip-${c.id}-${n}`); await reviewClick(R.type); await pillSays(`${name}: sent after Type it`, SENT); await reviewGone(); typedExactly(`${name}: typed once, exact`, `return: ${text}`);
      } else { await pillSays(`${name}: sent`, SENT); typedExactly(`${name}: typed once, exact`, `insert: ${text}`); }
      check(`${name}: the camera is off again`, await tracksEnded()); await sleep(1_000);
    }
    if (!c.real) await cancelledReading(c.id, c.recordMs);
  },
  async 'quit-recording'() { await boot(); await record(400); keys.endHangs = true; },
  async 'quit-translating'() { await boot(); await sign(); await until('the job', () => running.ctx().handle !== null); },
};

const part = PARTS[plan.part];
if (!part) throw new Error(`no part ${plan.part}`);
part().then(quit, async (e: unknown) => { check('the part ran to its end', false, e instanceof Error ? e.message : String(e)); await report('done'); app.exit(1); });
