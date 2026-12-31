import type { HandFrame } from '../../../contracts/types.ts';

const BONES: readonly (readonly [number, number])[] = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
];
const COLOUR = { L: '#7fd4ff', R: '#ffd166' } as const;

/** Lines only, never the camera picture. Mirrored for the camera, so moving right looks like moving right. */
export function drawHands(canvas: HTMLCanvasElement, frame: HandFrame | null, mirror: boolean): void {
  const pen = canvas.getContext('2d'), { width: w, height: h } = canvas;
  if (!pen) return;
  pen.clearRect(0, 0, w, h);
  pen.lineCap = 'round'; pen.lineJoin = 'round'; pen.lineWidth = w / 48;
  for (const hand of frame?.hands ?? []) {
    pen.strokeStyle = COLOUR[hand.side];
    pen.beginPath();
    for (const [a, b] of BONES) {
      const p = hand.points[a], q = hand.points[b];
      if (!p || !q) continue;
      pen.moveTo((mirror ? 1 - p[0] : p[0]) * w, p[1] * h);
      pen.lineTo((mirror ? 1 - q[0] : q[0]) * w, q[1] * h);
    }
    pen.stroke();
  }
}
