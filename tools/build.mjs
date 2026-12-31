// Bundles main, preload, every page in src/ui/<name>/, and the hands worker. Run from the repo root.
import { build } from 'esbuild';
import { existsSync } from 'node:fs';
import { cp, mkdir, readdir, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const req = createRequire(import.meta.url);
const common = { bundle: true, logLevel: 'warning', sourcemap: 'linked', define: { 'process.env.NODE_ENV': '"production"', 'process.env.SIGNSTROKE_MAC': JSON.stringify(process.platform === 'darwin' || process.env.SIGNSTROKE_MAC === 'yes' ? 'yes' : 'no') } };
const node = { ...common, define: { ...common.define, 'import.meta.url': '"file:///inside-the-app"' }, platform: 'node', format: 'cjs', target: 'node24', external: ['electron'], outExtension: { '.js': '.cjs' } };
const web = { ...common, platform: 'browser', target: 'chrome156' };

await rm('dist', { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // Windows locks files for a moment while antivirus reads them
await build({ ...node, entryPoints: ['src/main/index.ts'], outdir: 'dist/main' });
await build({ ...node, entryPoints: ['src/preload/index.ts'], outdir: 'dist/preload' });
for (const d of await readdir('src/ui', { withFileTypes: true })) {
  if (!d.isDirectory() || !existsSync(`src/ui/${d.name}/index.html`)) continue;
  await build({ ...web, format: 'esm', entryPoints: [`src/ui/${d.name}/index.ts`], outdir: `dist/ui/${d.name}` });
  await cp(`src/ui/${d.name}/index.html`, `dist/ui/${d.name}/index.html`);
}
// A classic worker: MediaPipe does not start in a module worker. S3 adds the file.
if (existsSync('src/hands/worker.ts')) await build({ ...web, format: 'iife', entryPoints: ['src/hands/worker.ts'], outfile: 'dist/ui/hands-worker.js' });
else console.log('note: src/hands/worker.ts does not exist yet, so no hands worker was built');

const wasm = join(dirname(req.resolve('@mediapipe/tasks-vision')), 'wasm');
await mkdir('dist/ui/mediapipe', { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) await cp(join(wasm, f), `dist/ui/mediapipe/${f}`);
for (const [from, to] of [['assets', 'dist/ui/assets'], ['samples', 'dist/ui/samples']]) if (existsSync(from)) await cp(from, to, { recursive: true, filter: f => !f.endsWith('.mjs') }); // the scripts that made the samples stay out
console.log('build ok');
