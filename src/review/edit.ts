/** Same length as the input, so the caret stays where it was. */
export function oneLine(s: string): string { return s.replace(/[\r\n\t\u2028\u2029]/g, ' '); }

export function readEdit(raw: string, before: string, clean: (s: string) => string): { text: string; empty: boolean; changed: boolean } {
  const text = clean(raw);
  return { text, empty: text === '', changed: text !== before };
}

/** partly: texts that may already be there in part. The same words again would be there twice. */
export function mayType(text: string, partly: readonly string[]): boolean {
  const words = (s: string): string => s.replace(/\s+/g, ' ').trim();
  return text !== '' && !partly.some(p => words(p) === words(text));
}
