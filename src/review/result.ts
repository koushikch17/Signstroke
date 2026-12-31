import type { InsertResult } from '../../contracts/types.ts';
import { WORDS } from '../../contracts/words.ts';

/** typeAgain: false when part of the text may already be there, so the same text must not be typed twice by accident. */
export interface Outcome { line: string; typeAgain: boolean }
export function outcome(r: InsertResult): Outcome | null {
  const n = WORDS.notice;
  switch (r) {
    case 'ok': return null;
    case 'moved': case 'gone': return { line: n.moved, typeAgain: true };
    case 'password': return { line: n.password, typeAgain: true };
    case 'elevated': return { line: n.elevated, typeAgain: true };
    case 'partial': return { line: n.partial, typeAgain: false };
    default: return { line: n.notTyped, typeAgain: true }; // stale, modifier, blocked, error, or anything new
  }
}
