import assert from 'node:assert/strict';
import test from 'node:test';
import { WORDS } from '../../contracts/words.ts';
import { cleanText } from '../../src/gate/index.ts';
import { apiBase } from '../../src/main/api-base.ts';
import { AT_LOGIN, loginItem, opensWindow } from '../../src/main/start.ts';
import { reviewSize } from '../../src/review/size.ts';

test('--api works only when not packaged', () => {
  const argv = ['app', '--api=http://127.0.0.1:8787/'];
  assert.equal(apiBase(argv, false), 'http://127.0.0.1:8787');
  assert.notEqual(apiBase(argv, true), 'http://127.0.0.1:8787');
});
test('clean text has no line breaks', () => assert.equal(cleanText(' a\r\nb\tc\n'), 'a b c'));
test('review size', () => {
  assert.deepEqual(reviewSize({ width: 1920, height: 1040 }), { width: 760, height: 492 });
  assert.deepEqual(reviewSize({ width: 960, height: 492 }), { width: 760, height: 444 });
  assert.deepEqual(reviewSize({ width: 683, height: 384 }), { width: 683, height: 352 });
});
test('no empty words, no em dashes', () => {
  const walk = (v: unknown, path: string): void => {
    if (typeof v === 'string') assert.ok(v.trim() && !v.includes('—'), path);
    else if (typeof v === 'object' && v !== null) for (const [k, x] of Object.entries(v)) walk(x, `${path}.${k}`);
  };
  walk(WORDS, 'WORDS');
  assert.equal(WORDS.pill.recording('space'), "Sign now. Press Space once when you're done.");
});

test('a start by a person always opens a window, a start at login only without consent', () => {
  assert.equal(opensWindow(['Signstroke.exe'], true), true, 'installer, Start menu, desktop');
  assert.equal(opensWindow(['Signstroke.exe', '--updated'], true), true, 'installer, over an older version');
  assert.equal(opensWindow(['Signstroke.exe', AT_LOGIN], true), false);
  assert.equal(opensWindow(['Signstroke.exe', AT_LOGIN], false), true, 'nobody agreed yet');
  assert.deepEqual(loginItem(true), { openAtLogin: true, args: [AT_LOGIN] });
});
