import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { WORDS } from '../../contracts/words.ts';
import { checkCode, consentGiven, putIn, readSamples, sentences } from '../../src/ui/welcome/logic.ts';

const sample = (id: string, more = {}) => ({ id, file: `${id}.mp4`, intendedEnglish: 'Hello.', cutAtEnd: false, sha256: '', durationSec: 3, made: '', reply: null, ...more });

test('the consent words are split but never changed', () => {
  const parts = sentences(WORDS.welcome.consent);
  assert.equal(parts.join(''), WORDS.welcome.consent);
  assert.ok(parts.length > 3 && parts.every(p => p.trim().endsWith('.')));
  assert.deepEqual(sentences('No end'), ['No end']);
});
test('samples: our order, one of each, broken ones left out', () => {
  assert.deepEqual(readSamples([sample('cut_off'), sample('ordinary'), sample('ordinary', { file: 'second.mp4' })]).map(s => s.file), ['ordinary.mp4', 'cut_off.mp4']);
  for (const bad of [null, undefined, {}, 'x', [], [null, 3, 'x'], [sample('other')], [sample('serious', { file: '' })], [sample('serious', { intendedEnglish: ' ' })], [{ id: 'serious' }]]) assert.deepEqual(readSamples(bad), []);
});
test('practice box: at the caret, over a selection, apart from the sentence before', () => {
  assert.deepEqual(putIn('', 0, 0, 'Hi.'), { value: 'Hi.', caret: 3 });
  assert.deepEqual(putIn('Hi.', 3, 3, 'Come in.'), { value: 'Hi. Come in.', caret: 12 });
  assert.deepEqual(putIn('Hi.\n', 4, 4, 'Yes.'), { value: 'Hi.\nYes.', caret: 8 });
  assert.deepEqual(putIn('one two', 4, 7, 'three'), { value: 'one three', caret: 9 });
});
test('judge code: trimmed, asked once, never hangs', async () => {
  const asked: string[] = [], ask = (right: boolean) => (c: string) => { asked.push(c); return Promise.resolve(right); };
  assert.equal(await checkCode('  ', ask(true)), null);
  assert.equal(await checkCode(' abc ', ask(true)), 'ok');
  assert.equal(await checkCode('abc', ask(false)), 'bad');
  assert.equal(await checkCode('abc', () => Promise.reject(new Error('gone'))), 'bad');
  assert.deepEqual(asked, ['abc', 'abc']);
});
test('unknown settings are not consent', () => {
  assert.equal(consentGiven(null), false);
  assert.equal(consentGiven({ trigger: 'win', consentAt: null, startAtLogin: false }), false);
  assert.equal(consentGiven({ trigger: 'win', consentAt: '2026-12-31T00:00:00.000Z', startAtLogin: false }), true);
});
test('the README quotes the consent text exactly as the app shows it', () => {
  assert.ok(readFileSync('README.md', 'utf8').includes(`> ${WORDS.welcome.consent.replace('on this Mac', 'on this PC')}\n`));
});
test('the practice box names the key that starts it', () => {
  assert.ok(WORDS.welcome.practiceHint('win').includes(`double-press ${process.env.SIGNSTROKE_MAC === 'yes' ? 'fn' : 'Windows'}`)); assert.ok(WORDS.welcome.practiceHint('space').includes('double-press Space'));
});
