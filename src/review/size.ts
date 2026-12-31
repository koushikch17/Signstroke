/** Content size of the review window for a screen's work area. No DOM here: main imports it. S3 checks it. */
export function reviewSize(work: { width: number; height: number }): { width: number; height: number } {
  const height = work.height < 524 ? 444 : 492; // 32 px is the native title bar
  return { width: Math.min(760, work.width), height: Math.min(height, work.height - 32) };
}
