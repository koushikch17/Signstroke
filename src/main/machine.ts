// The state machine. Pure: no Electron, no clock, no randomness, no input or output. index.ts runs the effects.
// Time and new UUIDs come in with events. Text only ever leaves in effects that type, copy or show it: never log an effect.
//
// For the shell:
// - Timers: answer { do: 'timer', ... } after ms with { type: 'timer', name, run, seq, now }. Never cancel one: an old one is ignored by its seq.
// - Helper events carry the helper's own id. The machine maps it to its run.
// - review:type is a waiting call. Keep the waiting calls by run and settle all of them on 'review:answer'.
// - 'helper' commands sent while the helper is down can be dropped. After 'helper:ready' the machine sends what is needed again.
import type { Events, Notice, NoticeAction } from '../../contracts/ipc.ts';
import { LIMITS } from '../../contracts/limits.ts';
import type {
  CaptureError, CaptureFacts, Clip, Decision, HandFrame, InsertResult, SampleId, ServiceError, Settings, Source, State, StopReason, Target, Translation, Trigger,
} from '../../contracts/types.ts';
import { WORDS } from '../../contracts/words.ts';
import { cleanText, decide } from '../gate/index.ts';

// ---------- Types ----------

export interface Deps {
  decide(t: Translation, f: CaptureFacts, target: Target): Decision;
  cleanText(s: string): string;
}
export type TimerName = 'begin' | 'live' | 'record' | 'clip' | 'slow' | 'giveUp' | 'busy' | 'insert' | 'target' | 'notice' | 'keep';
/** The last message that was sent. Kept in memory for LIMITS.keepLastClipMs. */
export interface Last { text: string; clip: Clip | null; translation: Translation; decision: Decision; target: Target; frames: HandFrame[] }
/** A `begin` whose `start` has not come yet. */
export interface Begin {
  /** new: the hotkey, so `start` makes the run. run: the run exists already. rejoin: after a helper restart. */
  why: 'new' | 'run' | 'rejoin';
  run: number; at: number;
  /** 2 s passed. The answer then gives no target. */
  late: boolean;
  /** Answers still owed to earlier, abandoned begins. */
  skip: number;
}
export interface Ctx {
  readonly state: State; readonly run: number; readonly ended: boolean; readonly settings: Settings;
  /** Samples that have a saved real reply. */
  readonly recorded: readonly SampleId[];
  // helper
  readonly helper: 'down' | 'up' | 'stopped';
  /** Windows refused the shortcut. Typing still works. */
  readonly noHook: boolean;
  /** A Mac only: a permission is missing, so nothing can be typed. Goes with noHook. */
  readonly noAccess: boolean;
  /** The shortcut stopped while something else was on screen: tell him when that ends, once. */
  readonly tellStopped: boolean;
  /** Last id this helper process gave, else 0. */
  readonly lastId: number;
  readonly begin: Begin | null; readonly rejoin: boolean;
  /** When `listen` was sent, until it is answered. A `start` that comes first was pressed before it. */
  readonly listenAt: number | null;
  /** `retarget` commands not answered yet. */
  readonly retargets: number;
  // this run
  readonly source: Source; readonly practice: boolean; readonly target: Target | null; readonly helperId: number | null;
  readonly targetLost: boolean; readonly away: boolean; readonly cutAtEnd: boolean; readonly slow: boolean;
  readonly clip: Clip | null; readonly facts: CaptureFacts | null; readonly frames: HandFrame[];
  /** What the pill has read from the clip so far, with masks, for the review. Large, so only while its message waits. */
  readonly read: HandFrame[]; readonly readAll: boolean;
  readonly key: string | null; readonly handle: string | null;
  readonly translation: Translation | null; readonly decision: Decision | null;
  /** The cleaned English that waits or is being typed. */
  readonly text: string | null;
  /** The exact text he approved with Type it. */
  readonly approved: string | null;
  /** Part of it may be typed already. It can then never be typed again. */
  readonly spent: boolean;
  readonly wait: 'insert' | 'target' | null; readonly fromReview: boolean; readonly reviewGone: boolean; readonly sentReview: boolean;
  // screen
  readonly notice: Notice | null; readonly back: Notice | null; readonly label: string | null;
  readonly last: Last | null;
  readonly timers: Readonly<Partial<Record<TimerName, number>>>; readonly seq: number;
}

export type MachineEvent = { now: number } & (
  // the user, tray and windows. welcomeFront: our welcome window has the focus right now.
  | { type: 'hotkey'; welcomeFront: boolean }                                   // Ctrl+Alt+S, tray Start signing, tray Stop
  | { type: 'cancel' }                                                          // tray Cancel
  | { type: 'sample'; sample: SampleId; from: 'tray' | 'welcome'; welcomeFront: boolean }
  | { type: 'action'; action: NoticeAction; welcomeFront: boolean }             // notice:action, pill only
  | { type: 'tray'; item: 'insert_here' | 'copy_last' | 'check_last' | 'restart_keys'; welcomeFront: boolean }
  | { type: 'settings:set'; patch: Partial<Settings> }
  | { type: 'away' }                                                            // suspend or lock-screen
  | { type: 'quit' }
  // helper
  | { type: 'helper:ready' }
  | { type: 'helper:start'; id: number; hwnd: string; app: string; elevated: boolean; welcomeFront: boolean }
  | { type: 'helper:stop' } | { type: 'helper:cancel' } | { type: 'helper:busy' }
  | { type: 'helper:listening'; id: number }                                    // answers `listen`: it records with no target
  | { type: 'helper:target'; id: number; hwnd: string; app: string; elevated: boolean }
  | { type: 'helper:inserted'; id: number; result: InsertResult }
  | { type: 'helper:error'; why: string }
  | { type: 'helper:exit'; gaveUp: boolean }                                    // as helper.ts sends it: it restarts after 300 ms, and gives up on the second exit in 60 s
  // capture (pill). run is the id in contracts/ipc.ts. uuid: a new UUID from the shell.
  | { type: 'capture:live'; run: number }
  | { type: 'capture:autostop'; run: number; reason: StopReason }
  | { type: 'capture:done'; run: number; clip: Clip; facts: CaptureFacts; frames: HandFrame[]; uuid: string }
  | { type: 'capture:hands'; run: number; frames: HandFrame[]; last: boolean }
  | { type: 'capture:failed'; run: number; code: CaptureError }
  // service
  | { type: 'service:handle'; run: number; handle: string }
  | { type: 'service:result'; run: number; translation: Translation }
  | { type: 'service:error'; run: number; code: ServiceError; forgetHandle: boolean; newKey: boolean; uuid: string }
  | { type: 'reply:loaded'; run: number; translation: Translation; clip: Clip | null; facts: CaptureFacts; frames: HandFrame[] } // could not load: service:error, server
  // review. run is the id in contracts/ipc.ts.
  | { type: 'review:type'; run: number; text: string }
  | { type: 'review:copy'; run: number; text: string }
  | { type: 'review:again'; run: number }
  | { type: 'review:discard'; run: number }                                     // Discard, Esc, Close, title bar
  | { type: 'review:failed'; run: number }                                      // its page did not load, or broke. Only the user's own closing is a discard
  // practice box: gone when welcome is closed
  | { type: 'practice:done'; run: number; result: 'ok' | 'gone' }
  | { type: 'timer'; name: TimerName; run: number; seq: number }
);

