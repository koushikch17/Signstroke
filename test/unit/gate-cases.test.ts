import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { CaptureFacts, Decision, Segment, Target, Translation } from '../../contracts/types.ts';
import { decide } from '../../src/gate/index.ts';
import { judge } from '../../src/gate/rules.ts';

interface Case {
  id: string; group: string; text: string; confidence: number | null; expect: Decision['action'];
  category?: string; truth?: string; secondText?: string; app?: string;
  clip?: { durationSec: number; signingSec: number; handsSeen: number; cutAtEnd?: boolean; segments?: { start: number; end: number }[] };
}
const { cases } = JSON.parse(readFileSync(new URL('./gate-cases.json', import.meta.url), 'utf8')) as { cases: Case[] };

// Two harmless sentences that are reviewed, and eight where the serious word was lost before the text reached us.
const EXPECTED_MISSES = [
  'blind-198', 'blind-199', 'meaning_lost-260', 'meaning_lost-261', 'meaning_lost-262', 'meaning_lost-263',
  'meaning_lost-264', 'meaning_lost-265', 'meaning_lost-266', 'meaning_lost-267',
];
const viaDecide = (c: Case): Decision => {
  const segments: Segment[] = (c.clip?.segments ?? []).map(s => ({ ...s, text: '' }));
  const t: Translation = { text: c.text, confidence: c.confidence, segments, model: 'test' };
  const f: CaptureFacts = {
    durationSec: c.clip?.durationSec ?? 0, signingSec: c.clip?.signingSec ?? 0, handsSeen: c.clip?.handsSeen ?? 0,
    cutAtEnd: c.clip?.cutAtEnd ?? false, tracked: c.clip !== undefined,
  };
  const target: Target = { id: 1, hwnd: '1', app: c.app ?? 'notepad', elevated: false };
  return decide(t, f, target);
};

test('299 cases: exactly the ten known misses', () => {
  assert.equal(cases.length, 299);
  assert.equal(new Set(cases.map(c => c.id)).size, 299);
  assert.deepEqual(cases.filter(c => judge(c).action !== c.expect).map(c => c.id), EXPECTED_MISSES);
});
test('cases with a category return that category', () => {
  const withCategory = cases.filter(c => c.category !== undefined);
  assert.equal(withCategory.length, 163);
  assert.deepEqual(withCategory.filter(c => !judge(c).categories.some(x => x === c.category)).map(c => c.id), []);
});
test('the public decide gives the same misses, plus the two that need a second reading', () => {
  assert.deepEqual(cases.filter(c => viaDecide(c).action !== c.expect).map(c => c.id), [...EXPECTED_MISSES, 'clip_facts-278', 'clip_facts-279']);
});
test('every case: marks are sorted, apart, inside the text and trimmed; only a review has a line', () => {
  for (const c of cases) {
    const d = viaDecide(c), text = c.text.trim();
    let end = -1;
    for (const m of d.marks) {
      assert.ok(m.start > end && m.end > m.start && m.end <= text.length, c.id);
      assert.match(text.slice(m.start, m.end), /^[^\s~](?:[^]*[^\s~])?$/, c.id);
      end = m.end;
    }
    assert.equal(d.line !== '', d.action === 'review', c.id);
  }
});
