import assert from 'node:assert/strict';
import test from 'node:test';
import type { InsertResult, Segment } from '../../contracts/types.ts';
import { WORDS } from '../../contracts/words.ts';
import { cleanText } from '../../src/gate/index.ts';
import { createClock } from '../../src/review/clock.ts';
import { COLORS, contrast } from '../../src/review/colors.ts';
import { mayType, oneLine, readEdit } from '../../src/review/edit.ts';
import { earlyClick, GUARD_MS, route, type KeyFacts } from '../../src/review/keys.ts';
import { cleanMarks, pieces } from '../../src/review/marks.ts';
import { once } from '../../src/review/once.ts';
import { captionFor, findPhrases, phraseAt, sentences, step } from '../../src/review/phrases.ts';
import { outcome } from '../../src/review/result.ts';
import { reviewSize } from '../../src/review/size.ts';

const seg = (start: number, end: number, text: string): Segment => ({ start, end, text });
const words = (text: string, list: { start: number; end: number }[]): string[] => list.map(p => text.slice(p.start, p.end));

test('window size follows the work area', () => {
  const size = (width: number, height: number) => { const s = reviewSize({ width, height }); return [s.width, s.height]; };
  assert.deepEqual(size(1920, 1040), [760, 492]);
  assert.deepEqual(size(1920, 524), [760, 492]);
  assert.deepEqual(size(1920, 523), [760, 444]);
  assert.deepEqual(size(960, 476), [760, 444]);
  assert.deepEqual(size(683, 384), [683, 352]);
  assert.deepEqual(size(400, 700), [400, 492]);
});

test('bad marks are repaired or dropped, never thrown', () => {
  const text = 'I am allergic';
  assert.deepEqual(cleanMarks([{ start: 5, end: 99 }, { start: 2, end: 4 }], text), [{ start: 2, end: 4 }, { start: 5, end: 13 }]);
  assert.deepEqual(cleanMarks([{ start: 0, end: 4 }, { start: 2, end: 6 }, { start: 6, end: 8 }], text), [{ start: 0, end: 8 }]);
  assert.deepEqual(cleanMarks([{ start: 4, end: 4 }, { start: 6, end: 2 }, { start: NaN, end: 3 }, { start: 50, end: 60 }, { start: -9, end: -1 }], text), []);
  assert.deepEqual(cleanMarks([{ start: 1, end: 2 }], '\u{1F525} fire'), [{ start: 0, end: 2 }], 'an emoji is never cut in half');
});

test('pieces keep every character, with marks and the current phrase', () => {
  const text = 'I am allergic. Tell Sam.', marks = [{ start: 5, end: 13 }];
  assert.deepEqual(pieces(text, 0, text.length, marks, { start: 0, end: 14 }), [
    { text: 'I am ', marked: false, now: true }, { text: 'allergic', marked: true, now: true },
    { text: '.', marked: false, now: true }, { text: ' Tell Sam.', marked: false, now: false },
  ]);
  assert.equal(pieces(text, 0, text.length, [{ start: 3, end: 9 }, { start: 12, end: 20 }], { start: 7, end: 15 }).map(p => p.text).join(''), text);
  assert.deepEqual(pieces(text, 15, 24, marks), [{ text: 'Tell Sam.', marked: false, now: false }]);
  assert.deepEqual(pieces('', 0, 0, []), []);
});

test('segments are found in order in the full text', () => {
  const text = 'My chest hurts and I need my medicine.';
  const list = findPhrases(text, [seg(0.5, 1.8, 'My chest hurts'), seg(1.8, 3.9, ' and I need\nmy medicine. ')], cleanText, 5);
  assert.deepEqual(words(text, list), ['My chest hurts', 'and I need my medicine.']);
  assert.deepEqual(list.map(p => p.at), [0.5, 1.8]);
  const again = 'No. Go now. No.';
  assert.deepEqual(words(again, findPhrases(again, [seg(0, 1, 'No.'), seg(1, 2, 'Go now.'), seg(2, 3, 'No.')], cleanText, null)), ['No.', 'Go now.', 'No.']);
  const loose = 'Stop! “Wait here.”';
  assert.deepEqual(words(loose, findPhrases(loose, [seg(0, 1, 'Stop'), seg(1, 2, 'Wait here')], cleanText, null)), ['Stop!', '“Wait here.”'], 'loose punctuation stays with its phrase');
});