export type Effect =
  | { do: 'helper'; cmd: 'begin' | 'listen' | 'idle' | 'hold' | 'end' }          // listen: taps count, but no target and no window comes forward -> helper:listening
  | { do: 'helper'; cmd: 'restart' }                                            // only for Restart, or a helper that never answered. After an exit helper.ts restarts by itself
  | { do: 'helper'; cmd: 'mode'; trigger: Trigger }
  | { do: 'helper'; cmd: 'retarget'; run: number; id: number }
  | { do: 'helper'; cmd: 'insert' | 'return'; run: number; id: number; text: string }
  | { do: 'helper'; cmd: 'front'; run: number; force: boolean }                 // the shell adds the review window's handle
  | { do: 'pill'; show: boolean; data: Events['state'] }
  | { do: 'pill:reload' }                                                       // end the pill page and load it again: a hung page does not obey capture:cancel, and only its end frees the camera
  | { do: 'capture:start'; run: number; source: Source }
  | { do: 'capture:stop'; run: number }
  | { do: 'capture:cancel'; run: number }
  | { do: 'upload'; run: number; clip: Clip; key: string }                      // -> service:handle, then service:result or service:error
  | { do: 'resume'; run: number; handle: string }                               // -> service:result or service:error
  | { do: 'abort'; run: number }
  | { do: 'job:delete'; run: number; handle: string }
  | { do: 'reply:load'; run: number; sample: SampleId }                         // -> reply:loaded or service:error
  | { do: 'review:open'; run: number; data: Events['review:open'] }             // showInactive; helper front follows
  | { do: 'review:answer'; run: number; result: InsertResult }
  | { do: 'review:close'; run: number }
  | { do: 'practice:insert'; run: number; text: string }                        // -> practice:done
  | { do: 'welcome:open' }
  | { do: 'clipboard'; text: string }
  | { do: 'open_camera_settings' }
  | { do: 'settings:save'; settings: Settings }                                 // write the file, set start at login
  | { do: 'wipe'; run: number; what: 'run' | 'last' | 'all' }                   // drop any copy the shell or a page holds
  | { do: 'timer'; name: TimerName; ms: number; run: number; seq: number };

export interface Step { ctx: Ctx; effects: Effect[] }

// Waits that are not in contracts/limits.ts. They come from the plan, section 6B.
const MS = { begin: 2_000, target: 2_000, live: 10_000, record: LIMITS.maxSec * 1000 + 5_000, clip: 10_000, busy: 3_000, insert: 6_000, perChar: 40, notice: 6_000, copied: 2_000 } as const;
// insert: the helper client gives up at 5 s plus 40 ms a character and answers 'partial'. One more second here, so this is only the backstop.

const DEPS: Deps = { decide, cleanText };
const PRACTICE: Target = { id: 0, hwnd: '', app: WORDS.welcome.practiceLabel, elevated: false };
const NOWHERE: Target = { id: 0, hwnd: '', app: '', elevated: false };
const NO_FACTS: CaptureFacts = { durationSec: 0, signingSec: 0, handsSeen: 0, cutAtEnd: false, tracked: false };
const FRESH = {
  source: { kind: 'camera' } as Source, practice: false, target: null, helperId: null, targetLost: false, away: false, cutAtEnd: false, slow: false,
  clip: null, facts: null, frames: [] as HandFrame[], read: [] as HandFrame[], readAll: false, key: null, handle: null, translation: null, decision: null, text: null, approved: null, spent: false,
  wait: null, fromReview: false, reviewGone: false, sentReview: false, notice: null, back: null, label: null, rejoin: false,
} satisfies Partial<Ctx>;

export function initial(o: { settings: Settings; recorded?: readonly SampleId[] }): Ctx {
  return { ...FRESH, state: 'idle', run: 0, ended: false, settings: o.settings, recorded: o.recorded ?? [], helper: 'down', noHook: false, noAccess: false, tellStopped: false, lastId: 0, begin: null, listenAt: null, retargets: 0, last: null, timers: {}, seq: 0 };
}

/** What the tray may offer now. */
export function menu(ctx: Ctx): { start: boolean; stop: boolean; cancel: boolean; sample: boolean; insertHere: boolean; copyLast: boolean; checkLast: boolean; restart: boolean } {
  const quiet = ctx.state === 'idle' || ctx.state === 'notice';
  return {
    start: quiet, stop: ctx.state === 'recording', cancel: ctx.state === 'preparing' || ctx.state === 'recording' || ctx.state === 'translating', sample: quiet,
    insertHere: ctx.state === 'notice' && ctx.text !== null && !ctx.spent, copyLast: quiet && (ctx.text ?? ctx.last?.text ?? null) !== null, checkLast: quiet && ctx.last !== null, restart: quiet,
  };
}

// ---------- The step ----------

type Draft = { -readonly [K in keyof Ctx]: Ctx[K] };
type Ev<T extends MachineEvent['type']> = Extract<MachineEvent, { type: T }>;

