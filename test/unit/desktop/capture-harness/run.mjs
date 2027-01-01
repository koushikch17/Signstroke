// Proves the camera path with Chromium's fake camera. From the repo root:
// node test/unit/desktop/capture-harness/run.mjs [all|short|<part> ...] [--shots=<folder>]
// <part>*6 runs six copies, each a fresh app. Not in all: repeat, stop-time (75 s), and first-now, first-nohands, first-block, which show where a gap comes from.
// Builds once, then runs each part in its own Electron with its own copy of dist, profile and output, two at a time.
import { build } from 'esbuild';
import { execFileSync, spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { BufferSource, EncodedPacketSink, Input, MP4 } from 'mediabunny';
import { inspectMp4 } from '../../../../tools/fake-server.mjs';
import { clipSeconds } from '../../../../server/lib/mp4.mjs';

const AT_ONCE = 2;
const ALONE = ['tracker', 'tracker-early'];                                   // they measure milliseconds, so nothing else may run
const SHARED = ['limit', 'endings', 'samples', 'camera', 'errors', 'hands', 'first', 'notices']; // longest first
const began = Date.now(), here = import.meta.dirname, args = process.argv.slice(2).filter(a => !a.startsWith('--'));
const known = [...ALONE, ...SHARED, 'repeat', 'stop-time', 'first-now', 'first-nohands', 'first-block'], shots = process.argv.find(a => a.startsWith('--shots='))?.slice(8);
const wanted = (args.length ? args : ['all']).flatMap(a => a === 'all' ? [...ALONE, ...SHARED] : a === 'short' ? [...ALONE, ...SHARED].filter(p => p !== 'limit') : /\*\d+$/.test(a) ? Array.from({ length: Number(a.split('*')[1]) }, (_, i) => `${a.split('*')[0]}-${i + 1}`) : [a]);
for (const p of wanted) if (!known.includes(p.replace(/-\d+$/, ''))) { console.error(`no part ${p}. Use: all, short, ${known.join(', ')}`); process.exit(1); }

// Everything is built before anything runs, and nothing writes to the shared dist after this.
execFileSync(process.execPath, ['tools/build.mjs'], { stdio: ['ignore', 'ignore', 'inherit'] });
const temp = await mkdtemp(join(tmpdir(), 'signstroke-capture-')), base = join(temp, 'base');
for (const d of ['ui', 'preload']) await cp(join('dist', d), join(base, d), { recursive: true });
await writeFile(join(base, 'ui/samples/manifest.json'), '[]'); // the samples part brings its own; the shipped ones have their own part in shell-harness
await build({ bundle: true, logLevel: 'warning', platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], entryPoints: [join(here, 'main.ts')], outfile: join(base, 'harness/main.cjs'), define: { BUILT_FOR_MAC: String(process.platform === 'darwin') } });
for (const name of ['hands', 'timed']) {
  const file = join(here, name === 'hands' ? 'fake-hands.ts' : 'timed-hands.ts'), outdir = join(base, `ui/pill-${name}`);
  await build({ bundle: true, logLevel: 'warning', platform: 'browser', external: ['/fonts/*'], format: 'esm', target: 'chrome156', entryPoints: ['src/ui/pill/index.ts'], outdir, define: { BUILT_FOR_MAC: String(process.platform === 'darwin') }, plugins: [{
    name: 'other-hands', setup(b) { b.onResolve({ filter: /\/hands\/index\.ts$/ }, a => (resolve(a.importer) === resolve(file) ? undefined : { path: file })); },
  }] });
  await cp('src/ui/pill/index.html', join(outdir, 'index.html'));
}
if (shots) await mkdir(shots, { recursive: true });

/** Our own lines may hold the three picture numbers and nothing else. The rest must be MediaPipe's own known lines. */
const OURS = /^camera picture: (none|brightness \d+\.\d, deviation \d+\.\d, changed \d+)$/;
const MEDIAPIPE = /^([IWE]\d{4} [\d:.]+ +\d+ [\w./-]+:\d+\] |INFO: Created TensorFlow Lite XNNPACK delegate for CPU\.$|Graph (successfully started running|finished closing successfully)\.$)/;
/** The longest time without a new picture, and how many pictures there are. */
async function holes(bytes) {
  const input = new Input({ formats: [MP4], source: new BufferSource(bytes) }), track = await input.getPrimaryVideoTrack(), at = [];
  for await (const p of new EncodedPacketSink(track).packets()) at.push(p.timestamp);
  const gaps = at.slice(1).map((t, i) => t - at[i]), longest = Math.max(...gaps);
  return { pictures: at.length, longest: Number(longest.toFixed(3)), at: Number(at[gaps.indexOf(longest)].toFixed(2)), ...(process.argv.includes('--times') && { first10: at.slice(0, 10).map(t => Number(t.toFixed(3))), last10: at.slice(-10).map(t => Number(t.toFixed(3))) }) };
}

