// Cuts the end off a clip without encoding it again, checks it, and writes it into samples/ and the manifest. No network.
//   node samples/trim.mjs <clip.mp4> --id=cut_off --end=2.4 [--made=2026-12-31]
// The pictures stay exactly as they came. The sound, if any, is dropped. A new clip has no reply yet: record.mjs gets it.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ALL_FORMATS, BufferSource, BufferTarget, EncodedPacketSink, EncodedVideoPacketSource, Input, Mp4OutputFormat, Output } from 'mediabunny';
import { checkClip } from './mp4.mjs';
import { flags, main, readManifest, sampleId, SAMPLES, saveSample, sha256, Stop } from './shared.mjs';

/** Keeps the pictures before endSec. Some need a later one (B-frames), so it ends where none is missing: up to a few pictures early, never late. */
export async function trimClip(bytes, endSec = Infinity) {
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Stop('there is no video in this file');
    const codec = track.codec ?? await track.getCodec?.(), config = await track.getDecoderConfig();
    if (codec !== 'avc' || !config) throw new Stop(`the video is ${codec ?? 'unknown'}, not H.264. Convert it first: generate.mjs prints how.`);
    const packets = []; for await (const p of new EncodedPacketSink(track).packets()) packets.push(p); // in the order of decoding
    let count = packets.length, next = Infinity; // next: the earliest picture after the cut
    const newest = []; for (const p of packets) newest.push(Math.max(newest.at(-1) ?? -Infinity, p.timestamp));
    while (count && !(newest[count - 1] < endSec - 1e-6 && newest[count - 1] < next)) next = Math.min(next, packets[--count].timestamp);
    if (!count) throw new Stop('--end leaves nothing of the clip', 2);
    const kept = packets.slice(0, count), start = Math.min(...kept.map(p => p.timestamp)), target = new BufferTarget();
    const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target }), source = new EncodedVideoPacketSource('avc');
    output.addVideoTrack(source, { rotation: track.rotation ?? 0 });
    await output.start();
    for (const [i, p] of kept.entries()) await source.add(p.clone({ timestamp: p.timestamp - start }), i ? undefined : { decoderConfig: config });
    await output.finalize();
    return new Uint8Array(target.buffer);
  } finally { input.dispose?.(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(async () => {
  const f = flags(['', 'id', 'end', 'made', 'folder']), id = sampleId(f.id), { text, cutAtEnd } = SAMPLES[id], folder = f.folder ?? dirname(fileURLToPath(import.meta.url));
  const end = f.end === undefined ? Infinity : Number(f.end), made = f.made ?? new Date().toLocaleString('sv-SE').slice(0, 10);
  if (!f['']) throw new Stop('which clip? node samples/trim.mjs <clip.mp4> --id=<sample>', 2);
  if (!(end > 0)) throw new Stop('--end is a time in seconds', 2);
  if (cutAtEnd && end === Infinity) throw new Stop(`${id} needs --end=<second just before "not">: the message must be cut off`, 2);
  if (!/^\d{4}-\d\d-\d\d$/.test(made)) throw new Stop('--made is a date such as 2026-12-31', 2);
  let bytes; try { bytes = readFileSync(f['']); } catch { throw new Stop('the clip could not be read'); }
  const clip = await trimClip(new Uint8Array(bytes), end), c = checkClip(clip);
  if (!c.ok) throw new Stop(`our server would refuse the result: ${c.problem}. Nothing was saved.`);
  const file = `${id}.mp4`, hash = sha256(clip), old = readManifest(folder).find(s => s.id === id);
  writeFileSync(join(folder, file), clip);
  saveSample(folder, { id, file, intendedEnglish: text, cutAtEnd, sha256: hash, durationSec: c.durationSec, made, reply: old?.sha256 === hash ? old.reply : null }); // a reply belongs to one exact clip
  console.log(`saved samples/${file}: ${c.durationSec} s, ${c.width} x ${c.height}, ${clip.length} bytes. Look at its end before you go on.\nNext: node samples/record.mjs --id=${id}`);
});