export function step(ctx: Ctx, e: MachineEvent, deps: Deps = DEPS): Step {
  if (ctx.ended) return { ctx, effects: [] };
  // Stale guard: another run changes nothing. A waiting Type it call still gets its answer.
  if ('run' in e && e.type !== 'timer' && e.run !== ctx.run) return { ctx, effects: e.type === 'review:type' ? [{ do: 'review:answer', run: e.run, result: 'stale' }] : [] };
  if (e.type === 'timer' && ctx.timers[e.name] !== e.seq) return { ctx, effects: [] };
  const m = new Machine(ctx, e.now, deps);
  m.handle(e);
  return { ctx: m.c, effects: m.out };
}

/** One step's work on a private copy. Nested values are replaced, never changed. */
class Machine {
  c: Draft; out: Effect[] = []; now: number; deps: Deps;
  constructor(ctx: Ctx, now: number, deps: Deps) { this.c = { ...ctx }; this.now = now; this.deps = deps; }

  handle(e: MachineEvent): void {
    const { c } = this, s = c.state, quiet = s === 'idle' || s === 'notice';
    switch (e.type) {
      case 'hotkey': return quiet ? this.hotkey(e.welcomeFront) : this.tap();
      case 'helper:start': return this.started(e);
      case 'helper:stop':
        if (quiet) return this.helper('idle'); // the helper holds after "stop": never leave it stuck
        return s === 'preparing' || s === 'recording' ? this.tap() : undefined;
      case 'helper:busy':
        if (quiet) return this.helper('idle');
        return s === 'translating' || s === 'review' ? this.tap() : undefined;
      case 'helper:cancel': return s === 'preparing' || s === 'recording' ? this.cancel() : undefined; // Esc: while translating it belongs to other apps
      case 'cancel': return this.cancel();
      case 'sample': return quiet ? this.sample(e) : undefined;
      case 'action': return this.action(e);
      case 'tray':
        if (!quiet) return;
        if (e.item === 'insert_here') return this.insertHere(e.welcomeFront);
        if (e.item === 'copy_last') return this.copy();
        if (e.item === 'check_last') return this.checkLast();
        return this.restart();
      case 'settings:set': return this.settings(e.patch);
      case 'away':
        if (s === 'preparing' || s === 'recording') return this.cancel();
        if (s === 'translating') c.away = true; // stays set after waking: the reading that types less
        return;
      case 'quit': return this.quit();
      case 'helper:ready': return this.ready();
      case 'helper:exit': return this.exited(e.gaveUp);
      case 'helper:error': return e.why === 'hook' || e.why === 'access' ? this.hookFailed(e.why === 'access') : undefined;
      case 'helper:listening': c.lastId = e.id; c.retargets = 0; c.listenAt = null; return this.listening(); // retargets: one for an older id is never answered
      case 'helper:target': return this.targeted(e);
      case 'helper:inserted': return s === 'typing' && c.wait === 'insert' && !c.practice && e.id === c.helperId ? this.typed(e.result) : undefined;
      case 'practice:done': return s === 'typing' && c.wait === 'insert' && c.practice ? this.typed(e.result) : undefined;
      case 'capture:live':
        if (s !== 'preparing') return;
        this.stop('live'); this.enter('recording', this.recordingWords()); return this.start('record', MS.record);
      case 'capture:autostop':
        if (s !== 'recording') return;
        if (e.reason === 'time' || e.reason === 'size') c.cutAtEnd = true;
        return this.awaitClip();
      case 'capture:done':
        if (s === 'recording') this.awaitClip(); // a sample that played to its end
        return c.state === 'translating' && !c.clip ? this.clipReady(e) : undefined;
      case 'capture:hands':
        if (s !== 'translating' || !c.clip || c.read.length + e.frames.length > LIMITS.readAheadFrames) return; // too late: the review reads the rest itself
        c.read = [...c.read, ...e.frames]; c.readAll = e.last; return;
      case 'capture:failed':
        if (s !== 'preparing' && s !== 'recording' && !(s === 'translating' && !c.clip)) return;
        this.add({ do: 'capture:cancel', run: c.run }); return this.cameraNotice(e.code);
      case 'service:handle': if (s === 'translating') c.handle = e.handle; return;
      case 'service:result': return s === 'translating' && c.clip ? this.result(e.translation) : undefined;
      case 'reply:loaded':
        if (s !== 'translating' || c.clip || c.source.kind !== 'sample') return;
        c.clip = e.clip; c.facts = e.facts; c.frames = e.frames; return this.result({ ...e.translation, recorded: true });
      case 'service:error':
        if (s !== 'translating') return;
        if (e.forgetHandle || e.newKey) c.handle = null;
        if (e.newKey && c.clip) c.key = e.uuid;
        return this.serviceNotice(e.code);
      case 'review:type': return this.typeIt(e.text);
      case 'review:copy': return s === 'review' ? this.add({ do: 'clipboard', text: e.text }) : undefined;
      case 'review:again': return s === 'review' && !c.sentReview ? this.again() : undefined;
      case 'review:discard': return this.discardReview();
      case 'review:failed': return this.reviewFailed();
      case 'timer': return this.timer(e.name);
    }
  }

