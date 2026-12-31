import type { Mark } from '../../contracts/types.ts';

export interface Piece { text: string; marked: boolean; now: boolean }

const splitsPair = (s: string, i: number): boolean => i > 0 && i < s.length && /[\uD800-\uDBFF]/.test(s[i - 1] ?? '') && /[\uDC00-\uDFFF]/.test(s[i] ?? '');

/** Sorted, inside the text, not empty, not touching. Never throws. */
export function cleanMarks(marks: readonly Mark[], text: string): Mark[] {
  const out: Mark[] = [];
  const good = marks.filter(m => Number.isFinite(m.start) && Number.isFinite(m.end))
    .map(m => ({ start: Math.max(0, Math.floor(m.start)), end: Math.min(text.length, Math.ceil(m.end)) }))
    .filter(m => m.start < m.end).sort((a, b) => a.start - b.start);
  for (const m of good) {
    if (splitsPair(text, m.start)) m.start--;
    if (splitsPair(text, m.end)) m.end++;
    const last = out.at(-1);
    if (last && m.start <= last.end) last.end = Math.max(last.end, m.end); else out.push(m);
  }
  return out;
}

/** Cuts text[from, to) where a mark or the current phrase starts or ends. marks must come from cleanMarks. */
export function pieces(text: string, from: number, to: number, marks: readonly Mark[], now: Mark | null = null): Piece[] {
  const cuts = new Set([from, to]);
  for (const m of now ? [...marks, now] : marks) for (const i of [m.start, m.end]) if (i > from && i < to) cuts.add(i);
  const at = [...cuts].sort((a, b) => a - b), inside = (m: Mark, i: number): boolean => i >= m.start && i < m.end;
  return at.slice(1).map((end, i) => {
    const start = at[i] ?? from;
    return { text: text.slice(start, end), marked: marks.some(m => inside(m, start)), now: now !== null && inside(now, start) };
  });
}
