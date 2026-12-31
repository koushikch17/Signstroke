import type { Mark, Segment } from '../../contracts/types.ts';

/** start and end are places in the full text. at is seconds in the clip. */
export interface Phrase { start: number; end: number; at: number }

/**
 * Finds each segment in the full text, in order. If a time or a word does not fit, the answer is the full sentence as
 * one phrase: a caption that leaves out a word such as "not" would change the meaning.
 */
export function findPhrases(text: string, segments: readonly Segment[], clean: (s: string) => string, clipSec: number | null): Phrase[] {
  const whole: Phrase[] = [{ start: 0, end: text.length, at: 0 }], out: Phrase[] = [];
  const limit = clipSec !== null && clipSec > 0 ? clipSec + 0.5 : Infinity;
  let from = 0, before = -Infinity;
  for (const s of segments) {
    const words = clean(s.text);
    if (!words) continue;
    if (!Number.isFinite(s.start) || !Number.isFinite(s.end) || s.start < 0 || s.end < s.start || s.start <= before || s.end > limit) return whole;
    const start = text.indexOf(words, from);
    if (start < 0) return whole;
    const gap = text.slice(from, start), last = out.at(-1);
    if (/[\p{L}\p{N}]/u.test(gap)) return whole;
    // Punctuation next to the last phrase stays with it. After a space it belongs to this one.
    const space = gap.search(/\s/), lead = space < 0 ? '' : gap.slice(space).trimStart();
    if (last) last.end = space < 0 ? start : from + space;
    out.push({ start: last ? start - lead.length : 0, end: start + words.length, at: s.start });
    from = start + words.length; before = s.start;
  }
  const last = out.at(-1);
  if (!last || /[\p{L}\p{N}]/u.test(text.slice(from))) return whole;
  last.end = text.length;
  return out;
}

/** The last phrase that has started. Before the first one, the first. */
export function phraseAt(list: readonly Phrase[], t: number): number { return Math.max(0, list.findLastIndex(p => p.at <= t)); }
export function step(index: number, by: -1 | 1, count: number): number { return Math.min(count - 1, Math.max(0, index + by)); }

/** After "a.m.", "Dr.", "J." or "U.S." a new sentence is only certain before one of these. */
const STARTERS = new Set('I My We Our You Your He His She Her They Their It Its This That These Those The There Please Can Could Do Does Did Is Are Will Would What When Where Who Why How And But So Then If No Not Yes'.split(' '));
const SHORT = /^(?:dr|mr|mrs|ms|mx|prof|st|mt|rev|gen|lt|sgt|capt|col|gov|sen|rep|jr|sr|vs|etc|inc|ltd|co|dept|apt|ave|approx|(?:\p{L}\.)+\p{L}|ph\.d|(?!i$)\p{L})$/iu;

/** sign is the punctuation at the end of what may be a sentence. When this is not sure, it says no: too much text is never wrong. */
function endsHere(sentence: string, sign: string, rest: string): boolean {
  const next = /^["'“‘(\[]*([\p{L}\p{N}][\p{L}\p{N}]*)/u.exec(rest)?.[1] ?? '';
  if (/^\p{Ll}/u.test(next)) return false;
  if (/[!?]/.test(sign)) return true;
  if (/\.\.|…/.test(sign)) return next !== 'I';
  const word = /[^\s"'“‘(\[]*$/u.exec(sentence.slice(0, -sign.length))?.[0] ?? '';
  if (/^no$/i.test(word) && /^\p{N}/u.test(next)) return false; // No. 5
  if (/^\p{N}+$/u.test(word) && sentence.trim() === word + sign) return false; // 1. Buy milk
  return !SHORT.test(word) || STARTERS.has(next);
}

/** Places of the sentences in the text, in order, without the spaces between them. */
export function sentences(text: string): Mark[] {
  const out: Mark[] = [];
  const add = (from: number, to: number): void => {
    const part = text.slice(from, to), start = from + part.length - part.trimStart().length, end = from + part.trimEnd().length, last = out.at(-1);
    if (start >= end) return;
    if (last && !/[\p{L}\p{N}]/u.test(part)) last.end = end; else out.push({ start, end }); // an emoji alone is not a sentence
  };
  let from = 0;
  for (const m of text.matchAll(/([.!?…]+)["'”’)\]]*(?=\s)/gu)) {
    const end = m.index + m[0].length;
    if (endsHere(text.slice(from, m.index + m[1]!.length), m[1]!, text.slice(end).trimStart())) { add(from, end); from = end; }
  }
  add(from, text.length);
  return out;
}

/** The caption for a phrase: every sentence it touches, complete. now: the phrase, or null when it is all of the caption. */
export function captionFor(all: readonly Mark[], phrase: Phrase | undefined, length: number): Mark & { now: Mark | null } {
  const touched = phrase ? all.filter(s => s.start < phrase.end && s.end > phrase.start) : [], first = touched[0], last = touched.at(-1);
  if (!phrase || !first || !last) return { start: 0, end: length, now: null };
  const whole = phrase.start <= first.start && phrase.end >= last.end;
  return { start: first.start, end: last.end, now: whole ? null : { start: phrase.start, end: phrase.end } };
}