  // ----- small tools -----
  add(e: Effect): void { this.out.push(e); }
  helper(cmd: 'begin' | 'listen' | 'idle' | 'hold'): void { this.add({ do: 'helper', cmd }); }
  start(name: TimerName, ms: number): void {
    const seq = ++this.c.seq; this.c.timers = { ...this.c.timers, [name]: seq };
    this.add({ do: 'timer', name, ms, run: this.c.run, seq });
  }
  stop(...names: TimerName[]): void { const t = { ...this.c.timers }; for (const n of names) delete t[n]; this.c.timers = t; }
  /** The one place that changes state, so idle and hold can never be forgotten. */
  enter(state: State, notice: Notice | null = null): void {
    const { c } = this, from = c.state;
    c.state = state; c.notice = notice;
    if (state !== 'notice') this.stop('notice');
    if (state !== 'recording') this.stop('record');
    if (state !== 'translating') this.stop('clip');
    if (state === 'idle' || state === 'notice') { this.stop('live', 'slow', 'giveUp', 'busy', 'insert', 'target'); c.wait = null; this.helper('idle'); }
    else if (state === 'translating' || state === 'review' || (state === 'typing' && from !== 'typing')) this.helper('hold');
    this.paint();
  }
  paint(): void {
    const { state, notice, label } = this.c;
    this.add({ do: 'pill', show: state !== 'idle' && state !== 'review', data: { state, ...(notice ? { notice } : {}), ...(label ? { label } : {}) } });
  }
  waits(): boolean { return this.c.clip !== null || this.c.text !== null; }
  showNotice(text: string, actions: NoticeAction[], detail?: string | null, ms: number = MS.notice): void {
    const waits = this.waits();
    this.enter('notice', { text, ...(detail ? { detail } : {}), actions: waits && ms === MS.notice ? [...actions, 'discard'] : actions });
    if (!waits || ms !== MS.notice) this.start('notice', ms); else this.stop('notice');
  }
  /** Forgets this run's clip and text. The run number and the target stay. */
  drop(deleteJob = true): void {
    const { c } = this;
    if (deleteJob && c.handle) this.add({ do: 'job:delete', run: c.run, handle: c.handle });
    if (this.waits() || c.translation) this.add({ do: 'wipe', run: c.run, what: 'run' });
    Object.assign(c, { clip: null, facts: null, frames: [], read: [], readAll: false, key: null, handle: null, translation: null, decision: null, text: null, approved: null, back: null });
  }
  /** The words name a key that works now. Without the helper, or when Windows gave it no keys, that is Ctrl+Alt+S, and Cancel replaces Esc. */
  recordingWords(): Notice {
    const { settings: { trigger: t }, source, helper, noHook } = this.c, sample = source.kind === 'sample';
    if (helper !== 'up' || noHook) return { text: sample ? WORDS.pill.skipNoKey : WORDS.pill.recordingNoKey, actions: ['cancel'] };
    return { text: sample ? WORDS.pill.skip(t) : WORDS.pill.recording(t), actions: [] };
  }
  newWords(): void { if (this.c.state === 'recording') { this.c.notice = this.recordingWords(); this.paint(); } }
  hasConsent(): boolean { return this.c.settings.consentAt !== null; }
  /** Nothing of the camera may start or leave this PC. Asked at the two places where it could: prepare and sendClip. */
  forbidden(): boolean { return this.isCamera() && !this.hasConsent(); }
  isCamera(): boolean { return this.c.source.kind === 'camera' || this.c.clip?.source.kind === 'camera'; }
  /** The only way to idle. */
  idle(tell = true): void {
    const { c } = this;
    this.drop(); c.label = null;
    if (!tell || !c.tellStopped) return this.enter('idle');
    c.tellStopped = false; this.showNotice(c.noAccess ? WORDS.notice.noAccess : WORDS.notice.shortcutStopped, ['restart_keys']);
  }

  // ----- starting -----
  newRun(o: { source: Source; practice: boolean; target?: Target | null; helperId?: number | null }): void {
    const { c } = this;
    this.drop();
    Object.assign(c, FRESH, { source: o.source, practice: o.practice, target: o.practice ? PRACTICE : o.target ?? null, helperId: o.helperId ?? null });
    c.run++;
    c.label = o.source.kind === 'sample' ? WORDS.labels.sample : null;
  }
  prepare(): void {
    const { c } = this;
    if (this.forbidden()) return this.needConsent();
    this.enter('preparing', { text: WORDS.pill.preparing, actions: ['cancel'] });
    this.add({ do: 'capture:start', run: c.run, source: c.source });
    this.start('live', MS.live);
  }
  /** Practice box, or a run without a target: his taps must count, but no window may come forward. */
  listen(): void { this.c.listenAt = this.now; this.helper('listen'); }
  /** Sends begin and remembers whose answer comes next. */
  ask(why: Begin['why']): void {
    const { c } = this, old = c.begin;
    if (old?.why === 'new' && why === 'run') { c.begin = { ...old, why, run: c.run }; return; } // the hotkey's begin is still open, and the helper answers two with one start
    c.begin = { why, run: c.run, at: this.now, late: false, skip: old && this.now - old.at <= MS.begin ? old.skip + 1 : 0 };
    this.helper('begin'); this.start('begin', MS.begin);
  }
  needConsent(): void { this.idle(false); this.add({ do: 'welcome:open' }); }
  hotkey(welcomeFront: boolean): void {
    const { c } = this;
    if (c.begin?.why === 'new') return; // the start is on its way
    if (c.noAccess && !welcomeFront && this.hasConsent()) return this.showNotice(WORDS.notice.noAccess, ['restart_keys']); // it could record, but never type
    if (!welcomeFront && c.helper === 'up') { this.stop('notice'); return this.ask('new'); } // no idle may follow the begin
    if (!this.hasConsent()) return this.needConsent();
    this.newRun({ source: { kind: 'camera' }, practice: welcomeFront }); // practice box, or no helper: no target
    if (c.helper === 'up') this.listen();
    this.prepare();
  }
  started(e: Ev<'helper:start'>): void {
    const { c } = this, b = c.begin, s = c.state, quiet = s === 'idle' || s === 'notice';
    c.lastId = e.id; c.helper = 'up';
    c.retargets = 0; // the output is in order, so a retarget for an older id is never answered
    const target: Target | null = Number(e.hwnd) === 0 ? null : { id: e.id, hwnd: e.hwnd, app: e.app, elevated: e.elevated };
    let practice = e.welcomeFront;
    if (b?.late && b.run === c.run && (s === 'preparing' || s === 'recording')) {
      // The begin is over 2 s old and `listen` followed it. No `listening` yet: the output is in order, so this is the answer to our begin. Else it is his own press.
      const ours = c.listenAt !== null; c.begin = null; c.listenAt = null;
      return ours ? undefined : this.tap(); // ours: too late for a target, so nothing is typed by itself
    }
    if (b) {
      if (b.skip > 0 && !b.late) { c.begin = { ...b, skip: b.skip - 1 }; return; }
      c.begin = null; this.stop('begin'); c.listenAt = null; // the helper records for this begin, so it never answers a `listen` that came after
      if (b.why === 'new') {
        if (!quiet) return s === 'preparing' || s === 'recording' ? undefined : this.helper('hold'); // another run began first
        practice = false; // the focus was checked at the hotkey
      } else {
        const mine = b.run === c.run && (s === 'preparing' || s === 'recording' || s === 'translating');
        if (mine) return this.adopt(b, e.id, target);
        // The answer for a run that has ended. Later than 2 s it is a new press.
        if (this.now - b.at <= MS.begin) return s === 'preparing' || s === 'recording' ? undefined : this.helper(quiet ? 'idle' : 'hold'); // a practice run may be listening: do not end that
      }
    }
    if (c.listenAt !== null) { // pressed just before `listen` arrived. The helper records for it, so taps count: this run goes on
      const early = this.now - c.listenAt <= MS.begin; c.listenAt = null;
      if (early) return s === 'preparing' || s === 'recording' ? undefined : this.helper(quiet ? 'idle' : 'hold');
    }
    if (!quiet) { if (s === 'translating' || s === 'typing' || s === 'review') this.helper('hold'); return s === 'typing' ? undefined : this.tap(); }
    if (!this.hasConsent()) return this.needConsent();
    this.newRun({ source: { kind: 'camera' }, practice, target, helperId: e.id });
    this.helper('listen'); // an older idle of ours can have crossed his press. If not, the helper records already and ignores this, so no answer is awaited
    this.prepare();
  }
  /** The helper records under a new id, with no target. The one we had is void: the English is then offered, never typed at a guess. */
  listening(): void {
    const { c } = this;
    if (c.practice || c.state === 'typing') return; // typing: the helper answers `stale` for the old id, and that settles it
    c.helperId = null; c.target = null;
  }
  /** The start that answers our own begin gives this run its helper id and target. */
  adopt(b: Begin, id: number, target: Target | null): void {
    const { c } = this;
    if (b.why === 'rejoin') {
      if (!b.late && c.target && target?.hwnd === c.target.hwnd && !c.targetLost) { c.helperId = id; c.target = target; } else if (c.target) c.targetLost = true;
      return;
    }
    if (b.late || c.targetLost) return; // too late: this run goes on with no target, so nothing is typed by itself
    c.helperId = id; c.target = target;
  }
  sample(e: Ev<'sample'>): void {
    const practice = e.from === 'welcome' || e.welcomeFront;
    this.newRun({ source: { kind: 'sample', sample: e.sample }, practice });
    if (this.c.helper === 'up') { if (practice) this.listen(); else this.ask('run'); }
    this.prepare();
  }
  again(): void {
    const { c } = this, run = c.run, { source, practice, target } = c; // the same source: a sample never turns the camera on. The same window: not the one he looked at last
    if (source.kind === 'camera' && !this.hasConsent()) { this.needConsent(); return this.add({ do: 'review:close', run }); }
    this.newRun({ source, practice, target });
    this.helper('idle');
    if (c.helper === 'up') { if (practice) this.listen(); else this.ask(c.target ? 'rejoin' : 'run'); }
    this.add({ do: 'review:close', run });
    this.prepare();
  }

