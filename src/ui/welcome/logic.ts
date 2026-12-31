// The parts of the welcome screen that need no page, so Node can test them.
import type { Sample, SampleId, Settings } from '../../../contracts/types.ts';

const ORDER: readonly SampleId[] = ['ordinary', 'serious', 'cut_off'];

/** One sentence per line reads easier. Joined again they are exactly the text: nothing is added or left out. */
export const sentences = (text: string): string[] => text.split(/(?<=[.!?] )/);

/** What the manifest really holds, in our order, one per kind. A broken file or entry gives nothing, never an error. */
export function readSamples(v: unknown): Sample[] {
  const list = (Array.isArray(v) ? v as unknown[] : []).filter((s): s is Sample => {
    const x = s as Partial<Sample> | null;
    return typeof x === 'object' && x !== null && typeof x.file === 'string' && x.file !== '' && typeof x.intendedEnglish === 'string' && x.intendedEnglish.trim() !== '';
  });
  return ORDER.flatMap(id => list.find(s => s.id === id) ?? []);
}

/** Puts English where the caret is, as the app does elsewhere. A space keeps it apart from the sentence before. */
export function putIn(value: string, from: number, to: number, text: string): { value: string; caret: number } {
  const before = value.slice(0, from), gap = before && !/\s$/.test(before) ? ' ' : '';
  return { value: before + gap + text + value.slice(to), caret: from + gap.length + text.length };
}

export type JudgeState = 'none' | 'busy' | 'ok' | 'bad';
/** Asks once. null: there is nothing to ask. A call that breaks counts as a no, so the form never hangs. */
export async function checkCode(typed: string, ask: (code: string) => Promise<boolean>): Promise<JudgeState | null> {
  const code = typed.trim();
  if (!code) return null;
  try { return await ask(code) ? 'ok' : 'bad'; } catch { return 'bad'; }
}

/** Which buttons stand under the consent words. Unknown settings count as no consent. */
export const consentGiven = (s: Settings | null): boolean => typeof s?.consentAt === 'string';
