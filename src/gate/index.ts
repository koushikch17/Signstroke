import type { CaptureFacts, Decision, Target, Translation } from '../../contracts/types.ts';
import { WORDS } from '../../contracts/words.ts';

/** Run before typing or marking: line breaks and tabs become spaces, so nothing can press Enter. */
export function cleanText(s: string): string { return s.replace(/\r\n|[\r\n\t\u2028\u2029]/g, ' ').trim(); }

/** Starter only: always asks for a review, so nothing can be typed unseen. S3 builds the real gate. */
export function decide(_t: Translation, _f: CaptureFacts, _target: Target): Decision {
  return { action: 'review', reasons: ['stub'], line: WORDS.why.unsure, marks: [] };
}
