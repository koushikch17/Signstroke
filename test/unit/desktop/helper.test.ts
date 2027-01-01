import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mock, test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHelper, helperPath, type HelperEvent, type HelperOptions } from '../../../src/main/helper.ts';

const b64 = (s: string) => Buffer.from(s).toString('base64');

class FakeChild extends EventEmitter {
  pid: number | undefined = 7; killed = 0; ended = 0; sent: string[] = [];
  stdout = new EventEmitter();
  stdin = Object.assign(new EventEmitter(), {
    writable: true,
    write: (s: string) => { this.sent.push(s.trimEnd()); return true; },
    end: () => { this.ended++; },
  });
  kill() { this.killed++; return true; }
  say(s: string) { this.stdout.emit('data', Buffer.from(s)); }
}

/** A started helper on doubles, with fake time. */
function rig(t: TestContext, more: Partial<HelperOptions> = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const kids: FakeChild[] = [], calls: { exe: string; args: string[]; windowsHide: boolean }[] = [], events: HelperEvent[] = [];
  const helper = createHelper({
    exe: 'keys.exe', trigger: 'win', pid: 99, keysTest: false, ...more,
    spawn: (exe, args, o) => { calls.push({ exe, args, windowsHide: o.windowsHide }); const c = new FakeChild(); kids.push(c); return c; },
  });
  helper.on(e => { events.push(e); });
  helper.start();
  return { helper, kids, calls, events, last: () => kids.at(-1)!, types: () => events.map(e => e.type), tick: (ms: number) => t.mock.timers.tick(ms) };
}
/** Has the promise settled yet? */
async function peek<T>(p: Promise<T>): Promise<T | 'waiting'> {
  await Promise.resolve(); return Promise.race([p, Promise.resolve('waiting' as const)]);
}

test('path: next to the code, or in resources when packaged', () => {
  assert.equal(helperPath(false, 'R', 'A', 'win32'), join('A', 'native', 'bin', 'keys.exe'));
  assert.equal(helperPath(true, 'R', 'A', 'win32'), join('R', 'keys.exe'));
  assert.equal(helperPath(false, 'R', 'A', 'darwin'), join('A', 'native', 'bin', 'keys'));
  assert.equal(helperPath(true, 'R', 'A', 'darwin'), join('R', 'keys'));
});

test('the words name the keys of the system: Windows, or fn on a Mac', async () => {
  const load = async (mac: string): Promise<typeof import('../../../contracts/words.ts')> => {
    process.env.SIGNSTROKE_MAC = mac;
    try { return await import(new URL(`../../../contracts/words.ts?mac=${mac}`, import.meta.url).href) as typeof import('../../../contracts/words.ts'); } finally { delete process.env.SIGNSTROKE_MAC; }
  };
  const all = (v: unknown): string => typeof v === 'string' ? v : typeof v === 'function' ? String((v as (x: string) => string)('win')) : Object.values(v as object).map(all).join('\n');
  const windows = await load('no'), mac = await load('yes');
  assert.equal(windows.WORDS.pill.recording('win'), "Sign now. Press Windows once when you're done."); assert.equal(mac.WORDS.pill.recording('win'), "Sign now. Press fn once when you're done.");
  assert.equal(mac.WORDS.tray.shortcutWin, 'Double-press fn'); assert.equal(mac.WORDS.pill.recordingNoKey, "Sign now. Press Control+Option+S when you're done.");
  const { labels: _l, notice: { elevated: _e, ...notice }, ...rest } = mac.WORDS; // the preview's line, and a notice that a Mac never shows
  assert.doesNotMatch(all({ ...rest, notice }), /Windows|\bPC\b|Ctrl|near the clock|\btray\b/i); assert.equal(mac.WORDS.welcome.macSteps.length, 3); assert.match(mac.WORDS.welcome.judgeOk, /each time/);
  assert.equal(windows.WORDS.welcome.macSteps.length, 0); assert.equal(windows.WORDS.welcome.judgeOk, 'Judge code accepted.'); assert.equal(windows.WORDS.notice.shortcutStopped, 'The shortcut stopped. Use the tray menu.'); assert.match(windows.WORDS.welcome.ready('win'), /near the clock\.$/); assert.match(all(windows.WORDS), /Windows/);
});