test('when times or text do not fit, the full sentence is the only phrase', () => {
  const text = 'I am not allergic.', whole = [{ start: 0, end: text.length, at: 0 }];
  const fails: [string, Segment[], number | null][] = [
    ['none', [], 5],
    ['missing word would hide "not"', [seg(0, 1, 'I am'), seg(1, 2, 'allergic.')], 5],
    ['start left out', [seg(0, 1, 'not allergic.')], 5],
    ['other words', [seg(0, 1, 'I am'), seg(1, 2, 'allergic to nuts')], 5],
    ['wrong order', [seg(0, 1, 'not allergic.'), seg(1, 2, 'I am')], 5],
    ['times go back', [seg(2, 3, 'I am'), seg(1, 2, 'not allergic.')], 5],
    ['same start', [seg(1, 2, 'I am'), seg(1, 2, 'not allergic.')], 5],
    ['after the clip', [seg(0, 1, 'I am'), seg(9, 10, 'not allergic.')], 5],
    ['negative', [seg(-1, 1, 'I am'), seg(1, 2, 'not allergic.')], null],
    ['not a number', [seg(NaN, 1, 'I am'), seg(1, 2, 'not allergic.')], null],
  ];
  for (const [name, segments, length] of fails) assert.deepEqual(findPhrases(text, segments, cleanText, length), whole, name);
});

test('the caption is the last phrase that has started, held through gaps', () => {
  const list = [{ start: 0, end: 1, at: 0.4 }, { start: 2, end: 3, at: 2.1 }];
  assert.deepEqual([0, 0.4, 2, 2.1, 99].map(t => phraseAt(list, t)), [0, 0, 0, 1, 1]);
  assert.deepEqual([step(0, -1, 3), step(0, 1, 3), step(2, 1, 3)], [0, 1, 2]);
});

test('clock plays once, pauses, resumes and halves its speed', () => {
  const c = createClock(4);
  assert.equal(c.time(0), 0); assert.equal(c.playing, false);
  c.play(1000); assert.equal(c.time(2000), 1);
  c.setRate(0.5, 2000); assert.equal(c.time(4000), 2);
  c.pause(4000); assert.equal(c.time(9000), 2); assert.equal(c.playing, false);
  c.setRate(1, 9000); c.play(9000); assert.equal(c.time(20_000), 4); assert.equal(c.playing, false); assert.equal(c.ended, true);
  c.play(21_000); assert.equal(c.time(21_000), 0, 'play at the end starts again');
  c.seek(3, 21_500); assert.equal(c.time(21_500), 3);
});

test('keys', () => {
  const key = (k: string, more: Partial<KeyFacts> = {}) => route({ key: k, repeat: false, composing: false, modified: false, age: GUARD_MS, focus: 'other', editing: false, busy: false, ...more });
  assert.equal(GUARD_MS, 600);
  for (const k of ['Escape', ' ', 'Enter', 'ArrowLeft', 'a', 'Tab']) assert.equal(key(k, { age: 599, focus: 'button' }), 'block', `early ${k}`);
  assert.deepEqual([key('Escape'), key(' '), key('ArrowLeft'), key('ArrowRight')], ['discard', 'playPause', 'previous', 'next']);
  assert.deepEqual([key('Enter'), key('a'), key('t'), key('Tab')], ['none', 'none', 'none', 'none']);
  const button = { focus: 'button' } as const;
  assert.deepEqual([key('Escape', button), key(' ', button), key('ArrowLeft', button), key('Enter', button)], ['discard', 'none', 'none', 'none']);
  for (const k of ['Escape', ' ', 'Enter', 'ArrowRight']) assert.equal(key(k, { ...button, repeat: true }), 'block', `held ${k}`);
  assert.equal(key('ArrowDown', { repeat: true }), 'none');
  const editor = { focus: 'editor', editing: true } as const;
  assert.deepEqual([key('Escape', editor), key('Enter', editor), key(' ', editor), key('ArrowLeft', editor)], ['leaveEdit', 'block', 'none', 'none']);
  assert.deepEqual([key('Backspace', { ...editor, repeat: true }), key(' ', { ...editor, repeat: true }), key('Escape', { ...editor, repeat: true })], ['none', 'none', 'block']);
  assert.equal(key('Escape', { ...button, editing: true }), 'leaveEdit');
  for (const k of ['Escape', 'Enter']) assert.equal(key(k, { ...editor, composing: true }), 'none', `composing ${k}`);
  assert.equal(key('ArrowLeft', { modified: true }), 'none');
  assert.equal(key('Escape', { busy: true }), 'block');
});

