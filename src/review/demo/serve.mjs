// The review in a plain browser page: node src/review/demo/serve.mjs [port] [--clip=C:\path\file.mp4]. No app, no server, no camera.
// --clip: every case shows the hands of that one local file. They are found in the browser. Nothing leaves this computer.
import { build } from 'esbuild';
import { existsSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), repo = join(here, '..', '..', '..');
const wasm = join(dirname(createRequire(import.meta.url).resolve('@mediapipe/tasks-vision')), 'wasm');
const POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; media-src 'self' blob:; object-src 'none'; base-uri 'none'"; // the same as the app's review page
const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css', woff2: 'font/woff2', js: 'text/javascript', wasm: 'application/wasm', mp4: 'video/mp4' };
const args = process.argv.slice(2), clip = args.find(a => a.startsWith('--clip='))?.slice('--clip='.length);
if (clip !== undefined && !statSync(clip, { throwIfNoEntry: false })?.isFile()) { console.error('--clip is not a file'); process.exit(1); }
const bundle = async (file, format) => {
  const r = await build({ entryPoints: [file], bundle: true, write: false, format, platform: 'browser', target: 'chrome156', sourcemap: 'inline', logLevel: 'warning', define: { 'process.env.NODE_ENV': '"production"', DEMO_CLIP: String(clip !== undefined) } });
  return r.outputFiles[0].contents;
};

async function find(path) {
  if (path === '/') return readFile(join(here, 'index.html'));
  if (path === '/page.css') return readFile(join(here, 'page.css'));
  if (path === '/page.js') return bundle(join(here, 'page.ts'), 'esm');
  if (path === '/clip.mp4') return clip === undefined ? null : readFile(clip);
  const worker = join(repo, 'src/hands/worker.ts');
  if (path === '/hands-worker.js' && existsSync(worker)) return bundle(worker, 'iife');
  const [, folder, name, more] = path.split('/');
  const from = { mediapipe: wasm, assets: join(repo, 'assets'), fonts: join(repo, 'src/ui/fonts') }[folder];
  if (from && name && !more && name === basename(name) && existsSync(join(from, name))) return readFile(join(from, name));
  return null;
}

const server = createServer(async (req, res) => {
  // Only this computer's own pages: another site must not reach the clip through a made-up host name.
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host ?? '')) { res.writeHead(403).end(); return; }
  if (req.url === '/favicon.ico') { res.writeHead(204).end(); return; }
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname), body = await find(path);
    const type = path === '/' ? TYPES.html : TYPES[path.split('.').pop()] ?? 'application/octet-stream';
    res.writeHead(body ? 200 : 404, { 'content-type': body ? type : 'text/plain', 'content-security-policy': POLICY, 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' });
    res.end(body ?? 'not found');
  } catch (e) { console.error(e.message); res.writeHead(500, { 'content-type': 'text/plain' }); res.end('build failed, see the terminal'); }
});
server.on('error', e => { console.error(e.message); process.exit(1); });
server.listen(Number(args.find(a => !a.startsWith('--')) ?? 8799), '127.0.0.1', () => console.log(`review demo: http://127.0.0.1:${server.address().port}/`));
