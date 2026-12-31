// What generate, trim and record share: the three sentences, the manifest, and the record of what was spent.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** No sample may be about a medical emergency or the police: Sign-Speak's terms exclude both. */
export const SAMPLES = {
  ordinary: { text: 'I finished work. I am going home now.', cutAtEnd: false },
  serious: { text: 'Please keep this private. I am leaving my job.', cutAtEnd: false },
  cut_off: { text: 'I can come on Monday but not on Tuesday.', cutAtEnd: true }, // trimmed just before "not"
};
/** All sessions and both scripts together. */
export const MAX = { generation: 4, translation: 12, credits: 3 };

/** Stops the script with our own words. Any other error prints its name only: its message could hold the key or an address. */
export class Stop extends Error { constructor(text, code = 1) { super(text); this.code = code; } }
export async function main(run) {
  try { await run(); } catch (e) { console.error(e instanceof Stop ? e.message : `stopped: ${/^\w{1,40}$/.test(e?.code ?? '') ? e.code : e?.name ?? 'error'}`); process.exitCode = e instanceof Stop ? e.code : 1; }
}
/** --name=value and --name. An unknown one stops the script: a mistyped flag must not spend. */
export function flags(known, argv = process.argv.slice(2)) {
  const out = {};
  for (const a of argv) {
    const [, name, value] = /^--([a-z]+)(?:=(.*))?$/s.exec(a) ?? [];
    if (!name && !a.startsWith('-') && known.includes('')) { out[''] = a; continue; }
    if (!name || !known.includes(name) || name in out) throw new Stop(`unknown or repeated argument. Allowed: ${known.map(k => k ? `--${k}` : '<file>').join(' ')}`, 2);
    out[name] = value ?? true;
  }
  return out;
}
export function sampleId(v) {
  if (typeof v !== 'string' || !Object.hasOwn(SAMPLES, v)) throw new Stop(`one clip per call: --id=${Object.keys(SAMPLES).join(' or --id=')}`, 2);
  return v;
}
export function tryNumber(v = '1') { if (!/^[1-9]$/.test(v)) throw new Stop('--try must be 1 to 9', 2); return v; }

// ----- Manifest: samples/manifest.json is a Sample[] -----
export const sha256 = data => createHash('sha256').update(data).digest('hex');
/** The same input gives the same UUID, so a call that is repeated by mistake is answered with the first job and not billed again. */
export const steadyUuid = (...parts) => { const h = sha256(parts.join('\n')); return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
export const readManifest = folder => JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
export function saveSample(folder, sample) {
  const list = readManifest(folder).filter(s => s.id !== sample.id); list.push(sample);
  list.sort((a, b) => Object.keys(SAMPLES).indexOf(a.id) - Object.keys(SAMPLES).indexOf(b.id));
  writeFileSync(join(folder, 'manifest.json'), `${JSON.stringify(list, null, 2)}\n`);
}

// ----- Spending: one table row per call: | Time | Session | Call | Expected cost | Real cost | Result | -----
/** The file in the main folder, also when this runs in a worktree. */
export function ledgerPath(given) {
  if (typeof given === 'string') return given;
  try { return join(dirname(execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: dirname(fileURLToPath(import.meta.url)), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()), '.plan', 'relay', 'spend.md'); } catch { return ''; }
}
const amount = cell => { const m = /\d+(?:\.\d+)?/.exec(cell ?? ''); return m ? Number(m[0]) : null; };
export function readSpend(file) {
  if (!file || !existsSync(file)) throw new Stop('no record of spending found, so nothing may be spent. Give it with --ledger=<file>.');
  const rows = readFileSync(file, 'utf8').split(/\r?\n/).filter(l => l.startsWith('|')).slice(2).map(l => l.split('|').slice(1, -1).map(c => c.trim()));
  return rows.filter(r => r.some(Boolean)).map(([, , call = '', expected, real, result = '']) => {
    const kind = /generat/i.test(call) ? 'generation' : /translat/i.test(call) ? 'translation' : 'other';
    return { kind, count: Number(/(\d+) ?x?\s*(?:generat|translat)/i.exec(call)?.[1] ?? 1), expected: amount(expected), real: amount(real), refused: /\b402\b|quota|insufficient|no_credit|billing|suspended/i.test(result) };
  });
}
/** Why this call may not be made, or null. */
export function overLimit(rows, kind) {
  if (rows.some(r => r.refused)) return 'an earlier call was refused for billing or quota. All calls stop there.';
  const used = rows.filter(r => r.kind === kind).reduce((n, r) => n + r.count, 0), spent = rows.reduce((n, r) => n + (r.real ?? r.expected ?? 0), 0);
  if (used + 1 > MAX[kind]) return `the limit of ${MAX[kind]} ${kind}s is reached.`;
  if (rows.some(r => r.kind === kind && r.real === null)) return `the real cost of an earlier ${kind} is not known. Look it up (node samples/generate.mjs --usage), write it in its row, then decide.`;
  const next = Math.max(0, ...rows.filter(r => r.kind === kind).map(r => r.real / r.count));
  if (spent + next > MAX.credits || spent >= MAX.credits) return `${spent} credits are spent and one more ${kind} could pass the limit of ${MAX.credits}.`;
  return null;
}
/** Written before the call, so that a call without an answer counts too. Returns how to fill in the rest. */
export function openRow(file, call, session = 'samples') {
  const time = new Date().toLocaleString('sv-SE').slice(0, 16), row = (real, result) => `| ${time} | ${session} | ${call} | not published | ${real} | ${result} |`;
  const text = readFileSync(file, 'utf8'), first = row('unknown', 'sent'); let now = first;
  writeFileSync(file, `${text}${text.endsWith('\n') ? '' : '\n'}${first}\n`);
  return (real, result) => { // only our own line: other sessions write here too
    const lines = readFileSync(file, 'utf8').split('\n'), at = lines.lastIndexOf(now);
    now = row(real ?? 'unknown', result.replace(/[|\r\n]/g, ' '));
    if (at >= 0) lines[at] = now; else lines.push(now);
    writeFileSync(file, lines.join('\n'));
  };
}
