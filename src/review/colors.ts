/** Every colour in the review. The contrast test reads this. */
export const COLORS = {
  window: '#F4F6F6', text: '#17242A', label: '#43545B', border: '#6B7C83', white: '#FFFFFF',
  action: '#0B5B66', actionHover: '#084751',
  stage: '#15262C',
  mark: '#FFE39A', markLine: '#8A4B00', captionMark: '#FFD866', now: '#DCECEF', captionNow: '#2B4851',
} as const;

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map(i => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
/** WCAG contrast of two #RRGGBB colours. */
export function contrast(a: string, b: string): number {
  const x = luminance(a), y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
