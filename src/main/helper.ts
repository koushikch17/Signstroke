// Client for keys.exe, or native/keys.swift on a Mac. The protocol is the top comment of native/keys.cs. No Electron here. Never logs anything: it handles the user's text.
import { join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import type { InsertResult, Target, Trigger } from '../../contracts/types.ts';

/** The parts of a Node child process that are used. `spawn` from node:child_process fits. */
export interface HelperChild {
  readonly pid?: number | undefined;
  readonly stdin: { readonly writable: boolean; write(s: string): unknown; end(): unknown; on(e: 'error', f: () => void): unknown };
  readonly stdout: { on(e: 'data', f: (d: Buffer) => void): unknown };
  on(e: 'error' | 'close', f: () => void): unknown;
  kill(): unknown;
}
export interface HelperOptions {
  spawn: (exe: string, args: string[], options: { windowsHide: boolean }) => HelperChild;
  exe: string; trigger: Trigger;
  /** This app's process id: the helper never takes our own windows as the target. */
  pid: number;
  /** Accept injected keys. Tests only, never when packaged. */
  keysTest: boolean;
}
/** exit: the helper is gone and its ids are void. Not gaveUp: a new one starts in 300 ms and says ready. gaveUp: nothing starts until restart(). */
export type HelperEvent =
  | { type: 'ready' | 'stop' | 'cancel' | 'busy' }
  | ({ type: 'start' | 'target' } & Target)
  | { type: 'listening'; id: number }
  | { type: 'error'; why: string }
  | { type: 'exit'; gaveUp: boolean };
export interface Helper {
  start(): void;
  /** Starts again and forgets earlier exits. A running helper is ended first, with an exit event. */
  restart(): void;
  mode(trigger: Trigger): void; begin(): void; idle(): void; hold(): void; retarget(id: number): void;
  /** Records with no target and raises nothing: for our own practice box. Answered by listening, or by nothing if it already records. insert for its id says gone. */
  listen(): void;
  /** Never rejects and is never sent twice. error: not sent. partial: sent, but nobody knows how much arrived. */
  insert(id: number, text: string): Promise<InsertResult>;
  /** As insert, but first brings the target forward. Our review must still be in front. */
  return_(id: number, text: string): Promise<InsertResult>;
  /** null: no helper, or no answer in 2 s. */
  front(hwnd: string, force?: boolean): Promise<'ok' | 'shown' | null>;
  /** Final: nothing starts after it. */
  quit(): Promise<void>;
  /** Returns the function that removes the listener. */
  on(listener: (e: HelperEvent) => void): () => void;
}

const RESTART_MS = 300, WINDOW_MS = 60_000, INSERT_MS = 5000, PER_CHAR_MS = 40, FRONT_MS = 2000, QUIT_MS = 500;
const RESULTS: readonly string[] = ['ok', 'moved', 'gone', 'stale', 'password', 'elevated', 'modifier', 'blocked', 'error'] satisfies InsertResult[];

export function helperPath(isPackaged: boolean, resourcesPath: string, appRoot: string, platform: string = process.platform): string {
  const name = platform === 'darwin' ? 'keys' : 'keys.exe';
  return isPackaged ? join(resourcesPath, name) : join(appRoot, 'native', 'bin', name);
}

type Timer = ReturnType<typeof setTimeout> | undefined;
interface Insert { id: number; timer: Timer; done(r: InsertResult): void }
interface Front { timer: Timer; done(r: 'ok' | 'shown' | null): void }
/** One helper process. News from any run but the current one is ignored. */
interface Run { child: HelperChild | null; inserts: Insert[]; fronts: Front[] }

export function createHelper(options: HelperOptions): Helper {
  const listeners = new Set<(e: HelperEvent) => void>();
  let trigger = options.trigger, run: Run | null = null, again: Timer, recent: Timer, quitting: Promise<void> | null = null;

  const emit = (e: HelperEvent): void => { for (const f of [...listeners]) f(e); };

  function launch(): void {
    if (run || quitting) return;
    const me: Run = { child: null, inserts: [], fronts: [] }; run = me;
    try {
      const child = options.spawn(options.exe, [trigger, String(options.pid), ...(options.keysTest ? ['test'] : [])], { windowsHide: true });
      const utf8 = new StringDecoder('utf8'); let rest = '';
      me.child = child;
      child.stdin.on('error', () => {}); // EPIPE: close follows
      child.stdout.on('data', d => {
        rest += utf8.write(d); const lines = rest.split('\n'); rest = lines.pop() ?? '';
        for (const l of lines) if (run === me) read(me, l.trim());
      });
      child.on('error', () => { lost(me); });
      child.on('close', () => { lost(me); }); // close, not exit: by then the last lines were read
    } catch { queueMicrotask(() => { lost(me); }); }
  }

  function read(me: Run, line: string): void {
    const [word, a, b, c, d, extra] = line.split(' ');
    if (a === undefined) { if (word === 'ready' || word === 'stop' || word === 'cancel' || word === 'busy') emit({ type: word }); return; }
    if (word === 'listening') { if (/^\d+$/.test(a) && b === undefined) emit({ type: word, id: Number(a) }); return; }
    if (word === 'error') { emit({ type: 'error', why: line.slice(6) }); return; }
    if (word === 'front' && (a === 'ok' || a === 'shown')) { const f = me.fronts.shift(); if (f) { clearTimeout(f.timer); f.done(a); } return; }
    if (word === 'inserted' && b !== undefined) {
      if (me.inserts[0]?.id !== Number(a)) return;
      const i = me.inserts.shift()!; clearTimeout(i.timer);
      i.done(RESULTS.includes(b) ? b as InsertResult : 'partial'); // partial:<n>, or an answer we do not know: never claim that nothing was typed
      return;
    }
    if ((word === 'start' || word === 'target') && /^\d+$/.test(a) && b && /^-?\d+$/.test(b) && c && (d === 'normal' || d === 'elevated') && extra === undefined) {
      emit({ type: word, id: Number(a), hwnd: b, app: c.replaceAll('_', ' '), elevated: d === 'elevated' }); // the helper writes a space in the name as _
    }
  }

  /** Answers everyone who waits on this run. */
  function settle(me: Run): void {
    for (const i of me.inserts.splice(0)) { clearTimeout(i.timer); i.done('partial'); }
    for (const f of me.fronts.splice(0)) { clearTimeout(f.timer); f.done(null); }
  }

  function lost(me: Run): void {
    if (run !== me) return;
    run = null; settle(me);
    const gaveUp = recent !== undefined;
    clearTimeout(recent); recent = undefined;
    if (!gaveUp) {
      recent = setTimeout(() => { recent = undefined; }, WINDOW_MS);
      again = setTimeout(() => { again = undefined; launch(); }, RESTART_MS);
    }
    emit({ type: 'exit', gaveUp });
  }

  /** False: nothing was sent. */
  function send(line: string): boolean {
    const child = run?.child; if (!child || child.pid === undefined || !child.stdin.writable) return false;
    child.stdin.write(`${line}\n`); return true;
  }

  function put(word: 'insert' | 'return', id: number, text: string): Promise<InsertResult> {
    return new Promise(done => {
      const me = run; if (!me || !send(`${word} ${id} ${Buffer.from(text, 'utf8').toString('base64')}`)) { done('error'); return; }
      const timer = setTimeout(() => { if (run === me) { me.child?.kill(); lost(me); } }, INSERT_MS + PER_CHAR_MS * text.length); // a hung helper counts as an exit
      me.inserts.push({ id, timer, done });
    });
  }

  return {
    start: () => { if (again === undefined) launch(); },
    restart() {
      if (quitting) return;
      clearTimeout(again); clearTimeout(recent); again = recent = undefined;
      const me = run; if (!me) { launch(); return; }
      me.child?.kill(); lost(me); clearTimeout(recent); recent = undefined; // our own doing: does not count
    },
    mode(t) { trigger = t; send(`mode ${t}`); },
    begin() { send('begin'); }, listen() { send('listen'); }, idle() { send('idle'); }, hold() { send('hold'); }, retarget(id) { send(`retarget ${id}`); },
    insert: (id, text) => put('insert', id, text),
    return_: (id, text) => put('return', id, text),
    front: (hwnd, force = false) => new Promise(done => {
      const me = run; if (!me || !/^-?\d+$/.test(hwnd) || !send(`front ${hwnd}${force ? ' force' : ''}`)) { done(null); return; }
      me.fronts.push({ timer: setTimeout(() => { done(null); }, FRONT_MS), done }); // stays in the queue, so a late answer is not taken for the next one
    }),
    quit: () => quitting ??= new Promise(done => {
      clearTimeout(again); clearTimeout(recent); again = recent = undefined;
      const me = run; run = null; if (!me) { done(); return; }
      settle(me); const child = me.child; if (!child || child.pid === undefined) { done(); return; }
      const timer = setTimeout(() => { child.kill(); done(); }, QUIT_MS);
      child.on('close', () => { clearTimeout(timer); done(); }); child.stdin.end();
    }),
    on(f) { listeners.add(f); return () => { listeners.delete(f); }; },
  };
}
