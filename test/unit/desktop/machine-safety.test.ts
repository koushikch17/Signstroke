import assert from 'node:assert/strict';
import test from 'node:test';
import type { NoticeAction } from '../../../contracts/ipc.ts';
import type { CaptureFacts, Clip, InsertResult, SampleId, Settings, Target } from '../../../contracts/types.ts';
import { WORDS } from '../../../contracts/words.ts';
import { initial, step, type Ctx, type Deps, type Effect, type MachineEvent } from '../../../src/main/machine.ts';

// Seeded random walks. The rules are checked from outside: the test keeps its own record of what the gate said and what he pressed.
type Loose = MachineEvent extends infer E ? E extends unknown ? Omit<E, 'now'> : never : never;
const freeze = <T>(v: T): T => { if (typeof v === 'object' && v !== null && !ArrayBuffer.isView(v) && !Object.isFrozen(v)) { Object.freeze(v); Object.values(v).forEach(freeze); } return v; };
const random = (seed: number) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const ACTIONS = Object.keys(WORDS.actions) as NoticeAction[];
const RESULTS: InsertResult[] = ['ok', 'ok', 'ok', 'moved', 'gone', 'stale', 'password', 'elevated', 'modifier', 'blocked', 'error', 'partial'];
const SCORE = 0.4321;
const words = (o: unknown): string => JSON.stringify(o, (_k, v: unknown) => ArrayBuffer.isView(v) ? 0 : v);

