import assert from 'node:assert/strict';
import test from 'node:test';
import type { NoticeAction } from '../../../contracts/ipc.ts';
import { LIMITS } from '../../../contracts/limits.ts';
import type { CaptureFacts, Clip, Decision, InsertResult, Settings, Translation, HandFrame } from '../../../contracts/types.ts';
import { WORDS } from '../../../contracts/words.ts';
import { initial, menu, step, type Ctx, type Deps, type Effect, type MachineEvent, type TimerName } from '../../../src/main/machine.ts';

// Every row of the table in the plan, section 6B, by name: "state | event".
type Loose = MachineEvent extends infer E ? E extends unknown ? Omit<E, 'now'> : never : never;
const freeze = <T>(v: T): T => {
  if (typeof v === 'object' && v !== null && !ArrayBuffer.isView(v) && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(freeze); }
  return v;
};
const SETTINGS: Settings = { trigger: 'win', consentAt: '2026-12-31', startAtLogin: false };
const T: Translation = { text: 'See you\nat lunch.', confidence: 0.4321, segments: [], model: 'm' };
const TEXT = 'See you at lunch.';
const FACTS: CaptureFacts = { durationSec: 3, signingSec: 2, handsSeen: 1, cutAtEnd: false, tracked: false };
const clip = (bytes = 10): Clip => ({ bytes: new Uint8Array(bytes), mime: 'video/mp4', durationSec: 3, width: 640, height: 480, cutAtEnd: false, source: { kind: 'camera' } });

class App {
  ctx: Ctx; now = 0; out: Effect[] = []; all: Effect[] = []; gate: Decision['action'] = 'type'; judged: string[] = []; id = 0; deps: Deps;
  constructor(o: { settings?: Partial<Settings>; up?: boolean; recorded?: 'ordinary'[] } = {}) {
    this.ctx = initial({ settings: { ...SETTINGS, ...o.settings }, recorded: o.recorded ?? [] });
    this.deps = {
      decide: (_t, _f, target) => { this.judged.push(target.app); return { action: this.gate, reasons: ['0.4321'], line: 'why', marks: [] }; },
      cleanText: s => s.replace(/\s+/g, ' ').trim(),
    };
    if (o.up !== false) this.send({ type: 'helper:ready' });
  }
  send(e: Loose): this { const r = step(freeze(this.ctx), { ...e, now: this.now } as MachineEvent, this.deps); this.ctx = r.ctx; this.out = r.effects; this.all.push(...r.effects); return this; }
  start(o: { hwnd?: string; app?: string; welcomeFront?: boolean } = {}): this { return this.send({ type: 'helper:start', id: ++this.id, hwnd: o.hwnd ?? '77', app: o.app ?? 'chrome', elevated: false, welcomeFront: o.welcomeFront ?? false }); }
  live(): this { return this.send({ type: 'capture:live', run: this.ctx.run }); }
  tap(): this { return this.send({ type: 'helper:stop' }); }
  done(o: { bytes?: number; facts?: Partial<CaptureFacts> } = {}): this { return this.send({ type: 'capture:done', run: this.ctx.run, clip: { ...clip(o.bytes), source: this.ctx.source }, facts: { ...FACTS, ...o.facts }, frames: [], uuid: 'key-1' }); }
  result(): this { return this.send({ type: 'service:result', run: this.ctx.run, translation: T }); }
  fail(code: 'offline' | 'bad_clip' | 'server', o: { forgetHandle?: boolean; newKey?: boolean } = {}): this { return this.send({ type: 'service:error', run: this.ctx.run, code, forgetHandle: false, newKey: false, uuid: 'key-2', ...o }); }
  inserted(result: InsertResult): this { return this.send({ type: 'helper:inserted', id: this.ctx.helperId ?? -1, result }); }
  press(action: NoticeAction, welcomeFront = false): this { return this.send({ type: 'action', action, welcomeFront }); }
  /** Fires the newest timer of this name. */
  fire(name: TimerName): this {
    const t = this.all.findLast(e => e.do === 'timer' && e.name === name);
    assert.ok(t?.do === 'timer', `no timer ${name}`); this.now += t.ms;
    return this.send({ type: 'timer', name, run: t.run, seq: t.seq });
  }
  tray(item: 'insert_here' | 'copy_last' | 'check_last' | 'restart_keys'): this { return this.send({ type: 'tray', item, welcomeFront: false }); }
  withdraw(): this { return this.send({ type: 'settings:set', patch: { consentAt: null } }); }
  close(): this { return this.send({ type: 'review:discard', run: this.ctx.run }); }
  exit(gaveUp = false): this { this.id = 0; return this.send({ type: 'helper:exit', gaveUp }); }
  ms(name: TimerName): number | undefined { const t = this.out.find(e => e.do === 'timer' && e.name === name); return t?.do === 'timer' ? t.ms : undefined; }
  names(): string[] { return this.out.map(e => e.do === 'helper' ? `helper ${e.cmd}${e.cmd === 'front' && e.force ? ' force' : ''}` : e.do); }
  is(state: Ctx['state'], text?: string, actions?: NoticeAction[]): this {
    assert.equal(this.ctx.state, state);
    if (text !== undefined) assert.equal(this.ctx.notice?.text, text);
    if (actions) assert.deepEqual(this.ctx.notice?.actions, actions);
    return this;
  }
  has(...names: string[]): this { for (const n of names) assert.ok(this.names().includes(n), `${n} missing in ${this.names().join(', ')}`); return this; }
  not(...names: string[]): this { for (const n of names) assert.ok(!this.names().includes(n), `${n} should not be in ${this.names().join(', ')}`); return this; }
  order(...names: string[]): this { assert.deepEqual(this.names().filter(n => names.includes(n)), names); return this; }
}
const at = {
  idle: (o?: ConstructorParameters<typeof App>[0]) => new App(o),
  preparing: (o?: ConstructorParameters<typeof App>[0]) => new App(o).start(),
  recording: (o?: ConstructorParameters<typeof App>[0]) => at.preparing(o).live(),
  translating: (o?: ConstructorParameters<typeof App>[0]) => at.recording(o).tap(),
  uploading: (o?: ConstructorParameters<typeof App>[0]) => at.translating(o).done(),
  typing: (o?: ConstructorParameters<typeof App>[0]) => at.uploading(o).result(),
  review: (o?: ConstructorParameters<typeof App>[0]) => { const a = at.uploading(o); a.gate = 'review'; return a.result(); },
  sent: (o?: ConstructorParameters<typeof App>[0]) => at.typing(o).inserted('ok'),
  moved: (o?: ConstructorParameters<typeof App>[0]) => at.typing(o).inserted('moved'),
  typeIt: () => { const a = at.review(); return a.send({ type: 'review:type', run: a.ctx.run, text: TEXT }); },
  offline: (o?: ConstructorParameters<typeof App>[0]) => at.uploading(o).fail('offline'),
  sampleOffline: () => at.idle({ recorded: ['ordinary'] }).send({ type: 'sample', sample: 'ordinary', from: 'tray', welcomeFront: false }).start().live().tap().done().fail('offline'),
};
const N = WORDS.notice, target = (a: App, o: { id?: number; hwnd?: string; app?: string } = {}): App => a.send({ type: 'helper:target', id: o.id ?? a.ctx.lastId, hwnd: o.hwnd ?? '99', app: o.app ?? 'slack', elevated: false });