  // ----- while it runs -----
  /** A tap of the trigger, or the hotkey, when a run is on. */
  tap(): void {
    const { c } = this;
    if (c.state === 'preparing') return this.cancel();
    if (c.state === 'recording') { this.add({ do: 'capture:stop', run: c.run }); return this.awaitClip(); }
    if (c.state === 'translating') { c.notice = { text: WORDS.pill.slow, actions: ['cancel'] }; this.paint(); return this.start('busy', MS.busy); }
    if (c.state === 'review') this.add({ do: 'helper', cmd: 'front', run: c.run, force: true });
  }
  cancel(): void {
    const { c } = this;
    if (c.state === 'preparing' || c.state === 'recording') {
      this.add({ do: 'capture:cancel', run: c.run }); this.drop();
      return this.showNotice(WORDS.notice.cancelledRecording, []);
    }
    if (c.state !== 'translating') return;
    if (!c.clip) this.add({ do: 'capture:cancel', run: c.run });
    this.add({ do: 'abort', run: c.run }); this.drop();
    this.showNotice(WORDS.notice.cancelledTranslating, []);
  }
  translating(): void {
    this.c.slow = false;
    this.enter('translating', { text: WORDS.pill.translating, actions: ['cancel'] }); // Esc works only while recording
    this.start('slow', LIMITS.slowNoticeMs); this.start('giveUp', LIMITS.giveUpMs);
  }
  /** Recording is over, and the pill page has to hand over the clip. A hung page never does, and its camera stays on. */
  awaitClip(): void { this.translating(); this.start('clip', MS.clip); }
  clipReady(e: Ev<'capture:done'>): void {
    const { c } = this;
    this.stop('clip');
    if (e.clip.bytes.byteLength === 0 || e.clip.bytes.byteLength > LIMITS.maxUploadBytes) return this.cameraNotice('bad_clip');
    if (e.facts.tracked && e.frames.every(f => f.hands.length === 0)) return this.cameraNotice('no_signing');
    const cutAtEnd = c.cutAtEnd || e.clip.cutAtEnd || e.facts.cutAtEnd;
    c.clip = { ...e.clip, cutAtEnd }; c.facts = { ...e.facts, cutAtEnd }; c.frames = e.frames; c.key = e.uuid;
    this.sendClip();
  }
  /** THE ONLY PLACE THAT SENDS A CLIP, or asks for the answer to one. */
  sendClip(): void {
    const { c } = this;
    if (!c.clip || !c.key) return;
    if (this.forbidden()) return this.needConsent();
    this.add(c.handle ? { do: 'resume', run: c.run, handle: c.handle } : { do: 'upload', run: c.run, clip: c.clip, key: c.key });
  }
  /** The pill page did not answer in time, so it may hang with the camera on. */
  hungPill(code: CaptureError): void { this.add({ do: 'capture:cancel', run: this.c.run }); this.add({ do: 'pill:reload' }); this.cameraNotice(code); }
  cameraNotice(code: CaptureError): void {
    this.drop();
    this.showNotice(WORDS.captureErrors[code], code === 'camera_blocked' ? ['open_camera_settings'] : []);
  }
  serviceNotice(code: ServiceError): void {
    const { c } = this, actions: NoticeAction[] = [];
    if (code === 'bad_clip') this.drop(); // the same clip fails again
    if (c.clip && c.key) actions.push('try_again');
    if (c.source.kind === 'sample' && c.recorded.length) actions.push('recorded_sample'); // never after his own message: it would type a stranger's sentence into his window
    this.showNotice(WORDS.serviceErrors[code], actions);
  }

