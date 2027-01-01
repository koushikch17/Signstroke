// Runs the machine's effects, one to one. No Electron: app.ts passes the parts. Never logs: effects hold the user's text.
import { randomUUID } from 'node:crypto';
import type { Events } from '../../contracts/ipc.ts';
import type { CaptureFacts, Clip, HandFrame, InsertResult, SampleId, Settings, Translation } from '../../contracts/types.ts';
import type { Sent } from './dispatcher.ts';
import type { Helper } from './helper.ts';
import type { Effect } from './machine.ts';
import { isAborted, ServiceFailure, type Service } from './service.ts';

export interface Reply { translation: Translation; clip: Clip; facts: CaptureFacts; frames: HandFrame[] }
export interface Ports {
  /** null: no keyboard helper, as in --smoke. */
  helper: Helper | null; service: Service | null;
  dispatch(e: Sent): void;
  uuid?: () => string;
  /** On a Mac the helper brings our app forward, but only we can choose the window. */
  mac?: boolean;
  later(f: () => void, ms: number): void;
  /** Settles when macOS's own question about the camera is answered. null: there is none. The time for the camera to start begins after it. */
  cameraQuestion?(): Promise<unknown> | null;
  pill: { state(show: boolean, data: Events['state']): void; send<K extends 'capture:start' | 'capture:stop' | 'capture:cancel'>(name: K, data: Events[K]): void; reload(): void };
  review: {
    open(run: number, data: Events['review:open']): void;
    /** True once the window of this run is on screen, false when it closed before that. */
    shown(run: number): Promise<boolean>;
    handle(): string | null; focus(): void; close(run: number): void;
  };
  welcome: { open(): void; practice(text: string): boolean };
  copy(text: string): void; cameraSettings(): void; save(settings: Settings): void;
  reply(sample: SampleId): Promise<Reply | null>;
  wipe(what: 'run' | 'last' | 'all'): void;
}
export interface Effects {
  run(e: Effect): void;
  /** A review:type call. Always settles. */
  typeCall(run: number, text: string): Promise<InsertResult>;
  /** The review window closed: nobody waits for an answer any more. */
  reviewGone(run: number): void;
  /** After the quit event: the helper has ended and the last DELETE was answered. */
  ended(): Promise<unknown>;
}

