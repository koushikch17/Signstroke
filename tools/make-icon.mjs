// The one place to change the icon: replace tools/icon.ico (16 to 256 px), tools/icon.png (large) and tools/favicon.png (64 px), then run
//   node tools/make-icon.mjs            the icon near the clock (src/main/icon.ts), taken out of icon.ico
//   node tools/make-icon.mjs --pages    the same, and the small picture in the browser tab of both web pages
// The installer and the app take icon.ico, see "build" in package.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

const file = name => new URL(name, import.meta.url), ico = readFileSync(file('icon.ico')), SIGN = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
if (ico.readUInt32LE(0) !== 0x10000) throw Error('icon.ico is not an icon');
const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
/** An icon holds each size as a PNG, or as an old bitmap: rows from below, BGRA. */
const png = (data, size) => {
  if (data.subarray(0, 8).equals(SIGN)) return data;
  const start = data.readUInt32LE(0); if (data.readUInt16LE(14) !== 32) throw Error(`${size} px: only 32 bits a pixel`);
  const rows = Buffer.alloc(size * (size * 4 + 1)); // one filter byte, 0, before each row
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const a = start + ((size - 1 - y) * size + x) * 4, b = y * (size * 4 + 1) + 1 + x * 4; rows[b] = data[a + 2]; rows[b + 1] = data[a + 1]; rows[b + 2] = data[a]; rows[b + 3] = data[a + 3]; }
  const head = Buffer.alloc(13); head.writeUInt32BE(size); head.writeUInt32BE(size, 4); head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([SIGN, chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
};
const sizes = new Map();
for (let i = 0; i < ico.readUInt16LE(4); i++) { const e = 6 + 16 * i, size = ico[e] || 256, at = ico.readUInt32LE(e + 12); sizes.set(size, png(ico.subarray(at, at + ico.readUInt32LE(e + 8)), size)); }
for (const need of [16, 32, 48, 256]) if (!sizes.has(need)) throw Error(`icon.ico has no ${need} px`);
const tray = [16, 20, 24, 32].filter(n => sizes.has(n));
writeFileSync(file('../src/main/icon.ts'), `// Made by tools/make-icon.mjs. Do not edit. The icon near the clock as PNG, one for each screen scale.\nexport const TRAY_PNG: readonly { scaleFactor: number; png: string }[] = [\n${tray.map(n => `  { scaleFactor: ${n / 16}, png: '${sizes.get(n).toString('base64')}' },`).join('\n')}\n];\n`);
if (process.argv.includes('--pages')) for (const name of ['index.html', 'service.html']) {
  const f = file(`../server/public/${name}`), html = readFileSync(f, 'utf8'), link = /<link rel="icon"[^>]*>/;
  if (!link.test(html)) throw Error(`no icon line in ${name}`);
  writeFileSync(f, html.replace(link, () => `<link rel="icon" type="image/png" href="data:image/png;base64,${readFileSync(file('favicon.png')).toString('base64')}">`));
}
console.log('sizes in icon.ico:', [...sizes.keys()].join(' '));
