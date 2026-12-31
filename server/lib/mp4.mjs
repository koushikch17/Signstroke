// Reads the length of an MP4 without decoding it. The bytes come from strangers and billing is by seconds, so:
// a box may not run past its parent, every loop is bounded, nothing is copied, and the longest claim in the file counts.
export const MIN_SEC = 0.5, MAX_SEC = 27;
const MAX_BOXES = 1000; // per level; a real clip has about ten
const MAX_FPS = 65; // a webcam gives 30, at most 60
// Players read the boxes they know wherever they stand, so a list of good ones for each level. Anything else could hide a longer film.
const INSIDE = {
  file: ['ftyp', 'moov', 'mdat', 'free'], moov: ['mvhd', 'trak', 'udta', 'meta', 'iods', 'free'],
  trak: ['tkhd', 'edts', 'mdia'], edts: ['elst'], mdia: ['mdhd', 'hdlr', 'minf'], minf: ['vmhd', 'smhd', 'hdlr', 'dinf', 'stbl'],
  stbl: ['stsd', 'stts', 'ctts', 'cslg', 'stsc', 'stsz', 'stco', 'co64', 'stss', 'sgpd', 'sbgp', 'sdtp'],
  avc1: ['avcC', 'btrt', 'pasp', 'colr', 'fiel'],
};
const AVC1_HEAD = 78; // its own fields, before its boxes
/** Titles and the like. Their boxes are free, so no name that shapes the film may appear in them at all. */
const TAGS = ['udta', 'meta', 'iods'], SHAPES_FILM = /moov|cmov|trak|edts|elst|mdia|minf|stbl|stsd|stts|ctts|stsz|stz2|mvhd|mdhd|mvex|moof|traf|trun/;

class Bad extends Error {}
const need = ok => { if (!ok) throw new Bad(); };

function* boxes(b, at, end, top = false) {
  for (let n = 0; at < end; n++) {
    need(n < MAX_BOXES && end - at >= 8);
    const type = b.toString('latin1', at + 4, at + 8);
    let size = b.readUInt32BE(at), head = 8;
    if (size === 1) { need(end - at >= 16); size = Number(b.readBigUInt64BE(at + 8)); head = 16; }
    else if (size === 0) { need(top); size = end - at; } // "to the end of the file"
    need(size >= head && size <= end - at);
    yield { type, start: at + head, end: at + size };
    at += size;
  }
}

function only(b, parent, start = parent.start) {
  for (const box of boxes(b, start, parent.end)) need(INSIDE[parent.type].includes(box.type));
}

/** The only child of this type. Two of them could tell us one thing and Sign-Speak another. */
function child(b, parent, type) {
  let found = null;
  for (const box of boxes(b, parent.start, parent.end)) if (box.type === type) { need(!found); found = box; }
  need(found);
  return found;
}

/** mvhd and mdhd start the same way. Returns the timescale and the length they claim. */
function timing(b, box) {
  need(box.end - box.start >= 20);
  const long = b[box.start] === 1;
  need(!long || box.end - box.start >= 32);
  const scale = b.readUInt32BE(box.start + (long ? 20 : 12));
  const length = long ? Number(b.readBigUInt64BE(box.start + 24)) : b.readUInt32BE(box.start + 16);
  need(scale > 0);
  return { scale, seconds: length / scale };
}

const all = (b, parent, type) => [...boxes(b, parent.start, parent.end)].filter(box => box.type === type);

/** An edit list says what is played, so it can repeat a short clip for hours. */
function checkEdits(b, trak, movieScale) {
  for (const edts of all(b, trak, 'edts')) {
    only(b, edts);
    const elst = child(b, edts, 'elst'), at = elst.start + 8;
    need(elst.end >= at);
    const long = b[elst.start] === 1, count = b.readUInt32BE(elst.start + 4), size = long ? 20 : 12;
    need(count <= 2 && at + count * size <= elst.end); // a late start and the clip itself
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const length = long ? Number(b.readBigUInt64BE(at + i * size)) : b.readUInt32BE(at + i * size);
      need(length > 0); // 0 can mean "to the end, whatever that is"
      sum += length;
    }
    need(sum / movieScale <= MAX_SEC);
  }
}