export function createEffects(p: Ports): Effects {
  const uuid = p.uuid ?? randomUUID, jobs = new Map<number, AbortController>(), waiting = new Map<number, ((r: InsertResult) => void)[]>();
  const begun = new Set<number>(), last: Promise<unknown>[] = []; // begun: runs whose text was handed over

  function settle(run: number, result: InsertResult): void { const calls = waiting.get(run) ?? []; waiting.delete(run); for (const f of calls) f(result); }
  function reviewGone(run: number): void { settle(run, begun.has(run) ? 'partial' : 'stale'); }

  function job(run: number, start: (signal: AbortSignal) => Promise<Translation>): void {
    jobs.get(run)?.abort();
    const c = new AbortController(); jobs.set(run, c);
    const over = (): void => { if (jobs.get(run) === c) jobs.delete(run); };
    start(c.signal).then(
      translation => { over(); p.dispatch({ type: 'service:result', run, translation }); },
      (e: unknown) => {
        over(); if (isAborted(e)) return; // we stopped it: say nothing
        const f = e instanceof ServiceFailure ? e : new ServiceFailure('server');
        p.dispatch({ type: 'service:error', run, code: f.code, forgetHandle: f.forgetHandle, newKey: f.newKey, uuid: uuid() });
      });
  }
  const noService = async (): Promise<Translation> => { throw new ServiceFailure('server'); };

  function type(cmd: 'insert' | 'return', run: number, id: number, text: string): void {
    begun.clear(); begun.add(run); // one at a time is enough: only the newest run can be typing
    const answer = (result: InsertResult): void => { p.dispatch({ type: 'helper:inserted', id, result }); };
    const h = p.helper; if (!h) { queueMicrotask(() => { answer('error'); }); return; }
    (cmd === 'insert' ? h.insert(id, text) : h.return_(id, text)).then(answer, () => { answer('partial'); }); // it never rejects; if it did, nobody knows
  }
  async function front(run: number, force: boolean): Promise<void> {
    if (!await p.review.shown(run)) return;
    const handle = p.review.handle(); if (handle === null) return;
    const r = await p.helper?.front(handle, force) ?? null;
    if ((force && r === null) || (p.mac && r === 'ok')) p.review.focus(); // he pressed the shortcut, but no helper can bring the window forward
  }

  function helper(e: Extract<Effect, { do: 'helper' }>): void {
    const h = p.helper;
    switch (e.cmd) {
      case 'insert': case 'return': type(e.cmd, e.run, e.id, e.text); return;
      case 'front': void front(e.run, e.force).catch(() => { /* the window closed meanwhile */ }); return;
      case 'end': if (h) last.push(h.quit()); return;
      case 'mode': h?.mode(e.trigger); return;
      case 'retarget': h?.retarget(e.id); return;
      case 'begin': h?.begin(); return;
      case 'listen': h?.listen(); return;
      case 'idle': h?.idle(); return;
      case 'hold': h?.hold(); return;
      case 'restart': h?.restart(); return;
      default: e satisfies never;
    }
  }

  function run(e: Effect): void {
    switch (e.do) {
      case 'helper': helper(e); return;
      case 'pill': p.pill.state(e.show, e.data); return;
      case 'pill:reload': p.pill.reload(); return;
      case 'capture:start': p.pill.send('capture:start', { id: e.run, source: e.source }); return;
      case 'capture:stop': p.pill.send('capture:stop', { id: e.run }); return;
      case 'capture:cancel': p.pill.send('capture:cancel', { id: e.run }); return;
      case 'upload': {
        const s = p.service;
        job(e.run, s ? signal => s.translate(e.clip, e.key, signal, handle => { p.dispatch({ type: 'service:handle', run: e.run, handle }); }) : noService); return;
      }
      case 'resume': { const s = p.service; job(e.run, s ? signal => s.resume(e.handle, signal) : noService); return; }
      case 'abort': jobs.get(e.run)?.abort(); jobs.delete(e.run); return;
      case 'job:delete': if (p.service) last.push(p.service.remove(e.handle)); return;
      case 'reply:load': {
        const none = (): void => { p.dispatch({ type: 'service:error', run: e.run, code: 'server', forgetHandle: false, newKey: false, uuid: uuid() }); };
        p.reply(e.sample).then(r => { if (r) p.dispatch({ type: 'reply:loaded', run: e.run, ...r }); else none(); }, none); return;
      }
      case 'review:open': p.review.open(e.run, e.data); return;
      case 'review:answer': settle(e.run, e.result); return;
      case 'review:close': reviewGone(e.run); p.review.close(e.run); return;
      case 'practice:insert': {
        begun.clear(); begun.add(e.run);
        p.dispatch({ type: 'practice:done', run: e.run, result: p.welcome.practice(e.text) ? 'ok' : 'gone' }); return;
      }
      case 'welcome:open': p.welcome.open(); return;
      case 'clipboard': p.copy(e.text); return;
      case 'open_camera_settings': p.cameraSettings(); return;
      case 'settings:save': p.save(e.settings); return;
      case 'wipe':
        if (e.what === 'all') { for (const c of jobs.values()) c.abort(); jobs.clear(); for (const r of [...waiting.keys()]) reviewGone(r); }
        p.wipe(e.what); return;
      case 'timer': { const { name, run: of, seq } = e, count = (): void => { p.later(() => { p.dispatch({ type: 'timer', name, run: of, seq }); }, e.ms); }, question = name === 'live' ? p.cameraQuestion?.() : null; if (question) void question.then(count, count); else count(); return; }
      default: e satisfies never;
    }
  }

  return {
    run, reviewGone, ended: () => Promise.allSettled(last),
    typeCall: (of, text) => new Promise(done => {
      waiting.set(of, [...waiting.get(of) ?? [], done]); // before the event: the answer can come at once
      p.dispatch({ type: 'review:type', run: of, text });
    }),
  };
}