test('a page has no process: the build itself puts the words of a Mac in', async () => {
  const { build } = await import('esbuild'), { runInNewContext } = await import('node:vm');
  const says = async (mac: boolean): Promise<string> => {
    const r = await build({ entryPoints: ['contracts/words.ts'], bundle: true, write: false, platform: 'browser', format: 'iife', globalName: 'it', define: { BUILT_FOR_MAC: String(mac) } });
    return runInNewContext(`${r.outputFiles[0]?.text}; it.WORDS.welcome.ready('win')`, {}) as string;
  };
  assert.match(await says(true), /double-press fn\..*in the menu bar/); assert.match(await says(false), /double-press Windows\..*near the clock/);
  assert.match(readFileSync('tools/build.mjs', 'utf8'), /BUILT_FOR_MAC: String\(process\.platform === 'darwin'/);
});

test('spawn arguments: trigger, pid, and test only when asked', t => {
  const a = rig(t); assert.deepEqual(a.calls, [{ exe: 'keys.exe', args: ['win', '99'], windowsHide: true }]);
  a.helper.start(); assert.equal(a.calls.length, 1, 'a second start does nothing');
  t.mock.timers.reset();
  assert.deepEqual(rig(t, { trigger: 'space', keysTest: true }).calls[0]!.args, ['space', '99', 'test']);
});

test('lines: split chunks, split UTF-8, several in one chunk, unknown ones ignored', t => {
  const r = rig(t), c = r.last();
  c.say('rea'); assert.deepEqual(r.events, []);
  c.say('dy\r\nstart 1 65'); c.say('552 Google_Chrome normal\r\nstop\r\nbusy\r\ncancel\n');
  const line = Buffer.from('target 1 -12 Café elevated\r\n'), cut = line.indexOf(0xc3) + 1;
  c.stdout.emit('data', line.subarray(0, cut)); c.stdout.emit('data', line.subarray(cut));
  c.say('hello there\r\n\r\nstart x y\r\nstart 2 5 app maybe\r\nready now\r\nerror hook\r\n');
  assert.deepEqual(r.events, [
    { type: 'ready' }, { type: 'start', id: 1, hwnd: '65552', app: 'Google Chrome', elevated: false },
    { type: 'stop' }, { type: 'busy' }, { type: 'cancel' }, { type: 'target', id: 1, hwnd: '-12', app: 'Café', elevated: true },
    { type: 'error', why: 'hook' },
  ]);
});

test('commands are written as the protocol says', t => {
  const r = rig(t), h = r.helper;
  h.mode('space'); h.begin(); h.listen(); h.idle(); h.hold(); h.retarget(3);
  void h.insert(3, 'Café 👋'); void h.return_(3, 'a\nb'); void h.front('55'); void h.front('55', true);
  assert.deepEqual(r.last().sent, ['mode space', 'begin', 'listen', 'idle', 'hold', 'retarget 3', `insert 3 ${b64('Café 👋')}`, `return 3 ${b64('a\nb')}`, 'front 55', 'front 55 force']);
});

test('listen: an event with the id, then stop or cancel as usual; the insert for it says gone', async t => {
  const r = rig(t), c = r.last(); r.helper.listen(); assert.deepEqual(c.sent, ['listen']);
  c.say('listening\r\nlistening x\r\nlistening 2 3\r\nlistening -1\r\n'); assert.deepEqual(r.events, [], 'malformed lines are ignored');
  c.say('listen'); c.say('ing 3\r\nstop\r\ncancel\r\n');
  assert.deepEqual(r.events, [{ type: 'listening', id: 3 }, { type: 'stop' }, { type: 'cancel' }]);
  const p = r.helper.insert(3, 'x'); c.say('inserted 3 gone\r\n'); assert.equal(await p, 'gone');
  c.emit('close'); r.helper.listen(); assert.deepEqual(c.sent.filter(s => s === 'listen').length, 1, 'dropped without a helper');
});

test('every insert answer', async t => {
  const r = rig(t);
  for (const a of ['ok', 'moved', 'gone', 'stale', 'password', 'elevated', 'modifier', 'blocked', 'error'] as const) {
    const p = r.helper.insert(4, 'x'); r.last().say(`inserted 4 ${a}\r\n`); assert.equal(await p, a);
  }
  for (const a of ['partial:0', 'partial:16', 'something-new']) {
    const p = r.helper.return_(4, 'x'); r.last().say(`inserted 4 ${a}\r\n`); assert.equal(await p, 'partial', a);
  }
  const p = r.helper.insert(5, 'x'); r.last().say('inserted 4 ok\r\n');
  assert.equal(await peek(p), 'waiting', 'an answer for another id does not count');
  r.last().say('inserted 5 ok\r\n'); assert.equal(await p, 'ok');
});

test('front: ok, shown, and null after 2 s; a late answer is not given to the next call', async t => {
  const r = rig(t), c = r.last();
  const a = r.helper.front('1'); c.say('front ok\n'); assert.equal(await a, 'ok');
  const b = r.helper.front('1'); r.tick(2000); assert.equal(await b, null);
  const d = r.helper.front('1', true); c.say('front ok\n'); assert.equal(await peek(d), 'waiting');
  c.say('front shown\n'); assert.equal(await d, 'shown');
  assert.equal(await r.helper.front('1\nbegin'), null); assert.ok(!c.sent.some(s => s.includes('\n')));
});

test('no answer: 5 s plus 40 ms a character, then partial and a restart', async t => {
  const r = rig(t), first = r.last(), p = r.helper.insert(1, 'x'.repeat(100));
  r.tick(8999); assert.equal(await peek(p), 'waiting'); assert.equal(first.killed, 0);
  r.tick(1); assert.equal(await p, 'partial'); assert.equal(first.killed, 1);
  assert.deepEqual(r.types(), ['exit']);
  first.say('inserted 1 ok\r\nstop\r\n'); first.emit('close'); // late news from the dead one
  assert.deepEqual(r.types(), ['exit']);
  r.tick(300); assert.equal(r.kids.length, 2); r.last().say('ready\r\n');
  assert.deepEqual(r.types(), ['exit', 'ready']); assert.deepEqual(r.last().sent, []);
});

test('an answer in time stops the clock', async t => {
  const r = rig(t), p = r.helper.insert(1, 'x'); r.last().say('inserted 1 ok\n'); assert.equal(await p, 'ok');
  r.tick(60_000); assert.equal(r.kids.length, 1); assert.deepEqual(r.events, []);
});

test('exit: restart after 300 ms with the newest trigger; a half line is forgotten', t => {
  const r = rig(t); r.helper.mode('space'); r.last().say('sto'); r.last().emit('close');
  assert.deepEqual(r.events, [{ type: 'exit', gaveUp: false }]);
  r.tick(299); assert.equal(r.kids.length, 1); r.tick(1); assert.equal(r.kids.length, 2);
  assert.equal(r.calls[1]!.args[0], 'space');
  r.last().say('ready\n'); assert.deepEqual(r.types(), ['exit', 'ready']);
});

test('second exit within 60 s gives up; restart() starts again with a clean count', t => {
  const r = rig(t); r.last().emit('close'); r.tick(300); r.tick(59_000); r.last().emit('close');
  assert.deepEqual(r.events, [{ type: 'exit', gaveUp: false }, { type: 'exit', gaveUp: true }]);
  r.tick(120_000); assert.equal(r.kids.length, 2);
  r.helper.restart(); assert.equal(r.kids.length, 3);
  r.last().emit('close'); assert.deepEqual(r.events.at(-1), { type: 'exit', gaveUp: false }); r.tick(300); assert.equal(r.kids.length, 4);
});

test('exits more than 60 s apart never give up', t => {
  const r = rig(t); for (let i = 0; i < 4; i++) { r.last().emit('close'); r.tick(60_001); }
  assert.ok(r.events.every(e => e.type === 'exit' && !e.gaveUp)); assert.equal(r.kids.length, 5);
});

test('restart() while running ends the old helper and says exit, because ids begin again', async t => {
  const r = rig(t), old = r.last(), p = r.helper.insert(1, 'x'); r.helper.restart();
  assert.equal(old.killed, 1); assert.equal(await p, 'partial'); assert.deepEqual(r.events, [{ type: 'exit', gaveUp: false }]);
  r.tick(300); assert.equal(r.kids.length, 2); assert.deepEqual(r.last().sent, []);
});

test('exit while an insert waits: partial, never sent again', async t => {
  const r = rig(t), a = r.helper.insert(1, 'secret'), f = r.helper.front('9'); r.last().emit('close');
  assert.equal(await a, 'partial'); assert.equal(await f, null);
  r.tick(300); r.last().say('ready\n'); r.tick(20_000);
  assert.deepEqual(r.last().sent, []); assert.equal(r.kids.length, 2);
});

test('without a helper: commands are dropped, insert says error, front says null', async t => {
  const r = rig(t), c = r.last(); c.emit('close');
  r.helper.begin(); r.helper.idle(); assert.equal(await r.helper.insert(1, 'x'), 'error'); assert.equal(await r.helper.front('1'), null);
  assert.deepEqual(c.sent, []); r.tick(300);
  r.last().stdin.writable = false; assert.equal(await r.helper.insert(1, 'x'), 'error', 'the pipe is closed, so it was not sent');
});

test('EPIPE on stdin does not throw; error and close from one child count once', t => {
  const r = rig(t); r.last().stdin.emit('error', new Error('EPIPE')); r.last().emit('error', new Error('x')); r.last().emit('close');
  assert.deepEqual(r.events, [{ type: 'exit', gaveUp: false }]);
});

test('a spawn that throws counts as an exit', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const events: HelperEvent[] = [], h = createHelper({ exe: 'x', trigger: 'win', pid: 1, keysTest: false, spawn: () => { throw new Error('no'); } });
  h.on(e => { events.push(e); }); h.start(); await Promise.resolve(); t.mock.timers.tick(300); await Promise.resolve();
  assert.deepEqual(events, [{ type: 'exit', gaveUp: false }, { type: 'exit', gaveUp: true }]);
});