const ROWS: [string, () => void][] = [
  ['idle, notice | hotkey', () => { for (const a of [at.idle(), at.sent()]) { const s = a.ctx.state; a.send({ type: 'hotkey', welcomeFront: false }).is(s).has('helper begin').not('capture:start'); a.start().is('preparing').has('capture:start'); } }],
  ['idle, notice | start', () => { for (const a of [at.idle(), at.sent()]) { const run = a.ctx.run; a.start().is('preparing', WORDS.pill.preparing).has('pill', 'capture:start').not('helper begin'); assert.equal(a.ctx.run, run + 1); assert.equal(a.ctx.target?.app, 'chrome'); } }],
  ['idle, notice | start, no consent', () => { at.idle({ settings: { consentAt: null } }).start().is('idle').has('helper idle', 'welcome:open').not('capture:start'); }],
  ['idle, notice | start while welcome has focus', () => {
    const a = at.idle().start({ welcomeFront: true }).is('preparing').has('capture:start'); assert.equal(a.ctx.practice, true);
    a.live().tap().done().result().has('practice:insert').not('helper insert', 'helper return');
    a.send({ type: 'practice:done', run: a.ctx.run, result: 'ok' }).is('notice', N.sentToPractice);
    const b = at.idle().send({ type: 'hotkey', welcomeFront: true }).is('preparing').not('helper begin'); b.live().send({ type: 'hotkey', welcomeFront: true }).is('translating').has('capture:stop');
    b.done().result().send({ type: 'practice:done', run: b.ctx.run, result: 'gone' }).is('notice', N.moved);
  }],
  ['idle, notice | sample chosen, tray', () => { const a = at.idle({ settings: { consentAt: null } }).send({ type: 'sample', sample: 'serious', from: 'tray', welcomeFront: false }).is('preparing').has('helper begin', 'capture:start'); assert.equal(a.ctx.label, WORDS.labels.sample); a.start({ app: 'notepad' }).is('preparing'); assert.equal(a.ctx.target?.app, 'notepad'); a.live().is('recording', WORDS.pill.skip('win')); }],
  ['idle, notice | sample chosen, welcome', () => { const a = at.idle().send({ type: 'sample', sample: 'ordinary', from: 'welcome', welcomeFront: true }).is('preparing').not('helper begin'); assert.equal(a.ctx.practice, true); }],
  ['preparing | camera live', () => { at.preparing().live().is('recording', `Sign now. Press ${process.env.SIGNSTROKE_MAC === 'yes' ? 'fn' : 'Windows'} once when you're done.`); at.preparing({ settings: { trigger: 'space' } }).live().is('recording', "Sign now. Press Space once when you're done."); }],
  ['preparing | tap, Esc, hotkey, Cancel', () => { for (const e of [{ type: 'helper:stop' }, { type: 'helper:cancel' }, { type: 'hotkey', welcomeFront: false }, { type: 'cancel' }, { type: 'action', action: 'cancel', welcomeFront: false }] as Loose[]) at.preparing().send(e).is('notice', N.cancelledRecording, []).has('capture:cancel', 'helper idle'); at.preparing().start().is('notice', N.cancelledRecording); }],
  ['preparing | camera error', () => { for (const code of ['no_camera', 'camera_blocked', 'camera_in_use', 'camera_dark'] as const) { const a = at.preparing(); a.send({ type: 'capture:failed', run: a.ctx.run, code }).is('notice', WORDS.captureErrors[code], code === 'camera_blocked' ? ['open_camera_settings'] : []).has('capture:cancel'); } }],
  ['preparing | 10 s without a picture', () => { const a = at.preparing(); assert.equal(a.ms('live'), 10_000); a.fire('live').is('notice', WORDS.captureErrors.camera_dark).has('capture:cancel'); }],
  ['recording | tap, hotkey, tray Stop', () => { for (const e of [{ type: 'helper:stop' }, { type: 'hotkey', welcomeFront: false }] as Loose[]) at.recording().send(e).is('translating', WORDS.pill.translating).has('capture:stop', 'helper hold'); at.recording().start().is('translating').has('capture:stop'); }],
  ['recording | autostop: hands, time, size', () => { for (const reason of ['hands_low', 'time', 'size'] as const) { const a = at.recording(); a.send({ type: 'capture:autostop', run: a.ctx.run, reason }).is('translating').has('helper hold').not('capture:stop'); a.done(); assert.equal(a.ctx.facts?.cutAtEnd, reason !== 'hands_low'); } }],
  ['recording | Esc, tray Cancel', () => { for (const type of ['helper:cancel', 'cancel'] as const) at.recording().send({ type }).is('notice', N.cancelledRecording).has('capture:cancel'); }],
  ['recording | camera lost', () => { const a = at.recording(); a.send({ type: 'capture:failed', run: a.ctx.run, code: 'no_camera' }).is('notice', WORDS.captureErrors.no_camera); assert.equal(a.ctx.clip, null); }],
  ['preparing, recording | sleep, lock', () => { for (const a of [at.preparing(), at.recording()]) a.send({ type: 'away' }).is('notice', N.cancelledRecording).has('capture:cancel'); }],
  ['translating | clip ready', () => { const a = at.uploading().is('translating'); const u = a.out.find(e => e.do === 'upload'); assert.ok(u?.do === 'upload' && u.key === 'key-1' && u.run === a.ctx.run); }],
  ['translating | clip ready, tracked, no hand', () => { at.translating().done({ facts: { tracked: true } }).is('notice', WORDS.captureErrors.no_signing).not('upload'); at.translating().done({ facts: { tracked: false } }).has('upload'); }],
  ['translating | remux fails or over 4.2 MB', () => { const a = at.translating(); a.send({ type: 'capture:failed', run: a.ctx.run, code: 'bad_clip' }).is('notice', WORDS.captureErrors.bad_clip); const b = at.translating().done({ bytes: LIMITS.maxUploadBytes + 1 }).is('notice', WORDS.captureErrors.bad_clip, []).not('upload'); assert.equal(b.ctx.clip, null); at.translating().done({ bytes: LIMITS.maxUploadBytes }).has('upload'); }],
  ['translating | 8 s', () => { const a = at.translating().is('translating', WORDS.pill.translating, ['cancel']); assert.equal(a.ms('slow'), LIMITS.slowNoticeMs); a.fire('slow').is('translating', WORDS.pill.slow, ['cancel']); }],
  ['translating | busy, hotkey', () => { for (const e of [{ type: 'helper:busy' }, { type: 'hotkey', welcomeFront: false }] as Loose[]) { const a = at.uploading().send(e).is('translating', WORDS.pill.slow); assert.equal(a.ms('busy'), 3000); a.fire('busy').is('translating', WORDS.pill.translating, ['cancel']); } }],
  ['translating | Cancel button or tray', () => {
    const a = at.uploading(); a.send({ type: 'service:handle', run: a.ctx.run, handle: 'h' }).send({ type: 'cancel' }).is('notice', N.cancelledTranslating, []).has('abort', 'job:delete', 'helper idle'); assert.equal(a.ctx.clip, null);
    at.uploading().fire('slow').press('cancel').is('notice', N.cancelledTranslating); at.uploading().send({ type: 'helper:cancel' }).is('translating'); // Esc belongs to other apps
    for (const gate of ['type', 'review'] as const) { // an answer that comes after Cancel: not typed, not shown, not kept
      const late = at.uploading(); late.gate = gate; late.press('cancel').result().is('notice', N.cancelledTranslating, []).not('helper insert', 'helper return', 'review:open');
      assert.deepEqual([late.ctx.text, late.ctx.translation, late.ctx.clip, late.ctx.last], [null, null, null, null]);
    }
  }],
  ['translating | service error', () => {
    for (const code of ['offline', 'server'] as const) { const a = at.uploading().fail(code).is('notice', WORDS.serviceErrors[code], ['try_again', 'discard']); assert.ok(a.ctx.clip); assert.equal(a.ms('notice'), undefined); }
    at.uploading().fail('bad_clip').is('notice', WORDS.serviceErrors.bad_clip, []); at.sampleOffline().is('notice', WORDS.serviceErrors.offline, ['try_again', 'recorded_sample', 'discard']);
    const own = at.offline({ recorded: ['ordinary'] }).is('notice', WORDS.serviceErrors.offline, ['try_again', 'discard']); own.press('recorded_sample').is('notice').not('reply:load'); // his own message failed: never a sample's sentence in his window
  }],
  ['translating | 90 s, upload included', () => { const a = at.translating(); assert.equal(a.ms('giveUp'), LIMITS.giveUpMs); a.done(); assert.equal(a.ms('giveUp'), undefined); a.fire('giveUp').is('notice', WORDS.serviceErrors.server, ['try_again', 'discard']).has('abort'); at.translating().fire('giveUp').is('notice', WORDS.captureErrors.bad_clip); }],
  ['translating | sleep, lock', () => { const a = at.uploading().send({ type: 'away' }).is('translating'); assert.equal(a.ctx.away, true); }],
  ['translating | result nothing', () => { const a = at.uploading(); a.gate = 'nothing'; a.result().is('notice', N.noEnglish).not('helper insert'); }],
  ['translating | result type', () => { const a = at.typing().is('typing').has('helper hold', 'helper insert'); const i = a.out.find(e => e.do === 'helper' && e.cmd === 'insert'); assert.deepEqual(i, { do: 'helper', cmd: 'insert', run: a.ctx.run, id: 1, text: TEXT }); }],
  ['translating | result type, but away or target lost', () => {
    at.uploading().send({ type: 'away' }).result().is('notice', N.moved, ['insert_here', 'copy', 'discard']).not('helper insert');
    const a = at.uploading().exit().result().is('notice', N.moved); assert.equal(a.ctx.notice?.detail, TEXT);
    at.idle({ up: false }).send({ type: 'hotkey', welcomeFront: false }).live().send({ type: 'hotkey', welcomeFront: false }).done().result().is('notice', N.notTyped, ['insert_here', 'copy', 'discard']).not('helper insert');
  }],
  ['translating | result review', () => { const a = at.review().is('review').order('helper hold', 'review:open', 'helper front').not('helper insert'); const o = a.out.find(e => e.do === 'review:open'); assert.ok(o?.do === 'review:open' && o.data.decision.line === 'why' && o.data.mirror && !o.data.sent && o.data.id === a.ctx.run); }],
  ['typing | ok', () => { const a = at.sent().is('notice', 'Sent to chrome', ['check_last']); assert.equal(a.ms('notice'), 6000); assert.equal(a.ms('keep'), LIMITS.keepLastClipMs); assert.equal(a.ctx.notice?.detail, undefined); assert.ok(a.ctx.last); a.fire('keep').has('wipe'); assert.equal(a.ctx.last, null); }],
  ['typing | moved, gone', () => { for (const r of ['moved', 'gone'] as const) { const a = at.typing().inserted(r).is('notice', N.moved, ['insert_here', 'copy', 'discard']); assert.equal(a.ctx.notice?.detail, TEXT); } }],
  ['typing | password', () => { const a = at.typing().inserted('password').is('notice', N.password, ['insert_here', 'copy', 'discard']); assert.equal(a.ctx.text, TEXT); target(a.press('insert_here')).is('typing').inserted('password').is('notice', N.password); a.press('discard').is('idle'); assert.equal(a.ctx.text, null); }],
  ['typing | elevated', () => { at.typing().inserted('elevated').is('notice', N.elevated, ['copy', 'discard']); }],
  ['typing | modifier, blocked, stale, error', () => { for (const r of ['modifier', 'blocked', 'stale', 'error'] as const) at.typing().inserted(r).is('notice', N.notTyped, ['insert_here', 'copy', 'discard']); }],
  ['typing | partial', () => { const a = at.typing().inserted('partial').is('notice', N.partial, ['copy', 'discard']); assert.equal(a.ctx.notice?.detail, undefined); a.send({ type: 'tray', item: 'insert_here', welcomeFront: false }).is('notice', N.partial); assert.deepEqual(a.out, []); at.typing().fire('insert').is('notice', N.partial).has('helper restart'); }],
  ['typing | any trigger, cancel, lock', () => { for (const e of [{ type: 'helper:stop' }, { type: 'helper:cancel' }, { type: 'helper:busy' }, { type: 'cancel' }, { type: 'away' }, { type: 'hotkey', welcomeFront: false }] as Loose[]) { const a = at.typing().send(e).is('typing'); assert.deepEqual(a.out, []); } }],
  ['review | Type it', () => { at.typeIt().is('typing').order('helper hold', 'helper return').not('review:close', 'helper insert'); }],
  ['typing, from review | ok', () => { at.typeIt().inserted('ok').is('notice', 'Sent to chrome').order('pill', 'review:answer', 'review:close'); }],
  ['typing, from review | anything else, helper exit, or 5 s', () => {
    const answer = (a: App): unknown => { const e = a.out.find(x => x.do === 'review:answer'); return e?.do === 'review:answer' ? e.result : null; };
    for (const r of ['moved', 'gone', 'stale', 'password', 'elevated', 'modifier', 'blocked', 'error', 'partial'] as const) { const a = at.typeIt().inserted(r).is('review').has('helper hold').not('review:close'); assert.equal(answer(a), r); }
    for (const a of [at.typeIt().exit(), at.typeIt().fire('insert')]) { a.is('review').not('review:close', 'helper return'); assert.equal(answer(a), 'partial'); a.send({ type: 'review:type', run: a.ctx.run, text: TEXT }).is('review').not('helper return'); assert.equal(answer(a), 'partial'); }
  }],
  ['review | Sign again', () => { const a = at.review(), run = a.ctx.run; a.send({ type: 'review:again', run }).is('preparing', WORDS.pill.preparing).order('helper idle', 'helper begin', 'review:close').has('capture:start'); a.start({ app: 'word' }).is('preparing'); assert.equal(a.ctx.target?.app, 'word'); const b = at.review().send({ type: 'settings:set', patch: { consentAt: null } }).is('review'); b.send({ type: 'review:again', run: b.ctx.run }).is('idle').has('welcome:open', 'review:close').not('capture:start'); }],
  ['review | Discard, Esc, close', () => { const a = at.uploading(); a.gate = 'review'; a.send({ type: 'service:handle', run: a.ctx.run, handle: 'h' }).result(); a.send({ type: 'review:discard', run: a.ctx.run }).is('notice', N.discarded, []).has('wipe', 'job:delete', 'review:close', 'helper idle'); assert.equal(a.ctx.text, null); }],
  ['review, sent | Close', () => { const a = at.sent().press('check_last'); a.send({ type: 'review:discard', run: a.ctx.run }).is('idle').has('review:close').not('wipe', 'job:delete'); assert.ok(a.ctx.last); }],
  ['review | Copy', () => { const a = at.review(); a.send({ type: 'review:copy', run: a.ctx.run, text: 'edited' }).is('review'); assert.deepEqual(a.out, [{ do: 'clipboard', text: 'edited' }]); }],
  ['review | busy, hotkey', () => { for (const e of [{ type: 'helper:busy' }, { type: 'hotkey', welcomeFront: false }] as Loose[]) at.review().send(e).is('review').has('helper front force'); }],
  ['review | sleep, lock', () => { const a = at.review().send({ type: 'away' }).is('review'); assert.deepEqual(a.out, []); }],
  ['notice | Insert here', () => {
    const a = at.moved().press('insert_here').is('typing').has('helper hold', 'helper retarget').not('helper insert', 'helper return'); assert.equal(a.ms('target'), 2000);
    target(a).is('typing').has('helper return').not('helper insert'); assert.deepEqual(a.judged, ['chrome', 'slack']); a.inserted('ok').is('notice', 'Sent to slack');
    const b = at.moved().press('insert_here'); b.gate = 'review'; target(b).is('review').has('review:open').not('helper return');
    const c = at.moved().press('insert_here'); c.gate = 'nothing'; target(c).is('notice', N.notTyped).not('helper return');
    at.moved().press('insert_here').fire('target').is('notice', N.notTyped, ['insert_here', 'copy', 'discard']); target(at.moved().press('insert_here'), { hwnd: '0' }).is('notice', N.notTyped);
    const d = at.typeIt(); d.send({ type: 'review:discard', run: d.ctx.run }).inserted('moved').is('notice', N.moved).press('insert_here'); const n = d.judged.length; target(d).has('helper return'); assert.equal(d.judged.length, n); // he approved this text
    const e = at.moved().press('insert_here').fire('target').press('insert_here'); target(e, { app: 'late' }).is('typing').not('helper return'); target(e, { app: 'slack' }).has('helper return'); assert.equal(e.judged.at(-1), 'slack');
    at.moved().press('insert_here', true).is('typing').has('practice:insert').not('helper retarget');
  }],
  ['notice | Try again', () => {
    const a = at.offline(), run = a.ctx.run; a.press('try_again').is('translating', WORDS.pill.translating).has('upload', 'helper hold'); assert.equal(a.ctx.run, run + 1); assert.equal(a.ctx.key, 'key-1');
    const held = () => { const b = at.uploading(); return b.send({ type: 'service:handle', run: b.ctx.run, handle: 'h' }); };
    held().fail('offline').press('try_again').has('resume').not('upload');
    const same = held().fail('server', { forgetHandle: true }).press('try_again').has('upload'); assert.equal(same.ctx.key, 'key-1');
    const fresh = held().fail('server', { forgetHandle: true, newKey: true }).press('try_again').has('upload'); assert.equal(fresh.ctx.key, 'key-2'); fresh.result().is('typing');
  }],
  ['notice | recorded sample', () => { const a = at.sampleOffline().press('recorded_sample').is('translating').has('reply:load').not('upload'); assert.equal(a.ctx.label, WORDS.labels.recordedReply); a.send({ type: 'reply:loaded', run: a.ctx.run, translation: T, clip: clip(), facts: FACTS, frames: [] }).is('typing'); assert.equal(a.ctx.translation?.recorded, true); at.offline().press('recorded_sample').is('notice', WORDS.serviceErrors.offline); }],
  ['idle, notice | Copy, tray Copy last', () => {
    const a = at.moved().press('copy').is('notice', N.copied, []); assert.deepEqual(a.out[0], { do: 'clipboard', text: TEXT }); assert.equal(a.ms('notice'), 2000); a.fire('notice').is('idle');
    at.sent().fire('notice').is('idle').send({ type: 'tray', item: 'copy_last', welcomeFront: false }).is('notice', N.copied).has('clipboard');
    const b = at.sent().start().live().tap().done().fail('offline').send({ type: 'tray', item: 'copy_last', welcomeFront: false }).is('notice', N.copied).fire('notice').is('notice', WORDS.serviceErrors.offline); assert.ok(b.ctx.clip); // the unsent clip is not lost
  }],
  ['idle, notice | Check last', () => { for (const a of [at.sent().press('check_last'), at.sent().fire('notice').send({ type: 'tray', item: 'check_last', welcomeFront: false })]) { a.is('review'); const o = a.out.find(e => e.do === 'review:open'); assert.ok(o?.do === 'review:open' && o.data.sent); a.send({ type: 'review:type', run: a.ctx.run, text: TEXT }).is('review').not('helper return', 'helper insert').has('review:answer'); } }],
  ['notice | Discard, or 6 s', () => { at.moved().press('discard').is('idle').has('wipe'); const a = at.recording().send({ type: 'cancel' }); assert.equal(a.ms('notice'), 6000); a.fire('notice').is('idle'); assert.equal(at.moved().ms('notice'), undefined); }],
  ['any | mode or consent changed', () => {
    const a = at.recording().send({ type: 'settings:set', patch: { trigger: 'space' } }).is('recording', WORDS.pill.recording('space')).has('helper mode', 'settings:save');
    a.send({ type: 'settings:set', patch: { consentAt: null } }).is('notice', N.cancelledRecording).has('capture:cancel');
    at.uploading().send({ type: 'settings:set', patch: { consentAt: null } }).is('notice', N.cancelledTranslating).has('abort'); at.offline().send({ type: 'settings:set', patch: { consentAt: null } }).is('idle').has('wipe');
    const s = at.idle().send({ type: 'sample', sample: 'ordinary', from: 'welcome', welcomeFront: true }); s.send({ type: 'settings:set', patch: { consentAt: null } }).is('preparing');
  }],
  ['idle, notice | helper exits', () => { for (const a of [at.idle(), at.sent()]) { const s = a.ctx.state; a.exit().is(s); assert.equal(a.ctx.helper, 'down'); a.send({ type: 'helper:ready' }).is(s).has('helper mode').not('helper begin'); } }],
  ['preparing, recording, translating | helper exits', () => {
    for (const make of [at.preparing, at.recording, at.uploading]) for (const same of [true, false]) {
      const a = make(), s = a.ctx.state; a.exit().is(s).send({ type: 'helper:ready' }).is(s).has('helper begin'); if (s === 'translating') a.order('helper begin', 'helper hold');
      a.start({ hwnd: same ? '77' : '78' }).is(s); assert.equal(a.ctx.targetLost, !same); if (s === 'translating') a.result().is(same ? 'typing' : 'notice');
    }
  }],
  ['typing | helper exits', () => { at.typing().exit().is('notice', N.partial, ['copy', 'discard']).not('helper insert'); at.moved().press('insert_here').exit().is('notice', N.notTyped); }],
  ['review | helper exits', () => { const a = at.review().exit().is('review').send({ type: 'helper:ready' }).has('helper hold').not('helper begin'); a.send({ type: 'review:type', run: a.ctx.run, text: TEXT }).is('review'); assert.deepEqual(a.out, [{ do: 'review:answer', run: a.ctx.run, result: 'moved' }]); }],
  ['any | second exit in 60 s', () => {
    const a = at.idle().exit().send({ type: 'helper:ready' }).exit(true).is('notice', N.shortcutStopped, ['restart_keys']); a.send({ type: 'hotkey', welcomeFront: false }).is('preparing').has('capture:start');
    at.recording().exit(true).is('recording'); at.moved().exit(true).is('notice', N.moved).press('copy').is('notice', N.copied);
    const h = new App({ up: false }).send({ type: 'helper:error', why: 'hook' }).is('notice', N.shortcutStopped); h.fire('notice').is('idle').send({ type: 'helper:error', why: 'hook' }).is('idle'); // told once
    // A Mac without its permissions: say what to allow, and never record for another app
    const m = new App({ up: false }).send({ type: 'helper:error', why: 'access' }).is('notice', N.noAccess, ['restart_keys']).fire('notice').is('idle'); m.send({ type: 'hotkey', welcomeFront: false }).is('notice', N.noAccess, ['restart_keys']).not('capture:start').not('helper begin');
    m.send({ type: 'hotkey', welcomeFront: true }).is('preparing').has('capture:start'); // the practice box needs none
    new App({ up: false }).send({ type: 'helper:error', why: 'access' }).send({ type: 'helper:ready' }).send({ type: 'hotkey', welcomeFront: false }).has('helper begin'); // allowed meanwhile
  }],
  ['idle, notice | Restart pressed', () => { at.idle().exit(true).press('restart_keys').is('idle').has('helper restart'); at.idle().send({ type: 'tray', item: 'restart_keys', welcomeFront: false }).is('idle').has('helper restart'); }],
  ['any | quit', () => { for (const make of Object.values(at)) { const a = make().send({ type: 'quit' }).has('abort', 'capture:cancel', 'wipe', 'helper end'); assert.equal(a.ctx.ended, true); a.start(); assert.deepEqual(a.out, []); } }],
];
for (const [name, run] of ROWS) test(`row: ${name}`, run);

