// Feeds the state machine. No Electron. One event at a time: all its effects run before the next event is read.
import { step, type Ctx, type Deps, type Effect, type MachineEvent } from './machine.ts';

/** An event as the shell sends it. The dispatcher adds the time. */
export type Sent = MachineEvent extends infer E ? E extends unknown ? Omit<E, 'now'> : never : never;
export interface Dispatcher { dispatch(e: Sent): void; ctx(): Ctx }

export function createDispatcher(o: {
  ctx: Ctx; deps: Deps; run(effect: Effect): void;
  /** After the queue is empty. */
  done(ctx: Ctx): void;
  /** kind: the effect's or event's own name. Never its content. */
  failed(kind: string, error: unknown): void;
  now?: () => number;
}): Dispatcher {
  const now = o.now ?? Date.now, queue: Sent[] = [];
  let ctx = o.ctx, busy = false;
  return {
    ctx: () => ctx,
    dispatch(e) {
      queue.push(e);
      if (busy) return; // an effect caused this event: its turn comes when the effects before it have run
      busy = true;
      try {
        for (let next = queue.shift(); next; next = queue.shift()) {
          let effects: Effect[] = [];
          try { const r = step(ctx, { ...next, now: now() } as MachineEvent, o.deps); ctx = r.ctx; effects = r.effects; } catch (error) { o.failed(next.type, error); }
          for (const effect of effects) try { o.run(effect); } catch (error) { o.failed(effect.do, error); }
        }
      } finally { busy = false; }
      try { o.done(ctx); } catch (error) { o.failed('done', error); }
    },
  };
}