test('quit: ends stdin, kills after 500 ms, is not an unexpected exit', async t => {
  const r = rig(t), c = r.last(), p = r.helper.insert(1, 'x'), q = r.helper.quit();
  assert.equal(await p, 'partial'); assert.equal(c.ended, 1); r.tick(499); assert.equal(c.killed, 0); assert.equal(await peek(q), 'waiting');
  r.tick(1); assert.equal(c.killed, 1); await q; c.emit('close'); r.helper.start(); r.helper.restart(); r.tick(60_000);
  assert.equal(r.kids.length, 1); assert.deepEqual(r.events, []);
});

test('quit: a helper that leaves by itself is not killed; quit while waiting to restart starts nothing', async t => {
  const r = rig(t), q = r.helper.quit(); r.last().emit('close'); await q; r.tick(1000); assert.equal(r.last().killed, 0);
  t.mock.timers.reset();
  const s = rig(t); s.last().emit('close'); await s.helper.quit(); s.tick(1000); assert.equal(s.kids.length, 1);
});

test('off() stops a listener', t => {
  const r = rig(t); let n = 0; const off = r.helper.on(() => { n++; }); r.last().say('ready\n'); off(); r.last().say('stop\n'); assert.equal(n, 1);
});

test('real child: ready, start, insert, exit while inserting, restart, quit; the text is never printed', { timeout: 20_000 }, async () => {
  const out: string[] = [], text = 'Café 👋', note = (...a: unknown[]) => { out.push(a.map(String).join(' ')); };
  const spies = [
    ...(['log', 'info', 'warn', 'error', 'debug'] as const).map(k => mock.method(console, k, note)),
    ...[process.stdout, process.stderr].map(s => { const w = s.write.bind(s) as (...a: unknown[]) => boolean; return mock.method(s, 'write', ((...a: unknown[]) => { note(a[0]); return w(...a); }) as typeof s.write); }),
  ];
  const fixture = fileURLToPath(new URL('./fixtures/fake-keys.mjs', import.meta.url));
  const h = createHelper({ exe: fixture, trigger: 'win', pid: process.pid, keysTest: true, spawn: (exe, args, o) => spawn(process.execPath, [exe, ...args], o) });
  const seen: HelperEvent[] = []; let wake = () => {}; h.on(e => { seen.push(e); wake(); });
  const next = async () => { while (!seen.length) await new Promise<void>(r => { wake = r; }); return seen.shift()!; };
  try {
    h.start(); assert.deepEqual(await next(), { type: 'ready' });
    h.begin(); assert.deepEqual(await next(), { type: 'start', id: 1, hwnd: '4242', app: `win+${process.pid}+test`, elevated: false });
    assert.equal(await h.insert(1, text), 'ok'); assert.equal(await h.front('1'), 'ok');
    assert.equal(await h.insert(1, 'die'), 'partial'); assert.deepEqual(await next(), { type: 'exit', gaveUp: false }); assert.deepEqual(await next(), { type: 'ready' });
    h.begin(); assert.equal((await next() as { id: number }).id, 1);
    h.listen(); assert.deepEqual(await next(), { type: 'listening', id: 2 });
    h.retarget(2); assert.deepEqual(await next(), { type: 'target', id: 2, hwnd: '77', app: 'Café Zürich', elevated: false });
    await h.quit(); assert.deepEqual(seen, []);
  } finally { await h.quit(); for (const s of spies) s.mock.restore(); }
  for (const s of [text, b64(text), b64('die')]) assert.ok(!out.some(o => o.includes(s)));
});

test('real spawn, missing exe: exit, one retry, then gives up; insert says error', { timeout: 20_000 }, async () => {
  const h = createHelper({ spawn, exe: join('no', 'such', 'keys.exe'), trigger: 'win', pid: 1, keysTest: false }), seen: HelperEvent[] = [];
  const done = new Promise<void>(r => { h.on(e => { seen.push(e); if (e.type === 'exit' && e.gaveUp) r(); }); });
  h.start(); assert.equal(await h.insert(1, 'x'), 'error'); await done;
  assert.deepEqual(seen, [{ type: 'exit', gaveUp: false }, { type: 'exit', gaveUp: true }]); await h.quit();
});
