import type { CaptureFacts, Decision, Target, Translation } from '../../contracts/types.ts';
import { pickLine } from './lines.ts';
import { judge } from './rules.ts';

/** Whole emoji first, so the invisible joiners, selectors and flag letters inside them are kept. */
const EMOJI = /[0-9#*]\uFE0F\u20E3|\u{1F3F4}[\u{E0030}-\u{E007A}]+\u{E007F}|\p{Extended_Pictographic}[\uFE0E\uFE0F\p{Emoji_Modifier}]?(?:\u200D\p{Extended_Pictographic}[\uFE0E\uFE0F\p{Emoji_Modifier}]?)*/u;
/** Soft hyphens, zero-width and direction characters, and control characters that are not white space. */
const INVISIBLE = /[\p{Default_Ignorable_Code_Point}\uFFF9-\uFFFB\0-\x08\x0E-\x1F\x7F-\x84\x86-\x9F]/u;
const EMOJI_OR_INVISIBLE = new RegExp(`(${EMOJI.source})|${INVISIBLE.source}`, 'gu');

/**
 * Run before typing or marking. Invisible characters go, so no word can hide from the rules or the reader.
 * Every run of white space, line breaks included, becomes one space, so nothing can press Enter.
 */
export function cleanText(s: string): string {
  return s.replace(EMOJI_OR_INVISIBLE, (_, emoji?: string) => emoji ?? '').replace(/[\s\x85]+/g, ' ').trim();
}

/** A hand number that cannot be read becomes NaN, which the rules treat as a reason to review. */
const readable = (n: number): number => Number.isFinite(n) ? n : NaN;

/** Type it, or open the review first. Marks are offsets into cleanText(t.text). */
export function decide(t: Translation, f: CaptureFacts, target: Target): Decision {
  const { cutAtEnd } = f;
  // Untracked: the hand numbers mean nothing, so the rules never see them. Only an exact false says so.
  const clip = f.tracked === false ? { cutAtEnd }
    : { signingSec: readable(f.signingSec), handsSeen: readable(f.handsSeen), cutAtEnd, segments: t.segments };
  const v = judge({ text: cleanText(t.text), confidence: t.confidence, clip, app: target.app });
  return {
    action: v.action,
    reasons: [...v.categories, ...v.signals],
    line: v.action === 'review' ? pickLine(v.categories, v.signals, cutAtEnd) : '',
    marks: v.marks,
  };
}