test('clicks in the first 600 ms are ignored', () => {
  // detail 0 is a button pressed from the keyboard
  assert.deepEqual([earlyClick(1, 0, 0), earlyClick(1, 599, 599), earlyClick(2, 599, 599), earlyClick(0, 599, 599)], [true, true, true, true]);
  assert.deepEqual([earlyClick(1, 600, 600), earlyClick(0, 600, 600)], [false, false]);
  assert.equal(earlyClick(1, 5000, 1), false, 'a first click on a window without focus works');
  assert.equal(earlyClick(0, 5000, 599), true, 'keys count from the first focus');
});

test('sentences', () => {
  const cases: [string, string, ...string[]][] = [
    ['Two.', 'My chest hurts and I need my medicine. Call my sister!', 'My chest hurts and I need my medicine.', 'Call my sister!'],
    ['quotes', 'He said “Stop!” Then he left. "Are you ok?" She was.', 'He said “Stop!”', 'Then he left.', '"Are you ok?"', 'She was.'],
    ['a quote inside', '“Stop!” he said. (Really.) OK.', '“Stop!” he said.', '(Really.)', 'OK.'],
    ['title', 'I saw Dr. Smith and Mrs. Lee. They were kind.', 'I saw Dr. Smith and Mrs. Lee.', 'They were kind.'],
    ['initial', 'Ask J. Smith. He knows.', 'Ask J. Smith.', 'He knows.'],
    ['decimal', 'Take 3.5 mg now. Then rest.', 'Take 3.5 mg now.', 'Then rest.'],
    ['time', 'Come at 9 a.m. on Friday. Come at 9 a.m. Friday is fine. Leave at 5 p.m. I will wait.', 'Come at 9 a.m. on Friday.', 'Come at 9 a.m. Friday is fine.', 'Leave at 5 p.m.', 'I will wait.'],
    ['country', 'I live in the U.S. now. The U.S. Army called. I left the U.S. My wife stayed.', 'I live in the U.S. now.', 'The U.S. Army called.', 'I left the U.S.', 'My wife stayed.'],
    ['dots', 'I think... maybe not. Wait... I am not sure. Well... Fine.', 'I think... maybe not.', 'Wait... I am not sure.', 'Well...', 'Fine.'],
    ['one sign', 'So… yes. Oh… No.', 'So… yes.', 'Oh…', 'No.'],
    ['No.', 'No. Go to room No. 5 now.', 'No.', 'Go to room No. 5 now.'],
    ['no end', 'I need to tell you that the', 'I need to tell you that the'],
    ['no end after one', 'Yes. I need', 'Yes.', 'I need'],
    ['many signs', 'What?! Really?? Yes!', 'What?!', 'Really??', 'Yes!'],
    ['emoji', 'Fire! \u{1F525} Go. \u{1F44D}', 'Fire!', '\u{1F525} Go. \u{1F44D}'],
    ['lower case', 'I am here. come now.', 'I am here. come now.'],
    ['numbers', 'We are 3. 10 people came.', 'We are 3.', '10 people came.'],
    ['only signs', '...', '...'], ['empty', ''],
  ];
  for (const [name, text, ...want] of cases) assert.deepEqual(words(text, sentences(text)), want, name);
});

