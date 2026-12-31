// Can our server take this clip? The same rules as the server: a plain H.264 MP4, not fragmented, 0.5 to 27 s, at most 4,200,000 bytes.
// Billing is by seconds, so the length is added up from the picture times, not read from a field that can lie. Every box must fit inside its parent.
import { LIMITS } from '../contracts/limits.ts';

export const CLIP = { minSec: LIMITS.minSec, maxSec: 27, maxBytes: LIMITS.maxUploadBytes }; // 27: the 25 s limit of the app and some room
class Bad extends Error {}
const need = (ok, why) => { if (!ok) throw new Bad(why); };
const CUT = 'the file is cut off or damaged';

function boxes(b, from, to) {
  const list = [];
  for (let at = from; at < to;) {
    need(to - at >= 8 && list.length < 1000, CUT);
    let size = b.readUInt32BE(at), head = 8;
    if (size === 1) { need(to - at >= 16, CUT); size = Number(b.readBigUInt64BE(at + 8)); head = 16; } else if (size === 0 && to === b.length) size = to - at;
    need(size >= head && size <= to - at, CUT);
    list.push({ type: b.toString('latin1', at + 4, at + 8), from: at + head, to: at + size });
    at += size;
  }
  return list;
}
function only(b, parent, type) {
  const found = boxes(b, parent.from, parent.to).filter(x => x.type === type);
  need(found.length === 1, CUT);
  return found[0];
}
/** mvhd and mdhd start the same way. */
function header(b, box) {
  need(box.to - box.from >= 32 || (b[box.from] !== 1 && box.to - box.from >= 20), CUT);
  const long = b[box.from] === 1, scale = b.readUInt32BE(box.from + (long ? 20 : 12)), length = long ? Number(b.readBigUInt64BE(box.from + 24)) : b.readUInt32BE(box.from + 16);
  need(scale > 0, CUT);
  return { scale, seconds: length / scale };
}
function track(b, trak) {
  const mdia = only(b, trak, 'mdia'), { scale, seconds: claimed } = header(b, only(b, mdia, 'mdhd')), hdlr = only(b, mdia, 'hdlr'), stbl = only(b, only(b, mdia, 'minf'), 'stbl');
  need(hdlr.to - hdlr.from >= 12, CUT);
  let picture = null;
  if (b.toString('latin1', hdlr.from + 8, hdlr.from + 12) === 'vide') {
    const stsd = only(b, stbl, 'stsd'); need(stsd.to - stsd.from >= 8, CUT);
    const kinds = boxes(b, stsd.from + 8, stsd.to), [first] = kinds;
    need(first && kinds.every(k => k.type === 'avc1'), `the video is ${first?.type.trim() ?? 'missing'}, not H.264 (avc1)`);
    need(first.to - first.from >= 28, CUT);
    picture = { width: b.readUInt16BE(first.from + 24), height: b.readUInt16BE(first.from + 26) };
  }
  const stts = only(b, stbl, 'stts'), stsz = only(b, stbl, 'stsz');
  need(stts.to - stts.from >= 8 && stsz.to - stsz.from >= 12, CUT);
  const entries = b.readUInt32BE(stts.from + 4); need(entries * 8 <= stts.to - stts.from - 8, CUT);
  let frames = 0, length = 0;
  for (let i = 0, at = stts.from + 8; i < entries; i++, at += 8) { const n = b.readUInt32BE(at); frames += n; length += n * b.readUInt32BE(at + 4); }
  need(b.readUInt32BE(stsz.from + 8) === frames, CUT); // a short list of times could hide a long video
  return { picture, seconds: length / scale, claimed };
}

/** { ok, problem, durationSec, width, height }. problem says in words why the server would refuse it. */
export function checkClip(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), no = problem => ({ ok: false, problem, durationSec: null, width: null, height: null });
  try {
    need(b.length <= CLIP.maxBytes, `${b.length} bytes: more than ${CLIP.maxBytes}`);
    need(b.length >= 16 && b.toString('latin1', 4, 8) === 'ftyp', 'not an MP4: it does not start with ftyp');
    const top = boxes(b, 0, b.length), moov = top.filter(x => x.type === 'moov');
    need(!top.some(x => x.type === 'moof'), 'a fragmented MP4 (moof)');
    need(moov.length === 1 && top.some(x => x.type === 'mdat'), CUT);
    const inside = boxes(b, moov[0].from, moov[0].to);
    need(!inside.some(x => x.type === 'mvex'), 'a fragmented MP4 (mvex)');
    const tracks = inside.filter(x => x.type === 'trak').map(x => track(b, x)), video = tracks.filter(t => t.picture);
    need(video.length === 1, 'it must hold exactly one video');
    const longest = Math.max(...tracks.map(t => t.seconds)), said = Math.max(header(b, only(b, moov[0], 'mvhd')).seconds, ...tracks.map(t => t.claimed));
    need(video[0].seconds >= CLIP.minSec, `${video[0].seconds.toFixed(2)} s: shorter than ${CLIP.minSec} s`);
    need(Math.max(longest, said) <= CLIP.maxSec, `${Math.max(longest, said).toFixed(2)} s: longer than ${CLIP.maxSec} s`);
    return { ok: true, problem: null, durationSec: Math.round(video[0].seconds * 1000) / 1000, ...video[0].picture };
  } catch (e) { if (e instanceof Bad) return no(e.message); throw e; }
}
