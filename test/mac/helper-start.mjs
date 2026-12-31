// Starts the compiled Mac helper and speaks its protocol. No permission is needed, and nothing is typed: no line here has a target.
// node test/mac/helper-start.mjs [path of keys]
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

if (process.platform !== 'darwin') { console.error('Needs a Mac.'); process.exit(1); }
const child = spawn(resolve(process.argv[2] ?? 'native/bin/keys'), ['win', String(process.pid)], { stdio: ['pipe', 'pipe', 'inherit'] });
const lines = [], waiting = []; let rest = '', bad = 0;
child.stdout.on('data', d => { rest += d; const all = rest.split('\n'); rest = all.pop(); for (const l of all) { console.log(`< ${l}`); const w = waiting.shift(); if (w) w(l); else lines.push(l); } });
const left = new Promise(done => child.on('close', (code, signal) => done(signal ?? code)));
const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r('nothing'), ms))]);
const next = (ms = 5000) => lines.length ? Promise.resolve(lines.shift()) : within(new Promise(r => waiting.push(r)), ms);
const check = (name, got, want) => { const ok = want.test(String(got)); if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}: ${got}`); };
const send = s => { console.log(`> ${s}`); child.stdin.write(`${s}\n`); }, text = Buffer.from('must not appear').toString('base64');

const first = await next(15_000); check('it starts, or says that it has no permission', first, /^(ready|error hook)$/);
send(`insert 7 ${text}`); check('an old id', await next(), /^inserted 7 stale$/);
send('listen'); check('the practice box', await next(), /^listening 1$/);
send(`insert 1 ${text}`); check('no target: nothing is typed', await next(), /^inserted 1 gone$/);
send('hold'); send('begin'); check('at work already', await next(), /^busy$/);
send('nonsense'); check('an unknown line', await next(), /^error input$/);
send('idle'); child.stdin.end(); check('it ends when we end', await within(left, 5000), /^0$/);
child.kill();
console.log(bad ? `${bad} FAILED` : 'helper start: all ok'); process.exit(bad ? 1 : 0);
