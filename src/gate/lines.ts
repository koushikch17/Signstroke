import { WORDS } from '../../contracts/words.ts';
import type { Category } from './rules.ts';

type Line = Exclude<keyof typeof WORDS.why, 'timeRanOut' | 'important_private'>;
/** First match wins. 'unsure' is what is left: a low or missing score, or careful words. */
const PRIORITY: (Line | 'password_app')[] = [
  'emergency', 'self_harm', 'threat_abuse', 'medical', 'police_legal', 'consent', 'confidential', 'money',
  'address_contact', 'suspicious', 'important', 'terminal', 'password_app', 'odd_text', 'capture',
];
/** Reasons whose name is not already the name of a line. */
const LINE_FOR: Record<string, Line> = {
  prompt_like: 'suspicious',
  risky_app: 'terminal',
  little_text_for_signing: 'capture',
  too_much_text_for_signing: 'capture',
  hands_often_not_seen: 'capture',
  stopped_mid_sign: 'capture',
  signing_without_text: 'capture',
  hand_facts_unreadable: 'capture',
};

/** The one line that says why the review opened. Never carries a score. */
export function pickLine(categories: Category[], signals: string[], cutAtEnd: boolean): string {
  const found = new Set<string>([...categories, ...signals].map(x => LINE_FOR[x] ?? x));
  const top = PRIORITY.find(x => found.has(x)) ?? 'unsure';
  const key = top === 'password_app' ? 'confidential' // a password manager runs nothing, but where it lands matters
    : top === 'confidential' && found.has('important') ? 'important_private' : top;
  const line = WORDS.why[key];
  return cutAtEnd ? `${line} ${WORDS.why.timeRanOut}` : line;
}
