import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import type { CaptureFacts, Clip, Decision, InsertResult, Settings, Translation, HandFrame } from '../../../contracts/types.ts';
import { LIMITS } from '../../../contracts/limits.ts';
import { WORDS } from '../../../contracts/words.ts';
import { createDispatcher } from '../../../src/main/dispatcher.ts';
import { createEffects, type Ports } from '../../../src/main/effects.ts';
import { handleText, readCall, topCentre } from '../../../src/main/guards.ts';
import type { Helper } from '../../../src/main/helper.ts';
import { initial, type Deps, type Effect } from '../../../src/main/machine.ts';
import { insideFolder, loadManifest, loadReply, readReply } from '../../../src/main/samples.ts';
import { ServiceAborted, ServiceFailure, type Service } from '../../../src/main/service.ts';
import { createSettingsFile, createTokenStore, parseSettings } from '../../../src/main/store.ts';
import { TRAY_PNG } from '../../../src/main/icon.ts';
import { trayTemplate } from '../../../src/main/tray.ts';

const NOW = Date.parse('2026-12-31T09:00:00Z'), SECRET = 'an invented private sentence';
const FACTS: CaptureFacts = { durationSec: 3, signingSec: 2, handsSeen: 1, cutAtEnd: false, tracked: true };
const clip = (o: Partial<Clip> = {}): Clip => ({ bytes: new Uint8Array(10), mime: 'video/mp4', durationSec: 3, width: 640, height: 480, cutAtEnd: false, source: { kind: 'camera' }, ...o });
const T: Translation = { text: SECRET, confidence: 0.9, segments: [], model: 'm' };
const D: Decision = { action: 'review', reasons: [], line: 'x', marks: [] };
const SET: Settings = { trigger: 'win', consentAt: '2026-12-30T00:00:00.000Z', startAtLogin: false };
const settle = (): Promise<void> => new Promise(r => setTimeout(r, 5));
function folder(t: { after(f: () => void): void }): string {
  const dir = mkdtempSync(join(tmpdir(), 'signstroke-shell-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir;
}

// ---------- guards ----------

test('calls: good ones pass, and only known fields are copied', () => {
  assert.deepEqual(readCall('capture:live', { id: 3, extra: 1 }, 'pill', NOW), { id: 3 });
  assert.deepEqual(readCall('capture:autostop', { id: 3, reason: 'time' }, 'pill', NOW), { id: 3, reason: 'time' });
  assert.deepEqual(readCall('capture:failed', { id: 3, code: 'camera_dark' }, 'pill', NOW), { id: 3, code: 'camera_dark' });
  assert.deepEqual(readCall('notice:action', { action: 'copy' }, 'pill', NOW), { action: 'copy' });
  assert.deepEqual(readCall('review:type', { id: 1, text: 'Hi' }, 'review', NOW), { id: 1, text: 'Hi' });
  assert.deepEqual(readCall('sample:start', { sample: 'serious' }, 'welcome', NOW), { sample: 'serious' });
  assert.deepEqual(readCall('judge:code', { code: ' judge ' }, 'welcome', NOW), { code: 'judge' });
  const points = Array.from({ length: 21 }, () => [0.1, 0.2, -0.1]), frames = [{ t: 0.1, hands: [{ side: 'L', score: 0.9, points }] }];
  const done = readCall('capture:done', { id: 2, clip: { ...clip(), extra: 1 }, facts: FACTS, frames }, 'pill', NOW);
  assert.deepEqual(done, { id: 2, clip: clip(), facts: FACTS, frames });
});

test('calls: bad ones are refused', () => {
  for (const bad of [null, undefined, 7, 'x', [], {}, { id: '3' }, { id: 1.5 }, { id: -1 }, { id: NaN }]) assert.equal(readCall('capture:live', bad, 'pill', NOW), null);
  assert.equal(readCall('capture:autostop', { id: 1, reason: 'toString' }, 'pill', NOW), null);
  assert.equal(readCall('capture:failed', { id: 1, code: 'offline' }, 'pill', NOW), null);
  assert.equal(readCall('notice:action', { action: '__proto__' }, 'pill', NOW), null);
  assert.equal(readCall('review:type', { id: 1, text: 'x'.repeat(10_001) }, 'review', NOW), null);
  assert.equal(readCall('sample:start', { sample: '../x' }, 'welcome', NOW), null);
  for (const code of ['', '  ', 'x'.repeat(201), 5]) assert.equal(readCall('judge:code', { code }, 'welcome', NOW), null);
});

test('calls: only the right window may use a channel', () => {
  assert.equal(readCall('capture:live', { id: 1 }, 'review', NOW), null);
  assert.equal(readCall('review:type', { id: 1, text: 'Hi' }, 'pill', NOW), null);
  assert.equal(readCall('sample:start', { sample: 'serious' }, 'pill', NOW), null);
  assert.equal(readCall('welcome:close', undefined, 'review', NOW), null);
  assert.deepEqual(readCall('welcome:close', undefined, 'welcome', NOW), {});
  assert.deepEqual(readCall('settings:get', undefined, 'review', NOW), {});
});

test('calls: hands read from the clip, with masks', () => {
  const side = 256, mask = (o: object = {}): object => ({ width: side, height: side, data: new Uint8Array(side * side), face: new Uint8Array(side * side), ...o });
  const read = (frames: unknown, last: unknown = true, from: 'pill' | 'review' = 'pill'): unknown => readCall('capture:hands', { id: 4, frames, last }, from, NOW);
  const shared = new Uint8Array(side * side * 2 + 5), good = [{ t: 0, hands: [], skin: mask({ data: shared.subarray(5, 5 + side * side), extra: 1 }) }, { t: 0.1, hands: [] }];
  const got = read(good, false) as { id: number; last: boolean; frames: HandFrame[] };
  assert.deepEqual([got.id, got.last, got.frames.length, Object.keys(got.frames[0]?.skin ?? {}), 'skin' in (got.frames[1] ?? {})], [4, false, 2, ['width', 'height', 'data', 'face'], false]);
  assert.equal(got.frames[0]?.skin?.data.buffer.byteLength, side * side); // its own buffer, not a view of a larger one
  for (const bad of [null, 5, mask({ width: 255 }), mask({ data: new Uint8Array(3) }), mask({ face: [1] }), mask({ face: undefined })]) assert.equal(read([{ t: 0, hands: [], skin: bad }]), null);
  assert.equal(read(good, 'yes'), null); assert.equal(read(good, true, 'review'), null); assert.equal(read(undefined), null);
  const skin = mask(); assert.ok(read(Array.from({ length: LIMITS.readAheadFrames }, () => ({ t: 0, hands: [], skin })).slice(0, 3)));
  assert.equal(read(Array.from({ length: LIMITS.readAheadFrames + 1 }, () => ({ t: 0, hands: [], skin }))), null);
  assert.equal(readCall('capture:done', { id: 1, clip: clip(), facts: FACTS, frames: good }, 'pill', NOW), null); // live frames have no masks
});

test('calls: a clip or frames that are not right', () => {
  const read = (c: unknown, frames: unknown = [], facts: unknown = FACTS): unknown => readCall('capture:done', { id: 1, clip: c, facts, frames }, 'pill', NOW);
  assert.ok(read(clip()));
  for (const c of [
    clip({ bytes: new Uint8Array(0) }), clip({ bytes: new Uint8Array(LIMITS.maxUploadBytes + 1) }), { ...clip(), bytes: [1, 2] }, { ...clip(), bytes: new ArrayBuffer(4) },
    { ...clip(), mime: 'text/html' }, clip({ durationSec: Infinity }), clip({ width: 0.5 }), { ...clip(), source: { kind: 'sample', sample: 'x' } }, { ...clip(), cutAtEnd: 'yes' },
  ]) assert.equal(read(c), null);
  assert.equal(read(clip(), [{ t: NaN, hands: [] }]), null);
  assert.equal(read(clip(), [{ t: 0, hands: [{ side: 'L', score: 1, points: [[0, 0, 0]] }] }]), null);
  assert.equal(read(clip(), Array.from({ length: 1001 }, () => ({ t: 0, hands: [] }))), null);
  assert.equal(read(clip(), [], { ...FACTS, tracked: 1 }), null);
});

test('settings:set: known keys only; main sets the consent time; only welcome can give consent', () => {
  assert.deepEqual(readCall('settings:set', { trigger: 'space', startAtLogin: true }, 'pill', NOW), { trigger: 'space', startAtLogin: true });
  assert.deepEqual(readCall('settings:set', { consentAt: 'anything' }, 'welcome', NOW), { consentAt: '2026-12-31T09:00:00.000Z' });
  assert.deepEqual(readCall('settings:set', { consentAt: null }, 'review', NOW), { consentAt: null });
  assert.equal(readCall('settings:set', { consentAt: 'anything' }, 'pill', NOW), null);
  for (const bad of [{ trigger: 'alt' }, { startAtLogin: 1 }, { consentAt: 5 }, { other: true }, [], null]) assert.equal(readCall('settings:set', bad, 'welcome', NOW), null);
});

test('window handle and pill place', () => {
  const b = Buffer.alloc(8); b.writeBigUInt64LE(0x1_0002_0304n);
  assert.equal(handleText(b), '4295099140');
  assert.equal(handleText(Buffer.from([4, 3, 2, 0])), '131844');
  assert.equal(handleText(Buffer.alloc(2)), null); assert.equal(handleText(Buffer.alloc(8)), null);
  assert.deepEqual(topCentre({ x: -1920, y: 40, width: 1920, height: 1000 }, LIMITS.pillSize), { x: -1220, y: 40, width: 520, height: 150 });
});

// ---------- files ----------

test('settings file: broken or strange content never means consent', t => {
  const none: Settings = { trigger: LIMITS.defaultTrigger, consentAt: null, startAtLogin: false };
  for (const s of ['', '{', 'null', '[]', '7', '{"consentAt":true}', '{"consentAt":"soon"}', '{"trigger":"alt","startAtLogin":"yes"}']) assert.deepEqual(parseSettings(s), none, s);
  assert.deepEqual(parseSettings(JSON.stringify({ ...SET, trigger: 'space', other: 1 })), { ...SET, trigger: 'space' });
  const file = join(folder(t), 'settings.json'), store = createSettingsFile(file);
  assert.deepEqual(store.load(), none);
  store.save(SET); assert.deepEqual(store.load(), SET);
  store.save({ ...SET, consentAt: null }); assert.equal(createSettingsFile(file).load().consentAt, null);
});

test('token store: encrypted on disk, never plain; memory only when there is no encryption', async t => {
  const dir = folder(t), file = join(dir, 'token'), flip = (b: Buffer): Buffer => Buffer.from(b.map(x => x ^ 0x5a));
  let can = true;
  const safe = { isAsyncEncryptionAvailable: async () => can, encryptStringAsync: async (s: string) => flip(Buffer.from(s)), decryptStringAsync: async (b: Buffer) => ({ shouldReEncrypt: false, result: flip(b).toString() }) };
  const store = createTokenStore(file, safe);
  assert.equal(await store.get(), null);
  await store.set('tok-123'); assert.ok(!readFileSync(file, 'utf8').includes('tok-123'));
  assert.equal(await createTokenStore(file, safe).get(), 'tok-123');
  await store.clear(); assert.equal(await store.get(), null); assert.throws(() => readFileSync(file));
  can = false; await store.set('tok-456');
  assert.equal(await store.get(), 'tok-456'); assert.throws(() => readFileSync(file));
  assert.equal(await createTokenStore(file, safe).get(), null);
});

test('samples: paths stay inside, broken entries are left out, replies are checked', async t => {
  const root = folder(t), s = { id: 'ordinary', file: 'a.mp4', intendedEnglish: 'x', cutAtEnd: true, sha256: '', durationSec: 2, made: '', reply: 'replies/a.json' };
  for (const bad of ['', '..', '../a', 'x/../../a', '/etc/a', 'C:\\a', 'C:a', '\\\\host\\a', 'a\0b', '.']) assert.equal(insideFolder(root, bad), null, bad);
  assert.equal(insideFolder(root, 'replies/a.json'), resolve(root, 'replies/a.json'));
  assert.deepEqual(loadManifest(root), []);
  writeFileSync(join(root, 'manifest.json'), JSON.stringify([s, s, { ...s, id: 'serious', file: '../b.mp4' }, { ...s, id: 'cut_off', reply: null }, 5]));
  const list = loadManifest(root); assert.deepEqual(list.map(x => x.id), ['ordinary', 'cut_off']);
  assert.equal(await loadReply(root, list[0]), null); // files missing
  mkdirSync(join(root, 'replies')); writeFileSync(join(root, 'a.mp4'), 'video'); writeFileSync(join(root, 'replies/a.json'), JSON.stringify(T));
  const r = await loadReply(root, list[0]);
  assert.deepEqual(r?.translation, T); assert.deepEqual([r?.clip.cutAtEnd, r?.clip.bytes.length, r?.facts.tracked, r?.facts.cutAtEnd], [true, 5, false, true]);
  assert.deepEqual([r?.clip.width, r?.clip.height], [640, 480]); // not a real video: the usual size
  const entry = Buffer.alloc(86); entry.writeUInt32BE(86, 0); entry.write('avc1', 4, 'latin1'); entry.writeUInt16BE(1280, 32); entry.writeUInt16BE(720, 34); // the size, where the MP4 standard puts it
  writeFileSync(join(root, 'a.mp4'), Buffer.concat([Buffer.from('\0\0\0\x18ftypisom\0\0\0\0isomavc1', 'latin1'), Buffer.from('\0\0\0\x66stsd\0\0\0\0\0\0\0\x01', 'latin1'), entry]));
  const wide = await loadReply(root, list[0]); assert.deepEqual([wide?.clip.width, wide?.clip.height], [1280, 720], 'the review places the hands by the real picture size');
  assert.equal(await loadReply(root, list[1]), null); assert.equal(await loadReply(root, undefined), null);
  for (const bad of [null, {}, { ...T, text: 1 }, { ...T, confidence: 2 }, { ...T, segments: [{ start: 2, end: 1, text: '' }] }, { ...T, model: 1 }]) assert.equal(readReply(bad), null);
});

// ---------- dispatcher ----------

const DEPS: Deps = { decide: () => D, cleanText: s => s };

test('dispatcher: an event caused by an effect waits until all effects of this event have run', () => {
  const seen: string[] = []; let drained = 0;
  const d = createDispatcher({
    ctx: initial({ settings: SET }), deps: DEPS, now: () => 5, done: () => { drained++; }, failed: () => {},
    run: e => { seen.push(e.do === 'helper' ? e.cmd : e.do); if (e.do === 'capture:start') d.dispatch({ type: 'capture:live', run: e.run }); },
  });
  d.dispatch({ type: 'hotkey', welcomeFront: true });
  assert.equal(d.ctx().state, 'recording'); assert.equal(drained, 1);
  assert.deepEqual(seen, ['pill', 'capture:start', 'timer', 'pill', 'timer']);
});

test('dispatcher: a broken effect does not stop the next ones, and only its kind is reported', () => {
  const told: string[] = [], ran: string[] = [];
  const d = createDispatcher({ ctx: initial({ settings: SET }), deps: DEPS, done: () => {}, failed: kind => { told.push(kind); }, run: e => { ran.push(e.do); if (e.do === 'pill') throw new Error(SECRET); } });
  d.dispatch({ type: 'hotkey', welcomeFront: true });
  assert.deepEqual(told, ['pill']); assert.ok(ran.includes('capture:start'));
  d.dispatch({ type: 'cancel' }); assert.equal(d.ctx().state, 'notice');
});

// ---------- effects ----------

function rig(o: { insert?: InsertResult; service?: Partial<Service>; welcome?: boolean; helper?: boolean } = {}) {
  const log: string[] = [], events: { type: string; [k: string]: unknown }[] = []; let ids = 0, shown: (ok: boolean) => void = () => {};
  const helper = {
    begin: () => log.push('begin'), listen: () => log.push('listen'), idle: () => log.push('idle'), hold: () => log.push('hold'), restart: () => log.push('restart'), mode: (t: string) => log.push(`mode ${t}`), retarget: (id: number) => log.push(`retarget ${id}`),
    insert: async (id: number) => { log.push(`insert ${id}`); return o.insert ?? 'ok'; }, return_: async (id: number) => { log.push(`return ${id}`); return o.insert ?? 'ok'; },
    front: async (h: string, force?: boolean) => { log.push(`front ${h} ${force}`); return null; }, quit: async () => { log.push('quit'); },
  } as unknown as Helper;
  const service = { translate: async () => T, resume: async () => T, remove: async (h: string) => { log.push(`remove ${h}`); }, ...o.service } as Service;
  const ports: Ports = {
    helper: o.helper === false ? null : helper, service, dispatch: e => { events.push(e); }, uuid: () => `uuid-${++ids}`, later: (_f, ms) => { log.push(`timer ${ms}`); },
    pill: { state: (show, data) => { log.push(`pill ${show} ${data.state}`); }, send: name => { log.push(name); }, reload: () => { log.push('pill reload'); } },
    review: { open: run => { log.push(`open ${run}`); return new Promise(r => { shown = r; }); }, shown: () => new Promise(r => { shown = r; }), handle: () => '99', focus: () => { log.push('focus'); }, close: run => { log.push(`close ${run}`); } },
    welcome: { open: () => { log.push('welcome'); }, practice: () => o.welcome !== false },
    copy: () => { log.push('copy'); }, cameraSettings: () => { log.push('camera settings'); }, save: () => { log.push('save'); }, reply: async () => null, wipe: what => { log.push(`wipe ${what}`); },
  };
  const effects = createEffects(ports);
  return { log, events, effects, run: (e: Effect) => { effects.run(e); }, shown: (ok: boolean) => { shown(ok); } };
}

test('effects: typing answers with the id of the effect', async () => {
  const a = rig({ insert: 'moved' });
  a.run({ do: 'helper', cmd: 'insert', run: 4, id: 9, text: SECRET }); a.run({ do: 'helper', cmd: 'return', run: 4, id: 9, text: SECRET }); await settle();
  assert.deepEqual(a.log, ['insert 9', 'return 9']); assert.deepEqual(a.events, [{ type: 'helper:inserted', id: 9, result: 'moved' }, { type: 'helper:inserted', id: 9, result: 'moved' }]);
  const none = rig({ helper: false }); none.run({ do: 'helper', cmd: 'insert', run: 4, id: 9, text: SECRET }); await settle();
  assert.deepEqual(none.events, [{ type: 'helper:inserted', id: 9, result: 'error' }]);
});

test('effects: every waiting Type it call of a run is settled', async () => {
  const a = rig(), one = a.effects.typeCall(3, 'x'), two = a.effects.typeCall(3, 'y'), other = a.effects.typeCall(4, 'z');
  assert.deepEqual(a.events.map(e => [e.type, e.run]), [['review:type', 3], ['review:type', 3], ['review:type', 4]]);
  a.run({ do: 'review:answer', run: 3, result: 'moved' });
  assert.deepEqual(await Promise.all([one, two]), ['moved', 'moved']);
  a.effects.reviewGone(4); assert.equal(await other, 'stale');
  const late = a.effects.typeCall(5, 'x'); a.run({ do: 'helper', cmd: 'return', run: 5, id: 1, text: 'x' }); a.effects.reviewGone(5);
  assert.equal(await late, 'partial');
  const closed = a.effects.typeCall(6, 'x'); a.run({ do: 'review:close', run: 6 }); assert.equal(await closed, 'stale'); assert.ok(a.log.includes('close 6'));
});

test('effects: service answers, errors and aborts', async () => {
  const clipNow = clip(), upload: Effect = { do: 'upload', run: 2, clip: clipNow, key: 'k' };
  const ok = rig({ service: { translate: async (_c, _k, _s, on) => { on('h'); return T; } } }); ok.run(upload); await settle();
  assert.deepEqual(ok.events, [{ type: 'service:handle', run: 2, handle: 'h' }, { type: 'service:result', run: 2, translation: T }]);
  const bad = rig({ service: { resume: async () => { throw new ServiceFailure('offline', { forgetHandle: true }); }, translate: async () => { throw new TypeError(SECRET); } } });
  bad.run({ do: 'resume', run: 3, handle: 'h' }); bad.run(upload); await settle();
  assert.deepEqual(bad.events, [
    { type: 'service:error', run: 3, code: 'offline', forgetHandle: true, newKey: false, uuid: 'uuid-1' }, { type: 'service:error', run: 2, code: 'server', forgetHandle: false, newKey: false, uuid: 'uuid-2' },
  ]);
  const stop = rig({ service: { translate: (_c, _k, signal) => new Promise((_ok, no) => { signal.addEventListener('abort', () => { no(new ServiceAborted()); }); }) } });
  stop.run(upload); stop.run({ do: 'abort', run: 2 }); await settle(); assert.deepEqual(stop.events, []);
});

test('effects: review front waits until the window is shown; a pressed shortcut works without a helper too', async () => {
  const a = rig();
  a.run({ do: 'review:open', run: 1, data: { id: 1, clip: null, translation: T, decision: D, target: { id: 0, hwnd: '', app: '', elevated: false }, frames: [], read: [], readAll: false, mirror: true, sent: false } });
  a.run({ do: 'helper', cmd: 'front', run: 1, force: false }); await settle(); assert.deepEqual(a.log, ['open 1']);
  a.shown(true); await settle(); assert.deepEqual(a.log, ['open 1', 'front 99 false']);
  a.run({ do: 'helper', cmd: 'front', run: 1, force: true }); a.shown(true); await settle(); assert.deepEqual(a.log.slice(2), ['front 99 true', 'focus']);
  a.run({ do: 'helper', cmd: 'front', run: 1, force: false }); a.shown(false); await settle(); assert.equal(a.log.length, 4);
});

test('effects: listen and pill reload', () => { const a = rig(); a.run({ do: 'helper', cmd: 'listen' }); a.run({ do: 'pill:reload' }); assert.deepEqual(a.log, ['listen', 'pill reload']); });

test('effects: practice box, saved reply, quit', async () => {
  const a = rig(); a.run({ do: 'practice:insert', run: 1, text: SECRET }); assert.deepEqual(a.events, [{ type: 'practice:done', run: 1, result: 'ok' }]);
  const b = rig({ welcome: false }); b.run({ do: 'practice:insert', run: 1, text: SECRET }); assert.deepEqual(b.events, [{ type: 'practice:done', run: 1, result: 'gone' }]);
  a.run({ do: 'reply:load', run: 2, sample: 'ordinary' }); await settle(); assert.deepEqual([a.events[1]?.type, (a.events[1] as { code?: string } | undefined)?.code], ['service:error', 'server']);
  a.run({ do: 'job:delete', run: 2, handle: 'h' }); a.run({ do: 'helper', cmd: 'end' }); await a.effects.ended(); assert.deepEqual(a.log, ['remove h', 'quit']);
});

// ---------- tray ----------

test('tray: words, what is offered, and what a click sends', () => {
  const sent: object[] = [], opened: string[] = [];
  const make = (ctx = initial({ settings: SET }), samples: ('ordinary' | 'serious')[] = []) => trayTemplate({ ctx, samples, send: e => { sent.push(e); }, open: () => { opened.push('open'); }, quit: () => { opened.push('quit'); } });
  const find = (label: string, items = make()) => items.find(i => i.label === label);
  assert.equal(find(WORDS.tray.start)?.enabled, true); assert.equal(find(WORDS.tray.stop), undefined); assert.equal(find(WORDS.tray.sample)?.visible, false); assert.equal(find(WORDS.tray.copyLast)?.enabled, false);
  const recording = make({ ...initial({ settings: SET }), state: 'recording' }, ['ordinary']);
  assert.ok(find(WORDS.tray.stop, recording)); assert.equal(find(WORDS.tray.start, recording), undefined); assert.equal(find(WORDS.tray.cancel, recording)?.enabled, true); assert.equal(find(WORDS.tray.sample, recording)?.enabled, false);
  assert.equal(find(WORDS.tray.withdraw, make(initial({ settings: { ...SET, consentAt: null } })))?.enabled, false);
  const click = (label: string, items = make(undefined, ['ordinary'])): void => { const i = find(label, items); assert.ok(i?.click, label); (i.click as () => void)(); };
  for (const l of [WORDS.tray.start, WORDS.tray.copyLast, WORDS.tray.startAtLogin, WORDS.tray.withdraw, WORDS.tray.open, WORDS.tray.quit]) click(l);
  assert.deepEqual(sent, [{ type: 'hotkey' }, { type: 'tray', item: 'copy_last' }, { type: 'settings:set', patch: { startAtLogin: true } }, { type: 'settings:set', patch: { consentAt: null } }]);
  assert.deepEqual(opened, ['open', 'quit']);
  assert.ok([1, 2].every(n => TRAY_PNG.some(p => p.scaleFactor === n))); for (const p of TRAY_PNG) assert.equal(Buffer.from(p.png, 'base64').readUInt32BE(16), 16 * p.scaleFactor); // the width stands in the PNG's head
});