  // ----- the result -----
  /** The gate's answer. If the gate breaks, the person checks. */
  judge(target: Target): Decision {
    const { c } = this;
    let d: Decision;
    try { d = this.deps.decide(c.translation as Translation, c.facts ?? NO_FACTS, target); } catch { d = { action: 'review', reasons: ['gate_failed'], line: WORDS.why.unsure, marks: [] }; }
    return d;
  }
  result(t: Translation): void {
    const { c } = this;
    this.stop('slow', 'giveUp', 'busy');
    c.translation = t; if (t.recorded) c.label = WORDS.labels.recordedReply;
    c.text = this.deps.cleanText(t.text);
    c.decision = this.judge(c.target ?? NOWHERE);
    if (!c.text || c.decision.action === 'nothing') { this.drop(false); return this.showNotice(WORDS.notice.noEnglish, []); }
    if (c.decision.action === 'review') return this.openReview();
    if (c.away || c.targetLost) return this.movedNotice();
    if (!this.canSend()) return c.target ? this.movedNotice() : this.failedNotice();
    this.send('gate', false);
  }
  openReview(): void {
    const { c } = this;
    c.fromReview = false; c.reviewGone = false; c.sentReview = false;
    this.enter('review');
    this.add({ do: 'review:open', run: c.run, data: {
      id: c.run, clip: c.clip, translation: c.translation as Translation, decision: c.decision as Decision, target: c.target ?? NOWHERE, frames: c.frames, read: c.read, readAll: c.readAll, mirror: c.source.kind === 'camera', sent: false,
    } });
    this.add({ do: 'helper', cmd: 'front', run: c.run, force: false });
  }

  // ----- typing -----
  canSend(): boolean { const { c } = this; return c.practice || (c.target !== null && c.helperId !== null && !c.targetLost && c.helper === 'up'); }
  /**
   * THE ONLY PLACE THAT TYPES. licence says why it is allowed:
   * gate: the gate said `type` for this target. typeIt: he pressed Type it. approved: Insert here on text he approved before.
   */
  send(licence: 'gate' | 'typeIt' | 'approved', back: boolean): void {
    const { c } = this, text = c.text;
    const allowed = licence === 'gate' ? c.decision?.action === 'type' : c.approved !== null && c.approved === text;
    if (!allowed || !text || c.spent || c.sentReview || !this.canSend()) return this.failedNotice();
    this.enter('typing');
    c.wait = 'insert';
    if (c.practice) this.add({ do: 'practice:insert', run: c.run, text });
    else this.add({ do: 'helper', cmd: back ? 'return' : 'insert', run: c.run, id: c.helperId as number, text });
    this.start('insert', MS.insert + MS.perChar * text.length);
  }
  typed(r: InsertResult): void {
    const { c } = this, open = c.fromReview && !c.reviewGone;
    this.stop('insert'); c.wait = null; c.fromReview = false;
    if (r === 'partial') c.spent = true;
    if (r === 'ok') {
      const app = c.target?.app ?? '', practice = c.practice;
      c.last = { text: c.text ?? '', clip: c.clip, translation: c.translation as Translation, decision: c.decision as Decision, target: c.target ?? NOWHERE, frames: c.frames };
      Object.assign(c, { clip: null, facts: null, frames: [], read: [], readAll: false, key: null, handle: null, translation: null, decision: null, text: null, approved: null });
      this.start('keep', LIMITS.keepLastClipMs);
      this.showNotice(practice ? WORDS.notice.sentToPractice : WORDS.notice.sentTo(app), ['check_last']);
      if (open) { this.add({ do: 'review:answer', run: c.run, result: 'ok' }); this.add({ do: 'review:close', run: c.run }); }
      return;
    }
    if (open) {
      this.enter('review');
      this.add({ do: 'review:answer', run: c.run, result: r });
      return this.add({ do: 'helper', cmd: 'front', run: c.run, force: false }); // `return` put the other app in front
    }
    if (r === 'moved' || r === 'gone') return this.movedNotice();
    if (r === 'password') return this.showNotice(WORDS.notice.password, ['insert_here', 'copy'], c.text); // nothing was typed, so he can choose another place
    if (r === 'elevated') return this.showNotice(WORDS.notice.elevated, ['copy'], c.text);
    if (r === 'partial') return this.showNotice(WORDS.notice.partial, ['copy']); // no detail: some of it may have been typed
    this.failedNotice();
  }
  movedNotice(): void { this.showNotice(WORDS.notice.moved, ['insert_here', 'copy'], this.c.text); }
  failedNotice(): void {
    if (this.c.spent) return this.showNotice(WORDS.notice.partial, ['copy']);
    this.showNotice(WORDS.notice.notTyped, this.c.helper === 'stopped' ? ['copy'] : ['insert_here', 'copy'], this.c.text);
  }
  insertHere(welcomeFront: boolean): void {
    const { c } = this;
    if (c.state !== 'notice' || !c.text || !c.translation || c.spent) return;
    c.away = false; c.fromReview = false; c.back = null;
    if (welcomeFront) { Object.assign(c, { practice: true, target: PRACTICE, helperId: null, targetLost: false }); return this.here(); }
    Object.assign(c, { practice: false, target: null, helperId: null, targetLost: false });
    if (c.helper !== 'up') return this.failedNotice();
    this.enter('typing');
    c.wait = 'target'; c.retargets++;
    this.add({ do: 'helper', cmd: 'retarget', run: c.run, id: c.lastId });
    this.start('target', MS.target);
  }
  targeted(e: Ev<'helper:target'>): void {
    const { c } = this;
    c.retargets = Math.max(0, c.retargets - 1);
    // Only the newest answer counts: the gate must judge the window the helper will type into.
    if (c.state !== 'typing' || c.wait !== 'target' || c.retargets > 0 || e.id !== c.lastId) return;
    this.stop('target'); c.wait = null;
    if (Number(e.hwnd) === 0) return this.failedNotice();
    c.target = { id: e.id, hwnd: e.hwnd, app: e.app, elevated: e.elevated }; c.helperId = e.id;
    this.here();
  }
  /** Insert here, once the new target is known. */
  here(): void {
    const { c } = this;
    if (c.approved !== null && c.approved === c.text) return this.send('approved', true);
    c.decision = this.judge(c.target as Target);
    if (c.decision.action === 'review') return this.openReview();
    if (c.decision.action === 'type') return this.send('gate', true);
    this.showNotice(WORDS.notice.notTyped, ['copy'], c.text); // the gate says `nothing`: never type it
  }