const electron = createRequire(import.meta.url)('electron'), env = { ...process.env }, failed = []; let checks = 0;
delete env.ELECTRON_RUN_AS_NODE;
async function run(part) {
  const from = Date.now(), dir = join(temp, part), out = join(dir, 'out'), lines = [], clips = [], page = []; let finished = false;
  const report = (name, ok, info) => {
    const line = `${ok ? 'ok  ' : 'FAIL'} ${name}${info === undefined || info === '' ? '' : `  ${JSON.stringify(info)}`}`;
    checks++; lines.push(line); if (!ok) failed.push(`[${part}] ${line}`);
  };
  await cp(base, join(dir, 'dist'), { recursive: true }); await mkdir(out, { recursive: true });
  const child = spawn(electron, [join(dir, 'dist/harness/main.cjs'), part, out, join(dir, 'shots')], { env, stdio: ['ignore', 'pipe', 'ignore'] });
  createInterface({ input: child.stdout }).on('line', line => {
    const [, kind, json] = /^(CHECK|CLIP|PAGE|DONE) (.+)$/.exec(line) ?? [];
    if (kind === 'CHECK') { const c = JSON.parse(json); report(c.name, c.ok, c.info); }
    else if (kind === 'CLIP') clips.push(JSON.parse(json));
    else if (kind === 'PAGE') page.push(JSON.parse(json).message);
    else if (kind === 'DONE') finished = true;
  });
  const code = await new Promise(done => child.on('close', done));
  for (const c of clips) {
    const bytes = await readFile(c.file), mp4 = inspectMp4(bytes), hole = await holes(bytes);
    report(`${c.name}: no hole in the video`, hole.longest < 0.5, hole);
    report(`${c.name}: h264, no moof`, mp4?.h264 === true && mp4.fragmented === false, mp4);
    const seconds = clipSeconds(bytes); report(`${c.name}: our real server would take it`, seconds !== null, { seconds });
    // Against the camera's own pictures where we have them: a slow computer gets only 9 a second, so the first comes late and the last early, and the clock counts both gaps as missing film.
    if (c.camera !== null) {
      report(`${c.name}: nothing that the camera gave is missing`, c.camera > 1 && c.camera - c.clip.durationSec < 0.15, { seconds: c.clip.durationSec, camera: c.camera, wall: c.wall });
      report(`${c.name}: not longer than the recording`, c.clip.durationSec - c.wall < 0.15);
    } else if (c.wall !== null) report(`${c.name}: length is right`, Math.abs(c.clip.durationSec - c.wall) < 0.15, { seconds: c.clip.durationSec, wall: c.wall });
    lines.push(`     ${c.bytes} bytes, ${c.clip.width}x${c.clip.height}, cutAtEnd ${c.clip.cutAtEnd}, facts ${JSON.stringify(c.facts)}`);
  }
  const odd = page.filter(m => !OURS.test(m) && !MEDIAPIPE.test(m));
  report('page console: only the three picture numbers and MediaPipe', odd.length === 0, odd.length ? odd.map(m => m.slice(0, 160)) : { lines: page.length, ours: page.filter(m => OURS.test(m)).length });
  if (!finished) report('the part ran to its end', false, { code });
  if (shots) await cp(join(dir, 'shots'), shots, { recursive: true }).catch(() => { /* a part without pictures */ });
  console.log(`== ${part}, ${((Date.now() - from) / 1000).toFixed(1)} s\n${lines.join('\n')}`);
}
async function pool(parts, width) { const left = [...parts]; await Promise.all(Array.from({ length: width }, async () => { for (let p = left.shift(); p; p = left.shift()) await run(p); })); }
try {
  await pool(wanted.filter(p => ALONE.includes(p)), 1);
  await pool(wanted.filter(p => !ALONE.includes(p)), AT_ONCE);
} finally { await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
console.log(`== ${checks} checks, ${failed.length ? `${failed.length} FAILED` : 'all passed'}, ${((Date.now() - began) / 1000).toFixed(0)} s in all, build included`);
for (const f of failed) console.log(f);
process.exitCode = failed.length ? 1 : 0;
