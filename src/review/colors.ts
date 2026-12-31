/** Every colour in the review. The contrast test reads this. */
export const COLORS = {
  page: '#050508', light: '#F3F1EC', // the window, and words on it
  card: '#F3F1EC', ink: '#0B0B10', small: '#4A473F', field: '#FFFFFF', fieldLine: '#7D776B', side: '#A50F22', // the white key with the English
  key: '#262836', keyHover: '#32354A', keyLine: '#7A7E96', keySide: '#15161F', off: '#14151F', offText: '#B9BAC6',
  action: '#F3F1EC', actionText: '#0A0A10', actionSide: '#3350FF',
  pressed: '#5A1622', pressedLine: '#FF8C98', focus: '#FFD166',
  stage: '#101119', white: '#FFFFFF', // one plain colour: the hands stand on it and it covers the face
  mark: '#FFE08A', markLine: '#A50F22', captionMark: '#FFD866', now: '#FFD3D7', captionNow: '#5A1622',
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