test('preparing | no answer to begin in 2 s: go on with no target', () => {
  const a = at.idle().send({ type: 'sample', sample: 'ordinary', from: 'tray', welcomeFront: false }); a.fire('begin').is('preparing'); a.start().is('preparing'); assert.equal(a.ctx.target, null);
  const b = at.idle().send({ type: 'hotkey', welcomeFront: false }).fire('begin').is('preparing').has('capture:start'); b.start().is('preparing'); assert.equal(b.ctx.target, null);
});
test('the answer to a cancelled begin starts nothing', () => {
  const a = at.idle().send({ type: 'sample', sample: 'ordinary', from: 'tray', welcomeFront: false }).send({ type: 'cancel' }).is('notice'); a.start().is('notice').has('helper idle').not('capture:start');
  const b = at.idle().send({ type: 'sample', sample: 'ordinary', from: 'tray', welcomeFront: false }).send({ type: 'cancel' }).send({ type: 'sample', sample: 'serious', from: 'tray', welcomeFront: false });
  b.start({ app: 'old' }).is('preparing').start({ app: 'new' }).is('preparing'); assert.equal(b.ctx.target?.app, 'new');
});
test('after a restart the helper id is the new one, or 0', () => {
  const a = at.moved().exit().send({ type: 'helper:ready' }).press('insert_here'); const r = a.out.find(e => e.do === 'helper' && e.cmd === 'retarget'); assert.ok(r?.do === 'helper' && r.cmd === 'retarget' && r.id === 0); target(a, { id: 0 }).has('helper return');
  at.offline().exit().send({ type: 'helper:ready' }).press('try_again').result().is('notice', N.moved).not('helper insert'); // an old id is never used
});
test('an old notice timer does not close a newer notice', () => { const a = at.sent(), old = a.out.find(e => e.do === 'timer' && e.name === 'notice'); assert.ok(old?.do === 'timer'); a.send({ type: 'tray', item: 'copy_last', welcomeFront: false }).send({ type: 'timer', name: 'notice', run: old.run, seq: old.seq }).is('notice', N.copied); });
test('Sign again in another window: the English is offered, not typed there', () => {
  const a = at.review(); a.send({ type: 'review:again', run: a.ctx.run }).start({ hwnd: '88', app: 'word' }).live().tap().done(); a.gate = 'type'; a.result().is('notice', N.moved).not('helper insert', 'helper return');
  const b = at.review(); b.send({ type: 'review:again', run: b.ctx.run }).start().live().tap().done(); b.gate = 'type'; b.result().is('typing').has('helper insert');
});
test('Check last keeps a waiting message', () => { const a = at.sent().start().live().tap().done().fail('offline').send({ type: 'tray', item: 'check_last', welcomeFront: false }).is('review'); a.send({ type: 'review:discard', run: a.ctx.run }).is('notice', WORDS.serviceErrors.offline).press('try_again').is('translating').has('upload'); });
test('with the real gate and cleaner: a low score opens the review, a good score types the cleaned text', () => {
  const a = at.uploading(), answer = (confidence: number) => step(a.ctx, { type: 'service:result', run: a.ctx.run, translation: { ...T, confidence }, now: 0 }); // no test parts passed in
  const low = answer(0.4321); assert.equal(low.ctx.state, 'review'); assert.ok(!low.effects.some(e => e.do === 'helper' && (e.cmd === 'insert' || e.cmd === 'return')));
  const good = answer(0.9); assert.equal(good.ctx.state, 'typing'); assert.ok(good.effects.some(e => e.do === 'helper' && e.cmd === 'insert' && e.text === TEXT));
});
test('menu', () => { assert.deepEqual(menu(at.moved().ctx), { start: true, stop: false, cancel: false, sample: true, insertHere: true, copyLast: true, checkLast: false, restart: true }); assert.equal(menu(at.typing().inserted('partial').ctx).insertHere, false); });

