// Reads the installed samples and their saved replies. No Electron. A broken file gives nothing, never an error.
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute, join, resolve, sep } from 'node:path';
import { LIMITS } from '../../contracts/limits.ts';
import type { Sample, Segment, Translation } from '../../contracts/types.ts';
import type { Reply } from './effects.ts';
import { isObj, isSample } from './guards.ts';

/** The full path of a file named in the manifest, or null when it would leave the folder. */
export function insideFolder(root: string, name: string): string | null {
  if (!name || isAbsolute(name) || /^\\|[:\0]/.test(name)) return null; // a \ in front is absolute on Windows only, but it is refused everywhere
  const full = resolve(root, name), base = resolve(root) + sep;
  return full.startsWith(base) && full.length > base.length ? full : null;
}

function readSample(root: string, v: unknown): Sample | null {
  if (!isObj(v) || !isSample(v.id) || typeof v.file !== 'string' || !insideFolder(root, v.file)) return null;
  const { id, file, intendedEnglish, cutAtEnd, sha256, durationSec, made, reply } = v;
  if (typeof intendedEnglish !== 'string' || typeof cutAtEnd !== 'boolean' || typeof sha256 !== 'string' || typeof made !== 'string') return null;
  if (typeof durationSec !== 'number' || !(durationSec >= 0 && durationSec <= 600)) return null;
  if (reply !== null && (typeof reply !== 'string' || !insideFolder(root, reply))) return null;
  return { id, file, intendedEnglish, cutAtEnd, sha256, durationSec, made, reply };
}
export function loadManifest(root: string): Sample[] {
  let list: unknown;
  try { list = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')); } catch { return []; }
  const out: Sample[] = [];
  for (const v of Array.isArray(list) ? list as unknown[] : []) { const s = readSample(root, v); if (s && !out.some(x => x.id === s.id)) out.push(s); }
  return out;
}

export function readReply(v: unknown): Translation | null {
  if (!isObj(v) || typeof v.text !== 'string' || v.text.length > 10_000 || typeof v.model !== 'string' || !Array.isArray(v.segments)) return null;
  const c = v.confidence, segments: Segment[] = [];
  if (c !== null && !(typeof c === 'number' && c >= 0 && c <= 1)) return null;
  for (const s of v.segments as unknown[]) {
    if (!isObj(s) || typeof s.text !== 'string' || typeof s.start !== 'number' || typeof s.end !== 'number' || !(s.start >= 0 && s.end >= s.start && s.end < 1e6)) return null;
    segments.push({ start: s.start, end: s.end, text: s.text });
  }
  return { text: v.text, confidence: c, segments, model: v.model };
}
/** From the avc1 entry of the video track. Avatar clips are 1280x720, and the review places the hands by this size. */
function pictureSize(video: Buffer): { width: number; height: number } {
  const list = video.indexOf('stsd', 0, 'latin1'), at = list < 0 ? -1 : video.indexOf('avc1', list, 'latin1'); // the first avc1 of a file is only its brand
  const width = at < 0 || at + 32 > video.length ? 0 : video.readUInt16BE(at + 28), height = width ? video.readUInt16BE(at + 30) : 0;
  return width && height ? { width, height } : { width: LIMITS.width, height: LIMITS.height };
}
export async function loadReply(root: string, sample: Sample | undefined): Promise<Reply | null> {
  const file = sample && insideFolder(root, sample.file), reply = sample?.reply ? insideFolder(root, sample.reply) : null;
  if (!sample || !file || !reply) return null;
  try {
    const [video, json] = await Promise.all([readFile(file), readFile(reply, 'utf8')]), translation = readReply(JSON.parse(json));
    if (!translation || video.byteLength === 0 || video.byteLength > LIMITS.maxUploadBytes) return null;
    const { durationSec, cutAtEnd } = sample;
    return {
      translation, frames: [], facts: { durationSec, signingSec: 0, handsSeen: 0, cutAtEnd, tracked: false },
      clip: { bytes: new Uint8Array(video), mime: 'video/mp4', durationSec, ...pictureSize(video), cutAtEnd, source: { kind: 'sample', sample: sample.id } },
    };
  } catch { return null; }
}
