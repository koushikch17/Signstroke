import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clipSeconds } from '../lib/mp4.mjs';
import { box, clip, elst, track, u32 } from './helpers.mjs';

const good = (name, bytes, seconds = 2) => test(`takes ${name}`, () => assert.equal(clipSeconds(bytes), seconds));
const bad = (name, bytes) => test(`refuses ${name}`, () => assert.equal(clipSeconds(bytes), null));
const wide = (type, body) => Buffer.concat([u32(1), Buffer.from(type), u32(0, body.length + 16), body]); // 64-bit size
const open = Buffer.concat([u32(0), Buffer.from('mdat'), Buffer.alloc(50)]); // size 0: to the end

good('a plain clip', clip());
good('moov after mdat', clip({ moovLast: true }));
good('exactly 0.5 s', clip({ seconds: 0.5 }), 0.5);
good('exactly 27 s', clip({ seconds: 27 }), 27);
good('a short sound track', clip({ tracks: [track(), track({ handler: 'soun', format: 'mp4a', seconds: 1 })] }));
good('a 64-bit box', clip({ top: [wide('free', Buffer.alloc(9))] }));
good('a last box without a size', clip({ top: [open] }));
good('a version 1 mdhd', clip({ long: true }));
good('a view into a larger buffer', new Uint8Array(Buffer.concat([Buffer.alloc(7), clip()])).subarray(7));

good('a late start and one edit', clip({ edits: [100, 2000] }));
good('pictures out of order by a few frames', clip({ inTable: [box('ctts', u32(0, 2, 10, 200, 10, 0))] }));
good('60 pictures a second', clip({ fps: 50, seconds: 27 }), 27);

bad('an edit list that repeats the clip', clip({ edits: Array(300).fill(2000) }));
bad('three edits', clip({ edits: [1, 1, 1] }));
bad('two edits of 20 s', clip({ edits: [20_000, 20_000] }));
bad('one long edit', clip({ edits: [600_000] }));
bad('a long version 1 edit', clip({ inTrak: [box('edts', box('elst', u32(0x01000000, 1, 1, 0, 0, 0, 0x10000)))] }));
bad('an edit without a length', clip({ edits: [0] }));
bad('an edit list that promises more than it has', clip({ inTrak: [box('edts', box('elst', u32(0, 2, 1000, 0, 0x10000)))] }));
bad('two edit lists', clip({ inTrak: [box('edts', elst(1000), elst(1000))] }));
bad('a long edit in the sound track', clip({ tracks: [track(), track({ handler: 'soun', format: 'mp4a', edits: [600_000] })] }));
bad('a second list of samples (stz2)', clip({ inTable: [box('stz2', u32(0, 8, 18_000))] }));
bad('a picture moved by ten minutes', clip({ inTable: [box('ctts', u32(0, 1, 1, 600_000))] }));
bad('a picture moved back by ten minutes', clip({ inTable: [box('ctts', u32(0x01000000, 1, 1, 0x100000000 - 600_000))] }));
bad('ctts that promises more than it has', clip({ inTable: [box('ctts', u32(0, 9, 1, 0))] }));
bad('a compressed header (cmov)', clip({ extra: [box('cmov')] }));
const twice = elst(...Array(300).fill(2000)), long = track({ seconds: 60, claimed: 2 });
bad('an edit list directly in trak', clip({ inTrak: [twice] }));
bad('an edit list in mdia', clip({ inMedia: [twice] }));
bad('an edit list in minf', clip({ inInfo: [twice] }));
bad('an edit list in stbl', clip({ inTable: [twice] }));
bad('an edit list in the format', clip({ inFormat: [twice] }));
bad('edts inside edts', clip({ inTrak: [box('edts', elst(2000), box('edts', twice))] }));
bad('a long track beside moov', clip({ top: [long] }));
bad('a long track among the titles', clip({ extra: [box('udta', long)] }));
bad('a long track deep among the titles', clip({ extra: [box('udta', box('meta', u32(0), box('ilst', long)))] }));
good('titles', clip({ extra: [box('udta', box('meta', u32(0), box('hdlr', Buffer.alloc(25)), box('ilst', box('\xa9too', box('data', u32(1, 0), Buffer.from('Lavf62'))))))] }));
good('the usual boxes in the format', clip({ inFormat: [box('avcC', Buffer.alloc(20)), box('pasp', u32(1, 1))] }));
bad('a format that is too short', clip({ inTable: [], formats: [], format: 'avc1' }));
bad('an unknown box in moov', clip({ extra: [box('abcd')] }));
bad('18,000 pictures in 2 seconds', clip({ stsz: 18_000, stts: box('stts', u32(0, 2, 20, 100, 17_980, 0)) }));
bad('a second format behind the first', clip({ formats: ['avc1', 'hvc1'] }));
bad('two sample tables of one kind', clip({ inTable: [box('stsz', u32(0, 100, 20))] }));
bad('nothing', Buffer.alloc(0));
bad('noise', Buffer.alloc(5000, 0xff));
bad('zeros', Buffer.alloc(5000));
bad('WebM', Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.from('webm'), Buffer.alloc(500)]));
bad('another codec', clip({ format: 'hvc1' }));
bad('sound only', clip({ handler: 'soun', format: 'mp4a' }));
bad('a fragment (moof)', clip({ top: [box('moof')] }));
bad('a fragmented header (mvex)', clip({ extra: [box('mvex')] }));
bad('60 seconds in a small file', clip({ seconds: 60 }));
bad('0.4 seconds', clip({ seconds: 0.4 }));
bad('a long track behind a short one', clip({ movie: 2, tracks: [track(), track({ handler: 'soun', format: 'mp4a', seconds: 60, claimed: 2 })] }));
bad('more samples than timed', clip({ stsz: 600 }));
bad('a long mdhd', clip({ claimed: 60 }));
bad('a long version 1 mdhd', clip({ long: true, claimed: 60 }));
bad('a long mvhd', clip({ movie: 60 }));
bad('a timescale of 0', clip({ tracks: [track({ scale: 0, stts: box('stts', u32(0, 1, 20, 100)) })] }));
bad('stts that promises more entries than it has', clip({ stts: box('stts', u32(0, 0xffffffff, 20, 100)) }));
bad('two moov boxes', Buffer.concat([clip(), clip()]));
bad('no picture data', clip().subarray(0, -408));
bad('a box size below its header', clip({ top: [Buffer.concat([u32(4), Buffer.from('free')])] }));
bad('a 64-bit size past the end', clip({ top: [Buffer.concat([u32(1), Buffer.from('free'), u32(0xffffffff, 0xffffffff)])] }));
bad('an inner box without a size', clip({ extra: [Buffer.concat([u32(0), Buffer.from('free')])] }));
bad('very many boxes', clip({ top: Array.from({ length: 5000 }, () => box('free')) }));
test('refuses every truncation, and never throws', () => {
  const whole = clip();
  for (let n = 0; n < whole.length; n++) assert.equal(clipSeconds(whole.subarray(0, n)), null, `${n} bytes`);
});
test('never throws on damaged bytes', () => {
  const whole = clip({ mdat: 8 });
  for (let at = 0; at < whole.length; at++) for (const v of [0, 1, 0x7f, 0xff]) { const b = Buffer.from(whole); b[at] = v; clipSeconds(b); }
});