  // ----- review -----
  typeIt(raw: string): void {
    const { c } = this, answer = (result: InsertResult): void => this.add({ do: 'review:answer', run: c.run, result });
    if (c.state === 'typing' && c.fromReview) return; // pressed twice: the first answer settles both
    if (c.state !== 'review' || c.sentReview) return answer('stale');
    if (c.spent) return answer('partial'); // part of it may be there already: never a second time
    const text = this.deps.cleanText(raw);
    if (!text) return answer('error');
    if (!this.canSend()) return answer('moved');
    c.text = text; c.approved = text; c.fromReview = true; c.reviewGone = false;
    this.send('typeIt', true);
  }
  discardReview(): void {
    const { c } = this, run = c.run;
    if (c.state === 'typing' && c.fromReview) { c.reviewGone = true; return; } // the window was closed meanwhile: a notice tells the result
    if (c.state !== 'review') return;
    if (c.sentReview) return this.closeSent();
    this.drop();
    this.showNotice(WORDS.notice.discarded, []);
    this.add({ do: 'review:close', run });
  }
  /** Ends a Check last review and goes back to where he was. */
  closeSent(): void {
    const { c } = this, run = c.run, back = c.back;
    c.sentReview = false; c.back = null;
    if (back) this.enter('notice', back); else this.idle(); // nothing waits then, so nothing is wiped
    this.add({ do: 'review:close', run });
  }
  /** The page broke. He did not discard anything, so the message stays. Insert here is safe: it asks the gate again, and a review opens in a new window. */
  reviewFailed(): void {
    const { c } = this, run = c.run;
    if (c.state === 'typing' && c.fromReview) { c.reviewGone = true; return; } // a notice tells the result
    if (c.state !== 'review') return;
    if (c.sentReview) return this.closeSent();
    this.failedNotice(); this.add({ do: 'review:close', run });
  }
  checkLast(): void {
    const { c } = this, l = c.last;
    if (!l) return;
    const waiting = this.waits() ? c.back ?? (c.notice?.actions.includes('discard') ? c.notice : null) : null; // shown again after Close
    c.run++; c.sentReview = true; c.back = waiting; c.fromReview = false; c.label = null;
    this.enter('review');
    this.add({ do: 'review:open', run: c.run, data: {
      id: c.run, clip: l.clip, translation: { ...l.translation, text: l.text }, decision: l.decision, target: l.target, frames: l.frames, read: [], readAll: false, mirror: l.clip?.source.kind !== 'sample', sent: true,
    } });
    this.add({ do: 'helper', cmd: 'front', run: c.run, force: false });
  }

  // ----- notices -----
  action(e: Ev<'action'>): void {
    const { c } = this;
    if (!c.notice?.actions.includes(e.action)) return; // not offered now
    switch (e.action) {
      case 'cancel': return this.cancel();
      case 'copy': return this.copy();
      case 'check_last': return this.checkLast();
      case 'insert_here': return this.insertHere(e.welcomeFront);
      case 'discard': return this.idle();
      case 'open_camera_settings': return this.add({ do: 'open_camera_settings' });
      case 'restart_keys': return this.restart();
      case 'try_again': return this.tryAgain();
      case 'recorded_sample': return this.playRecorded();
    }
  }
  copy(): void {
    const { c } = this, text = c.text ?? c.last?.text;
    if (!text) return;
    // A clip that still waits for Try again must not be lost by copying an older message.
    const back = c.text === null && c.clip ? c.back ?? c.notice : null;
    this.add({ do: 'clipboard', text });
    this.showNotice(WORDS.notice.copied, [], null, MS.copied);
    c.back = back;
  }
  tryAgain(): void {
    const { c } = this;
    if (!c.clip || !c.key) return;
    if (this.forbidden()) return this.needConsent();
    c.run++; c.away = false; // a new run, so a late answer to the first try is stale
    this.translating(); this.sendClip();
  }
  playRecorded(): void {
    const { c } = this, mine = c.source.kind === 'sample' ? c.source.sample : null;
    const sample = mine && c.recorded.includes(mine) ? mine : c.recorded[0];
    if (!sample) return;
    const { practice, target, helperId, targetLost } = c;
    this.newRun({ source: { kind: 'sample', sample }, practice, target, helperId });
    c.targetLost = targetLost; c.label = WORDS.labels.recordedReply;
    this.translating();
    this.add({ do: 'reply:load', run: c.run, sample });
  }