// ---------- What the checker found ----------
const practice = (o?: ConstructorParameters<typeof App>[0]): App => at.idle(o).send({ type: 'hotkey', welcomeFront: true });
const secondWaits = (): App => at.sent().start().live().tap().done().fail('offline'); // message 1 sent, message 2 waits for Try again

test('consent: withdrawing drops the camera clip that waits, also behind Check last', () => {
  const a = secondWaits().tray('check_last').withdraw().is('review'); assert.equal(a.ctx.clip, null); assert.equal(a.ctx.back, null);
  a.close().is('idle'); a.press('try_again').is('idle').not('upload', 'resume');
  const b = secondWaits().tray('copy_last').is('notice', N.copied).withdraw().is('idle').has('wipe'); assert.equal(b.ctx.clip, null); // behind Copied
  for (const make of [at.moved, at.review, at.typeIt, at.typing]) { const c = make(), s = c.ctx.state; c.withdraw().is(s); assert.equal(c.ctx.clip, null); assert.equal(c.ctx.text, TEXT); } // the English stays, the video goes
  const sample = at.idle().send({ type: 'sample', sample: 'ordinary', from: 'welcome', welcomeFront: true }).live().tap().done().fail('offline').withdraw().is('notice'); sample.press('try_again').has('upload'); // no camera, no consent needed
});
test('consent: Try again itself never sends a camera clip without it', () => {
  for (const handle of [null, 'h']) {
    const a = at.offline(); a.ctx = { ...a.ctx, handle, settings: { ...a.ctx.settings, consentAt: null } }; // as if withdrawing had missed it
    a.press('try_again').is('idle').has('welcome:open').not('upload', 'resume'); assert.equal(a.ctx.clip, null);
  }
});
test('practice box: the helper is told to listen, and its id is kept', () => {
  const sample = (a: App): App => a.send({ type: 'sample', sample: 'ordinary', from: 'welcome', welcomeFront: true });
  for (const a of [practice(), sample(at.idle())]) a.is('preparing').has('helper listen').not('helper begin');
  const a = practice().send({ type: 'helper:listening', id: 5 }).is('preparing'); assert.deepEqual(a.out, []); assert.equal(a.ctx.lastId, 5); assert.equal(a.ctx.target?.app, WORDS.welcome.practiceLabel);
  a.live().is('recording', WORDS.pill.recording('win')).tap().is('translating').has('capture:stop');
  a.gate = 'review'; a.done().result().send({ type: 'review:again', run: a.ctx.run }).is('preparing').order('helper idle', 'helper listen', 'review:close').not('helper begin');
  at.idle().start({ welcomeFront: true }).has('helper listen'); // also after his own double press: an older idle can have crossed it
  practice({ up: false }).not('helper listen');
});
test('practice box: a helper restart while it runs asks to listen again', () => {
  for (const live of [false, true]) { const a = practice(); if (live) a.live(); a.exit().send({ type: 'helper:ready' }).has('helper listen').not('helper begin', 'helper hold'); }
  practice().live().tap().exit().send({ type: 'helper:ready' }).has('helper hold').not('helper listen');
});
test('practice box, races: a start just before listen, a late listening, Insert here afterwards', () => {
  const a = practice().start().is('preparing').not('capture:cancel'); a.send({ type: 'helper:listening', id: 2 }); a.id = 2; a.start().is('notice', N.cancelledRecording); // after listening it is a tap again
  const b = practice().send({ type: 'cancel' }).is('notice').has('helper idle'); b.send({ type: 'helper:listening', id: 1 }).is('notice'); assert.deepEqual(b.out, []); b.id = 1; b.start().is('preparing').has('capture:start');
  const c = practice().send({ type: 'helper:listening', id: 1 }).live().tap().done().result(); c.send({ type: 'practice:done', run: c.ctx.run, result: 'gone' }).press('insert_here');
  assert.ok(c.out.some(e => e.do === 'helper' && e.cmd === 'retarget' && e.id === 1)); target(c, { id: 1 }).has('helper return');
});
test('the answer to an old begin does not hold the helper during a practice recording', () => {
  const a = at.idle().send({ type: 'sample', sample: 'ordinary', from: 'tray', welcomeFront: false }).send({ type: 'cancel' }).send({ type: 'hotkey', welcomeFront: true }).live(); a.start().is('recording').not('helper hold', 'helper idle');
});
test('no helper: the words name a key that works, and Cancel is offered', () => {
  const a = at.idle().exit(true).send({ type: 'hotkey', welcomeFront: false }).live().is('recording', WORDS.pill.recordingNoKey, ['cancel']); a.press('cancel').is('notice', N.cancelledRecording);
  const s = at.idle().exit(true).send({ type: 'sample', sample: 'ordinary', from: 'tray', welcomeFront: false }).live().is('recording', WORDS.pill.skipNoKey, ['cancel']); s.send({ type: 'hotkey', welcomeFront: false }).is('translating');
  const b = at.recording().exit().is('recording', WORDS.pill.recordingNoKey, ['cancel']).has('pill'); b.send({ type: 'helper:ready' }).is('recording', WORDS.pill.recording('win'), []).has('pill');
  const c = at.idle({ up: false }).send({ type: 'hotkey', welcomeFront: false }).live().is('recording', WORDS.pill.recordingNoKey).send({ type: 'helper:ready' }).is('recording', WORDS.pill.recording('win')).has('helper listen').not('helper begin'); assert.equal(c.ctx.target, null);
  at.recording().send({ type: 'helper:error', why: 'hook' }).is('recording', WORDS.pill.recordingNoKey, ['cancel']); // the helper runs, but Windows gave it no keys
});
test('a retarget that is never answered does not break the next Insert here', () => {
  const a = at.moved().press('insert_here'); a.start().is('typing').fire('target').is('notice', N.notTyped).press('insert_here'); target(a).has('helper return');
  const b = at.moved().press('insert_here').send({ type: 'helper:listening', id: 2 }).fire('target').press('insert_here'); target(b, { id: 2 }).has('helper return');
});
test('review page breaks: the message stays, and nobody says he removed it', () => {
  const a = at.review(); a.send({ type: 'review:failed', run: a.ctx.run }).is('notice', N.notTyped, ['insert_here', 'copy', 'discard']).has('review:close', 'helper idle').not('wipe', 'job:delete'); assert.equal(a.ctx.notice?.detail, TEXT);
  const n = a.judged.length; a.press('insert_here'); target(a).is('review').has('review:open').not('helper return'); assert.equal(a.judged.length, n + 1); // the gate runs again
  const b = secondWaits().tray('check_last'); b.send({ type: 'review:failed', run: b.ctx.run }).is('notice', WORDS.serviceErrors.offline).press('try_again').has('upload');
  const c = at.sent().press('check_last'); c.send({ type: 'review:failed', run: c.ctx.run }).is('idle'); assert.ok(c.ctx.last);
  const d = at.typeIt(); d.send({ type: 'review:failed', run: d.ctx.run }).is('typing').inserted('partial').is('notice', N.partial).tray('insert_here').is('notice', N.partial); assert.deepEqual(d.out, []);
});
test('a hung pill page: the camera is ended by a reload', () => {
  const a = at.recording(); assert.equal(a.ms('record'), (LIMITS.maxSec + 5) * 1000); a.fire('record').is('notice', WORDS.captureErrors.bad_clip).order('capture:cancel', 'pill:reload', 'pill');
  const old = at.recording().tap().done(); old.fire('record').is('translating'); assert.deepEqual(old.out, []);
  at.preparing().fire('live').has('pill:reload'); at.translating().fire('giveUp').has('pill:reload'); at.uploading().fire('giveUp').not('pill:reload'); at.recording().tap().done().result().not('pill:reload');
});
test('a begin that is late: his next press in recording stops it', () => {
  // listening came back: our begin never made a start, so this one is his
  const b = at.idle().send({ type: 'hotkey', welcomeFront: false }).fire('begin').has('helper listen').live().send({ type: 'helper:listening', id: 1 }); b.id = 1; b.start().is('translating').has('capture:stop');
  const a = at.recording().exit().send({ type: 'helper:ready' }).fire('begin').is('recording').has('helper listen').send({ type: 'helper:listening', id: 1 }); a.id = 1; a.start().is('translating').has('capture:stop'); assert.equal(a.ctx.targetLost, true);
});
test('hotkey, then a tray sample before the start: the helper gives one start, and the sample gets it', () => {
  const a = at.idle().send({ type: 'hotkey', welcomeFront: false }).send({ type: 'sample', sample: 'ordinary', from: 'tray', welcomeFront: false }).is('preparing').not('helper begin'); a.start({ app: 'word' }).is('preparing'); assert.equal(a.ctx.target?.app, 'word');
});
test('Check last closes when the 10 minutes are over', () => {
  const a = at.sent().press('check_last').fire('keep').is('idle').has('review:close', 'wipe'); assert.equal(a.ctx.last, null);
  secondWaits().tray('check_last').fire('keep').is('notice', WORDS.serviceErrors.offline).has('review:close');
});
test('shortcut stopped during a notice or a run: told once, when that ends', () => {
  const a = at.moved().exit(true).is('notice', N.moved).press('discard').is('notice', N.shortcutStopped, ['restart_keys']); a.fire('notice').is('idle'); a.send({ type: 'hotkey', welcomeFront: false }).send({ type: 'cancel' }).fire('notice').is('idle');
  at.sent().exit(true).fire('notice').is('notice', N.shortcutStopped); at.recording().exit(true).send({ type: 'cancel' }).fire('notice').is('notice', N.shortcutStopped);
  at.moved().exit(true).tray('restart_keys').is('notice', N.moved).send({ type: 'helper:ready' }).press('discard').is('idle');
  at.moved().send({ type: 'helper:error', why: 'hook' }).press('discard').is('notice', N.shortcutStopped);
});
test('the helper restarts between the hotkey and its start: the run goes on, and taps count', () => {
  const a = at.idle().send({ type: 'hotkey', welcomeFront: false }).exit().send({ type: 'helper:ready' }).fire('begin').is('preparing').has('helper listen'); a.live().is('recording', WORDS.pill.recording('win')); assert.equal(a.ctx.target, null);
});
test('A: he stops, but the pill page hangs: the camera is ended after 10 s, not after 90 s', () => {
  const hung = (a: App): void => { assert.equal(a.ms('clip'), 10_000); a.fire('clip').is('notice', WORDS.captureErrors.bad_clip).order('capture:cancel', 'pill:reload', 'pill'); a.done().is('notice'); assert.deepEqual(a.out, []); }; // a clip that comes later is ignored
  hung(at.recording().tap());
  const auto = at.recording(); hung(auto.send({ type: 'capture:autostop', run: auto.ctx.run, reason: 'time' }));
  hung(at.idle().send({ type: 'sample', sample: 'ordinary', from: 'welcome', welcomeFront: true }).live().tap()); // no camera, but the same page hangs
  const next = at.recording().tap().fire('clip').start().is('preparing'), run = next.ctx.run; next.send({ type: 'capture:done', run: run - 1, clip: clip(), facts: FACTS, frames: [], uuid: 'late' }).is('preparing'); assert.deepEqual(next.out, []);
  for (const a of [at.uploading(), at.translating().send({ type: 'cancel' })]) { const s = a.ctx.state; a.fire('clip').is(s); assert.deepEqual(a.out, []); } // the clip came, or he cancelled
  assert.equal(at.offline().press('try_again').ms('clip'), undefined); assert.equal(at.sampleOffline().press('recorded_sample').ms('clip'), undefined); // these ask nothing of the page
  const direct = at.recording().done().is('translating').has('upload'); direct.fire('clip').is('translating'); assert.deepEqual(direct.out, []);
});
test('B: an older idle crossed his double press: taps count again, and nothing is typed at a guess', () => {
  const a = at.idle().start().is('preparing').has('helper listen').not('helper begin'); assert.equal(a.ctx.listenAt, null); // in the usual case the helper records already and does not answer
  a.send({ type: 'helper:listening', id: 2 }).is('preparing'); assert.deepEqual([a.ctx.target, a.ctx.helperId, a.ctx.lastId], [null, null, 2]);
  a.live().tap().is('translating').done().result().is('notice', N.notTyped, ['insert_here', 'copy', 'discard']).not('helper insert', 'helper return'); assert.equal(a.ctx.notice?.detail, TEXT);
  target(a.press('insert_here'), { id: 2 }).has('helper return');
  const p = at.idle().start({ welcomeFront: true }).send({ type: 'helper:listening', id: 2 }).live().tap().done().result().has('practice:insert'); assert.equal(p.ctx.target?.app, WORDS.welcome.practiceLabel);
  const t = at.typing(); t.send({ type: 'helper:listening', id: 2 }).is('typing').send({ type: 'helper:inserted', id: 1, result: 'stale' }).is('notice', N.notTyped); // text on its way: its own answer still counts
});
test('C: a late answer to our own begin is not his press', () => {
  const hot = (a: App): App => a.send({ type: 'hotkey', welcomeFront: false }), sample = (a: App): App => a.send({ type: 'sample', sample: 'ordinary', from: 'tray', welcomeFront: false });
  for (const a of [hot(at.idle()).fire('begin').live(), sample(at.idle()).live().fire('begin'), at.recording().exit().send({ type: 'helper:ready' }).fire('begin')]) {
    a.start().is('recording').not('capture:stop'); assert.equal(a.ctx.listenAt, null); a.start().is('translating'); // the next one is his
  }
  const b = hot(at.idle()).fire('begin').start().is('preparing'); assert.equal(b.ctx.listenAt, null); // answered while still getting ready: nothing is left over
  b.send({ type: 'cancel' }).is('notice'); hot(b).start().is('preparing').has('capture:start');
  // The hotkey's begin is answered inside a practice run. The helper records already and never answers that run's listen.
  const c = hot(at.idle()).send({ type: 'sample', sample: 'ordinary', from: 'welcome', welcomeFront: true }).start().is('preparing'); assert.equal(c.ctx.listenAt, null); c.start().is('notice', N.cancelledRecording);
});
test('D: a begin that ended with the helper is sent again', () => {
  const a = at.idle().send({ type: 'hotkey', welcomeFront: false }).exit().is('idle').send({ type: 'helper:ready' }).is('idle').has('helper begin').start({ app: 'word' }).is('preparing').has('capture:start'); assert.equal(a.ctx.target?.app, 'word');
  // Answers that the old helper still owed never come from the new one.
  const b = at.idle().send({ type: 'sample', sample: 'ordinary', from: 'tray', welcomeFront: false }).send({ type: 'cancel' }).send({ type: 'hotkey', welcomeFront: false }).exit().send({ type: 'helper:ready' }).start({ app: 'word' }).is('preparing'); assert.equal(b.ctx.target?.app, 'word');
  // Another run began first: the hotkey's begin is not repeated in it, and his press there is a tap.
  const c = at.idle().send({ type: 'hotkey', welcomeFront: false }).send({ type: 'sample', sample: 'ordinary', from: 'welcome', welcomeFront: true }).live().exit().send({ type: 'helper:ready' }).has('helper listen').not('helper begin').send({ type: 'helper:listening', id: 1 }); c.id = 1; c.start().is('translating');
});

