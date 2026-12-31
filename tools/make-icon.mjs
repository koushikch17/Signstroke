// Draws tools/icon.png, the icon of the installed app, from the same picture as the tray icon.  node tools/make-icon.mjs
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { iconPixels } from '../src/main/tray.ts';

const size = 512, pixels = iconPixels(size), rows = Buffer.alloc(size * (size * 4 + 1)); // one filter byte, 0, before each row
for (let i = 0; i < size * size; i++) {
  const from = i * 4, to = from + Math.floor(i / size) + 1, a = pixels[from + 3], plain = c => a ? Math.min(255, Math.round(c * 255 / a)) : 0; // PNG wants RGBA, not premultiplied
  rows[to] = plain(pixels[from + 2]); rows[to + 1] = plain(pixels[from + 1]); rows[to + 2] = plain(pixels[from]); rows[to + 3] = a;
}
const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type, 'latin1'), data]), out = Buffer.alloc(body.length + 8); out.writeUInt32BE(data.length); body.copy(out, 4); out.writeUInt32BE(crc32(body), body.length + 4); return out; };
const head = Buffer.alloc(13); head.writeUInt32BE(size); head.writeUInt32BE(size, 4); head.set([8, 6, 0, 0, 0], 8);
writeFileSync(new URL('icon.png', import.meta.url), Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