  // ----- settings, helper, end -----
  settings(patch: Partial<Settings>): void {
    const { c } = this, old = c.settings;
    c.settings = { ...old, ...patch };
    this.add({ do: 'settings:save', settings: c.settings });
    if (c.settings.trigger !== old.trigger) {
      this.add({ do: 'helper', cmd: 'mode', trigger: c.settings.trigger });
      this.newWords();
    }
    if (!this.hasConsent()) this.withdrawn();
  }
  /** No camera clip waits after this, in any state. English that is ready stays: it needs no video any more. The last sent message keeps its 10 minutes on this PC. */
  withdrawn(): void {
    const { c } = this;
    if (!this.isCamera()) return;
    if (c.state === 'preparing' || c.state === 'recording' || c.state === 'translating') return this.cancel(); // also stops an upload that is under way
    if (!c.clip) return;
    if (c.text !== null) { c.clip = null; c.read = []; c.readAll = false; c.key = null; return; }
    if (c.state === 'notice') this.idle(); else this.drop(); // drop: it waits behind Check last, and so does its notice
  }
  ready(): void {
    const { c } = this;
    c.helper = 'up'; c.noHook = false; c.noAccess = false; c.tellStopped = false; c.lastId = 0; c.retargets = 0; c.listenAt = null;
    this.add({ do: 'helper', cmd: 'mode', trigger: c.settings.trigger });
    const capturing = c.state === 'preparing' || c.state === 'recording';
    if (c.rejoin && !c.practice && c.target && (capturing || c.state === 'translating')) this.ask('rejoin');
    else if (capturing) this.listen(); // practice box, or a run without a target
    else if (c.begin?.why === 'new') this.helper('begin'); // the old helper took the hotkey's begin with it. Its 2 s go on
    c.rejoin = false;
    this.newWords();
    if (c.state === 'translating' || c.state === 'typing' || c.state === 'review') this.helper('hold');
  }
  /** The helper runs and can type, but Windows gave it no shortcut. It repeats this every 30 s: tell it once. */
  hookFailed(noAccess: boolean): void {
    const { c } = this;
    if (c.helper !== 'up') this.ready();
    if (c.noHook) return;
    c.noHook = true; c.noAccess = noAccess;
    c.tellStopped = true; this.newWords();
    if (c.state === 'idle') this.idle();
  }
  exited(gaveUp: boolean): void {
    const { c } = this;
    c.helper = gaveUp ? 'stopped' : 'down'; c.noAccess = false; c.lastId = 0; c.retargets = 0; c.listenAt = null;
    c.tellStopped = gaveUp; this.newWords();
    const waits = c.begin?.why === 'new' && (c.state === 'idle' || c.state === 'notice');
    c.begin = waits && c.begin ? { ...c.begin, skip: 0 } : null; // a hotkey still starts, with no target if no new helper answers in its 2 s
    switch (c.state) {
      case 'idle': if (gaveUp) this.idle(); return;
      case 'preparing': case 'recording': case 'translating':
        if (c.practice) return;
        c.helperId = null; // nothing can be typed until the new helper names the same window
        if (!gaveUp) c.rejoin = true; else if (c.target) c.targetLost = true;
        return;
      case 'typing':
        if (c.practice) return;
        c.helperId = null; c.targetLost = true;
        return c.wait === 'target' ? this.failedNotice() : this.typed('partial'); // still waiting for the target: nothing was sent
      case 'review': case 'notice': if (!c.practice) { c.helperId = null; c.targetLost = true; } return; // the old id means nothing to a new helper
    }
  }
  restart(): void {
    const { c } = this;
    c.helper = 'down'; c.noHook = false; c.noAccess = false; c.tellStopped = false; c.lastId = 0; c.retargets = 0; c.begin = null; c.listenAt = null;
    this.add({ do: 'helper', cmd: 'restart' });
    if (!c.practice) { c.helperId = null; c.targetLost = true; }
    if (!this.waits()) this.idle(); // a message that waits stays on screen
  }
  quit(): void {
    const { c } = this;
    this.add({ do: 'abort', run: c.run }); this.add({ do: 'capture:cancel', run: c.run });
    if (c.state === 'review' || c.fromReview) this.add({ do: 'review:close', run: c.run });
    this.drop(); this.add({ do: 'wipe', run: c.run, what: 'all' }); this.add({ do: 'helper', cmd: 'end' });
    Object.assign(c, { last: null, state: 'idle', notice: null, timers: {}, ended: true });
  }
  timer(name: TimerName): void {
    const { c } = this;
    this.stop(name);
    switch (name) {
      case 'begin': {
        const b = c.begin;
        if (!b) return;
        if (b.why === 'new') {
          c.begin = null;
          if (c.state !== 'idle' && c.state !== 'notice') return;
          if (!this.hasConsent()) return this.needConsent();
          this.newRun({ source: { kind: 'camera' }, practice: false });
          if (c.helper === 'up') this.listen(); // a helper that began after all ignores it; one that restarted meanwhile needs it
          this.prepare();
          c.begin = { ...b, why: 'run', run: c.run, late: true }; return;
        }
        c.begin = { ...b, late: true };
        if (b.why === 'rejoin' && b.run === c.run && c.target) c.targetLost = true;
        if (b.run === c.run && c.helper === 'up' && (c.state === 'preparing' || c.state === 'recording')) this.listen(); // its answer tells a lost begin from a slow one
        return;
      }
      case 'live':
        if (c.state !== 'preparing') return;
        return this.hungPill(c.source.kind === 'sample' ? 'bad_clip' : 'camera_dark');
      case 'record': return c.state === 'recording' ? this.hungPill('bad_clip') : undefined; // the page should have stopped by itself 5 s ago
      case 'clip': return c.state === 'translating' && !c.clip ? this.hungPill('bad_clip') : undefined;
      case 'slow':
        if (c.state !== 'translating') return;
        c.slow = true; c.notice = { text: WORDS.pill.slow, actions: ['cancel'] }; return this.paint();
      case 'busy':
        if (c.state !== 'translating' || c.slow) return;
        c.notice = { text: WORDS.pill.translating, actions: ['cancel'] }; return this.paint();
      case 'giveUp':
        if (c.state !== 'translating') return;
        this.add({ do: 'abort', run: c.run });
        if (c.clip || c.source.kind === 'sample' && c.label === WORDS.labels.recordedReply) return this.serviceNotice('server');
        return this.hungPill('bad_clip'); // the clip never came
      case 'insert':
        if (c.state !== 'typing' || c.wait !== 'insert') return;
        if (!c.practice) { this.add({ do: 'helper', cmd: 'restart' }); Object.assign(c, { helper: 'down', helperId: null, targetLost: true, lastId: 0, retargets: 0, begin: null, listenAt: null }); }
        return this.typed('partial');
      case 'target': return c.state === 'typing' && c.wait === 'target' ? this.failedNotice() : undefined;
      case 'notice':
        if (c.state !== 'notice') return;
        if (c.back) { const back = c.back; c.back = null; return this.enter('notice', back); }
        return this.idle();
      case 'keep':
        if (c.state === 'review' && c.sentReview) this.closeSent();
        c.last = null; return this.add({ do: 'wipe', run: c.run, what: 'last' });
    }
  }
}
