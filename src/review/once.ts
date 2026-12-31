/** Runs one time and then lets go of run and all that run can reach. In its own file, so nothing of the review is kept with it. */
export function once(run: (() => void) | null): () => void {
  return () => { const now = run; run = null; now?.(); };
}