test('hands read from the clip go to the review, and are forgotten with the message', () => {
  const frame = (t: number): HandFrame => ({ t, hands: [] }), give = (a: App, t: number[], last = false, run = a.ctx.run): App => a.send({ type: 'capture:hands', run, frames: t.map(frame), last });
  const opened = (a: App): { read: number[]; all: boolean } | null => { const o = a.all.findLast(e => e.do === 'review:open'); return o?.do === 'review:open' ? { read: o.data.read.map(f => f.t), all: o.data.readAll } : null; };
  const waiting = (): App => { const a = at.uploading(); a.gate = 'review'; return a; };
  const none = (a: App): void => { assert.deepEqual([a.ctx.read, a.ctx.readAll], [[], false]); };

  const part = give(give(waiting(), [0]), [1, 2]).result().is('review'); assert.deepEqual(opened(part), { read: [0, 1, 2], all: false });
  give(part, [3], true); assert.deepEqual(part.ctx.read.length, 3); none(part.close()); // too late, then Discard
  const all = give(give(waiting(), [0]), [1], true).result().is('review'); assert.deepEqual(opened(all), { read: [0, 1], all: true });
  assert.deepEqual(opened(waiting().result()), { read: [], all: false });

  none(give(waiting(), [0]).send({ type: 'cancel' }));
  none(give(waiting(), [0], true, 999)); // another run
  none(give(at.recording(), [0])); // no clip yet
  none(give(waiting(), Array.from({ length: LIMITS.readAheadFrames + 1 }, (_, i) => i)));
  const typed = give(at.uploading(), [0], true).result().inserted('ok'); none(typed); // the kept message does not keep them
  assert.deepEqual(opened(typed.press('check_last').is('review')), { read: [], all: false });
});