test('the caption is the whole sentence, with the phrase inside it', () => {
  const text = 'My chest hurts and I need my medicine. Call my sister. Go now.', all = sentences(text);
  const show = (part: string) => { const start = text.indexOf(part), c = captionFor(all, { start, end: start + part.length, at: 0 }, text.length); return [text.slice(c.start, c.end), c.now && text.slice(c.now.start, c.now.end)]; };
  const first = 'My chest hurts and I need my medicine.';
  assert.deepEqual(show('My chest hurts'), [first, 'My chest hurts']);
  assert.deepEqual(show('and I need my medicine.'), [first, 'and I need my medicine.']);
  assert.deepEqual(show('Call my sister.'), ['Call my sister.', null], 'one phrase, one sentence: no highlight');
  assert.deepEqual(show('and I need my medicine. Call'), [`${first} Call my sister.`, 'and I need my medicine. Call']);
  assert.deepEqual(show(`${first} Call my sister.`), [`${first} Call my sister.`, null]);
  assert.deepEqual(captionFor(all, findPhrases(text, [], cleanText, null)[0], text.length), { start: 0, end: text.length, now: null });
  assert.deepEqual(captionFor([], undefined, 0), { start: 0, end: 0, now: null });
});

test('every failed insert has its line, and partial never offers a blind second try', () => {
  const n = WORDS.notice;
  const expected: Record<Exclude<InsertResult, 'ok'>, string> = {
    moved: n.moved, gone: n.moved, password: n.password, elevated: n.elevated, partial: n.partial,
    stale: n.notTyped, modifier: n.notTyped, blocked: n.notTyped, error: n.notTyped,
  };
  for (const [r, line] of Object.entries(expected)) assert.deepEqual(outcome(r as InsertResult), { line, typeAgain: r !== 'partial' }, r);
  assert.equal(outcome('ok'), null);
  assert.equal(outcome('surprise' as InsertResult)?.line, n.notTyped);
});

test('edited text is one line, and empty text cannot be typed', () => {
  assert.equal(oneLine('a\nb\tc'), 'a b c'); assert.equal(oneLine('a\nb').length, 3);
  assert.deepEqual(readEdit(' one\r\ntwo ', 'x', cleanText), { text: 'one two', empty: false, changed: true });
  assert.deepEqual(readEdit(' \n ', 'x', cleanText), { text: '', empty: true, changed: true });
  assert.deepEqual(readEdit('same ', 'same', cleanText), { text: 'same', empty: false, changed: false });
});

test('text that may be partly there already is not typed again unchanged', () => {
  assert.deepEqual([mayType('a b', []), mayType('', []), mayType('a b', ['a b']), mayType('a  b ', ['a b']), mayType('b', ['a b']), mayType('a b', ['a b', 'b'])], [true, false, false, false, true, false]);
});

test('once runs one time only', () => {
  let n = 0; const run = once(() => { n++; });
  run(); run(); assert.equal(n, 1);
});

test('colours reach the contrast in the specification', () => {
  const c = COLORS, table: [string, string, string, number][] = [ // words 7, lines and rings 3
    ['words on the window', c.light, c.page, 7], ['words on the card', c.ink, c.card, 7], ['small words', c.small, c.card, 7], ['the English', c.ink, c.field, 7],
    ['key', c.light, c.key, 7], ['key, hover', c.light, c.keyHover, 7], ['key, pressed', c.light, c.pressed, 7], ['key, off', c.offText, c.off, 7], ['Type it', c.actionText, c.action, 7],
    ['stage', c.white, c.stage, 7], ['mark', c.ink, c.mark, 7], ['caption mark', c.captionMark, c.stage, 7], ['current phrase', c.ink, c.now, 7],
    ['current phrase in the caption', c.white, c.captionNow, 7], ['mark on it', c.captionMark, c.captionNow, 7],
    ['field line', c.fieldLine, c.card, 3], ['key line', c.keyLine, c.page, 3], ['pressed line', c.pressedLine, c.page, 3], ['focus ring', c.focus, c.page, 3], ['focus ring on the card', c.ink, c.card, 3], ['mark underline', c.markLine, c.mark, 3],
  ];
  assert.deepEqual(table.filter(([, a, b, min]) => contrast(a, b) < min).map(([name, a, b]) => `${name}: ${contrast(a, b).toFixed(2)}`), []);
});
