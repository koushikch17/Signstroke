/** The user may still be typing in another app when the review opens. */
export const GUARD_MS = 600;
/**
 * A click that comes before anything was read. A mouse click counts from the first picture on the screen, so a first click
 * on a window without focus works. A button pressed from the keyboard gives a click with detail 0 and counts from the first
 * focus, as keys do. Not from the mount: on a busy PC it can take longer than GUARD_MS.
 */
export function earlyClick(detail: number, sinceSeen: number, sinceFocus: number): boolean {
  return sinceSeen < GUARD_MS || (detail === 0 && sinceFocus < GUARD_MS);
}
export type KeyAction = 'discard' | 'leaveEdit' | 'playPause' | 'previous' | 'next' | 'block' | 'none';
export interface KeyFacts {
  key: string; repeat: boolean; composing: boolean; modified: boolean;
  /** Milliseconds since the review opened, or since its window first had focus. */
  age: number;
  focus: 'button' | 'editor' | 'other'; editing: boolean; busy: boolean;
}
/** block: stop the browser's own action too. none: leave the key alone. */
export function route(k: KeyFacts): KeyAction {
  if (k.age < GUARD_MS) return 'block';
  if (k.composing) return 'none';
  if (k.focus === 'editor') {
    if (k.key === 'Enter') return 'block';
    if (k.key !== 'Escape') return 'none';
  }
  if (k.repeat && ['Enter', ' ', 'Escape', 'ArrowLeft', 'ArrowRight'].includes(k.key)) return 'block';
  if (k.modified) return 'none';
  if (k.key === 'Escape') return k.busy ? 'block' : k.editing ? 'leaveEdit' : 'discard';
  if (k.focus !== 'other') return 'none';
  if (k.key === ' ') return 'playPause';
  if (k.key === 'ArrowLeft') return 'previous';
  return k.key === 'ArrowRight' ? 'next' : 'none';
}