/** ctts moves single pictures in time. Real ones move by a few frames. */
function checkShifts(b, stbl, scale) {
  for (const ctts of all(b, stbl, 'ctts')) {
    const at = ctts.start + 8;
    need(ctts.end >= at);
    const count = b.readUInt32BE(ctts.start + 4);
    need(at + count * 8 <= ctts.end);
    for (let i = 0; i < count; i++) need(Math.abs(b.readInt32BE(at + i * 8 + 4)) <= scale);
  }
}

function track(b, trak, movieScale) {
  only(b, trak);
  const mdia = child(b, trak, 'mdia'), { scale, seconds: claimed } = timing(b, child(b, mdia, 'mdhd'));
  const hdlr = child(b, mdia, 'hdlr');
  need(hdlr.end - hdlr.start >= 12);
  const video = b.toString('latin1', hdlr.start + 8, hdlr.start + 12) === 'vide';
  const minf = child(b, mdia, 'minf'), stbl = child(b, minf, 'stbl');
  only(b, mdia); only(b, minf); only(b, stbl);

  if (video) {
    const stsd = child(b, stbl, 'stsd');
    let formats = 0;
    need(stsd.end - stsd.start >= 8);
    for (const f of boxes(b, stsd.start + 8, stsd.end)) {
      need(f.type === 'avc1' && f.end - f.start >= AVC1_HEAD);
      only(b, f, f.start + AVC1_HEAD);
      formats++;
    }
    need(formats > 0);
  }

  checkEdits(b, trak, movieScale);
  checkShifts(b, stbl, scale);
  const stts = child(b, stbl, 'stts');
  need(stts.end - stts.start >= 8);
  const entries = b.readUInt32BE(stts.start + 4);
  need(entries * 8 <= stts.end - stts.start - 8);
  let samples = 0, length = 0;
  for (let i = 0, at = stts.start + 8; i < entries; i++, at += 8) {
    const count = b.readUInt32BE(at);
    samples += count; length += count * b.readUInt32BE(at + 4);
  }
  // A player gives samples missing from stts the last length, so a short stts could hide a long video.
  const stsz = child(b, stbl, 'stsz');
  need(stsz.end - stsz.start >= 12 && b.readUInt32BE(stsz.start + 8) === samples);
  if (video) need(samples <= Math.ceil(length / scale * MAX_FPS) + 1); // somebody may count pictures, not seconds
  return { video, seconds: length / scale, claimed };
}

/** Seconds of the longest track, or null when it is not a plain H.264 MP4 of an allowed length. */
export function clipSeconds(bytes) {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength); // a view, not a copy
  try {
    let first = true, moov = null, media = false;
    for (const box of boxes(b, 0, b.length, true)) {
      if (first) need(box.type === 'ftyp');
      first = false;
      need(INSIDE.file.includes(box.type));
      if (box.type === 'moov') { need(!moov); moov = box; }
      if (box.type === 'mdat') media = true;
    }
    need(moov && media);
    only(b, moov);
    const movie = timing(b, child(b, moov, 'mvhd'));
    let longest = 0, videos = 0;
    for (const box of boxes(b, moov.start, moov.end)) {
      if (TAGS.includes(box.type)) need(!SHAPES_FILM.test(b.toString('latin1', box.start, box.end)));
      if (box.type !== 'trak') continue;
      const t = track(b, box, movie.scale);
      need(t.claimed <= MAX_SEC);
      if (t.video) { videos++; need(t.seconds >= MIN_SEC); }
      longest = Math.max(longest, t.seconds);
    }
    need(videos > 0 && longest <= MAX_SEC && movie.seconds <= MAX_SEC);
    return longest;
  } catch (e) {
    if (e instanceof Bad) return null;
    throw e;
  }
}