function walk(seed: number, steps: number, seen: Map<string, number>): void {
  const r = random(seed), pick = <T>(a: readonly T[]): T => a[Math.floor(r() * a.length)] as T, count = (k: string): void => { seen.set(k, (seen.get(k) ?? 0) + 1); };
  const settings: Settings = { trigger: 'win', consentAt: 'x', startAtLogin: false };
  let ctx: Ctx = freeze(initial({ settings, recorded: ['ordinary'] })), now = 0, message = 0, helperId = 0;
  const said = new Map<string, string>(); // "message|window" -> the gate's last answer
  const pressed = new Set<string>(), over = new Set<string>(); // texts he approved; messages that were sent or may be partly there
  let open: string | null = null; // the message that is being typed now
  const timers: Extract<Effect, { do: 'timer' }>[] = [];
  const id = (text: string): string => /msg \d+/.exec(text)?.[0] ?? text;
  const deps: Deps = {
    decide: (t, _f, target: Target) => { const action = pick(['type', 'type', 'review', 'nothing'] as const); said.set(`${id(t.text)}|${target.hwnd}`, action); return { action, reasons: [String(SCORE)], line: 'why', marks: [] }; },
    cleanText: s => s.trim(),
  };
  const clip = (): Clip => ({ bytes: new Uint8Array(4), mime: 'video/mp4', durationSec: 2, width: 640, height: 480, cutAtEnd: r() < 0.2, source: ctx.source });
  const facts: CaptureFacts = { durationSec: 2, signingSec: 1, handsSeen: 1, cutAtEnd: false, tracked: false };
  const windowNow = () => ({ hwnd: pick(['11', '11', '11', '22', '0']), app: pick(['chrome', 'slack']), elevated: false });
  const start = (): Loose => ({ type: 'helper:start', id: ++helperId, ...windowNow(), welcomeFront: r() < 0.15 });
  const result = (): Loose => ({ type: 'service:result', run: ctx.run, translation: { text: `msg ${++message}`, confidence: SCORE, segments: [], model: 'm' } });
  const likely = (): Loose => {
    const run = ctx.run;
    if (ctx.begin && r() < 0.7) return start();
    switch (ctx.state) {
      case 'idle': return pick([start, () => ({ type: 'hotkey', welcomeFront: r() < 0.2 }) as Loose])();
      case 'preparing': return { type: 'capture:live', run };
      case 'recording': return pick<Loose>([{ type: 'helper:stop' }, { type: 'capture:autostop', run, reason: 'time' }]);
      case 'translating':
        if (ctx.source.kind === 'sample' && ctx.label === WORDS.labels.recordedReply) return { type: 'reply:loaded', run, translation: { text: `msg ${++message}`, confidence: SCORE, segments: [], model: 'm' }, clip: clip(), facts, frames: [] };
        return ctx.clip ? result() : { type: 'capture:done', run, clip: clip(), facts, frames: [], uuid: `k${message}` };
      case 'typing':
        if (ctx.wait === 'target') return { type: 'helper:target', id: ctx.lastId, ...windowNow() };
        return ctx.practice ? { type: 'practice:done', run, result: pick(['ok', 'gone'] as const) } : { type: 'helper:inserted', id: ctx.helperId ?? 0, result: pick(RESULTS) };
      case 'review': return r() < 0.7 ? { type: 'review:type', run, text: `${ctx.text ?? 'msg 0'}${r() < 0.3 ? ' edited' : ''}` } : { type: 'review:discard', run };
      case 'notice': return { type: 'action', action: pick(ctx.notice?.actions.length ? ctx.notice.actions : ACTIONS), welcomeFront: r() < 0.2 };
    }
  };
  const wild = (): Loose => {
    const run = r() < 0.5 ? ctx.run : ctx.run - 1 - Math.floor(r() * 3), t = timers.length ? pick(timers) : null;
    return pick<() => Loose>([
      start, result, () => ({ type: 'hotkey', welcomeFront: r() < 0.3 }), () => ({ type: 'cancel' }), () => ({ type: 'away' }), () => ({ type: 'helper:stop' }), () => ({ type: 'helper:cancel' }), () => ({ type: 'helper:busy' }),
      () => { helperId = 0; return { type: 'helper:exit', gaveUp: r() < 0.3 }; }, () => ({ type: 'helper:ready' }), () => ({ type: 'helper:ready' }), () => ({ type: 'helper:error', why: 'hook' }),
      () => ({ type: 'helper:target', id: Math.floor(r() * 4), ...windowNow() }), () => ({ type: 'helper:inserted', id: Math.floor(r() * 4), result: pick(RESULTS) }),
      () => ({ type: 'sample', sample: pick<SampleId>(['ordinary', 'serious']), from: pick(['tray', 'welcome'] as const), welcomeFront: r() < 0.2 }),
      () => ({ type: 'action', action: pick(ACTIONS), welcomeFront: r() < 0.2 }), () => ({ type: 'tray', item: pick(['insert_here', 'copy_last', 'check_last', 'restart_keys'] as const), welcomeFront: r() < 0.2 }),
      () => ({ type: 'settings:set', patch: { consentAt: r() < 0.1 ? null : 'x', trigger: pick(['win', 'space'] as const) } }),
      () => ({ type: 'capture:failed', run, code: 'bad_clip' }), () => ({ type: 'service:handle', run, handle: 'h' }), () => ({ type: 'service:error', run, code: pick(['offline', 'server', 'bad_clip'] as const), forgetHandle: r() < 0.5, newKey: r() < 0.5, uuid: 'k' }),
      () => ({ type: 'service:result', run, translation: { text: `msg ${++message}`, confidence: SCORE, segments: [], model: 'm' } }), () => ({ type: 'review:type', run, text: ctx.text ?? 'msg 0' }), () => ({ type: 'review:again', run }), () => ({ type: 'review:discard', run }),
      () => ({ type: 'review:copy', run, text: 'x' }), () => ({ type: 'practice:done', run, result: 'ok' }), () => ({ type: 'helper:listening', id: ++helperId }), () => ({ type: 'review:failed', run }), () => t ? { type: 'timer', name: t.name, run: t.run, seq: t.seq } : { type: 'helper:busy' },
    ])();
  };
  for (let n = 0; n < steps; n++) {
    now += Math.floor(r() * 1500);
    const e = { ...(r() < 0.72 ? likely() : wild()), now } as MachineEvent, before = ctx, asked = open;
    const accepted = e.type === 'review:type' && e.run === before.run && before.state === 'review' && !before.sentReview;
    if (accepted) pressed.add(e.text.trim());
    const s = step(before, e, deps), effects = s.effects, where = `seed ${seed}, step ${n}, ${e.type} in ${before.state}`;
    ctx = freeze(s.ctx);
    count(`${before.state}|${e.type}`);
    // A stale run changes nothing and does nothing.
    if ('run' in e && e.type !== 'timer' && e.run !== before.run) { assert.equal(ctx, before, where); assert.ok(effects.every(x => x.do === 'review:answer' && x.result === 'stale'), where); }
    if (e.type === 'timer' && before.timers[e.name] !== e.seq) { assert.equal(ctx, before, where); assert.deepEqual(effects, [], where); }
    // A button that is not offered does nothing.
    if (e.type === 'action' && !before.notice?.actions.includes(e.action)) { assert.deepEqual(effects, [], where); assert.equal(ctx.state, before.state, where); }
    // What ended the typing? After ok, partial, an exit or no answer, this message is over.
    if (asked && before.state === 'typing' && ctx.state !== 'typing') {
      const r2 = e.type === 'helper:inserted' || e.type === 'practice:done' ? e.result : 'partial';
      if (r2 === 'ok' || r2 === 'partial') over.add(asked);
      open = null;
    }
    for (const x of effects) {
      const camera = x.do === 'capture:start' ? x.source.kind === 'camera' : x.do === 'upload' ? x.clip.source.kind === 'camera' : x.do === 'resume' ? ctx.source.kind === 'camera' : false;
      if (camera) { count('camera or its clip used'); assert.notEqual(ctx.settings.consentAt, null, `${x.do} without consent: ${where}`); }
      if (x.do === 'timer') timers.push(x);
      const types = x.do === 'practice:insert' || (x.do === 'helper' && (x.cmd === 'insert' || x.cmd === 'return')) ? x as { text: string; run: number } : null;
      if (types) {
        count('typed'); if (over.size) count('typed after others were over');
        const m = id(types.text);
        assert.ok(pressed.has(types.text) || said.get(`${m}|${ctx.target?.hwnd ?? '?'}`) === 'type', `typed without permission: ${where}`);
        assert.ok(!over.has(m), `typed twice: ${where}`);
        assert.equal(open, null, `typed while typing: ${where}`);
        assert.equal(before.sentReview && before.state === 'review', false, `typed from Check last: ${where}`);
        assert.equal(types.run, ctx.run, where); assert.equal(ctx.state, 'typing', where);
        open = m;
      }
      if (x.do === 'helper' && x.cmd === 'begin' && 'welcomeFront' in e) assert.equal(e.welcomeFront, false, `begin while welcome is in front: ${where}`);
      if (x.do === 'helper' && ctx.practice && !(x.cmd === 'begin' && ctx.begin?.why === 'new')) assert.ok(!['begin', 'insert', 'return', 'retarget'].includes(x.cmd), `practice box sent ${x.cmd}: ${where}`);
      if (x.do === 'practice:insert') assert.ok(ctx.practice, where);
      if (x.do === 'pill') assert.ok(!words(x).includes(String(SCORE)), `score on screen: ${where}`);
      if (x.do === 'pill' && x.data.notice?.detail) assert.ok(!over.has(id(x.data.notice.detail)), `detail on a message that was typed: ${where}`);
    }
    if (ctx.state !== before.state) {
      const sent = effects.flatMap(x => x.do === 'helper' ? [x.cmd] : []);
      if (ctx.state === 'idle' || ctx.state === 'notice') assert.ok(sent.includes('idle'), `no idle: ${where}`);
      if (ctx.state === 'translating' || ctx.state === 'typing' || ctx.state === 'review') assert.ok(sent.includes('hold'), `no hold: ${where}`);
    }
    if (ctx.settings.consentAt === null) assert.notEqual(ctx.clip?.source.kind, 'camera', `camera clip kept without consent: ${where}`);
    if (ctx.state === 'idle') assert.ok(ctx.clip === null && ctx.text === null && ctx.translation === null, `kept something in idle: ${where}`);
  }
}

test('safety rules hold on 60 random walks of 1000 events', () => {
  const seen = new Map<string, number>();
  for (let seed = 1; seed <= 60; seed++) walk(seed, 1000, seen);
  // The walk must really reach the places the rules are about.
  for (const k of ['typed', 'typed after others were over', 'typing|helper:exit', 'typing|helper:inserted', 'typing|practice:done', 'typing|helper:target', 'review|review:type', 'review|helper:exit', 'notice|action', 'translating|away', 'translating|helper:exit', 'typing|timer']) assert.ok((seen.get(k) ?? 0) >= 5, `${k}: only ${seen.get(k) ?? 0}`);
});
